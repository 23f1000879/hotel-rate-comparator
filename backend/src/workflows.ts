import { proxyActivities, isCancellation, ApplicationFailure } from '@temporalio/workflow';
import type { Activities, Hotel, SearchInput, SearchResult, SupplierName, SupplierOutcome } from './types';

const SUPPLIERS: SupplierName[] = ['A', 'B'];

/** Lowest price first; ties broken deterministically: supplier A before B, then hotelId. */
const sortOffers = (hotels: Hotel[]) =>
  [...hotels].sort((x, y) => x.price - y.price || x.supplier.localeCompare(y.supplier) || x.hotelId.localeCompare(y.hotelId));

export function pickCheapest(hotels: Hotel[]): Hotel | null {
  if (hotels.length === 0) return null;
  return sortOffers(hotels)[0];
}

/** One entry per distinct hotel (best offer + every supplier's price), cheapest first, at most `limit`. */
export function topHotels(hotels: Hotel[], limit = 4): Hotel[] {
  const byName = new Map<string, Hotel>();
  for (const h of sortOffers(hotels)) {
    const key = h.name.trim().toLowerCase();
    const best = byName.get(key);
    if (!best) byName.set(key, { ...h, offers: [{ supplier: h.supplier, price: h.price }] });
    else if (!best.offers!.some((o) => o.supplier === h.supplier)) best.offers!.push({ supplier: h.supplier, price: h.price });
  }
  return [...byName.values()].slice(0, limit);
}

export async function searchHotelsWorkflow(input: SearchInput): Promise<SearchResult> {
  const perAttempt = input.supplierTimeoutMs ?? 5000;
  const { fetchSupplierHotels } = proxyActivities<Activities>({
    startToCloseTimeout: perAttempt, // a supplier slower than this is treated as failed
    scheduleToCloseTimeout: perAttempt, // overall cap incl. retries: a slow supplier is dropped at 5s, not retried
    heartbeatTimeout: '10s', // lets cancellation reach a running activity
    retry: { maximumAttempts: 3, initialInterval: '200ms', backoffCoefficient: 2 },
  });

  // Both suppliers run concurrently; a failure in one never fails the other.
  const outcomes = await Promise.all(
    SUPPLIERS.map(async (supplier): Promise<{ outcome: SupplierOutcome; hotels: Hotel[] }> => {
      try {
        const hotels = await fetchSupplierHotels({
          supplier,
          city: input.city,
          checkIn: input.checkIn,
          checkOut: input.checkOut,
          scenario: input.scenarios?.[supplier],
          searchId: input.searchId,
        });
        return {
          hotels,
          outcome: { supplier, status: hotels.length ? 'ok' : 'empty', hotelCount: hotels.length },
        };
      } catch (err) {
        if (isCancellation(err)) throw err; // user cancelled: abort the whole search
        const cause = (err as { cause?: { message?: string } }).cause;
        return {
          hotels: [],
          outcome: { supplier, status: 'failed', hotelCount: 0, error: cause?.message ?? (err as Error).message },
        };
      }
    }),
  );

  const suppliers = outcomes.map((o) => o.outcome);
  if (suppliers.every((s) => s.status === 'failed')) {
    throw ApplicationFailure.nonRetryable('All suppliers failed', 'ALL_SUPPLIERS_FAILED', suppliers);
  }
  const all = outcomes.flatMap((o) => o.hotels);
  return { cheapest: pickCheapest(all), hotels: topHotels(all), suppliers };
}
