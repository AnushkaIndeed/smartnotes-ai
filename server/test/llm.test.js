const test = require('node:test');
const assert = require('node:assert/strict');
const {
  LlmError, resolveProvider, stripThinking, parseThink, buildOllamaBody,
  mapGeminiError, mapOllamaError, generateWith,
} = require('../lib/llm');
const { looksLikeRefusal, citedPageHit, assignBlind, median } = require('../lib/evalHelpers');

test('resolveProvider defaults to gemini and tolerates case and spaces', () => {
  assert.equal(resolveProvider(undefined), 'gemini');
  assert.equal(resolveProvider(' Ollama '), 'ollama');
});

test('resolveProvider rejects unknown providers', () => {
  assert.throws(() => resolveProvider('gpt'), /LLM_PROVIDER must be one of/);
});

test('stripThinking removes closed, repeated and unclosed think blocks', () => {
  assert.equal(stripThinking('<think>hmm</think>Answer [1]'), 'Answer [1]');
  assert.equal(stripThinking('<think>a</think>One <think>b</think>Two'), 'One Two');
  assert.equal(stripThinking('Answer <think>cut off mid-thought'), 'Answer');
  assert.equal(stripThinking('Plain answer'), 'Plain answer');
  assert.equal(stripThinking(null), '');
});

test('parseThink only returns a value for explicit true or false', () => {
  assert.equal(parseThink('true'), true);
  assert.equal(parseThink('FALSE'), false);
  assert.equal(parseThink(undefined), undefined);
  assert.equal(parseThink('maybe'), undefined);
});

test('the Ollama body sets context size and omits think unless asked', () => {
  const body = buildOllamaBody({ model: 'm', prompt: 'hi', temperature: 0.2, numCtx: 4096, keepAlive: '30m' });
  assert.equal(body.stream, false);
  assert.equal(body.options.num_ctx, 4096);
  assert.equal(body.keep_alive, '30m');
  assert.equal('think' in body, false);
  assert.equal(buildOllamaBody({ model: 'm', prompt: 'hi', think: false }).think, false);
});

test('Gemini errors map to clear statuses', () => {
  assert.equal(mapGeminiError({ status: 429 }, 'x').status, 429);
  const gone = mapGeminiError({ status: 404 }, 'old-model');
  assert.equal(gone.status, 503);
  assert.match(gone.message, /old-model/);
  assert.equal(mapGeminiError({ status: 403 }, 'x').status, 503);
  assert.equal(mapGeminiError(new Error('boom'), 'x').status, 502);
});

test('Ollama errors map to clear statuses', () => {
  assert.match(mapOllamaError(404, 'not found', 'qwen3:4b').message, /ollama pull qwen3:4b/);
  assert.equal(mapOllamaError(400, 'model does not support thinking', 'm').status, 503);
  assert.equal(mapOllamaError(500, 'x', 'm').status, 502);
});

test('the Ollama provider returns the answer without thinking', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => ({
    ok: true,
    json: async () => ({ message: { content: '<think>reasoning</think>  Final answer [1]  ' } }),
  }));
  assert.equal(await generateWith('ollama', 'prompt'), 'Final answer [1]');
});

test('the Ollama provider reports an unreachable server', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('fetch failed'); });
  await assert.rejects(generateWith('ollama', 'p'), (e) => e instanceof LlmError && e.status === 503);
});

test('the Ollama provider reports a timeout', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => {
    throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
  });
  await assert.rejects(generateWith('ollama', 'p'), (e) => e instanceof LlmError && e.status === 504);
});

test('the Ollama provider rejects an empty answer', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => ({
    ok: true,
    json: async () => ({ message: { content: '<think>only thoughts</think>' } }),
  }));
  await assert.rejects(generateWith('ollama', 'p'), (e) => e instanceof LlmError && e.status === 502);
});

test('Gemini without an API key fails clearly', async () => {
  const saved = [process.env.GEMINI_API_KEY, process.env.GOOGLE_API_KEY];
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_API_KEY;
  try {
    await assert.rejects(generateWith('gemini', 'p'), (e) => e instanceof LlmError && e.status === 503);
  } finally {
    if (saved[0] !== undefined) process.env.GEMINI_API_KEY = saved[0];
    if (saved[1] !== undefined) process.env.GOOGLE_API_KEY = saved[1];
  }
});

test('an unknown provider is rejected', async () => {
  await assert.rejects(generateWith('nonsense', 'p'), /LLM_PROVIDER/);
});

test('looksLikeRefusal recognises common "not found" phrasings', () => {
  assert.equal(looksLikeRefusal("I couldn't find that in the document."), true);
  assert.equal(looksLikeRefusal('The sources do not contain this information.'), true);
  assert.equal(looksLikeRefusal('Revenue grew 12 percent [1].'), false);
  assert.equal(looksLikeRefusal(''), false);
});

test('citedPageHit checks cited pages against the expected ones', () => {
  assert.equal(citedPageHit([{ page: 3 }, { page: 9 }], [9, 10]), true);
  assert.equal(citedPageHit([{ page: 3 }], [9]), false);
  assert.equal(citedPageHit([], [9]), false);
});

test('assignBlind swaps or keeps the order depending on the random value', () => {
  assert.deepEqual(assignBlind(['g', 'o'], () => 0.1), { A: 'o', B: 'g' });
  assert.deepEqual(assignBlind(['g', 'o'], () => 0.9), { A: 'g', B: 'o' });
});

test('median handles odd, even and empty lists', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([1, 2, 3, 4]), 3);
  assert.equal(median([]), null);
});