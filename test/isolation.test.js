/**
 * Multi-tenant isolation tests (assignment §11: "Explicitly test isolation").
 * Two organizations with different knowledge bases; every access path is checked.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { isolatedEnv, startServer, client, samplePdf, ask } from './helpers.js';

isolatedEnv();
let srv, uni, acme, uniToken, acmeToken, uniDocs, acmeDocs;

before(async () => {
  srv = await startServer();
  uni = client(srv.base);
  acme = client(srv.base);
  assert.equal((await uni.register('Northbridge University', 'uni@test.example')).status, 201);
  assert.equal((await acme.register('Acme Logistics', 'acme@test.example')).status, 201);

  const u = await uni.upload([
    ['Scholarship_Rules.pdf', samplePdf('northbridge-university', 'Scholarship_Rules.pdf')],
    ['Hostel_Policy.pdf', samplePdf('northbridge-university', 'Hostel_Policy.pdf')],
  ]);
  assert.equal(u.status, 201);
  const a = await acme.upload([
    ['Leave_Policy.pdf', samplePdf('acme-logistics', 'Leave_Policy.pdf')],
    ['Travel_Expense_Policy.pdf', samplePdf('acme-logistics', 'Travel_Expense_Policy.pdf')],
  ]);
  assert.equal(a.status, 201);

  uniToken = (await uni.call('GET', '/api/admin/assistant')).data.token;
  acmeToken = (await acme.call('GET', '/api/admin/assistant')).data.token;
  uniDocs = (await uni.call('GET', '/api/admin/documents')).data.documents;
  acmeDocs = (await acme.call('GET', '/api/admin/documents')).data.documents;
});
after(() => srv.close());

test('each organization only lists its own documents', () => {
  assert.deepEqual(uniDocs.map((d) => d.filename).sort(), ['Hostel_Policy.pdf', 'Scholarship_Rules.pdf']);
  assert.deepEqual(acmeDocs.map((d) => d.filename).sort(), ['Leave_Policy.pdf', 'Travel_Expense_Policy.pdf']);
});

test('assistant tokens are unique per organization and reveal nothing', () => {
  assert.notEqual(uniToken, acmeToken);
  for (const t of [uniToken, acmeToken]) {
    assert.match(t, /^ast_[A-Za-z0-9_-]{40,}$/);
    assert.ok(!/uni|acme|password|scholarship/i.test(t));
  }
});

test("each assistant answers from its own organization's documents", async () => {
  const r1 = await ask(srv.base, uniToken, 'How much is the Sports Scholarship worth per year?');
  assert.equal(r1.status, 200);
  assert.equal(r1.data.outcome, 'answered');
  assert.ok(r1.data.references.every((r) => r.filename === 'Scholarship_Rules.pdf' || r.filename === 'Hostel_Policy.pdf'));

  const r2 = await ask(srv.base, acmeToken, 'How many weeks of paid parental leave does a primary caregiver get?');
  assert.equal(r2.data.outcome, 'answered');
  assert.ok(r2.data.references.some((r) => r.filename === 'Leave_Policy.pdf'));
});

test("an assistant never uses another organization's documents", async () => {
  // Northbridge content asked to Acme's assistant, and vice versa
  const cross1 = await ask(srv.base, acmeToken, 'What is the minimum GPA for the Merit Scholarship?');
  assert.equal(cross1.data.outcome, 'no_answer');
  assert.equal(cross1.data.references.length, 0);

  const cross2 = await ask(srv.base, uniToken, 'How many weeks of paid parental leave does a primary caregiver get?');
  assert.equal(cross2.data.outcome, 'no_answer');

  // Retrieval layer itself: Acme's index cannot surface any Northbridge chunk even for an exact-text query
  const { retrieve } = await import('../src/retrieval/retriever.js');
  const { getDb } = await import('../src/db.js');
  const acmeOrgId = getDb().prepare("SELECT id FROM organizations WHERE email='acme@test.example'").get().id;
  const res = retrieve(acmeOrgId, 'The Merit Scholarship rewards academic excellence cumulative GPA of at least 3.5 Sports Scholarship');
  assert.ok(res.chunks.every((c) => acmeDocs.some((d) => d.id === c.documentId)));
});

test('admin APIs reject assistant tokens and anonymous requests', async () => {
  for (const p of ['/api/admin/documents', '/api/admin/assistant', '/api/admin/usage', '/api/admin/me']) {
    const r = await fetch(srv.base + p, { headers: { 'x-assistant-token': uniToken } });
    assert.equal(r.status, 401, p);
    const r2 = await fetch(`${srv.base}${p}?token=${uniToken}`);
    assert.equal(r2.status, 401, p);
  }
  const del = await fetch(`${srv.base}/api/admin/documents/${uniDocs[0].id}`, { method: 'DELETE', headers: { 'x-assistant-token': uniToken } });
  assert.equal(del.status, 401);
});

test("an organization cannot delete, replace or trace another organization's data", async () => {
  const del = await acme.call('DELETE', `/api/admin/documents/${uniDocs[0].id}`);
  assert.equal(del.status, 404);

  const form = new FormData();
  form.append('file', new Blob([samplePdf('acme-logistics', 'Remote_Work_Policy.pdf')]), 'Remote_Work_Policy.pdf');
  const rep = await acme.call('PUT', `/api/admin/documents/${uniDocs[0].id}`, { form });
  assert.equal(rep.status, 404);

  const uniUsage = (await uni.call('GET', '/api/admin/usage')).data;
  const qid = uniUsage.recent[0].id;
  assert.equal((await acme.call('GET', `/api/admin/usage/${qid}/trace`)).status, 404);

  // Northbridge still has both documents
  assert.equal((await uni.call('GET', '/api/admin/documents')).data.documents.length, 2);
});

test('usage statistics are per organization', async () => {
  const u = (await uni.call('GET', '/api/admin/usage')).data;
  const a = (await acme.call('GET', '/api/admin/usage')).data;
  assert.ok(u.recent.every((q) => !/caregiver/.test(q.question) || q.outcome === 'no_answer'));
  assert.ok(a.recent.some((q) => /parental/.test(q.question)));
  assert.ok(!a.recent.some((q) => /Sports Scholarship worth/.test(q.question)));
});

test('uploaded PDFs are never publicly served', async () => {
  for (const p of ['/uploads/', '/data/app.db', `/data/uploads/${uniDocs[0].id}.pdf`, '/../data/app.db']) {
    const r = await fetch(srv.base + p);
    assert.notEqual(r.status, 200, p);
  }
});

test('regenerating a token revokes the old one immediately', async () => {
  const old = uniToken;
  const r = await uni.call('POST', '/api/admin/assistant/regenerate');
  assert.equal(r.status, 200);
  assert.notEqual(r.data.token, old);
  assert.equal((await ask(srv.base, old, 'hostel fees?')).status, 401);
  assert.equal((await ask(srv.base, r.data.token, 'What are the hostel room fees?')).status, 200);
  assert.equal((await fetch(`${srv.base}/a/${old}`)).status, 404);
  uniToken = r.data.token;
});

test('invalid and missing assistant tokens are rejected', async () => {
  assert.equal((await ask(srv.base, 'ast_doesnotexist_doesnotexist_doesnotexist', 'hi')).data.error.code, 'INVALID_ASSISTANT_TOKEN');
  const r = await fetch(`${srv.base}/api/ask`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"question":"hi"}' });
  assert.equal(r.status, 401);
});

test('a session of one org cannot be used to impersonate another (logout invalidates session)', async () => {
  assert.equal((await uni.call('GET', '/api/admin/me')).data.organization.name, 'Northbridge University');
  await uni.call('POST', '/api/admin/auth/logout');
  assert.equal((await uni.call('GET', '/api/admin/me')).status, 401);
});
