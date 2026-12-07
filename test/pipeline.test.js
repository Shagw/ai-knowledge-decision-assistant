/**
 * End-to-end decision flow with a scripted LLM: verifies the separation of
 * responsibilities — the LLM only structures the question and words the answer;
 * the verdict comes from System 1 models + application logic.
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { isolatedEnv, samplePdf } from './helpers.js';

isolatedEnv();
const { getDb, now } = await import('../src/db.js');
const { ingestDocument } = await import('../src/documents.js');
const { askPipeline } = await import('../src/pipeline/askPipeline.js');
const { setLLM } = await import('../src/llm/index.js');
const { AppError } = await import('../src/errors.js');

const org = { id: crypto.randomUUID(), name: 'Northbridge University' };

before(async () => {
  getDb()
    .prepare('INSERT INTO organizations (id, name, email, password_hash, assistant_token, token_rotated_at, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(org.id, org.name, 'p@test.example', 'x', 'ast_' + crypto.randomBytes(32).toString('base64url'), now(), now());
  await ingestDocument(org.id, { buffer: samplePdf('northbridge-university', 'Scholarship_Rules.pdf'), originalName: 'Scholarship_Rules.pdf' });
});

const Q4 = "I'm a third-year full-time student with a GPA of 3.6, no disciplinary record, and I already hold a sports scholarship. Am I eligible for the merit scholarship?";

/** What a well-behaved LLM returns for Q4 (structure only — no verdict). */
function q4Understanding(chunks) {
  const ref = (re) => chunks.find((c) => re.test(c.text))?.ref ?? 'S1';
  const merit = ref(/Merit Scholarship rewards/);
  const combo = ref(/not eligible for the Merit Scholarship unless/);
  return {
    intent: 'Check merit scholarship eligibility',
    question_type: 'decision',
    answerable_from_context: true,
    relevant_sources: [merit, combo],
    user_facts: [
      { name: 'year_of_study', value: 3 },
      { name: 'gpa', value: 3.6 },
      { name: 'enrollment_status', value: 'full-time' },
      { name: 'has_disciplinary_action', value: false },
      { name: 'has_sports_scholarship', value: true },
    ],
    decisions: [
      { id: 'D1', type: 'boolean', question: 'Year of study requirement', conditions: [{ fact: 'year_of_study', operator: 'gte', value: 2, source: merit }] },
      { id: 'D2', type: 'boolean', question: 'Academic requirement', conditions: [{ fact: 'gpa', operator: 'gte', value: 3.5, source: merit }] },
      {
        id: 'D3', type: 'boolean', question: 'Enrollment and conduct', combine: 'all',
        conditions: [{ fact: 'enrollment_status', operator: 'eq', value: 'full-time', source: merit }, { fact: 'has_disciplinary_action', operator: 'is_false', source: merit }],
      },
      {
        id: 'D4', type: 'boolean', question: 'Sports scholarship conflict rule',
        conditions: [{ combine: 'any', source: combo, conditions: [{ fact: 'has_sports_scholarship', operator: 'is_false' }, { fact: 'gpa', operator: 'gte', value: 3.8 }] }],
      },
      { id: 'D5', type: 'choice', question: 'Which merit tier?', options: [
        { label: 'Merit Gold', conditions: [{ fact: 'gpa', operator: 'gte', value: 3.8 }] },
        { label: 'Merit Silver', conditions: [{ fact: 'gpa', operator: 'gte', value: 3.5 }, { fact: 'gpa', operator: 'lt', value: 3.8 }] },
      ] },
      { id: 'D6', type: 'boolean', question: 'malformed spec from LLM', conditions: 'oops' },
    ],
    overall: { question: 'Eligible for Merit Scholarship?', combine: 'all', decision_ids: ['D1', 'D2', 'D3', 'D4'] },
    _model: 'scripted',
  };
}

