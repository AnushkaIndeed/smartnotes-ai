async function requeueOrphans({ File, getQueue, requeueIngest, logger = console }) {
  const stuck = await File.find({ status: { $in: ['queued', 'processing'] } }).select('_id');
  const queue = getQueue();

  for (const file of stuck) {
    const id = String(file._id);
    const job = await queue.getJob(id);
    const state = job ? await job.getState() : null;
    if (job && state !== 'failed' && state !== 'completed') continue;

    // Recheck status atomically so a document deleted during this scan is not resurrected.
    const updated = await File.updateOne(
      { _id: file._id, status: { $in: ['queued', 'processing'] } },
      { $set: { status: 'queued', errorMessage: null } }
    );
    if (!updated.matchedCount) continue;

    await requeueIngest(file._id);
    logger.log(`[worker] re-queued orphaned document ${id}`);
  }
}

module.exports = { requeueOrphans };
