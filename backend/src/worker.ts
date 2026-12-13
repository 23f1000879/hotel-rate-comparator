import path from 'node:path';
import { Worker } from '@temporalio/worker';
import * as activities from './activities';
import { config, connectWorker } from './config';

async function main() {
  const worker = await Worker.create({
    connection: await connectWorker(),
    namespace: config.namespace,
    taskQueue: config.taskQueue,
    workflowsPath: path.resolve(__dirname, 'workflows.ts'),
    activities,
  });
  console.log(`Worker polling "${config.taskQueue}" in namespace "${config.namespace}"`);
  await worker.run();
}
main().catch((e) => { console.error(e); process.exit(1); });
