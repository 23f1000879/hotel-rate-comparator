import { useRef, useState, type FormEvent } from 'react';

type Supplier = 'A' | 'B';
interface Hotel { hotelId: string; name: string; price: number; currency: string; supplier: Supplier; offers?: { supplier: Supplier; price: number }[] }
interface Result { searchId: string; cheapest: Hotel | null; hotels: Hotel[]; suppliers: { supplier: Supplier; status: 'ok' | 'empty' | 'failed'; hotelCount: number }[] }
type State =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'done'; result: Result; nights: number; city: string; checkIn: string; checkOut: string }
  | { kind: 'error'; message: string }
  | { kind: 'cancelled' };

const POPULAR = ['Goa', 'Mumbai', 'Delhi', 'Jaipur', 'Bengaluru', 'Manali'];
const iso = (d: Date) => d.toISOString().slice(0, 10);
const plusDays = (n: number) => iso(new Date(Date.now() + n * 86_400_000));
const nightsBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const inr = (n: number, cur = 'INR') => new Intl.NumberFormat('en-IN', { style: 'currency', currency: cur, maximumFractionDigits: 0 }).format(n);
const fmtDate = (d: string) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', weekday: 'short' });

const Icon = {
  pin: <svg viewBox="0 0 24 24"><path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12Z"/><circle cx="12" cy="10" r="2.5"/></svg>,
  cal: <svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>,
  bolt: <svg viewBox="0 0 24 24"><path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z"/></svg>,
  shield: <svg viewBox="0 0 24 24"><path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6l-8-3Z"/><path d="m9 12 2 2 4-4"/></svg>,
  tag: <svg viewBox="0 0 24 24"><path d="M3 12V4h8l10 10-8 8L3 12Z"/><circle cx="8" cy="9" r="1.5"/></svg>,
};

export function App() {
  const [city, setCity] = useState('Goa');
  const [checkIn, setCheckIn] = useState(plusDays(7));
  const [checkOut, setCheckOut] = useState(plusDays(10));
  const [state, setState] = useState<State>({ kind: 'idle' });
  const searchId = useRef('');
  const results = useRef<HTMLElement>(null);

  const nights = nightsBetween(checkIn, checkOut);
  const invalid = !city.trim() ? 'Please enter a city.' : !(nights > 0) ? 'Check-out must be after check-in.' : '';
  const loading = state.kind === 'loading';

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (invalid || loading) return;
    searchId.current = crypto.randomUUID();
    const snapshot = { nights, city: city.trim(), checkIn, checkOut };
    setState({ kind: 'loading' });
    setTimeout(() => results.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
    try {
      const res = await fetch('/api/search-hotels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ searchId: searchId.current, city: snapshot.city, checkIn, checkOut }),
      });
      const body = await res.json().catch(() => ({}));
      if (body.cancelled) return setState({ kind: 'cancelled' });
      if (!res.ok) return setState({ kind: 'error', message: body.error ?? `Request failed (${res.status})` });
      setState({ kind: 'done', result: body, ...snapshot });
    } catch {
      setState({ kind: 'error', message: 'Could not reach the server. Please try again.' });
    }
  }

  async function cancel() {
    setState({ kind: 'cancelled' });
    await fetch(`/api/search-hotels/${searchId.current}/cancel`, { method: 'POST' }).catch(() => {});
  }

  return (
    <>
      <nav className="nav"><div className="wrap">
        <div className="logo"><span className="logo-mark">R</span>RateHawk</div>
      </div></nav>

      <section className="hero"><div className="wrap">
        <p className="eyebrow">Compare. Save. Book smarter.</p>
        <h1>Find the <em>lowest hotel rate</em><br />across suppliers, instantly.</h1>
        <p className="sub">We fetch rates from Supplier A and Supplier B at the same time and show you the cheaper price for every hotel.</p>

        <form className="search" onSubmit={submit}>
          <label className="field grow">
            <span>{Icon.pin} City / Destination</span>
            <input value={city} onChange={(e) => setCity(e.target.value)} disabled={loading} placeholder="Where are you going?" aria-label="City" />
          </label>
          <label className="field">
            <span>{Icon.cal} Check-in</span>
            <input type="date" value={checkIn} min={iso(new Date())} onChange={(e) => setCheckIn(e.target.value)} disabled={loading} />
            <small>{fmtDate(checkIn)}</small>
          </label>
          <label className="field">
            <span>{Icon.cal} Check-out</span>
            <input type="date" value={checkOut} min={checkIn} onChange={(e) => setCheckOut(e.target.value)} disabled={loading} />
            <small>{nights > 0 ? `${nights} night${nights > 1 ? 's' : ''}` : fmtDate(checkOut)}</small>
          </label>
          <button type="submit" className="go" disabled={loading || !!invalid}>{loading ? 'Searching…' : 'SEARCH'}</button>
        </form>
        {invalid && <p className="hint" role="alert">{invalid}</p>}

        <div className="chips">
          <span>Popular:</span>
          {POPULAR.map((c) => <button key={c} type="button" className={c === city ? 'on' : ''} disabled={loading} onClick={() => setCity(c)}>{c}</button>)}
        </div>
      </div></section>

      <section className="wrap results" ref={results} aria-live="polite">
        {state.kind === 'idle' && <Perks />}
        {loading && <Loading onCancel={cancel} />}
        {state.kind === 'cancelled' && <div className="panel note">Search cancelled. Adjust your dates and search again.</div>}
        {state.kind === 'error' && <div className="panel err" role="alert"><strong>We couldn’t complete your search</strong><p>{state.message}</p><button className="ghost" onClick={() => submit()}>Try again</button></div>}
        {state.kind === 'done' && <Results r={state.result} nights={state.nights} city={state.city} checkIn={state.checkIn} checkOut={state.checkOut} />}
      </section>

      <footer><div className="wrap">All prices in Indian Rupees (₹) for the total stay</div></footer>
    </>
  );
}

