import { Context } from '@temporalio/activity';
import type { Hotel, SupplierRequest } from './types';

/** Validates a supplier response ({ hotels: [{ hotelId, name, price, currency? }] }) into Hotel[]. */
export function normalise(supplier: 'A' | 'B', body: any): Hotel[] {
  if (!Array.isArray(body?.hotels)) throw new Error(`Supplier ${supplier} returned a malformed response`);
  return body.hotels.map((h: any) => {
    const hotel: Hotel = { hotelId: String(h.hotelId), name: String(h.name), price: Number(h.price), currency: h.currency ?? 'INR', supplier };
    if (!Number.isFinite(hotel.price) || hotel.price < 0) throw new Error(`Supplier ${supplier} returned an invalid price`);
    return hotel;
  });
}

export async function fetchSupplierHotels(req: SupplierRequest): Promise<Hotel[]> {
  const ctx = Context.current();
  // Heartbeats are how Temporal delivers cancellation to a running activity.
  const beat = setInterval(() => ctx.heartbeat(), 1000);
  try {
    const base = req.baseUrl ?? process.env.SUPPLIER_BASE_URL ?? 'http://localhost:3001';
    const qs = new URLSearchParams({ city: req.city, checkIn: req.checkIn, checkOut: req.checkOut, key: req.searchId });
    if (req.scenario) qs.set('scenario', req.scenario);
    const res = await fetch(`${base}/supplier${req.supplier}/hotels?${qs}`, { signal: ctx.cancellationSignal });
    if (!res.ok) throw new Error(`Supplier ${req.supplier} responded with HTTP ${res.status}`);
    return normalise(req.supplier, await res.json());
  } finally {
    clearInterval(beat);
  }
}
