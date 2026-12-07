import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import PDFDocument from 'pdfkit';

/** Must be called before importing any src/ module (config is read at import time). */
export function isolatedEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kda-test-'));
  process.env.DATA_DIR = dir;
  process.env.LLM_PROVIDER = 'mock';
  process.env.GROQ_API_KEY = '';
  return dir;
}

export async function startServer() {
  const { createApp } = await import('../src/app.js');
  const app = createApp();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, close: () => new Promise((r) => server.close(r)) };
}

export function makePdf(pageTexts) {
  return new Promise((resolve) => {
    const doc = new PDFDocument({ size: 'A4' });
    const bufs = [];
    doc.on('data', (b) => bufs.push(b));
    doc.on('end', () => resolve(Buffer.concat(bufs)));
    pageTexts.forEach((t, i) => {
      if (i) doc.addPage();
      doc.text(t);
    });
    doc.end();
  });
}

export const samplePdf = (org, name) =>
  fs.readFileSync(path.resolve(import.meta.dirname, '..', 'sample-data', 'pdfs', org, name));

/** Small API client that keeps a session cookie. */
export function client(base) {
  let cookie = '';
  const call = async (method, p, { json, form, headers = {} } = {}) => {
    const h = { ...headers };
    if (cookie) h.cookie = cookie;
    let body;
    if (json !== undefined) {
      h['content-type'] = 'application/json';
      body = JSON.stringify(json);
    } else if (form) body = form;
    const res = await fetch(base + p, { method, headers: h, body });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const data = await res.json().catch(() => null);
    return { status: res.status, data };
  };
  return {
    call,
    async register(name, email) {
      return call('POST', '/api/admin/auth/register', { json: { organizationName: name, email, password: 'password123' } });
    },
    async upload(files) {
      const form = new FormData();
      for (const [name, buf] of files) form.append('files', new Blob([buf], { type: 'application/pdf' }), name);
      return call('POST', '/api/admin/documents', { form });
    },
  };
}

export async function ask(base, token, question) {
  const res = await fetch(`${base}/api/ask`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-assistant-token': token },
    body: JSON.stringify({ question }),
  });
  return { status: res.status, data: await res.json() };
}
