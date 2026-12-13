import express from 'express';
import cors from 'cors';
import { randomUUID } from 'node:crypto';
import { WorkflowFailedError, WorkflowNotFoundError, type Client } from '@temporalio/client';
import { CancelledFailure, ApplicationFailure } from '@temporalio/common';
import { config, connectClient } from './config';
import { suppliersRouter } from './suppliers';
import { searchHotelsWorkflow } from './workflows';
import { SCENARIOS, type Scenario, type SearchInput } from './types';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function validate(body: any): { ok: true; input: Omit<SearchInput, 'searchId'> } | { ok: false; error: string } {
  const city = typeof body?.city === 'string' ? body.city.trim() : '';
  if (!city || city.length > 80) return { ok: false, error: 'City is required (max 80 characters).' };
  if (!DATE.test(body?.checkIn ?? '') || !DATE.test(body?.checkOut ?? '') || isNaN(Date.parse(body.checkIn)) || isNaN(Date.parse(body.checkOut)))
    return { ok: false, error: 'Check-in and check-out must be valid dates (YYYY-MM-DD).' };
  if (Date.parse(body.checkOut) <= Date.parse(body.checkIn)) return { ok: false, error: 'Check-out must be after check-in.' };
  const scenarios: SearchInput['scenarios'] = {};
  for (const s of ['A', 'B'] as const) {
    const v = body?.scenarios?.[s];
    if (v && v !== 'ok') {
      if (!SCENARIOS.includes(v as Scenario)) return { ok: false, error: `Unknown scenario "${v}".` };
      scenarios[s] = v as Scenario;
    }
  }
  return { ok: true, input: { city, checkIn: body.checkIn, checkOut: body.checkOut, scenarios } };
}

export function createApp(getClient: () => Promise<Client>) {
  const app = express();
  app.use(cors());
  app.use(express.json());
  app.use(suppliersRouter); // mock supplier APIs

  app.get('/api/health', (_req, res) => res.json({ ok: true }));

  app.post('/api/search-hotels', async (req, res) => {
    const v = validate(req.body);
    if (!v.ok) return res.status(400).json({ error: v.error });
    const searchId = typeof req.body.searchId === 'string' && /^[\w-]{6,64}$/.test(req.body.searchId) ? req.body.searchId : randomUUID();
    try {
      const client = await getClient();
      const handle = await client.workflow.start(searchHotelsWorkflow, {
        taskQueue: config.taskQueue,
        workflowId: `hotel-search-${searchId}`,
        args: [{ ...v.input, searchId }],
        workflowExecutionTimeout: '30s',
      });
      const result = await handle.result();
      return res.json({ searchId, ...result, ...(result.cheapest ? {} : { message: 'No hotels found' }) });
    } catch (err) {
      if (err instanceof WorkflowFailedError) {
        if (err.cause instanceof CancelledFailure) return res.status(499).json({ error: 'Search cancelled.', cancelled: true });
        if (err.cause instanceof ApplicationFailure && err.cause.type === 'ALL_SUPPLIERS_FAILED')
          return res.status(502).json({ error: 'All hotel suppliers failed. Please try again shortly.', suppliers: err.cause.details?.[0] });
      }
      console.error(err);
      return res.status(500).json({ error: 'Search failed unexpectedly.' });
    }
  });

  app.post('/api/search-hotels/:id/cancel', async (req, res) => {
    try {
      const client = await getClient();
      await client.workflow.getHandle(`hotel-search-${req.params.id}`).cancel();
      res.json({ cancelled: true });
    } catch (err) {
      if (err instanceof WorkflowNotFoundError) return res.status(404).json({ error: 'No such search.' });
      res.status(500).json({ error: 'Could not cancel.' });
    }
  });
  return app;
}

if (require.main === module) {
  let client: Promise<Client> | undefined;
  const getClient = () => (client ??= connectClient());
  createApp(getClient).listen(config.port, () => console.log(`API + mock suppliers on http://localhost:${config.port}`));
}