test('multi-decision question: System 1 decides, LLM only phrases', async () => {
  let generateInput;
  setLLM({
    understand: async ({ chunks }) => q4Understanding(chunks),
    generate: async (input) => {
      generateInput = input;
      return { text: 'You are not eligible because of the sports scholarship rule [S1]. [S99]', model: 'scripted' };
    },
  });
  const r = await askPipeline(org, Q4);
  assert.equal(r.decision.verdict, 'no');
  const byId = Object.fromEntries(r.decision.decisions.map((d) => [d.id, d]));
  assert.equal(byId.D1.value, true);
  assert.equal(byId.D2.value, true);
  assert.equal(byId.D3.value, true);
  assert.equal(byId.D4.value, false);
  assert.equal(byId.D5.value, 'Merit Silver');
  assert.ok(!byId.D6, 'malformed decision spec is rejected before reaching System 1');

  // The LLM received the computed results, not the job of deciding
  assert.match(generateInput.decisionSummary, /OVERALL .* -> NO/);
  // Trace shows parallel System 1 execution and the route decision
  const exec = r.trace.find((s) => s.name === 'execute_decisions');
  assert.equal(exec.parallel, true);
  assert.equal(exec.output.length, 5);
  assert.equal(r.trace.find((s) => s.name === 'route').output.rejected_decision_specs.length, 1);
  // Hallucinated citation [S99] is stripped; references resolve to real pages
  assert.ok(!r.answer.includes('S99'));
  assert.ok(r.references.every((ref) => ref.filename === 'Scholarship_Rules.pdf' && ref.page >= 1));
});

test('missing facts → insufficient information → needs_review', async () => {
  setLLM({
    understand: async ({ chunks }) => {
      const u = q4Understanding(chunks);
      u.user_facts = [{ name: 'gpa', value: 3.7 }];
      return u;
    },
    generate: async () => ({ text: 'I need your year of study and enrollment status [S1].', model: 'scripted' }),
  });
  const r = await askPipeline(org, 'Can I get the merit scholarship? My GPA is 3.7.');
  assert.equal(r.decision.verdict, 'insufficient_information');
  assert.equal(r.outcome, 'needs_review');
  assert.ok(r.decision.missingFacts.includes('year_of_study'));
});

test('LLM answer-generation failure still returns the System 1 verdict', async () => {
  setLLM({
    understand: async ({ chunks }) => q4Understanding(chunks),
    generate: async () => {
      throw new AppError(502, 'LLM_UNAVAILABLE', 'The AI service is temporarily unavailable.');
    },
  });
  const r = await askPipeline(org, Q4);
  assert.equal(r.outcome, 'needs_review');
  assert.equal(r.decision.verdict, 'no');
  assert.match(r.answer, /answer is: no/);
  assert.ok(r.warning);
});

test('LLM understanding failure degrades to relevant passages with an error outcome', async () => {
  setLLM({
    understand: async () => {
      throw new AppError(503, 'LLM_RATE_LIMITED', 'The AI service is busy right now.');
    },
    generate: async () => assert.fail('should not be called'),
  });
  const r = await askPipeline(org, 'How much is the Sports Scholarship worth?');
  assert.equal(r.outcome, 'error');
  assert.equal(r.errorCode, 'LLM_RATE_LIMITED');
  assert.ok(r.references.length > 0);
});

test('LLM saying the context lacks the answer → no_answer, no generation call', async () => {
  let generated = false;
  setLLM({
    understand: async () => ({ question_type: 'direct_info', answerable_from_context: false, relevant_sources: [], user_facts: [], decisions: [], overall: null }),
    generate: async () => {
      generated = true;
    },
  });
  const r = await askPipeline(org, 'What scholarship deadline applies to students parking on campus?');
  assert.equal(r.outcome, 'no_answer');
  assert.equal(generated, false);
});

test('answerability gate stops unrelated questions before any LLM call', async () => {
  setLLM({ understand: async () => assert.fail('LLM must not be called'), generate: async () => assert.fail('LLM must not be called') });
  const r = await askPipeline(org, 'Who won the football world cup in 2018?');
  assert.equal(r.outcome, 'no_answer');
  assert.match(r.answer, /couldn't find information/);
});
