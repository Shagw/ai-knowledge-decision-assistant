import { Router } from 'express';
import crypto from 'node:crypto';
import multer from 'multer';
import { z } from 'zod';
import { getDb, now } from '../db.js';
import { config } from '../config.js';
import { Errors, ah } from '../errors.js';
import {
  hashPassword, verifyPassword, createSession, destroySession, setSessionCookie,
  requireSession, newAssistantToken, SESSION_COOKIE,
} from '../auth.js';
import { listDocuments, ingestDocument, deleteDocument } from '../documents.js';

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.limits.maxBytesPerPdf, files: config.limits.maxDocsPerOrg },
});

const RegisterBody = z.object({
  organizationName: z.string().trim().min(2, 'Organization name must be at least 2 characters.').max(80),
  email: z.string().trim().toLowerCase().email('Please enter a valid email address.'),
  password: z.string().min(8, 'Password must be at least 8 characters.').max(200),
});
const LoginBody = z.object({ email: z.string().trim().toLowerCase(), password: z.string() });

const parse = (schema, body) => {
  const r = schema.safeParse(body ?? {});
  if (!r.success) throw Errors.badRequest('VALIDATION_ERROR', r.error.issues[0].message);
  return r.data;
};

export const assistantUrl = (token) => `${config.publicBaseUrl}/a/${token}`;
export const embedCode = (token) => ({
  iframe: `<iframe src="${config.publicBaseUrl}/a/${token}?embed=1" title="AI assistant" style="width:100%;max-width:420px;height:600px;border:1px solid #e5e7eb;border-radius:12px" loading="lazy"></iframe>`,
  script: `<script src="${config.publicBaseUrl}/embed.js" data-assistant-token="${token}" async></script>`,
});

// ---------- account ----------
router.post('/auth/register', ah(async (req, res) => {
  const body = parse(RegisterBody, req.body);
  const db = getDb();
  if (db.prepare('SELECT 1 FROM organizations WHERE email = ?').get(body.email)) {
    throw Errors.conflict('EMAIL_TAKEN', 'An account with this email already exists. Please log in.');
  }
  const id = crypto.randomUUID();
  db.prepare(
    'INSERT INTO organizations (id, name, email, password_hash, assistant_token, token_rotated_at, created_at) VALUES (?,?,?,?,?,?,?)'
  ).run(id, body.organizationName, body.email, await hashPassword(body.password), newAssistantToken(), now(), now());
  setSessionCookie(res, createSession(id));
  res.status(201).json({ organization: { id, name: body.organizationName, email: body.email } });
}));

router.post('/auth/login', ah(async (req, res) => {
  const body = parse(LoginBody, req.body);
  const org = getDb().prepare('SELECT id, name, email, password_hash FROM organizations WHERE email = ?').get(body.email);
  if (!org || !(await verifyPassword(body.password, org.password_hash))) {
    throw Errors.unauthorized('Incorrect email or password.');
  }
  setSessionCookie(res, createSession(org.id));
  res.json({ organization: { id: org.id, name: org.name, email: org.email } });
}));

router.post('/auth/logout', (req, res) => {
  destroySession(req.cookies?.[SESSION_COOKIE]);
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  res.json({ ok: true });
});

// Everything below requires an authenticated org session.
router.use(requireSession);

router.get('/me', (req, res) => res.json({ organization: req.org }));

// ---------- knowledge base ----------
router.get('/documents', (req, res) => {
  const docs = listDocuments(req.org.id);
  res.json({
    documents: docs,
    limits: {
      maxDocuments: config.limits.maxDocsPerOrg,
      maxPagesPerPdf: config.limits.maxPagesPerPdf,
      maxBytesPerPdf: config.limits.maxBytesPerPdf,
      used: docs.length,
    },
  });
});

router.post('/documents', upload.array('files'), ah(async (req, res) => {
  const files = req.files ?? [];
  if (!files.length) throw Errors.badRequest('NO_FILE', 'Please choose at least one PDF to upload.');
  const results = [];
  // Sequential so the document-count limit is enforced accurately per file.
  for (const f of files) {
    try {
      const doc = await ingestDocument(req.org.id, { buffer: f.buffer, originalName: f.originalname });
      results.push({ filename: doc.filename, ok: true, document: doc });
    } catch (e) {
      if (!e.status) throw e;
      results.push({ filename: f.originalname, ok: false, error: { code: e.code, message: e.message } });
    }
  }
  const status = results.every((r) => r.ok) ? 201 : results.some((r) => r.ok) ? 207 : results[0].error.code === 'DOCUMENT_LIMIT_REACHED' ? 409 : 422;
  res.status(status).json({ results });
}));

router.put('/documents/:id', upload.single('file'), ah(async (req, res) => {
  if (!req.file) throw Errors.badRequest('NO_FILE', 'Please choose a PDF to upload.');
  const doc = await ingestDocument(req.org.id, { buffer: req.file.buffer, originalName: req.file.originalname }, { replaceId: req.params.id });
  res.json({ document: doc });
}));

router.delete('/documents/:id', (req, res) => {
  deleteDocument(req.org.id, req.params.id);
  res.json({ ok: true });
});

// ---------- assistant ----------
router.get('/assistant', (req, res) => {
  const row = getDb().prepare('SELECT assistant_token, token_rotated_at FROM organizations WHERE id = ?').get(req.org.id);
  res.json({ url: assistantUrl(row.assistant_token), token: row.assistant_token, rotatedAt: row.token_rotated_at, embed: embedCode(row.assistant_token) });
});

router.post('/assistant/regenerate', (req, res) => {
  const token = newAssistantToken();
  getDb().prepare('UPDATE organizations SET assistant_token = ?, token_rotated_at = ? WHERE id = ?').run(token, now(), req.org.id);
  res.json({ url: assistantUrl(token), token, rotatedAt: now(), embed: embedCode(token) });
});

// ---------- usage ----------
router.get('/usage', (req, res) => {
  const db = getDb();
  const rows = db.prepare('SELECT outcome, COUNT(*) AS n FROM questions WHERE organization_id = ? GROUP BY outcome').all(req.org.id);
  const by = Object.fromEntries(rows.map((r) => [r.outcome, r.n]));
  const types = db.prepare('SELECT question_type AS type, COUNT(*) AS n FROM questions WHERE organization_id = ? GROUP BY question_type').all(req.org.id);
  const recent = db
    .prepare('SELECT id, question, question_type AS type, outcome, latency_ms AS latencyMs, created_at AS createdAt FROM questions WHERE organization_id = ? ORDER BY created_at DESC LIMIT 15')
    .all(req.org.id);
  res.json({
    totals: {
      asked: rows.reduce((s, r) => s + r.n, 0),
      answered: by.answered ?? 0,
      noAnswer: by.no_answer ?? 0,
      needsReview: by.needs_review ?? 0,
      errors: by.error ?? 0,
    },
    byType: types,
    recent,
  });
});

router.get('/usage/:id/trace', (req, res) => {
  const row = getDb().prepare('SELECT trace_json FROM questions WHERE id = ? AND organization_id = ?').get(req.params.id, req.org.id);
  if (!row) throw Errors.notFound();
  res.json({ trace: JSON.parse(row.trace_json || '[]') });
});

export default router;
