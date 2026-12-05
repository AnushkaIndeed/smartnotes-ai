const test = require('node:test');
const assert = require('node:assert/strict');
const { parseLimit, exceedsPageLimit, pageLimitMessage } = require('../lib/limits');

test('parseLimit accepts positive integers', () => {
  assert.equal(parseLimit('500', 2000), 500);
  assert.equal(parseLimit(300, 2000), 300);
});

test('parseLimit falls back for missing or invalid values', () => {
  for (const bad of [undefined, null, '', 'abc', '0', '-5', '2.5', NaN]) {
    assert.equal(parseLimit(bad, 2000), 2000, `value: ${String(bad)}`);
  }
});

test('a PDF exactly at the limit is allowed', () => {
  assert.equal(exceedsPageLimit(100, 100), false);
});

test('a PDF over the limit is rejected', () => {
  assert.equal(exceedsPageLimit(101, 100), true);
});

test('a non-numeric page count is never treated as over the limit', () => {
  assert.equal(exceedsPageLimit(undefined, 100), false);
  assert.equal(exceedsPageLimit(NaN, 100), false);
});

test('the message names both numbers', () => {
  assert.equal(pageLimitMessage(300, 100), 'This PDF has 300 pages. The limit is 100.');
});