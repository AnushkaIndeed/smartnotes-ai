const express = require('express');
const multer = require('multer');
const fs = require('fs/promises');
const path = require('path');
const File = require('../models/File');
const authMiddleware = require('../middleware/auth');
const { STORAGE_DIR, storagePath } = require('../lib/storage');
const { enqueueIngest, requeueIngest, removeIngestJob } = require('../lib/queue');
const { inspectDocument, deleteVectors, ProcessorError } = require('../lib/processor');
const { MAX_PDF_PAGES, exceedsPageLimit, pageLimitMessage } = require('../lib/limits');

const router = express.Router();

const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB || 10);
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024 },
});
const uploadPdf = upload.single('file');

// POST /api/files/upload: stores the PDF, validates it, queues indexing, replies immediately
router.post(
  '/upload',
  authMiddleware,
  (req, res, next) => {
    uploadPdf(req, res, (err) => {
      if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ error: `PDF is too large. The limit is ${MAX_UPLOAD_MB} MB.` });
      }
      if (err) return res.status(400).json({ error: err.message });
      next();
    });
  },
  async (req, res) => {
    let file = null;
    let absPath = null;
    try {
      if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
      if (req.file.buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
        return res.status(400).json({ error: 'This file is not a PDF.' });
      }

      file = await File.create({
        filename: req.file.originalname.slice(0, 200),
        userId: req.userId,
        status: 'queued',
      });

      const storageKey = `${req.userId}/${file._id}.pdf`;
      absPath = storagePath(storageKey);
      await fs.mkdir(path.dirname(absPath), { recursive: true });
      await fs.writeFile(absPath, req.file.buffer);
      file.storageKey = storageKey;
      await file.save();

      // Early validation, best effort: reject encrypted, corrupt and over-long PDFs right away.
      // If the document service is down we skip this; the worker validates again before indexing.
      try {
        const { pages } = await inspectDocument({ fileKey: storageKey, timeoutMs: 5000 });
        if (exceedsPageLimit(pages, MAX_PDF_PAGES)) {
          const tooLong = new Error(pageLimitMessage(pages, MAX_PDF_PAGES));
          tooLong.status = 413;
          throw tooLong;
        }
      } catch (err) {
        if (err.status === 413 || (err instanceof ProcessorError && err.status === 422)) throw err;
      }

      await enqueueIngest(file._id);

      res.status(202).json({
        _id: file._id,
        filename: file.filename,
        status: 'queued',
        totalPages: null,
      });
    } catch (err) {
      if (file) await File.deleteOne({ _id: file._id }).catch(() => {});
      if (absPath) await fs.rm(absPath, { force: true }).catch(() => {});
      res.status(err.status || 500).json({ error: err.message });
    }
  }
);

// GET /api/files: list this user's files (no text, keep it light)
router.get('/', authMiddleware, async (req, res) => {
  try {
    const files = await File.find({ userId: req.userId })
      .select('filename createdAt status totalPages pagesDone chunkCount errorMessage')
      .sort({ createdAt: -1 });
    res.json(files);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/files/:id/retry: re-queue a failed document (resumes from its checkpoint)
router.post('/:id/retry', authMiddleware, async (req, res) => {
  let previous = null;
  try {
    // Atomic: only a failed document owned by this user can move to queued,
    // so a double-click cannot queue it twice.
    previous = await File.findOneAndUpdate(
      { _id: req.params.id, userId: req.userId, status: 'failed' },
      { $set: { status: 'queued', errorMessage: null } }
    ).select('errorMessage');

    if (!previous) {
      const exists = await File.exists({ _id: req.params.id, userId: req.userId });
      return exists
        ? res.status(409).json({ error: 'Only failed documents can be retried.' })
        : res.status(404).json({ error: 'File not found' });
    }

    await requeueIngest(req.params.id);
    res.status(202).json({ _id: req.params.id, status: 'queued' });
  } catch (err) {
    if (previous) {
      await File.updateOne(
        { _id: req.params.id },
        { $set: { status: 'failed', errorMessage: previous.errorMessage } }
      ).catch(() => {});
    }
    res.status(err.status || 500).json({ error: err.message });
  }
});

// GET /api/files/:id/file: stream the original PDF (owner only)
router.get('/:id/file', authMiddleware, async (req, res) => {
  try {
    const file = await File.findOne({
      _id: req.params.id,
      userId: req.userId,
      status: { $ne: 'deleting' },
    }).select('filename storageKey');
    if (!file || !file.storageKey) {
      return res.status(404).json({ error: 'Original file not available' });
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(file.filename)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(file.storageKey, { root: STORAGE_DIR, dotfiles: 'deny' }, (err) => {
      if (err && !res.headersSent) res.status(404).json({ error: 'Original file not available' });
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/files/:id
// Mark, clean up, delete the record LAST. Every step is safe to repeat, so a half-finished delete
// (for example the document service was down) can be retried by clicking delete again.
router.delete('/:id', authMiddleware, async (req, res) => {
  try {
    // 1. Mark (and check ownership in the same step). The worker stops when it sees 'deleting',
    //    and chat and download treat the document as gone from now on.
    const file = await File.findOneAndUpdate(
      { _id: req.params.id, userId: req.userId },
      { $set: { status: 'deleting' } }
    ).select('storageKey');
    if (!file) return res.status(404).json({ error: 'File not found' });

    // 2. Drop its queued job (a job that is running right now stops by itself).
    await removeIngestJob(file._id);

    // 3. Remove the vectors and the stored PDF. Old V1 documents have neither.
    if (file.storageKey) {
      try {
        await deleteVectors({ docId: String(file._id), userId: String(req.userId) });
      } catch {
        return res.status(503).json({
          error: "Could not remove this document's search data. Try deleting it again in a moment.",
        });
      }
      await fs.rm(storagePath(file.storageKey), { force: true });
    }

    // 4. Only now forget the document.
    await File.deleteOne({ _id: file._id });
    res.json({ message: 'File deleted' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;