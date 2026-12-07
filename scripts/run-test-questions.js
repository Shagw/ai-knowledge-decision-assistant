/**
 * Runs sample-data/test-questions.json against a running server and checks expectations.
 *   npm run seed && npm start      (in one terminal)
 *   npm run eval:questions         (in another)
 * Uses the demo org logins from scripts/seed.js to fetch each org's current assistant token.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = (process.env.PUBLIC_BASE_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, '');
const LOGINS = {
  'northbridge-university': ['admin@northbridge.example', 'northbridge123'],
  'acme-logistics': ['hr@acme.example', 'acmelogistics123'],
};

async function tokenFor(org) {
  const [email, password] = LOGINS[org];
  const login = await fetch(`${base}/api/admin/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
  if (!login.ok) throw new Error(`Login failed for ${org}. Did you run "npm run seed"?`);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  return (await (await fetch(`${base}/api/admin/assistant`, { headers: { cookie } })).json()).token;
}

const questions = JSON.parse(fs.readFileSync(path.join(root, 'sample-data/test-questions.json'), 'utf8'));
const only = process.argv[2];
// Groq's free tier allows ~8k tokens/minute per model; pace requests so the run reflects normal visitor traffic.
const delayMs = Number(process.env.EVAL_DELAY_MS ?? 7000);
const tokens = {};
let pass = 0;
const rows = [];

for (const [i, q] of questions.filter((x) => !only || x.id === only).entries()) {
  if (i > 0 && delayMs) await new Promise((r) => setTimeout(r, delayMs));
  tokens[q.org] ??= await tokenFor(q.org);
  const t0 = Date.now();
  const res = await fetch(`${base}/api/ask`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-assistant-token': tokens[q.org] }, body: JSON.stringify({ question: q.question }) });
  const r = await res.json();
  const problems = [];
  if (!res.ok) problems.push(`HTTP ${res.status}: ${r.error?.message}`);
  else {
    if (q.expect.outcome && r.outcome !== q.expect.outcome) problems.push(`outcome ${r.outcome} ≠ ${q.expect.outcome}`);
    if (q.expect.verdict && r.decision?.verdict !== q.expect.verdict) problems.push(`verdict ${r.decision?.verdict ?? 'none'} ≠ ${q.expect.verdict}`);
    for (const m of q.expect.mustMention ?? []) if (!r.answer.toLowerCase().includes(m.toLowerCase())) problems.push(`answer missing "${m}"`);
    for (const s of q.expect.sources ?? []) if (!r.references.some((x) => x.filename === s)) problems.push(`no reference to ${s}`);
  }
  const ok = problems.length === 0;
  if (ok) pass++;
  rows.push({ id: q.id, ok, ms: Date.now() - t0 });
  console.log(`\n${ok ? '✅' : '❌'} ${q.id} [${q.org} · ${q.category}] ${q.question}`);
  if (res.ok) {
    console.log(`   outcome=${r.outcome} type=${r.questionType}${r.decision ? ` verdict=${r.decision.verdict}` : ''} (${r.latencyMs} ms)`);
    if (r.decision) for (const d of r.decision.decisions) console.log(`   · ${d.id} ${d.type} "${d.question}" → ${JSON.stringify(d.value)}`);
    console.log(`   ${r.answer.replace(/\n+/g, '\n   ')}`);
    if (r.references.length) console.log(`   sources: ${r.references.map((x) => x.label).join('; ')}`);
  }
  for (const p of problems) console.log(`   ⚠ ${p}`);
}
console.log(`\n${pass}/${rows.length} questions met expectations.`);
