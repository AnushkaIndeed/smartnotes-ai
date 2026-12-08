const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const file = args[0];
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i > -1 && args[i + 1] ? args[i + 1] : fallback;
};
const API = opt('api', 'http://localhost:5000/api');
const email = opt('email');
const password = opt('password');

if (!file || !email || !password) {
  console.error('Usage: node scripts/bench-e2e.js <file.pdf> --email <email> --password <password> [--keep]');
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(pathname, options = {}) {
  const res = await fetch(`${API}${pathname}`, options);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${options.method || 'GET'} ${pathname} -> ${res.status} ${body.error || ''}`);
  return body;
}

async function main() {
  const { token } = await api('/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const auth = { Authorization: `Bearer ${token}` };

  const form = new FormData();
  form.append('file', new Blob([fs.readFileSync(file)], { type: 'application/pdf' }), path.basename(file));

  const t0 = Date.now();
  const up = await api('/files/upload', { method: 'POST', headers: auth, body: form });
  const uploadMs = Date.now() - t0;

  let processingStart = null;
  let doc;
  for (;;) {
    const files = await api('/files', { headers: auth });
    doc = files.find((f) => f._id === up._id);
    if (!doc) throw new Error('document disappeared');
    if (!processingStart && doc.status === 'processing') processingStart = Date.now();
    if (doc.status === 'completed' || doc.status === 'failed') break;
    await sleep(500);
  }
  const done = Date.now();

  const processingS = processingStart ? (done - processingStart) / 1000 : null;
  const result = {
    file: path.basename(file),
    status: doc.status,
    pages: doc.totalPages,
    chunks: doc.chunkCount,
    batch_pages: process.env.BATCH_PAGES || 'default',
    upload_response_ms: uploadMs,
    queue_wait_s: processingStart ? +((processingStart - t0 - uploadMs) / 1000).toFixed(1) : null,
    processing_s: processingS,
    total_s: +((done - t0) / 1000).toFixed(1),
    pages_per_s: processingS && doc.totalPages ? +(doc.totalPages / processingS).toFixed(2) : null,
    error: doc.errorMessage || null,
  };
  console.log(JSON.stringify(result));

  fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });
  fs.appendFileSync(path.join(__dirname, 'out', 'e2e.jsonl'), JSON.stringify(result) + '\n');

  if (!args.includes('--keep')) await api(`/files/${up._id}`, { method: 'DELETE', headers: auth });
}

main().catch((err) => {
  console.error('Benchmark failed:', err.message);
  process.exit(1);
});