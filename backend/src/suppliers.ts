import { Router } from 'express';

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); resolve(); });
  });

function hash(s: string) {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
}

const NAMES = ['Grand', 'Central', 'Riverside', 'Plaza'];
const flakyCalls = new Map<string, number>();

function nights(inD: string, outD: string) {
  const n = Math.round((Date.parse(outD) - Date.parse(inD)) / 86_400_000);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

function build(supplier: 'A' | 'B', q: Record<string, string>) {
  const city = q.city;
  const n = nights(q.checkIn, q.checkOut);
  const sc = q.scenario ?? 'ok';
  return NAMES.map((name, i) => {
    let nightly = 2500 + (hash(`${city}${name}${supplier}`) % 65) * 100; // INR per night
    if (sc === 'cheap') nightly = 1200 + i * 300;
    if (sc === 'expensive') nightly = 15000 + i * 500;
    if (sc === 'tie') nightly = 5000 + i * 500;
    return { id: `${supplier}-${i + 1}`, name: `${name} ${city} Hotel`, price: nightly * n };
  });
}

export const suppliersRouter = Router();

for (const supplier of ['A', 'B'] as const) {
  suppliersRouter.get(`/supplier${supplier}/hotels`, async (req, res) => {
    const q = req.query as Record<string, string>;
    if (!q.city || !q.checkIn || !q.checkOut) return res.status(400).json({ error: 'city, checkIn and checkOut are required' });
    const ac = new AbortController();
    res.on('close', () => ac.abort());
    const sc = q.scenario ?? 'ok';

    if (sc === 'slow') await sleep(7000, ac.signal); // > the 5s activity timeout
    if (sc === 'timeout') await sleep(60_000, ac.signal); // never answers in time
    if (ac.signal.aborted) return;
    if (sc === 'error') return res.status(500).json({ error: 'Internal supplier error' });
    if (sc === 'flaky') {
      const k = `${supplier}:${q.key ?? 'default'}`;
      const calls = (flakyCalls.get(k) ?? 0) + 1;
      flakyCalls.set(k, calls);
      if (calls <= 2) return res.status(503).json({ error: `Temporarily unavailable (call ${calls})` });
    }
    const hotels = sc === 'empty' ? [] : build(supplier, q);
    await sleep(150 + (hash(q.city + supplier) % 250), ac.signal); // realistic latency
    if (ac.signal.aborted) return;

    return res.json({ hotels: hotels.map((h) => ({ hotelId: h.id, name: h.name, price: h.price, currency: 'INR' })) });
  });
}
