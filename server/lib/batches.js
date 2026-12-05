// Which pages to process next, given how many are already done. null means finished.
function nextBatch(pagesDone, totalPages, batchSize) {
  const size = Math.max(1, Math.floor(batchSize) || 1); // a bad setting can never cause an endless loop
  if (pagesDone >= totalPages) return null;
  return { startPage: pagesDone + 1, endPage: Math.min(pagesDone + size, totalPages) };
}

module.exports = { nextBatch };