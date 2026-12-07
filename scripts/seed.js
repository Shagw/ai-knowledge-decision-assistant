/**
 * Seeds two demo organizations with their sample PDFs.
 *   npm run seed            (idempotent: existing demo orgs are reset)
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { getDb, now } from '../src/db.js';
import { hashPassword, newAssistantToken } from '../src/auth.js';
import { ingestDocument } from '../src/documents.js';
import { config } from '../src/config.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const DEMO_ORGS = [
  { slug: 'northbridge-university', name: 'Northbridge University', email: 'admin@northbridge.example', password: 'northbridge123' },
  { slug: 'acme-logistics', name: 'Acme Logistics', email: 'hr@acme.example', password: 'acmelogistics123' },
];

const db = getDb();
for (const o of DEMO_ORGS) {
  const existing = db.prepare('SELECT id FROM organizations WHERE email = ?').get(o.email);
  if (existing) {
    const docs = db.prepare('SELECT storage_path FROM documents WHERE organization_id = ?').all(existing.id);
    docs.forEach((d) => fs.rmSync(d.storage_path, { force: true }));
    db.prepare('DELETE FROM organizations WHERE id = ?').run(existing.id);
  }
  const id = crypto.randomUUID();
  const token = newAssistantToken();
  db.prepare(
    'INSERT INTO organizations (id, name, email, password_hash, assistant_token, token_rotated_at, created_at) VALUES (?,?,?,?,?,?,?)'
  ).run(id, o.name, o.email, await hashPassword(o.password), token, now(), now());

  const dir = path.join(root, 'sample-data', 'pdfs', o.slug);
  if (!fs.existsSync(dir)) {
    console.error(`Missing ${dir}. Run "npm run sample:pdfs" first.`);
    process.exit(1);
  }
  console.log(`\n${o.name}`);
  console.log(`  login:     ${o.email} / ${o.password}`);
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.pdf')).sort()) {
    const doc = await ingestDocument(id, { buffer: fs.readFileSync(path.join(dir, f)), originalName: f });
    console.log(`  ingested:  ${doc.filename} (${doc.pageCount} pages, ${doc.chunkCount} chunks)`);
  }
  console.log(`  assistant: ${config.publicBaseUrl}/a/${token}`);
}
console.log('\nDone.');
