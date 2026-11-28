const test = require('node:test');
const assert = require('node:assert/strict');
const { nextBatch } = require('../lib/batches');

test('the first batch starts at page 1', () => {
  assert.deepEqual(nextBatch(0, 100, 25), { startPage: 1, endPage: 25 });
});

test('continues from the checkpoint', () => {
  assert.deepEqual(nextBatch(50, 100, 25), { startPage: 51, endPage: 75 });
});

test('the last batch is shorter when pages do not divide evenly', () => {
  assert.deepEqual(nextBatch(75, 80, 25), { startPage: 76, endPage: 80 });
});

test('a document smaller than one batch is a single batch', () => {
  assert.deepEqual(nextBatch(0, 7, 25), { startPage: 1, endPage: 7 });
});

test('returns null when everything is done', () => {
  assert.equal(nextBatch(100, 100, 25), null);
});

test('an invalid batch size still makes progress', () => {
  assert.deepEqual(nextBatch(0, 10, 0), { startPage: 1, endPage: 1 });
  assert.deepEqual(nextBatch(0, 10, NaN), { startPage: 1, endPage: 1 });
});

test('walking all batches covers every page exactly once', () => {
  const seen = [];
  let done = 0;
  let b;
  while ((b = nextBatch(done, 103, 25))) {
    for (let p = b.startPage; p <= b.endPage; p++) seen.push(p);
    done = b.endPage;
  }
  assert.deepEqual(seen, Array.from({ length: 103 }, (_, i) => i + 1));
});