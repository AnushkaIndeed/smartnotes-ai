#!/usr/bin/env node
const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SAMPLE = path.join(ROOT, 'docs/sample/sample.pdf');
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const API = option('api', 'http://localhost:8080/api').replace(/\/+$/, '');
const timeoutMs = 10 * 60 * 1000;

async function api(route, { token, ...options } = {}) {
  const headers = new Headers(options.headers || {});
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const response = await fetch(`${API}${route}`, { ...options, headers });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`${options.method || 'GET'} ${route} returned ${response.status}: ${body.error || 'request failed'}`);
  }
  return body;
}

async function waitForCompletion(fileId, token) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const files = await api('/files', { token });
    const file = files.find((item) => item._id === fileId);
    if (!file) throw new Error('Uploaded sample disappeared before processing finished.');
    if (file.status === 'completed') return file;
    if (file.status === 'failed') throw new Error(`Sample processing failed: ${file.errorMessage || 'unknown error'}`);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error('Timed out waiting for the sample PDF to finish processing.');
}

async function main() {
  await fs.access(SAMPLE);
  const email = option('email', `smoke-${Date.now()}@example.invalid`);
  const password = option('password', crypto.randomBytes(24).toString('base64url'));
  let token;
  let noteId;
  let fileId;

  try {
    const registered = await api('/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    token = registered.token;
    if (!token) throw new Error('Registration succeeded without returning a token.');
    console.log('PASS: API registration and authentication');

    const note = await api('/notes', {
      method: 'POST',
      token,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Smoke test note', content: 'This note verifies the self-hosted API.' }),
    });
    noteId = note._id;
    const notes = await api('/notes', { token });
    if (!noteId || !notes.some((item) => item._id === noteId)) throw new Error('Created note was not returned by the notes list.');
    console.log('PASS: create and list a note');

    const form = new FormData();
    form.append('file', new Blob([await fs.readFile(SAMPLE)], { type: 'application/pdf' }), path.basename(SAMPLE));
    const uploaded = await api('/files/upload', { method: 'POST', token, body: form });
    fileId = uploaded._id;
    if (!fileId || uploaded.status !== 'queued') throw new Error('PDF upload did not enter the queue.');
    console.log('PASS: sample PDF upload queued');

    const completed = await waitForCompletion(fileId, token);
    if (!completed.totalPages || completed.pagesDone !== completed.totalPages || !completed.chunkCount) {
      throw new Error('Completed PDF is missing page or chunk counts.');
    }
    console.log(`PASS: PDF processed (${completed.totalPages} pages, ${completed.chunkCount} chunks)`);

    if (args.includes('--chat')) {
      const chat = await api('/ai/chat', {
        method: 'POST',
        token,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contentId: fileId,
          contentType: 'file',
          question: 'What does retrieval augmented generation ground a language model in?',
        }),
      });
      if (typeof chat.answer !== 'string' || !chat.answer.trim()) throw new Error('AI chat returned an empty answer.');
      console.log(`PASS: document chat responded using ${chat.model || 'the configured model'}`);
    }
  } finally {
    if (token && fileId) await api(`/files/${fileId}`, { method: 'DELETE', token }).catch((err) => console.error(`Cleanup warning (PDF): ${err.message}`));
    if (token && noteId) await api(`/notes/${noteId}`, { method: 'DELETE', token }).catch((err) => console.error(`Cleanup warning (note): ${err.message}`));
  }
}

main().catch((err) => {
  console.error(`FAIL: ${err.message}`);
  process.exitCode = 1;
});