function Perks() {
  const items = [
    [Icon.tag, 'Best price, always', 'Every search compares all suppliers and picks the lowest rate.'],
    [Icon.bolt, 'Fast results', 'Suppliers are checked at the same time, so you never wait on a slow one.'],
    [Icon.shield, 'Reliable searches', 'Automatic retries keep your search working even when a supplier hiccups.'],
  ] as const;
  return <div className="perks">{items.map(([i, t, d]) => <div key={t} className="perk"><div className="ico">{i}</div><h3>{t}</h3><p>{d}</p></div>)}</div>;
}

function Loading({ onCancel }: { onCancel: () => void }) {
  return (
    <div className="panel loading">
      <div className="load-head"><span className="spinner" /><div><strong>Comparing live rates…</strong><p>Checking all suppliers for the best price</p></div>
        <button className="ghost" onClick={onCancel}>Cancel</button></div>
      {[0, 1, 2].map((k) => <div key={k} className="skel"><div className="img" /><div className="lines"><i /><i /><i /></div></div>)}
    </div>
  );
}

function Results({ r, nights, city, checkIn, checkOut }: { r: Result; nights: number; city: string; checkIn: string; checkOut: string }) {
  return (
    <>
      <h2 className="res-title">{r.hotels.length ? `${r.hotels.length} hotels in ${city}` : `Hotels in ${city}`}
        <small>{fmtDate(checkIn)} → {fmtDate(checkOut)} · {nights} night{nights > 1 ? 's' : ''} · lowest prices first</small></h2>
      <div className="supbar">
        {r.suppliers.map((s) => (
          <span key={s.supplier} className={`sp ${s.status}`}>
            Supplier {s.supplier}: {s.status === 'ok' ? `${s.hotelCount} rates` : s.status === 'empty' ? 'no availability' : 'unavailable'}
          </span>
        ))}
      </div>
      {r.hotels.length
        ? r.hotels.map((h, i) => <HotelCard key={h.hotelId} h={h} i={i} nights={nights} city={city} />)
        : <div className="panel note">No hotels found for these dates. Try different dates or another city.</div>}
      {r.suppliers.some((s) => s.status === 'failed') && (
        <p className="foot-note">Some of our partners didn’t respond, so these results may not include every available rate.</p>
      )}
    </>
  );
}

function HotelCard({ h, i, nights, city }: { h: Hotel; i: number; nights: number; city: string }) {
  const best = i === 0;
  const offers = h.offers ?? [{ supplier: h.supplier, price: h.price }];
  const other = offers.find((o) => o.supplier !== h.supplier);
  const saving = other && other.price > h.price ? other.price - h.price : 0;
  return (
    <article className={`deal ${best ? 'best' : ''}`}>
      <div className={`photo p${i % 4}`}>{best && <span className="ribbon">LOWEST PRICE</span>}<b>{h.name.split(' ')[0]}</b></div>
      <div className="info">
        <h3>{h.name}</h3>
        <p className="loc">{Icon.pin} {city}</p>
        <ul className="tags"><li>Free cancellation</li><li>Breakfast available</li></ul>
        <div className="cmp" aria-label="Supplier rates">
          {(['A', 'B'] as const).map((s) => {
            const o = offers.find((x) => x.supplier === s);
            const win = s === h.supplier;
            return (
              <div key={s} className={`rate ${win ? 'win' : ''} ${o ? '' : 'na'}`}>
                <span>Supplier {s}</span>
                <b>{o ? inr(o.price, h.currency) : 'Not available'}</b>
                {win && <em>Best rate</em>}
              </div>
            );
          })}
        </div>
      </div>
      <div className="buy">
        {saving > 0 && <span className="save">Save {inr(saving, h.currency)}</span>}
        <span className="per">{inr(Math.round(h.price / nights), h.currency)} <small>/ night</small></span>
        <span className="total">{inr(h.price, h.currency)}</span>
        <span className="tax">total for {nights} night{nights > 1 ? 's' : ''} · via Supplier {h.supplier}</span>
        <button className="go" type="button">VIEW DEAL</button>
      </div>
    </article>
  );
}
