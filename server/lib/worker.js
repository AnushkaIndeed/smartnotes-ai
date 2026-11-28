const { Worker, UnrecoverableError } = require('bullmq');
const File = require('../models/File');
const { ingestDocument, ProcessorError } = require('./processor');
const { QUEUE_NAME, createConnection } = require('./queue');
const { isFinalFailure } = require('./jobPolicy');

async function processJob(job) {
  const { fileId } = job.data;

  const file = await File.findById(fileId).select('userId storageKey');
  if (!file) return { skipped: 'file was deleted before processing' };
  if (!file.storageKey) throw new UnrecoverableError('Stored PDF is missing');

  await File.updateOne({ _id: fileId }, { $set: { status: 'processing', errorMessage: null } });

  let result;
  try {
    result = await ingestDocument({
      docId: String(fileId),
      userId: String(file.userId),
      fileKey: file.storageKey,
    });
  } catch (err) {
    // 422 means the PDF itself is the problem (encrypted, corrupt). Retrying cannot help.
    if (err instanceof ProcessorError && err.status === 422) throw new UnrecoverableError(err.message);
    throw err;
  }

  if (!result.chunks) {
    throw new UnrecoverableError('No readable text found. Scanned or image-only PDFs are not supported yet.');
  }

  await File.updateOne(
    { _id: fileId },
    { $set: { status: 'completed', totalPages: result.pages, chunkCount: result.chunks } }
  );
  return { chunks: result.chunks };
}

function startWorker() {
  const worker = new Worker(QUEUE_NAME, processJob, {
    connection: createConnection(),
    concurrency: 1, // embedding is CPU-bound, so one document at a time
  });

  worker.on('completed', (job, result) => console.log(`[worker] job ${job.id} done`, result));

  worker.on('failed', (job, err) => {
    console.error(`[worker] job ${job?.id} failed: ${err.message}`);
    if (job && isFinalFailure(job, err)) {
      File.updateOne(
        { _id: job.data.fileId },
        { $set: { status: 'failed', errorMessage: String(err.message).slice(0, 300) } }
      ).catch((e) => console.error('[worker] could not record failure:', e.message));
    }
  });

  worker.on('error', (err) => console.error('[worker] error:', err.message));
  return worker;
}

module.exports = { startWorker };
