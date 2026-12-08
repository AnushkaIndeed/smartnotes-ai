// Where to continue after a restart or retry. Anything inconsistent means "start over from page 1".
function resumePoint(saved, totalPages) {
  const done = Number(saved?.pagesDone) || 0;
  const chunks = Number(saved?.chunkCount) || 0;
  const sameDocument = saved?.totalPages == null || saved.totalPages === totalPages;
  if (!sameDocument || done <= 0 || done > totalPages || chunks < 0) {
    return { pagesDone: 0, chunkCount: 0 };
  }
  return { pagesDone: done, chunkCount: chunks };
}

module.exports = { resumePoint };