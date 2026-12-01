const PROCESSOR_URL = process.env.PROCESSOR_URL || 'http://localhost:8001';

class ProcessorError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function callProcessor(path, body, timeoutMs) {
  const headers = { 'Content-Type': 'application/json' };
  if (process.env.PROCESSOR_API_KEY) headers['X-Internal-Key'] = process.env.PROCESSOR_API_KEY;

  let res;
  try {
    res = await fetch(`${PROCESSOR_URL}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (err.name === 'TimeoutError') {
      throw new ProcessorError(504, 'The document service took too long to respond.');
    }
    throw new ProcessorError(503, 'The document service is not reachable right now.');
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = typeof data.detail === 'string' ? data.detail : 'The document service rejected the request.';
    throw new ProcessorError(res.status === 422 ? 422 : 502, detail);
  }
  return data;
}

// Cheap check: page count, plus a 422 for encrypted or corrupt PDFs.
// Cheap check: page count, plus a 422 for encrypted or corrupt PDFs.
const inspectDocument = ({ fileKey, timeoutMs = 30 * 1000 }) =>
  callProcessor('/inspect', { file_key: fileKey }, timeoutMs);

// Remove all vectors of one document.
async function deleteVectors({ docId, userId }) {
  const data = await callProcessor('/delete', { doc_id: docId, user_id: userId }, 60 * 1000);
  return data.deleted;
}

// Index pages startPage..endPage. replace=true (first batch only) clears the document's old vectors.
const ingestBatch = ({ docId, userId, fileKey, startPage, endPage, replace }) =>
  callProcessor(
    '/ingest',
    { doc_id: docId, user_id: userId, file_key: fileKey, start_page: startPage, end_page: endPage, replace },
    5 * 60 * 1000
  );

async function searchChunks({ userId, docIds, question, topK = 5 }) {
  const data = await callProcessor(
    '/search',
    { question, user_id: userId, doc_ids: docIds, top_k: topK },
    30 * 1000
  );
  return data.results;
}
// How many vectors Qdrant holds for this document.
async function countChunks({ docId, userId }) {
  const data = await callProcessor('/count', { doc_id: docId, user_id: userId }, 30 * 1000);
  return data.chunks;
}

module.exports = { ProcessorError, inspectDocument, ingestBatch, searchChunks, countChunks,deleteVectors };