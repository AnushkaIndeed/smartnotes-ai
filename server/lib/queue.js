const { Queue } = require('bullmq');
const IORedis = require('ioredis');
const { withTimeout } = require('./async');

const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';
const QUEUE_NAME = 'document-processing';

// BullMQ workers require maxRetriesPerRequest: null on their Redis connection.
const createConnection = () => new IORedis(REDIS_URL, { maxRetriesPerRequest: null });

let queue = null;
function getQueue() {
  if (!queue) {
    queue = new Queue(QUEUE_NAME, {
      connection: createConnection(),
      defaultJobOptions: {
        attempts: 1, 
        removeOnComplete: { age: 3600, count: 200 },
        removeOnFail: { age: 7 * 24 * 3600 },
      },
    });
    queue.on('error', (err) => console.error('[queue] redis error:', err.message));
  }
  return queue;
}

// jobId = fileId, so the same file cannot be queued twice at once.
async function enqueueIngest(fileId) {
  const id = String(fileId);
  await withTimeout(
    getQueue().add('ingest', { fileId: id }, { jobId: id }),
    5000,
    'The processing queue is not available right now.'
  );
}

module.exports = { QUEUE_NAME, createConnection, enqueueIngest };