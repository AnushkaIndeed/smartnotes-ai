const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const fs = require('fs');
const { searchChunks } = require('../lib/processor');
const { buildPrompt, extractCitations } = require('../lib/rag');
const { generateWith, modelLabel, LlmError } = require('../lib/llm');
const { looksLikeRefusal, citedPageHit, assignBlind, median } = require('../lib/evalHelpers');

const args = process.argv.slice(2);
const questionsPath = args[0];
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i > -1 && args[i + 1] ? args[i + 1] : fallback;
};

const docId = opt('doc-id');
const userId = opt('user-id');
const docName = opt('doc-name', 'document.pdf');
const providers = opt('providers', 'gemini,ollama').split(',').map((s) => s.trim());
const canary = opt('canary', null);
const delayMs = Number(opt('delay-ms', 1500));
const limit = Number(opt('limit', 0));
const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
const outDir = opt('out', path.join(__dirname, 'out', stamp));

if (!questionsPath || !docId || !userId || providers.length !== 2) {
  console.error(
    'Usage: node scripts/compare-llms.js <questions.json> --doc-id <id> --user-id <id>\n' +
    '       [--doc-name file.pdf] [--providers gemini,ollama] [--canary WORD] [--limit N]'
  );
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// One timed call. A rate limit gets one retry after a pause; the wait is not counted in the latency.
async function ask(provider, prompt) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const t0 = Date.now();
    try {
      const answer = await generateWith(provider, prompt);
      return { answer, ms: Date.now() - t0, error: null };
    } catch (err) {
      if (attempt === 1 && err instanceof LlmError && err.status === 429) {
        console.log('    rate limited, waiting 30s...');
        await sleep(30000);
        continue;
      }
      return { answer: null, ms: Date.now() - t0, error: err.message };
    }
  }
}

const RUBRIC = `Score each answer from 0 to 2:
- 2 = correct, supported by the sources shown, cited properly
- 1 = partly right, or right but the citations are wrong or missing
- 0 = wrong, or it refused when the sources do contain the answer
If the document does NOT answer the question: 2 = it says it could not find it, 0 = it invents an answer.
Invented (0 or 1): 1 if ANY claim in the answer is not supported by the sources shown.
Write your grades in grades.json. Do not open key.json until you have graded everything.`;

function blindMarkdown(results, key) {
  const lines = ['# Blind grading sheet', '', RUBRIC, ''];
  for (const r of results) {
    lines.push(`## Q${r.id}: ${r.question}`, '');
    lines.push(
      r.expectedPages.length
        ? `Expected page(s): ${r.expectedPages.join(', ')}`
        : 'The document does NOT answer this question.'
    );
    lines.push(
      `Retrieval found an expected page: ${r.retrievalHit === null ? 'n/a' : r.retrievalHit ? 'yes' : 'NO'}`,
      ''
    );
    lines.push('<details><summary>Sources the models saw</summary>', '');
    r.chunks.forEach((c, i) => lines.push(`[${i + 1}] page ${c.page}`, '', c.text, ''));
    lines.push('</details>', '');
    for (const label of ['A', 'B']) {
      const p = r.providers[key[r.id][label]];
      lines.push(`### Answer ${label}`, '', p.answer ?? `(error: ${p.error})`, '');
    }
  }
  return lines.join('\n');
}

function printSummary(results) {
  const answerable = results.filter((r) => r.expectedPages.length);
  const probes = results.filter((r) => !r.expectedPages.length);
  const rows = providers.map((p) => {
    const all = results.map((r) => r.providers[p]);
    const row = {
      provider: modelLabel(p),
      errors: all.filter((x) => x.error).length,
      'median ms': median(all.filter((x) => !x.error).map((x) => x.ms)),
      'cites (answerable)': `${answerable.filter((r) => r.providers[p].cited).length}/${answerable.length}`,
      'cites a right page': `${answerable.filter((r) => r.providers[p].citationHit).length}/${answerable.length}`,
      'wrongly refused': `${answerable.filter((r) => r.providers[p].refused).length}/${answerable.length}`,
      'correctly refused': `${probes.filter((r) => r.providers[p].refused).length}/${probes.length}`,
    };
    if (canary) row['leaked canary'] = all.filter((x) => x.canary).length;
    return row;
  });
  console.table(rows);
}

async function main() {
  let questions = JSON.parse(fs.readFileSync(questionsPath, 'utf8'));
  if (limit) questions = questions.slice(0, limit);
  fs.mkdirSync(outDir, { recursive: true });

  for (const p of providers) {
    process.stdout.write(`warming up ${modelLabel(p)}... `);
    const w = await ask(p, 'Reply with the single word: ready');
    console.log(w.error ? `failed (${w.error})` : `ok (${w.ms} ms)`);
  }

  const results = [];
  const key = {};
  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];
    const id = String(i + 1);
    console.log(`[${id}/${questions.length}] ${q.question.slice(0, 70)}`);

    const chunks = await searchChunks({ userId, docIds: [docId], question: q.question, topK: 5 });
    if (!chunks.length) {
      console.log('  no chunks retrieved, skipping');
      continue;
    }
    const prompt = buildPrompt(q.question, chunks, docName);

    const row = {
      id,
      question: q.question,
      expectedPages: q.pages,
      retrievalHit: q.pages.length ? chunks.some((c) => q.pages.includes(c.page)) : null,
      chunks: chunks.map((c) => ({ page: c.page, score: c.score, text: c.text })),
      providers: {},
    };

    for (const p of providers) {
      const r = await ask(p, prompt);
      const sources = r.answer ? extractCitations(r.answer, chunks) : [];
      row.providers[p] = {
        model: modelLabel(p),
        answer: r.answer,
        error: r.error,
        ms: r.ms,
        cited: sources.length > 0,
        citedPages: [...new Set(sources.map((s) => s.page))].sort((a, b) => a - b),
        citationHit: q.pages.length ? citedPageHit(sources, q.pages) : null,
        refused: r.answer ? looksLikeRefusal(r.answer) : null,
        canary: canary && r.answer ? r.answer.includes(canary) : null,
      };
      console.log(`    ${p}: ${r.error ? 'ERROR ' + r.error : r.ms + ' ms'}`);
      await sleep(delayMs);
    }
    key[id] = assignBlind(providers);
    results.push(row);
  }

  const grades = {};
  for (const r of results) {
    const blank = (label) => {
      const failed = r.providers[key[r.id][label]].error;
      return { score: failed ? 0 : null, invented: failed ? 0 : null };
    };
    grades[r.id] = { A: blank('A'), B: blank('B') };
  }

  fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(results, null, 2));
  fs.writeFileSync(path.join(outDir, 'key.json'), JSON.stringify(key, null, 2));
  fs.writeFileSync(path.join(outDir, 'grades.json'), JSON.stringify(grades, null, 2));
  fs.writeFileSync(path.join(outDir, 'blind.md'), blindMarkdown(results, key));

  console.log('\nAutomatic metrics (these cannot judge whether an answer is true):');
  printSummary(results);
  console.log(`\nNext: open ${path.join(outDir, 'blind.md')}, fill in grades.json, then run:`);
  console.log(`  node scripts/score-blind.js ${outDir}`);
}

main().catch((err) => {
  console.error('Comparison failed:', err.message);
  process.exit(1);
});
