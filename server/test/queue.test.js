const test = require('node:test');
const assert = require('node:assert/strict');
const { UnrecoverableError } = require('bullmq');
const { withTimeout } = require('../lib/async');
const { isFinalFailure } = require('../lib/jobPolicy');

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