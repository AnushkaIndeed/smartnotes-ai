// Phrases models use when the sources do not contain the answer. A heuristic: you still check by hand.
const REFUSAL_PATTERNS = [
  /could(?:n'?t| not) find/i,
  /can(?:'?t|not) find/i,
  /(?:does not|doesn'?t|do not|don'?t) (?:contain|mention|include|provide|say|state|cover|address)/i,
  /no (?:relevant )?information/i,
  /not (?:mentioned|covered|stated|specified|addressed|found) in/i,
  /unable to (?:find|answer)/i,
];

const looksLikeRefusal = (answer) => REFUSAL_PATTERNS.some((re) => re.test(String(answer || '')));

// Is at least one cited page a page that should answer the question?
const citedPageHit = (sources, expectedPages) => sources.some((s) => expectedPages.includes(s.page));

// Randomly decide which provider is shown as "A" and which as "B" for one question.
function assignBlind(providers, rand = Math.random) {
  return rand() < 0.5
    ? { A: providers[1], B: providers[0] }
    : { A: providers[0], B: providers[1] };
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

module.exports = { looksLikeRefusal, citedPageHit, assignBlind, median };
