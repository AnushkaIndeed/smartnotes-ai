const { UnrecoverableError } = require('bullmq');

// BullMQ fails a job that stalls more than once (the default allows one stall) with this message,
// whatever the attempts setting says, so treat it as final.
const STALLED = /stalled more than allowable limit/i;

// 'failed' fires after EVERY failed attempt. A document is only marked failed when no retry is coming.
function isFinalFailure(job, err) {
  if (err instanceof UnrecoverableError) return true;
  if (STALLED.test(err?.message || '')) return true;
  const attempts = job.opts?.attempts ?? 1;
  return job.attemptsMade >= attempts;
}

function retryNote(job, err) {
  const attempts = job.opts?.attempts ?? 1;
  const reason = String(err?.message || 'Unknown error').slice(0, 200);
  return `Attempt ${job.attemptsMade} of ${attempts} failed: ${reason}. Retrying...`;
}

module.exports = { isFinalFailure, retryNote };