// Invalid or missing settings fall back to the default instead of silently disabling a cap.
function parseLimit(value, fallback) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

const MAX_PDF_PAGES = parseLimit(process.env.MAX_PDF_PAGES, 2000);

const exceedsPageLimit = (pages, limit) => Number.isFinite(pages) && pages > limit;
const pageLimitMessage = (pages, limit) => `This PDF has ${pages} pages. The limit is ${limit}.`;

module.exports = { parseLimit, MAX_PDF_PAGES, exceedsPageLimit, pageLimitMessage };