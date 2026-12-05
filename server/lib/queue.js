const { Queue } = require('bullmq');
const IORedis = require('ioredis');
const { withTimeout } = require('./async');

const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';
const QUEUE_NAME = 'document-processing';
const UNAVAILABLE = 'The processing queue is not available right now.';

// BullMQ workers require maxRetriesPerRequest: null on their Redis connection.
const createConnection = () => new IORedis(REDIS_URL, { maxRetriesPerRequest: null });

let queue = null;
function getQueue() {
  if (!queue) {
    queue = new Queue(QUEUE_NAME, {
      connection: createConnection(),
      defaultJobOptions: {
        attempts: Number(process.env.JOB_ATTEMPTS || 3),
        backoff: { type: 'exponential', delay: Number(process.env.JOB_BACKOFF_MS || 5000) },
        removeOnComplete: { age: 3600, count: 200 },
        removeOnFail: { age: 7 * 24 * 3600 },
      },
    });
    queue.on('error', (err) => console.error('[queue] redis error:', err.message));
  }
  return queue;
}

async function closeQueue() {
  if (!queue) return;
  const current = queue;
  queue = null;
  await current.close();
}

// jobId = fileId, so the same file cannot be queued twice at once.
async function enqueueIngest(fileId) {
  const id = String(fileId);
  await withTimeout(getQueue().add('ingest', { fileId: id }, { jobId: id }), 5000, UNAVAILABLE);
}

// User-initiated retry. The old failed job still sits in Redis under the same id, and BullMQ ignores a
// new job whose id already exists, so remove it first. Never touch a job that is still alive.
async function requeueIngest(fileId) {
  const id = String(fileId);
  const existing = await withTimeout(getQueue().getJob(id), 5000, UNAVAILABLE);
  if (existing) {
    const state = await withTimeout(existing.getState(), 5000, UNAVAILABLE);
    if (state !== 'failed' && state !== 'completed') {
      const err = new Error('This document is already being processed.');
      err.status = 409;
      throw err;
    }
    await withTimeout(existing.remove(), 5000, UNAVAILABLE);
  }
  await enqueueIngest(id);
}
// Best effort: drop a document's job when the document is deleted. A job that is running right now is
// locked and cannot be removed. The worker notices the deletion itself.
async function removeIngestJob(fileId) {
  try {
    const job = await withTimeout(getQueue().getJob(String(fileId)), 3000, UNAVAILABLE);
    if (job) await withTimeout(job.remove(), 3000, UNAVAILABLE);
  } catch (err) {
    console.warn(`[queue] could not remove job ${fileId}: ${err.message}`);
  }
}
module.exports = { QUEUE_NAME, createConnection, getQueue, closeQueue, enqueueIngest, requeueIngest, removeIngestJob };
