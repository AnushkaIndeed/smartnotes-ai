const { Worker, UnrecoverableError } = require('bullmq');
const File = require('../models/File');
const { inspectDocument, ingestBatch, countChunks, deleteVectors, ProcessorError } = require('./processor');
const { QUEUE_NAME, createConnection, getQueue, requeueIngest } = require('./queue');
const { requeueOrphans } = require('./orphanRecovery');
const { isFinalFailure, retryNote } = require('./jobPolicy');
const { nextBatch } = require('./batches');
const { resumePoint } = require('./resume');
const { MAX_PDF_PAGES, exceedsPageLimit, pageLimitMessage } = require('./limits');

const BATCH_PAGES = Number(process.env.BATCH_PAGES || 100);
// Test hook: exit right after the Nth batch is stored in Qdrant but BEFORE its checkpoint is saved.
const CRASH_AFTER_BATCH = Number(process.env.DEBUG_CRASH_AFTER_BATCH || 0);

// Every write goes through this filter, so a document being deleted is never brought back to life.
const alive = (id) => ({ _id: id, status: { $ne: 'deleting' } });
const isGone = async (id) => !(await File.exists(alive(id)));

// A 422 means the PDF itself is the problem (encrypted, corrupt). Retrying cannot help.
async function permanentIfUnprocessable(promise) {
  try {
    return await promise;
  } catch (err) {
    if (err instanceof ProcessorError && err.status === 422) throw new UnrecoverableError(err.message);
    throw err;
  }
}

// The document was deleted while we worked. Whatever this run stored is an orphan: remove it.
async function abandon(docId, userId, reason) {
  await deleteVectors({ docId, userId }).catch((err) =>
    console.error(`[worker] could not clean up vectors for ${docId}: ${err.message}`)
  );
  return { skipped: reason };
}

async function processJob(job) {
  const { fileId } = job.data;

  const file = await File.findById(fileId).select('userId storageKey status totalPages pagesDone chunkCount');
  if (!file || file.status === 'deleting') return { skipped: 'file was deleted before processing' };
  if (!file.storageKey) throw new UnrecoverableError('Stored PDF is missing');

  const docId = String(fileId);
  const userId = String(file.userId);

  // Cheap check first: encrypted or corrupt PDFs fail here, before any heavy work.
  const { pages: totalPages } = await permanentIfUnprocessable(inspectDocument({ fileKey: file.storageKey }));
  if (!totalPages) throw new UnrecoverableError('This PDF has no pages.');
  if (exceedsPageLimit(totalPages, MAX_PDF_PAGES)) {
    throw new UnrecoverableError(pageLimitMessage(totalPages, MAX_PDF_PAGES));
  }

  // Continue from the saved checkpoint instead of starting over.
  let { pagesDone, chunkCount } = resumePoint(file, totalPages);
  if (pagesDone > 0) console.log(`[worker] ${docId} resuming from page ${pagesDone + 1} of ${totalPages}`);

  await File.updateOne(
    alive(fileId),
    { $set: { status: 'processing', errorMessage: null, totalPages, pagesDone, chunkCount } }
  );

  let batchNumber = 0;
  let batch;
  while ((batch = nextBatch(pagesDone, totalPages, BATCH_PAGES))) {
    if (await isGone(fileId)) return abandon(docId, userId, 'file was deleted during processing');

    const result = await permanentIfUnprocessable(
      ingestBatch({
        docId,
        userId,
        fileKey: file.storageKey,
        startPage: batch.startPage,
        endPage: batch.endPage,
        replace: batch.startPage === 1, // only a run that starts at page 1 clears old vectors
      })
    );
    console.log(`[worker] ${docId} pages ${batch.startPage}-${batch.endPage} stored`);

    batchNumber += 1;
    if (CRASH_AFTER_BATCH && batchNumber === CRASH_AFTER_BATCH) {
      console.error('[worker] DEBUG: simulating a crash after storing vectors, before the checkpoint');
      process.exit(1);
    }

    // The batch is stored. If the document was deleted meanwhile, those vectors are orphans.
    if (await isGone(fileId)) return abandon(docId, userId, 'file was deleted during processing');

    pagesDone = batch.endPage;
    chunkCount += result.chunks;
    // The checkpoint is written only AFTER the batch is stored. If we die in between, the batch is
    // redone, which is safe because point IDs are deterministic.
    await File.updateOne(alive(fileId), { $set: { pagesDone, chunkCount } });
  }

  // Verify the index: Qdrant must hold exactly the chunks we counted.
  const stored = await countChunks({ docId, userId });
  if (stored !== chunkCount) {
    await File.updateOne(alive(fileId), { $set: { pagesDone: 0, chunkCount: 0 } });
    throw new Error(`Index check failed: ${stored} vectors stored, expected ${chunkCount}. Starting over.`);
  }

  if (chunkCount === 0) {
    throw new UnrecoverableError('No readable text found. Scanned or image-only PDFs are not supported yet.');
  }

  await File.updateOne(alive(fileId), { $set: { status: 'completed', errorMessage: null } });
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
    if (!job) return;
    const update = isFinalFailure(job, err)
      ? { status: 'failed', errorMessage: String(err.message).slice(0, 300) }
      : { status: 'queued', errorMessage: retryNote(job, err) };
    File.updateOne(alive(job.data.fileId), { $set: update })
      .catch((e) => console.error('[worker] could not record failure:', e.message));
  });

  worker.on('error', (err) => console.error('[worker] error:', err.message));
  requeueOrphans({ File, getQueue, requeueIngest })
    .catch((err) => console.error('[worker] orphan check failed:', err.message));
  return worker;
}

module.exports = { startWorker };
