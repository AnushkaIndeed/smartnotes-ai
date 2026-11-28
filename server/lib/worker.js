const { Worker, UnrecoverableError } = require('bullmq');
const File = require('../models/File');
const { inspectDocument, ingestBatch, ProcessorError } = require('./processor');
const { QUEUE_NAME, createConnection } = require('./queue');
const { isFinalFailure } = require('./jobPolicy');
const { nextBatch } = require('./batches');

const BATCH_PAGES = Number(process.env.BATCH_PAGES || 25);

// A 422 means the PDF itself is the problem (encrypted, corrupt). Retrying cannot help.
async function permanentIfUnprocessable(promise) {
  try {
    return await promise;
  } catch (err) {
    if (err instanceof ProcessorError && err.status === 422) throw new UnrecoverableError(err.message);
    throw err;
  }
}

async function processJob(job) {
  const { fileId } = job.data;

  const file = await File.findById(fileId).select('userId storageKey');
  if (!file) return { skipped: 'file was deleted before processing' };
  if (!file.storageKey) throw new UnrecoverableError('Stored PDF is missing');

  const docId = String(fileId);
  const userId = String(file.userId);

  // Cheap check first: encrypted or corrupt PDFs fail here, before any heavy work.
  const { pages: totalPages } = await permanentIfUnprocessable(inspectDocument({ fileKey: file.storageKey }));
  if (!totalPages) throw new UnrecoverableError('This PDF has no pages.');

  await File.updateOne(
    { _id: fileId },
    { $set: { status: 'processing', errorMessage: null, totalPages, pagesDone: 0, chunkCount: 0 } }
  );

  // Day 10 resumes from the saved checkpoint instead of starting at 0.
  let pagesDone = 0;
  let chunkCount = 0;
  let batch;
  while ((batch = nextBatch(pagesDone, totalPages, BATCH_PAGES))) {
    // Stop quietly if the user deleted the document while we were working.
    if (!(await File.exists({ _id: fileId }))) return { skipped: 'file was deleted during processing' };

    const result = await permanentIfUnprocessable(
      ingestBatch({
        docId,
        userId,
        fileKey: file.storageKey,
        startPage: batch.startPage,
        endPage: batch.endPage,
        replace: batch.startPage === 1,
      })
    );

    pagesDone = batch.endPage;
    chunkCount += result.chunks;
    // The checkpoint is written only AFTER the batch is stored. If we die in between, the batch
    // is redone, which is safe because point IDs are deterministic.
    await File.updateOne({ _id: fileId }, { $set: { pagesDone, chunkCount } });
  }

  if (chunkCount === 0) {
    throw new UnrecoverableError('No readable text found. Scanned or image-only PDFs are not supported yet.');
  }

  await File.updateOne({ _id: fileId }, { $set: { status: 'completed' } });
  return { pages: totalPages, chunks: chunkCount };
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