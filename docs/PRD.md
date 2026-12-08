# SmartNotes AI V2 Product Requirements

## Functional requirements

- **FR-1 Upload and validation:** PDF only, file signature check, size and page caps, handle encrypted and corrupt files, private storage, owner recorded. Encrypted, corrupt and over-long PDFs are rejected at upload when the document service is reachable, and always by the worker.
- **FR-2 Extraction:** page-wise text with PyMuPDF. OCR for pages without text is added in Part 3.
- **FR-3 Background processing:** states `uploaded`, `queued`, `processing`, `indexing`, `completed`, `failed`. Track `pagesDone` and `totalPages`. Retries with backoff. Resume from the last completed batch. After indexing, the stored vector count is verified against the expected chunk count; a mismatch restarts from page 1.
- **FR-4 Chunking:** normalised text, configurable size and overlap, metadata preserved.
- **FR-5 Embeddings and storage:** batched embedding, Qdrant payload `{userId, docId, page, chunkId, extractionMethod}`, payload indexes on `userId` and `docId`.
- **FR-6 Retrieval and answers:** filtered top-k search, numbered sources in the prompt, answer cites sources, says so when the documents do not contain the answer.
- **FR-7 Document management:** delete marks the document, then removes its queued job, vectors and stored file, and removes the database record last. Each step is safe to repeat, so a partial failure can be retried. Retry for failed documents.
- **FR-8 Frontend:** upload with status and progress, citation chips on answers, error messages, responsive layout, and a document viewer in the middle pane (selecting a PDF shows it, and a citation chip jumps to its page).
- **FR-9 Account recovery:** forgot-password flow with single-use, expiring reset links. Email is sent over an HTTPS email API in the hosted demo, because free Render services block SMTP.

## 7. Non-functional requirements

- **Reliability:** retries never create duplicate data.
- **Security:** ownership enforced on every document and vector operation. No secrets in Git.
- **Performance:** bounded batches, flat memory during large PDFs.
- **Maintainability:** PDF and ML work stays out of the Express app.
- **Compatibility:** the V1 regression checklist passes before every merge.
