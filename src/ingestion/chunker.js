import { config } from '../config.js';

const NUMBERED = /^((section|article|part|chapter|clause)\s+[\dIVX]+(\.\d+)*[.:)]?|\d+(\.\d+)*[.)]?)\s+\S/i;
const PAGE_FOOTER = /^(page\s+\d+(\s+of\s+\d+)?|\d+\s*\/\s*\d+|-\s*\d+\s*-)$/i;
const MINOR = new Set(['a', 'an', 'and', 'the', 'of', 'for', 'to', 'in', 'on', 'or', 'with', 'by', 'at', 'from', '&', '—', '-']);

/** A heading: short, no terminal punctuation, numbered or Title Case, and starting a new block. */
function looksLikeHeading(line) {
  const l = line.trim();
  if (l.length < 3 || l.length > 90 || /[.,;]$/.test(l)) return false;
  const words = l.split(/\s+/);
  if (words.length > 12) return false;
  if (NUMBERED.test(l)) return true;
  const significant = words.filter((w) => !MINOR.has(w.toLowerCase()) && /[a-z]/i.test(w));
  if (!significant.length) return false;
  const capitalized = significant.filter((w) => /^[A-Z0-9"'(]/.test(w)).length;
  return capitalized / significant.length >= 0.75;
}

/** Sentence split that does not break on decimals ("3.5"), section numbers ("2.1") or initials. */
function splitSentences(text) {
  return text
    .split(/(?<=[.!?])\s+(?=[A-Z(“"])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Turn raw page text (with hard line wraps) into units: headings and sentences.
 * Heading detection requires the previous line to have ended a block, so a wrapped
 * line that happens to be capitalised is not mistaken for a heading.
 */
function pageUnits(pageText, carryHeading) {
  const units = [];
  let heading = carryHeading;
  let para = [];
  let prevEndedBlock = true;
  const flushPara = () => {
    if (para.length) for (const s of splitSentences(para.join(' '))) units.push({ text: s, heading });
    para = [];
  };
  for (const raw of pageText.split('\n')) {
    const line = raw.trim();
    if (!line) {
      flushPara();
      prevEndedBlock = true;
      continue;
    }
    if (PAGE_FOOTER.test(line)) continue;
    if (prevEndedBlock && looksLikeHeading(line)) {
      flushPara();
      heading = line;
      units.push({ text: line, heading, isHeading: true });
      prevEndedBlock = true;
      continue;
    }
    para.push(line);
    prevEndedBlock = /[.!?:)]$/.test(line);
  }
  flushPara();
  return { units, heading };
}

/**
 * Page-aware chunking. Chunks never span pages, so every chunk maps to exactly one
 * (document, page) pair for citations. The nearest preceding heading is carried
 * along (even across pages) and stored with the chunk for retrieval and LLM context.
 * New chunks start at section headings; long sections are split with sentence overlap.
 *
 * @param {string[]} pages  text per page (index 0 = page 1)
 * @returns {{pageNumber:number, chunkIndex:number, heading:string|null, text:string}[]}
 */
export function chunkPages(pages, { targetWords = config.retrieval.chunkTargetWords, overlapWords = config.retrieval.chunkOverlapWords } = {}) {
  const chunks = [];
  let carry = null;
  let chunkIndex = 0;
  const wc = (s) => s.split(/\s+/).length;

  pages.forEach((pageText, i) => {
    const pageNumber = i + 1;
    const { units, heading } = pageUnits(pageText, carry);
    carry = heading;

    let buf = [];
    let words = 0;
    let fresh = 0;
    const flush = () => {
      const text = buf.map((u) => u.text).join(' ').trim();
      if (fresh > 0 && buf.some((u) => !u.isHeading) && wc(text) >= 5) {
        const h = buf.find((u) => !u.isHeading)?.heading ?? buf[0]?.heading ?? null;
        chunks.push({ pageNumber, chunkIndex: chunkIndex++, heading: h, text });
      }
      fresh = 0;
    };

    for (const u of units) {
      if (u.isHeading && words > 0) {
        flush();
        buf = [];
        words = 0;
      }
      buf.push(u);
      fresh++;
      words += wc(u.text);
      if (words >= targetWords) {
        flush();
        const keep = [];
        let kw = 0;
        for (let j = buf.length - 1; j > 0 && kw < overlapWords; j--) {
          keep.unshift(buf[j]);
          kw += wc(buf[j].text);
        }
        buf = keep;
        words = kw;
      }
    }
    flush();
  });

  return chunks;
}
