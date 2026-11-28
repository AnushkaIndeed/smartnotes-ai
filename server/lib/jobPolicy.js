const { UnrecoverableError } = require('bullmq');

// 'failed' fires after EVERY failed attempt. A document should only be marked failed when no retry is coming.
function isFinalFailure(job, err) {
  if (err instanceof UnrecoverableError) return true;
  const attempts = job.opts?.attempts ?? 1;
  return job.attemptsMade >= attempts;
}

module.exports = { isFinalFailure };