export type SupplierName = 'A' | 'B';

/** Test hook: makes a mock supplier misbehave. */
export type Scenario = 'ok' | 'cheap' | 'expensive' | 'tie' | 'slow' | 'timeout' | 'empty' | 'error' | 'flaky';
export const SCENARIOS: Scenario[] = ['ok', 'cheap', 'expensive', 'tie', 'slow', 'timeout', 'empty', 'error', 'flaky'];

export interface SearchInput {
  searchId: string;
  city: string;
  checkIn: string; // YYYY-MM-DD
  checkOut: string;
  scenarios?: Partial<Record<SupplierName, Scenario>>;
  /** Per-attempt activity timeout (default 5000). Exposed so tests can run fast. */
  supplierTimeoutMs?: number;
}

export interface Hotel {
  hotelId: string;
  name: string;
  price: number;
  currency: string;
  supplier: SupplierName;
  /** Every supplier's price for this hotel, cheapest first (this hotel is the first one). */
  offers?: { supplier: SupplierName; price: number }[];
}

export interface SupplierOutcome {
  supplier: SupplierName;
  status: 'ok' | 'empty' | 'failed';
  hotelCount: number;
  error?: string;
}

export interface SearchResult {
  cheapest: Hotel | null;
  /** Up to 4 distinct hotels, best offer each, cheapest first. */
  hotels: Hotel[];
  suppliers: SupplierOutcome[];
}

export interface SupplierRequest {
  supplier: SupplierName;
  city: string;
  checkIn: string;
  checkOut: string;
  scenario?: Scenario;
  searchId: string;
  baseUrl?: string;
}

export interface Activities {
  fetchSupplierHotels(req: SupplierRequest): Promise<Hotel[]>;
}
