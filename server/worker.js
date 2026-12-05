require('dotenv').config();
const mongoose = require('mongoose');
const { startWorker } = require('./lib/worker');
const { closeQueue } = require('./lib/queue');

async function main() {
  await mongoose.connect(process.env.MONGO_URI);
  const worker = startWorker();
  console.log('[worker] ready, waiting for jobs');

  let closing = false;
  const shutdown = async (signal) => {
    if (closing) {
      console.log('[worker] forcing exit');
      process.exit(1);
    }
    closing = true;
    console.log(`[worker] ${signal}: finishing the current job (press Ctrl+C again to force)...`);
    await worker.close();
    await closeQueue();
    await mongoose.disconnect();
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[worker] failed to start:', err.message);
  process.exit(1);
});
