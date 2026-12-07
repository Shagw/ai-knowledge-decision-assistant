import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

/**
 * Schema. Every tenant-owned table carries organization_id and every query
 * in the codebase filters on it — this is the core of tenant isolation.
 */
export const SCHEMA = `
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS organizations (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  email           TEXT NOT NULL UNIQUE,
  password_hash   TEXT NOT NULL,
  assistant_token TEXT NOT NULL UNIQUE,
  token_rotated_at TEXT NOT NULL,
  created_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id              TEXT PRIMARY KEY,          -- sha256 of the cookie value
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  expires_at      TEXT NOT NULL,
  created_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS documents (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  filename        TEXT NOT NULL,
  storage_path    TEXT NOT NULL,
  size_bytes      INTEGER NOT NULL,
  page_count      INTEGER NOT NULL,
  chunk_count     INTEGER NOT NULL DEFAULT 0,
  status          TEXT NOT NULL,             -- processing | ready | failed
  error           TEXT,
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_documents_org ON documents(organization_id);

CREATE TABLE IF NOT EXISTS chunks (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  document_id     TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  page_number     INTEGER NOT NULL,
  chunk_index     INTEGER NOT NULL,
  heading         TEXT,
  text            TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chunks_org ON chunks(organization_id);

CREATE TABLE IF NOT EXISTS questions (
  id              TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  question        TEXT NOT NULL,
  question_type   TEXT,
  outcome         TEXT NOT NULL,             -- answered | no_answer | needs_review | error
  latency_ms      INTEGER,
  trace_json      TEXT,
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_questions_org ON questions(organization_id);
`;

let db;

export function getDb() {
  if (db) return db;
  fs.mkdirSync(config.dataDir, { recursive: true });
  db = new DatabaseSync(path.join(config.dataDir, 'app.db'));
  db.exec(SCHEMA);
  return db;
}

/** For tests: open an isolated database at a specific path. */
export function openDb(file) {
  db = new DatabaseSync(file);
  db.exec(SCHEMA);
  return db;
}

export const now = () => new Date().toISOString();
