import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { evaluateCondition } from '../src/system1/conditions.js';
import { booleanModel, choiceModel, scoreModel, answerabilityModel } from '../src/system1/models.js';
import { classifyQuestion } from '../src/system1/classifier.js';
import { executeDecisions } from '../src/system1/engine.js';
import { combineDecisions } from '../src/pipeline/combiner.js';

const facts = { year_of_study: 3, gpa: 3.6, has_sports_scholarship: true, enrollment: 'full-time' };

test('leaf operators with type coercion', () => {
  const r = (c, f = facts) => evaluateCondition(c, f).result;
  assert.equal(r({ fact: 'gpa', operator: 'gte', value: 3.5 }), true);
  assert.equal(r({ fact: 'gpa', operator: 'gte', value: '3.8' }), false);
  assert.equal(r({ fact: 'Year of Study', operator: 'gte', value: 2 }), true); // key normalisation
  assert.equal(r({ fact: 'year_of_study', operator: 'gte', value: 2 }, { year_of_study: 'third year' }), true);
  assert.equal(r({ fact: 'has_sports_scholarship', operator: 'is_false' }), false);
  assert.equal(r({ fact: 'enrollment', operator: 'eq', value: 'Full-Time' }), true);
  assert.equal(r({ fact: 'enrollment', operator: 'in', value: ['part-time', 'full-time'] }), true);
  assert.equal(r({ fact: 'gpa', operator: 'between', value: [3.5, 3.8] }), true);
  assert.equal(r({ fact: 'income', operator: 'lt', value: 50000 }, { income: '$40k' }), true);
  assert.equal(r({ fact: 'disciplinary_action', operator: 'is_false' }), 'unknown');
});

test('Kleene logic: unknown only matters if nothing decides the group', () => {
  const any = { combine: 'any', conditions: [{ fact: 'has_sports_scholarship', operator: 'is_false' }, { fact: 'gpa', operator: 'gte', value: 3.8 }] };
  assert.equal(evaluateCondition(any, facts).result, false);
  assert.equal(evaluateCondition(any, { ...facts, gpa: 3.9 }).result, true);
  const all = { combine: 'all', conditions: [{ fact: 'gpa', operator: 'gte', value: 4 }, { fact: 'missing', operator: 'eq', value: 1 }] };
  assert.equal(evaluateCondition(all, facts).result, false); // false dominates unknown
});

test('boolean model reports missing facts', () => {
  const out = booleanModel({ conditions: [{ fact: 'gpa', operator: 'gte', value: 3.5 }, { fact: 'disciplinary_action', operator: 'is_false' }] }, facts);
  assert.equal(out.value, 'unknown');
  assert.deepEqual(out.missingFacts, ['disciplinary_action']);
});

test('choice model picks the most specific fully-satisfied option', () => {
  const d = {
    options: [
      { label: 'Merit Silver', conditions: [{ fact: 'gpa', operator: 'gte', value: 3.5 }, { fact: 'gpa', operator: 'lt', value: 3.8 }] },
      { label: 'Merit Gold', conditions: [{ fact: 'gpa', operator: 'gte', value: 3.8 }] },
    ],
  };
  assert.equal(choiceModel(d, { gpa: 3.6 }).value, 'Merit Silver');
  assert.equal(choiceModel(d, { gpa: 3.9 }).value, 'Merit Gold');
  assert.equal(choiceModel(d, { gpa: 3.0 }).value, 'none');
  const u = choiceModel(d, {});
  assert.equal(u.value, 'unknown');
  assert.deepEqual(u.missingFacts, ['gpa']);
});

test('score model weights criteria and gives an optimistic upper bound', () => {
  const out = scoreModel(
    {
      conditions: [
        { fact: 'gpa', operator: 'gte', value: 3.5, weight: 2 },
        { fact: 'year_of_study', operator: 'gte', value: 2, weight: 1 },
        { fact: 'volunteering_hours', operator: 'gte', value: 20, weight: 1 },
      ],
    },
    facts
  );
  assert.equal(out.value, 0.75);
  assert.equal(out.upperBound, 1);
  assert.equal(out.band, 'moderate');
});

test('decisions execute concurrently and failures are isolated', async () => {
  const decisions = [
    { id: 'D1', type: 'boolean', question: 'gpa', conditions: [{ fact: 'gpa', operator: 'gte', value: 3.5 }] },
    { id: 'D2', type: 'boolean', question: 'bad op', conditions: [{ fact: 'gpa', operator: 'nope', value: 1 }] },
    { id: 'D3', type: 'choice', question: 'tier', options: [{ label: 'A', conditions: [] }, { label: 'B', conditions: [{ fact: 'x', operator: 'exists' }] }] },
  ];
  const res = await executeDecisions(decisions, facts);
  assert.equal(res[0].status, 'ok');
  assert.equal(res[0].value, true);
  assert.equal(res[1].status, 'error');
  assert.equal(res[2].value, 'A');
  const combined = combineDecisions(res, { question: 'overall', combine: 'all', decision_ids: ['D1', 'D2', 'D3'] });
  assert.equal(combined.verdict, 'insufficient_information');
  assert.deepEqual(combined.failedModels, ['D2']);
});

test('combiner: one failing independent requirement makes the overall answer "no"', () => {
  const results = [
    { id: 'D1', type: 'boolean', status: 'ok', value: true, missingFacts: [] },
    { id: 'D2', type: 'boolean', status: 'ok', value: false, missingFacts: [] },
    { id: 'D3', type: 'score', status: 'ok', value: 0.9, upperBound: 0.9, missingFacts: [] },
  ];
  const c = combineDecisions(results, { question: 'eligible?', combine: 'all', decision_ids: ['D1', 'D2', 'D3'] });
  assert.equal(c.verdict, 'no');
  assert.deepEqual(c.blocking, ['D2']);
  assert.equal(combineDecisions(results, { question: 'any', combine: 'any', decision_ids: ['D1', 'D2'] }).verdict, 'yes');
});

test('question classifier labels every sample test question correctly', () => {
  const qs = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../sample-data/test-questions.json'), 'utf8'));
  const map = { multi_condition_decision: 'decision' };
  for (const q of qs.filter((q) => ['direct_info', 'policy', 'procedural', 'comparison', 'multi_condition_decision'].includes(q.category))) {
    assert.equal(classifyQuestion(q.question).label, map[q.category] ?? q.category, q.question);
  }
});

test('answerability model rejects empty retrieval and accepts strong matches', () => {
  assert.equal(answerabilityModel({ chunks: [], queryTerms: ['x'] }).answerable, false);
  const strong = answerabilityModel({ queryTerms: ['a', 'b'], chunks: [{ score: 9, coverage: 0.9, matchedTerms: ['a', 'b'] }] });
  assert.equal(strong.answerable, true);
  const weak = answerabilityModel({ queryTerms: ['a', 'b', 'c', 'd'], chunks: [{ score: 1.2, coverage: 0.1, matchedTerms: ['a'] }] });
  assert.equal(weak.answerable, false);
});
