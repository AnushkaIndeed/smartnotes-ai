const fs = require('fs');
const path = require('path');
const { median } = require('../lib/evalHelpers');

const dir = process.argv[2];
if (!dir) {
  console.error('Usage: node scripts/score-blind.js <output folder from compare-llms>');
  process.exit(1);
}
const read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
const results = read('results.json');
const key = read('key.json');
const grades = read('grades.json');
const providers = Object.keys(results[0].providers);

const tally = Object.fromEntries(providers.map((p) => [p, {
  n: 0, sum: 0, twos: 0, invented: 0, nAns: 0, sumAns: 0, nProbe: 0, sumProbe: 0,
}]));
const wins = { [providers[0]]: 0, [providers[1]]: 0, ties: 0 };
const missing = [];

for (const r of results) {
  const per = {};
  for (const label of ['A', 'B']) {
    const prov = key[r.id][label];
    const g = grades[r.id]?.[label] || {};
    const failed = r.providers[prov].error;
    const score = failed ? 0 : g.score;
    const invented = failed ? 0 : g.invented;
    if (![0, 1, 2].includes(score) || ![0, 1].includes(invented)) {
      missing.push(`Q${r.id} answer ${label}`);
      continue;
    }
    per[prov] = score;
    const t = tally[prov];
    t.n++; t.sum += score; t.invented += invented;
    if (score === 2) t.twos++;
    if (r.expectedPages.length) { t.nAns++; t.sumAns += score; } else { t.nProbe++; t.sumProbe += score; }
  }
  if (providers.every((p) => per[p] !== undefined)) {
    if (per[providers[0]] > per[providers[1]]) wins[providers[0]]++;
    else if (per[providers[0]] < per[providers[1]]) wins[providers[1]]++;
    else wins.ties++;
  }
}

if (missing.length) {
  console.error(`Ungraded or invalid: ${missing.join(', ')}`);
  console.error('Scores must be 0, 1 or 2. Invented must be 0 or 1.');
  process.exit(1);
}

const avg = (sum, n) => (n ? (sum / n).toFixed(2) : 'n/a');
console.table(providers.map((p) => {
  const t = tally[p];
  const times = results.filter((r) => !r.providers[p].error).map((r) => r.providers[p].ms);
  return {
    model: results[0].providers[p].model,
    questions: t.n,
    'avg score (0-2)': avg(t.sum, t.n),
    'full marks': `${t.twos}/${t.n}`,
    'answers with invented claims': t.invented,
    'avg on answerable': avg(t.sumAns, t.nAns),
    'avg on unanswerable': avg(t.sumProbe, t.nProbe),
    'median ms': median(times),
  };
}));
console.log(`Head to head: ${providers[0]} better on ${wins[providers[0]]}, ${providers[1]} better on ${wins[providers[1]]}, tied on ${wins.ties}`);
console.log(`\nSample size is ${results.length} questions on one document. A difference of one or two questions is noise.`);
