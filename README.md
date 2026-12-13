# Hotel Rate Comparator (Temporal)

A full-stack hotel search app. You enter a city and dates; a **Temporal workflow** asks two suppliers (A and B) for their rates **in parallel**, copes with slow or failing suppliers, and returns the **cheapest** rates.

- **Frontend:** React + TypeScript (Vite)
- **Backend:** Node.js + TypeScript, Express, Temporal TypeScript SDK
- **Tests:** Vitest (workflow tests with Temporal's test server, plus end-to-end API tests)

```
Browser ──► Express API ──starts──► Temporal workflow ──► activity ──► Supplier A  (/supplierA/hotels)
 (React)    /api/search-hotels                        └──► activity ──► Supplier B  (/supplierB/hotels)
                                       ▲
                          Temporal worker (separate process) runs the workflow and activities
```

---

## Quick start

### 1. Prerequisites
| Tool | Version | Check |
|---|---|---|
| Node.js | 20 or newer | `node -v` |
| Temporal CLI | any recent | `temporal --version` |

Install the Temporal CLI if you don't have it: Windows `winget install Temporal.TemporalCLI` · macOS `brew install temporal` · other: https://docs.temporal.io/cli (restart your terminal afterwards).

### 2. Get the code and install dependencies
```
git clone https://github.com/23f1000879/hotel-rate-comparator.git
cd hotel-rate-comparator
npm install
```

### 3. Start everything (two terminals)

**Terminal 1** – local Temporal server:
```
npm run dev:temporal
```

**Terminal 2** – worker + API + frontend together:
```
npm run dev
```

### 4. Open the app
http://localhost:5173 → pick a city and dates → **Search**.

(The Temporal Web UI, where you can watch each search run as a workflow, is at http://localhost:8233.)

> No `.env` file is needed for local use. It's only for Temporal Cloud (see [Configuration](#configuration)).

---

## All scripts

Run from the repository root.

| Script | What it does |
|---|---|
| `npm run dev:temporal` | Starts a local Temporal server (UI on :8233) |
| `npm run dev:worker` | Starts the Temporal **worker** |
| `npm run dev:server` | Starts the **backend** API + mock suppliers on :3001 |
| `npm run dev:frontend` | Starts the **frontend** on :5173 |
| `npm run dev` | Runs worker + backend + frontend together |
| `npm test` | Runs all tests |
| `npm run typecheck` | Type-checks the backend |
| `npm run build` | Builds the frontend and type-checks the backend |

---

## How it works

1. The form calls `POST /api/search-hotels`.
2. The API starts the `searchHotelsWorkflow` on Temporal and waits for its result.
3. The workflow runs two activities **at the same time**, one per supplier.
4. Each activity has a **5 second timeout per attempt** and **up to 3 attempts** (200 ms, then 400 ms backoff), with a total cap of **5 s** per supplier. A supplier that is still silent at 5 s is cancelled and the search carries on with the other one; quick errors (HTTP 500/503) are retried within that window.
5. A failed supplier never breaks the search while the other still answers. Only if **both** fail does the search fail.
6. Results are merged into up to **4 distinct hotels**, cheapest first. Each hotel shows both suppliers' prices.

**Rules**
- **Tie-break:** same price → Supplier A wins (then lowest hotel ID). The result is always the same for the same input.
- **Both suppliers empty:** `200` with `message: "No hotels found"`.
- **Both suppliers failed:** `502` with a clear error message.
- **Cancel:** the Cancel button cancels the workflow; running supplier calls are aborted.

### API
| Endpoint | Notes |
|---|---|
| `POST /api/search-hotels` | Body `{ city, checkIn, checkOut, searchId? }` (dates `YYYY-MM-DD`). Returns `200 { searchId, cheapest, hotels[], suppliers[], message? }`, `400` invalid input, `499` cancelled, `502` all suppliers failed |
| `POST /api/search-hotels/:searchId/cancel` | Cancels a running search (`200`, or `404` if unknown) |
| `GET /supplierA/hotels`, `GET /supplierB/hotels` | Mock suppliers. Query: `city, checkIn, checkOut`. Return `{ hotels: [{ hotelId, name, price, currency }] }` |

### Mock supplier behaviour
Mocks live inside the API process and return deterministic prices in INR (₹). To trigger a behaviour, pass `scenarios` to the search API (this is how the tests do it):

```
curl -X POST localhost:3001/api/search-hotels -H "content-type: application/json" \
  -d '{"city":"Goa","checkIn":"2026-12-20","checkOut":"2026-12-23","scenarios":{"A":"slow","B":"flaky"}}'
```

| Scenario | Supplier does |
|---|---|
| `ok` (default) | Normal answer after a short delay |
| `cheap` / `expensive` / `tie` | Very low / very high / identical prices |
| `slow` | Answers after 7 s (longer than the 5 s timeout) |
| `timeout` | Effectively never answers |
| `empty` | Returns no hotels |
| `error` | Returns HTTP 500 |
| `flaky` | Fails twice (HTTP 503), then succeeds |

---

## Tests

```
npm test
```
38 tests, no external services needed. They use Temporal's in-process test server, which is downloaded automatically the first time (needs internet once).

| Area | File | Covers |
|---|---|---|
| Workflow | `backend/test/workflow.test.ts` | A cheaper · B cheaper · same rate (A wins) · A fails · B fails · both fail · one empty · both empty · supplier slower than 5 s · A fails twice then succeeds (retries) · gives up after 3 attempts · user cancels mid-search · top-4 hotel list |
| API end to end | `backend/test/api.test.ts` | The same scenarios through `POST /api/search-hotels` against the real mock suppliers, including 400, 502, "No hotels found" and cancel |
| Units | `backend/test/suppliers.test.ts` | Mock supplier responses, input validation |

---

## Project layout
```
backend/src/workflows.ts    the Temporal workflow (parallel calls, cheapest pick)
backend/src/activities.ts   supplier HTTP calls, timeouts, response validation
backend/src/suppliers.ts    mock Supplier A / B endpoints
backend/src/server.ts       Express API
backend/src/worker.ts       Temporal worker
backend/test/               tests
frontend/src/App.tsx        React UI
```

## Configuration
Copy `.env.example` to `.env` only if you need to change something. Defaults work for local development.

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3001` | API port |
| `TEMPORAL_TASK_QUEUE` | `hotel-search` | Task queue name |
| `TEMPORAL_API_KEY` | empty | Set to use **Temporal Cloud** instead of a local server |
| `TEMPORAL_ADDRESS` | | Cloud endpoint, e.g. `us-east-1.aws.api.temporal.io:7233` (needed with an API key) |
| `TEMPORAL_NAMESPACE` | `default` | Cloud namespace `<name>.<account_id>` (needed with an API key) |

`.env` is git-ignored. Never commit API keys.

## Troubleshooting
- **Search spins forever / "Could not reach the server"** – the worker or Temporal server isn't running. Start `npm run dev:temporal` first, then `npm run dev`.
- **`temporal` not found** – install the CLI and open a new terminal.
- **Port already in use** – stop the old process, or change `PORT`.
- **Windows: `npm install` fails in a very deep folder** – clone the project to a short path such as `C:\projects`.

## Assumptions and known limitations
- Supplier APIs are mocks inside the same server (the brief asks for endpoints, not a separate service). Prices are in INR and depend only on city, hotel and number of nights.
- The API keeps the HTTP request open until the workflow finishes (searches take seconds). A production version would return an ID and poll or stream.
- Hotels from the two suppliers are matched by name.
- No authentication, rate limiting, or stored search history. Cancelling relies on a search ID generated by the browser.
- Hotel images are placeholders, and the "View deal" button is not wired to a booking flow.
- No Playwright/browser tests; behaviour is covered by workflow and API tests.
