import { getDb } from '../db.js';
import { config } from '../config.js';
import { tokenize } from './text.js';

/**
 * Per-organization BM25 index, built lazily from SQLite and cached in memory.
 * The cache key IS the organization id: an index only ever contains chunks
 * loaded with `WHERE organization_id = ?`, so cross-tenant retrieval is
 * structurally impossible rather than relying on a post-filter.
 */
const indexes = new Map();

export function invalidateIndex(organizationId) {
  indexes.delete(organizationId);
}

function buildIndex(organizationId) {
  const rows = getDb()
    .prepare(
      `SELECT c.id, c.document_id, c.page_number, c.heading, c.text, d.filename
         FROM chunks c JOIN documents d ON d.id = c.document_id
        WHERE c.organization_id = ? AND d.organization_id = ? AND d.status = 'ready'
        ORDER BY d.created_at, c.chunk_index`
    )
    .all(organizationId, organizationId);

  const docs = rows.map((r) => {
    // Heading and filename are indexed too (weighted by repetition) so section titles help matching.
    const fileWords = r.filename.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ');
    const tokens = tokenize(`${r.text} ${r.heading ?? ''} ${r.heading ?? ''} ${fileWords}`);
    const tf = new Map();
    for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
    return { ...r, tf, len: tokens.length };
  });

  const df = new Map();
  for (const d of docs) for (const t of d.tf.keys()) df.set(t, (df.get(t) || 0) + 1);
  const avgLen = docs.reduce((s, d) => s + d.len, 0) / Math.max(1, docs.length);

  const index = { docs, df, avgLen, n: docs.length };
  indexes.set(organizationId, index);
  return index;
}

/**
 * Retrieve the top-k chunks for a question within ONE organization.
 * @returns {{chunks: Array, queryTerms: string[], stats: object}}
 */
export function retrieve(organizationId, question, { topK = config.retrieval.topK } = {}) {
  if (!organizationId) throw new Error('retrieve() requires an organizationId');
  const index = indexes.get(organizationId) ?? buildIndex(organizationId);
  const queryTerms = [...new Set(tokenize(question))];
  if (!index.n || !queryTerms.length) return { chunks: [], queryTerms, stats: { indexedChunks: index.n } };

  const k1 = 1.4;
  const b = 0.75;
  const idf = (t) => {
    const n = index.df.get(t) || 0;
    return Math.log(1 + (index.n - n + 0.5) / (n + 0.5));
  };

  const scored = [];
  for (const d of index.docs) {
    let score = 0;
    const matched = [];
    for (const t of queryTerms) {
      const f = d.tf.get(t);
      if (!f) continue;
      matched.push(t);
      score += idf(t) * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.len) / index.avgLen)));
    }
    if (score > 0) scored.push({ d, score, matched });
  }
  scored.sort((a, b2) => b2.score - a.score);

  // Diversity: make sure the best chunk of every strongly-matching document is included
  // (important for comparison questions that span several documents).
  const picked = [];
  const seenDocs = new Set();
  const top = scored[0]?.score ?? 0;
  for (const s of scored) {
    if (!seenDocs.has(s.d.document_id) && s.score >= top * 0.45) {
      picked.push(s);
      seenDocs.add(s.d.document_id);
    }
  }
  for (const s of scored) {
    if (picked.length >= topK) break;
    if (!picked.includes(s)) picked.push(s);
  }
  picked.sort((a, b2) => b2.score - a.score);

  const maxIdfSum = queryTerms.reduce((s, t) => s + idf(t), 0);
  return {
    queryTerms,
    stats: { indexedChunks: index.n, candidates: scored.length },
    chunks: picked.slice(0, topK).map((s, i) => ({
      ref: `S${i + 1}`,
      chunkId: s.d.id,
      documentId: s.d.document_id,
      filename: s.d.filename,
      page: s.d.page_number,
      heading: s.d.heading,
      text: s.d.text,
      score: Number(s.score.toFixed(4)),
      // Fraction of the query's information (IDF-weighted) present in this chunk.
      coverage: Number((s.matched.reduce((acc, t) => acc + idf(t), 0) / (maxIdfSum || 1)).toFixed(4)),
      matchedTerms: s.matched,
    })),
  };
}
