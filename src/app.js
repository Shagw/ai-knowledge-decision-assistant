import express from 'express';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import adminRoutes from './routes/admin.js';
import publicRoutes from './routes/public.js';
import { errorHandler, Errors } from './errors.js';
import { resolveAssistantToken } from './auth.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pub = path.join(root, 'public');

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'no-referrer');
    next();
  });

  app.use('/api/admin', (req, res, next) => {
    // Dashboard pages must not be framed by other sites; admin API is same-origin only.
    res.set('X-Frame-Options', 'DENY');
    next();
  }, adminRoutes);
  app.use('/api', publicRoutes);

  app.get('/health', (_req, res) => res.json({ ok: true }));

  // Assistant page: public, embeddable anywhere (frame-ancestors *), token validated server-side.
  app.get('/a/:token', (req, res) => {
    const org = resolveAssistantToken(req.params.token);
    res.set('Content-Security-Policy', 'frame-ancestors *');
    if (!org) return res.status(404).sendFile(path.join(pub, 'invalid-assistant.html'));
    res.sendFile(path.join(pub, 'chat.html'));
  });

  app.get(['/dashboard', '/dashboard.html'], (_req, res) => {
    res.set('X-Frame-Options', 'DENY');
    res.sendFile(path.join(pub, 'dashboard.html'));
  });

  app.use(express.static(pub, { index: 'index.html', extensions: ['html'] }));

  app.use('/api', (_req, _res, next) => next(Errors.notFound('Unknown API endpoint.')));
  app.use(errorHandler);
  return app;
}
