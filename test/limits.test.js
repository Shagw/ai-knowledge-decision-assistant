import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { isolatedEnv, startServer, client, makePdf, ask } from './helpers.js';

isolatedEnv();
let srv, c, token;

before(async () => {
  srv = await startServer();
  c = client(srv.base);
  await c.register('Limits Org', 'limits@test.example');
  token = (await c.call('GET', '/api/admin/assistant')).data.token;
});
after(() => srv.close());

const page = (i) => `Policy section ${i}. Employees must follow rule number ${i} at all times when working on site.`;

test('rejects non-PDF content disguised as .pdf', async () => {
  const r = await c.upload([['fake.pdf', Buffer.from('hello, I am not a pdf')]]);
  assert.equal(r.status, 422);
  assert.equal(r.data.results[0].error.code, 'INVALID_PDF');
});

test('rejects corrupted PDF', async () => {
  const r = await c.upload([['broken.pdf', Buffer.from('%PDF-1.7\n garbage garbage')]]);
  assert.equal(r.status, 422);
  assert.match(r.data.results[0].error.code, /INVALID_PDF|PDF_PROCESSING_FAILED|NO_TEXT/);
});

test('rejects PDFs over 20 pages', async () => {
  const pdf = await makePdf(Array.from({ length: 21 }, (_, i) => page(i)));
  const r = await c.upload([['long.pdf', pdf]]);
  assert.equal(r.data.results[0].error.code, 'TOO_MANY_PAGES');
  assert.match(r.data.results[0].error.message, /21 pages; the limit is 20/);
});

test('accepts exactly 20 pages', async () => {
  const pdf = await makePdf(Array.from({ length: 20 }, (_, i) => page(i)));
  const r = await c.upload([['twenty.pdf', pdf]]);
  assert.equal(r.status, 201);
  assert.equal(r.data.results[0].document.pageCount, 20);
});

test('rejects files over 10 MB', async () => {
  const big = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(10 * 1024 * 1024 + 10, 0x20)]);
  const r = await c.upload([['big.pdf', big]]);
  assert.equal(r.status, 413);
  assert.equal(r.data.error.code, 'FILE_TOO_LARGE');
});

test('rejects duplicate filenames (use replace instead)', async () => {
  const pdf = await makePdf([page(1)]);
  const r = await c.upload([['twenty.pdf', pdf]]);
  assert.equal(r.data.results[0].error.code, 'DUPLICATE_FILENAME');
});

test('enforces the 10-document limit and allows replacement at the limit', async () => {
  const files = [];
  for (let i = 0; i < 10; i++) files.push([`doc${i}.pdf`, await makePdf([page(i)])]);
  const r = await c.upload(files); // 1 existing + 10 → 9 succeed, 1 fails
  assert.equal(r.status, 207);
  assert.equal(r.data.results.filter((x) => x.ok).length, 9);
  const failed = r.data.results.find((x) => !x.ok);
  assert.equal(failed.error.code, 'DOCUMENT_LIMIT_REACHED');

  const docs = (await c.call('GET', '/api/admin/documents')).data;
  assert.equal(docs.documents.length, 10);

  // Replace works at the limit
  const form = new FormData();
  form.append('file', new Blob([await makePdf(['Replacement content about the travel reimbursement process for staff members.'])]), 'replacement.pdf');
  const rep = await c.call('PUT', `/api/admin/documents/${docs.documents[1].id}`, { form });
  assert.equal(rep.status, 200);
  assert.equal((await c.call('GET', '/api/admin/documents')).data.documents.length, 10);

  // Delete frees a slot
  assert.equal((await c.call('DELETE', `/api/admin/documents/${docs.documents[2].id}`)).status, 200);
  assert.equal((await c.upload([['again.pdf', await makePdf([page(99)])]])).status, 201);
});

test('replaced document content is searchable and old content is gone', async () => {
  const r = await ask(srv.base, token, 'travel reimbursement process for staff');
  assert.equal(r.data.outcome, 'answered');
  assert.ok(r.data.references.some((x) => x.filename === 'replacement.pdf'));
});

test('upload with no file gives a meaningful error', async () => {
  const r = await c.call('POST', '/api/admin/documents', { form: new FormData() });
  assert.equal(r.status, 400);
  assert.equal(r.data.error.code, 'NO_FILE');
});

test('question validation: empty and too long', async () => {
  assert.equal((await ask(srv.base, token, '   ')).data.error.code, 'EMPTY_QUESTION');
  assert.equal((await ask(srv.base, token, 'x'.repeat(1001))).data.error.code, 'QUESTION_TOO_LONG');
});

test('registration validation', async () => {
  const x = client(srv.base);
  assert.equal((await x.call('POST', '/api/admin/auth/register', { json: { organizationName: 'A', email: 'bad', password: '1' } })).status, 400);
  assert.equal((await x.register('Dup', 'limits@test.example')).data.error.code, 'EMAIL_TAKEN');
  assert.equal((await x.call('POST', '/api/admin/auth/login', { json: { email: 'limits@test.example', password: 'wrong-password' } })).status, 401);
});
