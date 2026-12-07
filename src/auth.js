import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { getDb, now } from './db.js';
import { config } from './config.js';
import { Errors } from './errors.js';

export const SESSION_COOKIE = 'kda_session';

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

/** 32 random bytes, URL-safe. Carries no information about the org, its credentials or its documents. */
export const newAssistantToken = () => `ast_${crypto.randomBytes(32).toString('base64url')}`;

export async function hashPassword(pw) {
  return bcrypt.hash(pw, 10);
}

export async function verifyPassword(pw, hash) {
  return bcrypt.compare(pw, hash);
}

export function createSession(organizationId) {
  const raw = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + config.sessionTtlHours * 3600 * 1000);
  // Only the hash is stored, so a leaked DB does not leak live sessions.
  getDb()
    .prepare('INSERT INTO sessions (id, organization_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
    .run(sha256(raw), organizationId, expires.toISOString(), now());
  return { raw, expires };
}

export function destroySession(raw) {
  if (raw) getDb().prepare('DELETE FROM sessions WHERE id = ?').run(sha256(raw));
}

export function setSessionCookie(res, { raw, expires }) {
  res.cookie(SESSION_COOKIE, raw, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.publicBaseUrl.startsWith('https://'),
    expires,
    path: '/',
  });
}

/**
 * Admin guard. Only a valid session cookie grants access. Assistant tokens are a
 * different credential type and are never accepted here (they live in a different
 * table/column and are only checked by the public /api/ask route).
 */
export function requireSession(req, _res, next) {
  const raw = req.cookies?.[SESSION_COOKIE];
  if (!raw) return next(Errors.unauthorized());
  const row = getDb()
    .prepare(
      `SELECT s.organization_id, s.expires_at, o.name, o.email
         FROM sessions s JOIN organizations o ON o.id = s.organization_id
        WHERE s.id = ?`
    )
    .get(sha256(raw));
  if (!row || new Date(row.expires_at) < new Date()) {
    destroySession(raw);
    return next(Errors.unauthorized('Your session has expired. Please log in again.'));
  }
  req.org = { id: row.organization_id, name: row.name, email: row.email };
  next();
}

/** Resolve an assistant token to its organization (server-side validation). */
export function resolveAssistantToken(token) {
  if (typeof token !== 'string' || !/^ast_[A-Za-z0-9_-]{20,}$/.test(token)) return null;
  const row = getDb().prepare('SELECT id, name FROM organizations WHERE assistant_token = ?').get(token);
  return row ? { id: row.id, name: row.name } : null;
}
