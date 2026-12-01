const test = require('node:test');
const assert = require('node:assert/strict');
const { resumePoint } = require('../lib/resume');

test('a fresh document starts at page 1', () => {
  assert.deepEqual(resumePoint({}, 100), { pagesDone: 0, chunkCount: 0 });
  assert.deepEqual(resumePoint(undefined, 100), { pagesDone: 0, chunkCount: 0 });
});

test('a valid checkpoint is kept', () => {
  assert.deepEqual(resumePoint({ totalPages: 100, pagesDone: 50, chunkCount: 120 }, 100),
    { pagesDone: 50, chunkCount: 120 });
});

test('a different page count means start over', () => {
  assert.deepEqual(resumePoint({ totalPages: 80, pagesDone: 50, chunkCount: 120 }, 100),
    { pagesDone: 0, chunkCount: 0 });
});

test('pagesDone beyond the document means start over', () => {
  assert.deepEqual(resumePoint({ totalPages: 100, pagesDone: 150, chunkCount: 10 }, 100),
    { pagesDone: 0, chunkCount: 0 });
});

test('everything already done resumes at the end, so only verification remains', () => {
  assert.deepEqual(resumePoint({ totalPages: 100, pagesDone: 100, chunkCount: 250 }, 100),
    { pagesDone: 100, chunkCount: 250 });
});

test('garbage values are treated as no checkpoint', () => {
  assert.deepEqual(resumePoint({ totalPages: 100, pagesDone: 'abc', chunkCount: null }, 100),
    { pagesDone: 0, chunkCount: 0 });
  assert.deepEqual(resumePoint({ totalPages: 100, pagesDone: 10, chunkCount: -5 }, 100),
    { pagesDone: 0, chunkCount: 0 });
});