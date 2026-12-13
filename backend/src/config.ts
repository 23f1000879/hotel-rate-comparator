import 'dotenv/config';
import path from 'node:path';
import dotenv from 'dotenv';
import { Connection, Client } from '@temporalio/client';
import { NativeConnection } from '@temporalio/worker';

// Also load the repo-root .env when started from /backend
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

export const config = {
  apiKey: process.env.TEMPORAL_API_KEY || '',
  address: process.env.TEMPORAL_ADDRESS || '',
  namespace: process.env.TEMPORAL_NAMESPACE || 'default',
  taskQueue: process.env.TEMPORAL_TASK_QUEUE || 'hotel-search',
  port: Number(process.env.PORT || 3001),
  supplierBaseUrl: process.env.SUPPLIER_BASE_URL || `http://localhost:${process.env.PORT || 3001}`,
};

const cloud = Boolean(config.apiKey);
const address = config.address || (cloud ? '' : 'localhost:7233');

function assertConfig() {
  if (cloud && !config.address) throw new Error('TEMPORAL_ADDRESS is required when TEMPORAL_API_KEY is set (e.g. us-east-1.aws.api.temporal.io:7233)');
  if (cloud && config.namespace === 'default') throw new Error('TEMPORAL_NAMESPACE is required for Temporal Cloud (<name>.<account_id>)');
}

export async function connectClient(): Promise<Client> {
  assertConfig();
  const connection = await Connection.connect({
    address,
    tls: cloud ? true : undefined,
    apiKey: cloud ? config.apiKey : undefined,
    metadata: cloud ? { 'temporal-namespace': config.namespace } : undefined,
  });
  return new Client({ connection, namespace: config.namespace });
}

export async function connectWorker(): Promise<NativeConnection> {
  assertConfig();
  return NativeConnection.connect({
    address,
    tls: cloud ? true : undefined,
    apiKey: cloud ? config.apiKey : undefined,
    metadata: cloud ? { 'temporal-namespace': config.namespace } : undefined,
  });
}
