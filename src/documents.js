import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getDb, now } from './db.js';
import { config } from './config.js';
import { Errors } from './errors.js';
import { parsePdf } from './ingestion/pdf.js';
import { chunkPages } from './ingestion/chunker.js';
import { invalidateIndex } from './retrieval/retriever.js';

const sanitizeName = (name) =>
  path.basename(String(name || 'document.pdf')).replace(/[^\w.\- ()]+/g, '_').slice(0, 120) || 'document.pdf';

export function listDocuments(orgId) {
  return getDb()
    .prepare(
      `SELECT id, filename, size_bytes AS sizeBytes, page_count AS pageCount, chunk_count AS chunkCount, status, error, created_at AS createdAt
         FROM documents WHERE organization_id = ? ORDER BY created_at`
    )
    .all(orgId);
}

/**
 * Validate + ingest one PDF for an organization.
 * @param {{replaceId?: string}} opts  replace an existing document (counts against the limit only once)
 */
export async function ingestDocument(orgId, { buffer, originalName }, { replaceId } = {}) {
  const db = getDb();
  const filename = sanitizeName(originalName);
  if (!/\.pdf$/i.test(filename)) throw Errors.unprocessable('INVALID_PDF', `"${filename}" is not a PDF file.`);

  let replacing = null;
  if (replaceId) {
    replacing = db.prepare('SELECT id, storage_path FROM documents WHERE id = ? AND organization_id = ?').get(replaceId, orgId);
    if (!replacing) throw Errors.notFound('Document to replace was not found.');
  }

  const { count } = db.prepare('SELECT COUNT(*) AS count FROM documents WHERE organization_id = ?').get(orgId);
  if (!replacing && count >= config.limits.maxDocsPerOrg) {
    throw Errors.conflict(
      'DOCUMENT_LIMIT_REACHED',
      `Your knowledge base already has ${count} of ${config.limits.maxDocsPerOrg} documents. Delete or replace a document to upload another.`
    );
  }
  const dup = db
    .prepare('SELECT id FROM documents WHERE organization_id = ? AND lower(filename) = lower(?) AND id IS NOT ?')
    .get(orgId, filename, replacing?.id ?? null);
  if (dup) throw Errors.conflict('DUPLICATE_FILENAME', `A document named "${filename}" already exists. Use "Replace" to update it.`);

  // Validates size, magic bytes, page count, extractable text.
  const { pageCount, pages } = await parsePdf(buffer, filename);
  const chunks = chunkPages(pages);
  if (!chunks.length) throw Errors.unprocessable('PDF_PROCESSING_FAILED', `No usable text could be indexed from "${filename}".`);

  // Private storage outside any static directory; never served directly.
  const docId = crypto.randomUUID();
  const dir = path.join(config.dataDir, 'uploads', orgId);
  fs.mkdirSync(dir, { recursive: true });
  const storagePath = path.join(dir, `${docId}.pdf`);
  fs.writeFileSync(storagePath, buffer);

  try {
    db.exec('BEGIN');
    if (replacing) db.prepare('DELETE FROM documents WHERE id = ? AND organization_id = ?').run(replacing.id, orgId);
    db.prepare(
      `INSERT INTO documents (id, organization_id, filename, storage_path, size_bytes, page_count, chunk_count, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'ready', ?)`
    ).run(docId, orgId, filename, storagePath, buffer.length, pageCount, chunks.length, now());
    const ins = db.prepare(
      'INSERT INTO chunks (id, organization_id, document_id, page_number, chunk_index, heading, text) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    for (const c of chunks) ins.run(crypto.randomUUID(), orgId, docId, c.pageNumber, c.chunkIndex, c.heading, c.text);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    fs.rmSync(storagePath, { force: true });
    console.error('[ingest]', e);
    throw Errors.unprocessable('PDF_PROCESSING_FAILED', `"${filename}" could not be saved to the knowledge base. Please try again.`);
  }
  if (replacing) fs.rmSync(replacing.storage_path, { force: true });
  invalidateIndex(orgId);

  return { id: docId, filename, pageCount, chunkCount: chunks.length, sizeBytes: buffer.length, replaced: replacing?.id ?? null };
}

export function deleteDocument(orgId, docId) {
  const db = getDb();
  // organization_id in the WHERE clause: another org's document id simply "does not exist".
  const doc = db.prepare('SELECT id, storage_path FROM documents WHERE id = ? AND organization_id = ?').get(docId, orgId);
  if (!doc) throw Errors.notFound('Document not found.');
  db.prepare('DELETE FROM documents WHERE id = ? AND organization_id = ?').run(docId, orgId);
  fs.rmSync(doc.storage_path, { force: true });
  invalidateIndex(orgId);
}
