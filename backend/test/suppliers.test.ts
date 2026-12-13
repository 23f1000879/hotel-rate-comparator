import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp, validate } from '../src/server';
import { normalise } from '../src/activities';

let server: Server; let base: string;
beforeAll(async () => {
  server = createApp(async () => { throw new Error('no temporal in this test'); }).listen(0);
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); });
const q = 'city=Rome&checkIn=2026-02-01&checkOut=2026-02-03';

describe('mock suppliers', () => {
  it('A and B both return hotelId, name, price', async () => {
    const a = await (await fetch(`${base}/supplierA/hotels?${q}`)).json();
    const b = await (await fetch(`${base}/supplierB/hotels?${q}`)).json();
    expect(normalise('A', a)[0]).toMatchObject({ supplier: 'A', currency: 'INR' });
    expect(normalise('B', b)[0]).toMatchObject({ supplier: 'B', currency: 'INR' });
    expect(a.hotels[0]).toEqual({ hotelId: expect.any(String), name: expect.any(String), price: expect.any(Number), currency: 'INR' });
  });
  it('error scenario -> 500', async () => { expect((await fetch(`${base}/supplierA/hotels?${q}&scenario=error`)).status).toBe(500); });
  it('empty scenario -> []', async () => { expect((await (await fetch(`${base}/supplierB/hotels?${q}&scenario=empty`)).json()).hotels).toEqual([]); });
  it('flaky scenario fails twice then succeeds', async () => {
    const s = [1, 2, 3].map(() => fetch(`${base}/supplierA/hotels?${q}&scenario=flaky&key=t1`).then((r) => r.status));
    expect(await Promise.all(s)).toEqual([503, 503, 200]);
  });
  it('rejects missing params', async () => { expect((await fetch(`${base}/supplierA/hotels`)).status).toBe(400); });
});

describe('request validation', () => {
  it('accepts a valid search', () => { expect(validate({ city: 'Rome', checkIn: '2026-02-01', checkOut: '2026-02-03' }).ok).toBe(true); });
  it.each([
    [{ city: '', checkIn: '2026-02-01', checkOut: '2026-02-03' }],
    [{ city: 'Rome', checkIn: 'x', checkOut: '2026-02-03' }],
    [{ city: 'Rome', checkIn: '2026-02-03', checkOut: '2026-02-03' }],
    [{ city: 'Rome', checkIn: '2026-02-01', checkOut: '2026-02-03', scenarios: { A: 'nope' } }],
  ])('rejects %j', (body) => { expect(validate(body).ok).toBe(false); });
});
