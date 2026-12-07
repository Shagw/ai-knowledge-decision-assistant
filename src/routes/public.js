import { Router } from 'express';
import { Errors, ah } from '../errors.js';
import { resolveAssistantToken } from '../auth.js';
import { askPipeline } from '../pipeline/askPipeline.js';

/**
 * Public (visitor-facing) API. Authenticated ONLY by the assistant token, which
 * identifies exactly one organization. The token grants nothing else: it is not a
 * session and is never accepted by /api/admin/*.
 */
const router = Router();

// The widget may be embedded on any customer website → permissive CORS, no cookies.
router.use((req, res, next) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Headers', 'Content-Type, X-Assistant-Token');
  res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// Very small in-memory rate limiter per token+IP (abuse protection for the public endpoint).
const hits = new Map();
function rateLimit(key, max = 30, windowMs = 60_000) {
  const t = Date.now();
  const arr = (hits.get(key) ?? []).filter((x) => t - x < windowMs);
  arr.push(t);
  hits.set(key, arr);
  if (arr.length > max) throw Errors.badRequest('RATE_LIMITED', 'Too many questions in a short time. Please wait a minute and try again.');
}

const tokenFrom = (req) => req.get('X-Assistant-Token') || req.body?.token || req.query?.token;

router.get('/assistant-info', (req, res) => {
  const org = resolveAssistantToken(tokenFrom(req));
  if (!org) throw Errors.invalidToken();
  // Only the public display name is revealed.
  res.json({ organizationName: org.name });
});

router.post('/ask', ah(async (req, res) => {
  const org = resolveAssistantToken(tokenFrom(req));
  if (!org) throw Errors.invalidToken();
  rateLimit(`${org.id}:${req.ip}`);
  const result = await askPipeline(org, req.body?.question);
  res.json(result);
}));

export default router;
