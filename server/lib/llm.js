const { GoogleGenerativeAI } = require('@google/generative-ai');

const PROVIDERS = ['gemini', 'ollama'];

class LlmError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function resolveProvider(value) {
  const p = String(value || 'gemini').trim().toLowerCase();
  if (!PROVIDERS.includes(p)) {
    throw new Error(`LLM_PROVIDER must be one of ${PROVIDERS.join(', ')} (got "${value}")`);
  }
  return p;
}

// Reasoning models (Qwen3) can put their thinking in <think>...</think>. Remove it, even an unclosed block.
function stripThinking(text) {
  return String(text ?? '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/i, '')
    .trim();
}

// undefined means "do not send the parameter" (safe for models that do not support it).
function parseThink(value) {
  const v = String(value ?? '').trim().toLowerCase();
  if (v === 'true') return true;
  if (v === 'false') return false;
  return undefined;
}

function buildOllamaBody({ model, prompt, temperature, numCtx, think, keepAlive }) {
  const body = {
    model,
    stream: false,
    keep_alive: keepAlive,
    messages: [{ role: 'user', content: prompt }],
    options: { temperature, num_ctx: numCtx },
  };
  if (think !== undefined) body.think = think;
  return body;
}

function mapGeminiError(err, model) {
  const status = err?.status;
  if (status === 429) return new LlmError(429, 'The AI service is rate-limited right now. Try again in a minute.');
  if (status === 404) {
    return new LlmError(503, `Gemini model "${model}" is not available. Set GEMINI_MODEL to a current model.`);
  }
  if (status === 400 || status === 401 || status === 403) {
    return new LlmError(503, 'Gemini rejected the request. Check GEMINI_API_KEY and GEMINI_MODEL.');
  }
  if (err?.name === 'GoogleGenerativeAIResponseError') {
    return new LlmError(502, 'The AI could not produce an answer for this question.');
  }
  return new LlmError(502, 'The AI service failed. Try again.');
}

function mapOllamaError(status, detail, model) {
  if (status === 404) return new LlmError(503, `The model "${model}" is not installed. Run: ollama pull ${model}`);
  if (status === 400 && /thinking/i.test(String(detail || ''))) {
    return new LlmError(503, 'This model does not support thinking. Remove OLLAMA_THINK from .env.');
  }
  return new LlmError(502, `Ollama returned an error (${status}).`);
}

const num = (value, fallback) => {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

// Read at call time, so dotenv has always run before the first read.
function config() {
  return {
    temperature: num(process.env.LLM_TEMPERATURE, 0.2),
    geminiModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
    geminiKey: process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY,
    ollamaUrl: (process.env.OLLAMA_URL || 'http://localhost:11434').replace(/\/+$/, ''),
    ollamaModel: process.env.OLLAMA_MODEL || 'qwen3:4b',
    numCtx: num(process.env.OLLAMA_NUM_CTX, 4096),
    timeoutMs: num(process.env.OLLAMA_TIMEOUT_MS, 180000),
    think: parseThink(process.env.OLLAMA_THINK),
    keepAlive: process.env.OLLAMA_KEEP_ALIVE || '30m',
  };
}

async function callGemini(prompt, cfg) {
  if (!cfg.geminiKey) throw new LlmError(503, 'GEMINI_API_KEY is not set.');
  let text;
  try {
    const model = new GoogleGenerativeAI(cfg.geminiKey).getGenerativeModel({
      model: cfg.geminiModel,
      generationConfig: { temperature: cfg.temperature },
    });
    const result = await model.generateContent(prompt);
    text = result.response.text();
  } catch (err) {
    console.error('[llm] gemini error:', err?.status || '', err?.message);
    throw mapGeminiError(err, cfg.geminiModel);
  }
  if (!text || !text.trim()) throw new LlmError(502, 'The AI returned an empty answer.');
  return text.trim();
}

async function callOllama(prompt, cfg) {
  let res;
  try {
    res = await fetch(`${cfg.ollamaUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildOllamaBody({
        model: cfg.ollamaModel,
        prompt,
        temperature: cfg.temperature,
        numCtx: cfg.numCtx,
        think: cfg.think,
        keepAlive: cfg.keepAlive,
      })),
      signal: AbortSignal.timeout(cfg.timeoutMs),
    });
  } catch (err) {
    if (err.name === 'TimeoutError') throw new LlmError(504, 'The local model took too long to answer.');
    throw new LlmError(503, `Could not reach Ollama at ${cfg.ollamaUrl}. Is it running?`);
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw mapOllamaError(res.status, data.error, cfg.ollamaModel);

  const text = stripThinking(data.message?.content);
  if (!text) throw new LlmError(502, 'The local model returned an empty answer.');
  return text;
}

async function generateWith(provider, prompt) {
  const p = resolveProvider(provider);
  const cfg = config();
  return p === 'ollama' ? callOllama(prompt, cfg) : callGemini(prompt, cfg);
}

const generate = (prompt) => generateWith(process.env.LLM_PROVIDER, prompt);

function modelLabel(provider = process.env.LLM_PROVIDER) {
  const cfg = config();
  return resolveProvider(provider) === 'ollama' ? `ollama:${cfg.ollamaModel}` : `gemini:${cfg.geminiModel}`;
}

module.exports = {
  LlmError, resolveProvider, stripThinking, parseThink, buildOllamaBody,
  mapGeminiError, mapOllamaError, generate, generateWith, modelLabel,
};
