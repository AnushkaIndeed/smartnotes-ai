const test = require('node:test');
const assert = require('node:assert/strict');
const { UnrecoverableError } = require('bullmq');
const { withTimeout } = require('../lib/async');
const { isFinalFailure, retryNote } = require('../lib/jobPolicy');

test('withTimeout passes through a fast result', async () => {
  assert.equal(await withTimeout(Promise.resolve('ok'), 100, 'slow'), 'ok');
});

test('withTimeout rejects with status 503 when too slow', async () => {
  await assert.rejects(
    withTimeout(new Promise(() => {}), 20, 'queue down'),
    (err) => err.status === 503 && err.message === 'queue down'
  );
});

test('withTimeout passes through the original error', async () => {
  await assert.rejects(withTimeout(Promise.reject(new Error('boom')), 100, 'slow'), /boom/);
});

test('a failure with retries left is not final', () => {
  assert.equal(isFinalFailure({ opts: { attempts: 3 }, attemptsMade: 1 }, new Error('x')), false);
});

test('a failure on the last attempt is final', () => {
  assert.equal(isFinalFailure({ opts: { attempts: 3 }, attemptsMade: 3 }, new Error('x')), true);
});

test('no attempts configured means one try, so the first failure is final', () => {
  assert.equal(isFinalFailure({ opts: {}, attemptsMade: 1 }, new Error('x')), true);
});

test('an UnrecoverableError is final even with retries left', () => {
  const job = { opts: { attempts: 5 }, attemptsMade: 1 };
  assert.equal(isFinalFailure(job, new UnrecoverableError('encrypted')), true);
});

test('a stalled-too-many-times failure is final even with retries left', () => {
  const job = { opts: { attempts: 3 }, attemptsMade: 0 };
  assert.equal(isFinalFailure(job, new Error('job stalled more than allowable limit')), true);
});

test('retryNote says which attempt failed and that a retry follows', () => {
  const note = retryNote({ opts: { attempts: 3 }, attemptsMade: 1 }, new Error('service down'));
  assert.match(note, /Attempt 1 of 3 failed: service down/);
  assert.match(note, /Retrying/);
});

test('retryNote truncates very long error messages', () => {
  const note = retryNote({ opts: { attempts: 3 }, attemptsMade: 1 }, new Error('x'.repeat(1000)));
  assert.ok(note.length < 300);
});