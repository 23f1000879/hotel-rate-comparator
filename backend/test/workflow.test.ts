import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import { Context } from '@temporalio/activity';
import { WorkflowFailedError } from '@temporalio/client';
import { CancelledFailure, ApplicationFailure } from '@temporalio/common';
import { searchHotelsWorkflow } from '../src/workflows';
import type { Hotel, SearchInput, SupplierRequest } from '../src/types';

type Behaviour = (req: SupplierRequest, attempt: number) => Promise<Hotel[]>;
const hotel = (supplier: 'A' | 'B', price: number, id = `${supplier}1`): Hotel => ({ hotelId: id, name: `H-${id}`, price, currency: 'INR', supplier });
const ok = (...p: number[]): Behaviour => async (r) => p.map((x, i) => hotel(r.supplier, x, `${r.supplier}${i}`));
const fail: Behaviour = async () => { throw new Error('boom'); };
const empty: Behaviour = async () => [];

let env: TestWorkflowEnvironment;
beforeAll(async () => { env = await TestWorkflowEnvironment.createTimeSkipping(); });
afterAll(async () => { await env?.teardown(); });

let n = 0;
async function run(a: Behaviour, b: Behaviour, opts: Partial<SearchInput> = {}, cancelAfterMs?: number) {
  const attempts: Record<string, number> = { A: 0, B: 0 };
  const taskQueue = `tq-${n++}`;
  const worker = await Worker.create({
    connection: env.nativeConnection, taskQueue,
    workflowsPath: path.resolve(__dirname, '../src/workflows.ts'),
    activities: {
      fetchSupplierHotels: (req: SupplierRequest) => (req.supplier === 'A' ? a : b)(req, ++attempts[req.supplier]),
    },
  });
  const input: SearchInput = { searchId: `s${n}`, city: 'Paris', checkIn: '2026-01-10', checkOut: '2026-01-12', supplierTimeoutMs: 1000, ...opts };
  return worker.runUntil(async () => {
    const handle = await env.client.workflow.start(searchHotelsWorkflow, { taskQueue, workflowId: `wf-${n}`, args: [input] });
    if (cancelAfterMs !== undefined) { await new Promise((r) => setTimeout(r, cancelAfterMs)); await handle.cancel(); }
    return { result: await handle.result().catch((e) => e), attempts };
  });
}

describe('basic scenarios', () => {
  it('A cheaper', async () => { const { result } = await run(ok(100), ok(150)); expect(result.cheapest).toMatchObject({ supplier: 'A', price: 100 }); });
  it('B cheaper', async () => { const { result } = await run(ok(200), ok(120)); expect(result.cheapest).toMatchObject({ supplier: 'B', price: 120 }); });
  it('equal rates: deterministic tie-break picks supplier A', async () => {
    for (let i = 0; i < 3; i++) { const { result } = await run(ok(100), ok(100)); expect(result.cheapest.supplier).toBe('A'); }
  });
  it('cheapest across multiple hotels per supplier', async () => { const { result } = await run(ok(300, 90), ok(120, 110)); expect(result.cheapest).toMatchObject({ supplier: 'A', price: 90 }); });
  it('A fails -> uses B', async () => {
    const { result } = await run(fail, ok(150));
    expect(result.cheapest.supplier).toBe('B');
    expect(result.suppliers.find((s: any) => s.supplier === 'A')).toMatchObject({ status: 'failed', error: 'boom' });
  });
  it('B fails -> uses A', async () => { const { result } = await run(ok(150), fail); expect(result.cheapest.supplier).toBe('A'); });
  it('both fail -> ALL_SUPPLIERS_FAILED', async () => {
    const { result } = await run(fail, fail);
    expect(result).toBeInstanceOf(WorkflowFailedError);
    expect((result.cause as ApplicationFailure).type).toBe('ALL_SUPPLIERS_FAILED');
  });
  it('A empty -> uses B', async () => { const { result } = await run(empty, ok(150)); expect(result.cheapest.supplier).toBe('B'); });
  it('B empty -> uses A', async () => { const { result } = await run(ok(150), empty); expect(result.cheapest.supplier).toBe('A'); });
  it('both empty -> no result, not an error', async () => {
    const { result } = await run(empty, empty);
    expect(result.cheapest).toBeNull();
    expect(result.suppliers.map((s: any) => s.status)).toEqual(['empty', 'empty']);
  });
  it('one empty, one failed -> no result, not an error', async () => {
    const { result } = await run(empty, fail);
    expect(result.cheapest).toBeNull();
  });
});

describe('hotel list', () => {
  it('returns up to 4 distinct hotels, cheapest first, with both suppliers\' prices', async () => {
    const named = (price: number[]): Behaviour => async (r) => price.map((x, i) => ({ ...hotel(r.supplier, x, `${r.supplier}${i}`), name: `Hotel ${i}` }));
    const { result } = await run(named([500, 300, 900, 700, 100, 200]), named([450, 320, 950, 650, 120, 220]));
    expect(result.hotels).toHaveLength(4);
    expect(result.hotels.map((h: Hotel) => h.price)).toEqual([100, 200, 300, 450]);
    expect(result.hotels[0]).toMatchObject({ supplier: 'A', offers: [{ supplier: 'A', price: 100 }, { supplier: 'B', price: 120 }] });
    expect(result.hotels[0]).toEqual(expect.objectContaining(result.cheapest));
  });
});

describe('advanced scenarios', () => {
  it('supplier slower than the timeout is treated as failed; other supplier wins', async () => {
    const slow: Behaviour = async (r) => { await Context.current().sleep(5000); return [hotel(r.supplier, 10)]; };
    const { result } = await run(slow, ok(150));
    expect(result.cheapest).toMatchObject({ supplier: 'B', price: 150 });
    expect(result.suppliers.find((s: any) => s.supplier === 'A').status).toBe('failed');
  });
  it('default policy: supplier taking >5s is abandoned and the other result is used', async () => {
    const slow: Behaviour = async (r) => { await Context.current().sleep(7000); return [hotel(r.supplier, 10)]; };
    const { result } = await run(slow, ok(150), { supplierTimeoutMs: undefined });
    expect(result.cheapest).toMatchObject({ supplier: 'B', price: 150 });
    expect(result.suppliers.find((s: any) => s.supplier === 'A').status).toBe('failed');
  });
  it('A fails twice then succeeds within the retry policy', async () => {
    const flaky: Behaviour = async (r, attempt) => { if (attempt <= 2) throw new Error('503'); return [hotel('A', 80)]; };
    const { result, attempts } = await run(flaky, ok(150));
    expect(attempts.A).toBe(3);
    expect(result.cheapest).toMatchObject({ supplier: 'A', price: 80 });
  });
  it('gives up after 3 attempts', async () => {
    const { attempts, result } = await run(async () => { throw new Error('nope'); }, ok(150));
    expect(attempts.A).toBe(3);
    expect(result.cheapest.supplier).toBe('B');
  });
  it('user cancels mid-search -> workflow cancelled, activities stop', async () => {
    const hang: Behaviour = async () => { await Context.current().sleep(60_000); return []; };
    const { result } = await run(hang, hang, { supplierTimeoutMs: 120_000 }, 300);
    expect(result).toBeInstanceOf(WorkflowFailedError);
    expect(result.cause).toBeInstanceOf(CancelledFailure);
  });
});
