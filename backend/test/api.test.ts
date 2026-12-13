import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import * as activities from '../src/activities';
import { createApp } from '../src/server';
import { config } from '../src/config';

// End to end: HTTP API -> Temporal workflow -> activities -> mock supplier endpoints.
let env: TestWorkflowEnvironment; let server: Server; let base: string; let worker: Worker; let running: Promise<void>;
beforeAll(async () => {
  env = await TestWorkflowEnvironment.createTimeSkipping();
  server = createApp(async () => env.client).listen(0);
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
  process.env.SUPPLIER_BASE_URL = base;
  worker = await Worker.create({ connection: env.nativeConnection, taskQueue: config.taskQueue, workflowsPath: path.resolve(__dirname, '../src/workflows.ts'), activities });
  running = worker.run();
});
afterAll(async () => { worker?.shutdown(); await running; server?.close(); await env?.teardown(); });

const search = (extra: object = {}) =>
  fetch(`${base}/api/search-hotels`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ city: 'Goa', checkIn: '2026-12-20', checkOut: '2026-12-22', ...extra }) });

describe('POST /api/search-hotels', () => {
  it('returns the cheapest hotel and up to 4 hotels', async () => {
    const res = await search(); const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.cheapest).toMatchObject({ name: expect.any(String), price: expect.any(Number), supplier: expect.stringMatching(/^[AB]$/) });
    expect(body.hotels.length).toBeLessThanOrEqual(4);
    expect(body.hotels[0].price).toBe(body.cheapest.price);
  });
  it('supplier A cheaper', async () => { expect((await (await search({ scenarios: { A: 'cheap', B: 'expensive' } })).json()).cheapest.supplier).toBe('A'); });
  it('supplier B cheaper', async () => { expect((await (await search({ scenarios: { A: 'expensive', B: 'cheap' } })).json()).cheapest.supplier).toBe('B'); });
  it('same rate -> supplier A', async () => { expect((await (await search({ scenarios: { A: 'tie', B: 'tie' } })).json()).cheapest.supplier).toBe('A'); });
  it('A errors (HTTP 500) -> B result', async () => { expect((await (await search({ scenarios: { A: 'error' } })).json()).cheapest.supplier).toBe('B'); });
  it('both error -> 502 with a clear message', async () => {
    const res = await search({ scenarios: { A: 'error', B: 'error' } });
    expect(res.status).toBe(502); expect((await res.json()).error).toMatch(/suppliers failed/i);
  });
  it('one empty -> uses the other', async () => { expect((await (await search({ scenarios: { A: 'empty' } })).json()).cheapest.supplier).toBe('B'); });
  it('both empty -> "No hotels found"', async () => {
    const res = await search({ scenarios: { A: 'empty', B: 'empty' } }); const body = await res.json();
    expect(res.status).toBe(200); expect(body.message).toBe('No hotels found'); expect(body.hotels).toEqual([]);
  });
  it('A fails twice (HTTP 503) then succeeds via retries', async () => {
    const body = await (await search({ scenarios: { A: 'flaky', B: 'expensive' } })).json();
    expect(body.suppliers.find((s: any) => s.supplier === 'A').status).toBe('ok');
    expect(body.cheapest.supplier).toBe('A');
  });
  it('rejects invalid input with 400', async () => { expect((await search({ city: '' })).status).toBe(400); });
  it('user cancels mid-search -> 499 and the workflow stops', async () => {
    const searchId = 'cancel-e2e-1';
    const pending = search({ searchId, scenarios: { A: 'timeout', B: 'timeout' } });
    await new Promise((r) => setTimeout(r, 800));
    expect((await fetch(`${base}/api/search-hotels/${searchId}/cancel`, { method: 'POST' })).status).toBe(200);
    const res = await pending;
    expect(res.status).toBe(499); expect((await res.json()).cancelled).toBe(true);
  });
});
