import crypto from 'node:crypto';
import { config } from '../config.js';
import { getDb, now } from '../db.js';
import { Errors } from '../errors.js';
import { retrieve } from '../retrieval/retriever.js';
import { classifyQuestion } from '../system1/classifier.js';
import { answerabilityModel } from '../system1/models.js';
import { executeDecisions } from '../system1/engine.js';
import { normKey } from '../system1/conditions.js';
import { Decision } from '../llm/schemas.js';
import { getLLM } from '../llm/index.js';
import { combineDecisions, summarizeDecisions } from './combiner.js';

/**
 * Question-processing pipeline (assignment §5):
 *
 *  Visitor question → [tenant already resolved from token]
 *    1. Validate input                                  (application logic)
 *    2. Classify question type                          (System 1: Naive Bayes — CLASSIFICATION)
 *    3. Retrieve org-scoped knowledge                   (BM25 over this org's chunks only)
 *    4. Answerability gate                              (System 1: logistic — SCORE)
 *    5. Understand / decompose                          (LLM #1 → validated JSON)
 *    6. Route: are structured decisions required?       (application logic)
 *    7. Execute decisions in parallel                   (System 1: BOOLEAN / CHOICE / SCORE)
 *    8. Combine decision results                        (application logic, Kleene logic)
 *    9. Generate answer from results + context          (LLM #2)
 *   10. Validate citations, build references, log usage (application logic)
 */
export async function askPipeline(org, rawQuestion) {
  const t0 = performance.now();
  const steps = [];
  const step = (name, kind, data, started) =>
    steps.push({ name, kind, ms: Number((performance.now() - started).toFixed(1)), ...data });

  // 1. Validate
  const question = typeof rawQuestion === 'string' ? rawQuestion.trim() : '';
  if (!question) throw Errors.badRequest('EMPTY_QUESTION', 'Please type a question.');
  if (question.length > config.limits.maxQuestionLength) {
    throw Errors.badRequest('QUESTION_TOO_LONG', `Questions are limited to ${config.limits.maxQuestionLength} characters.`);
  }

  // 2. Classification (System 1)
  let s = performance.now();
  const classifier = classifyQuestion(question);
  step('classify_question', 'system1', { model: classifier.model, output: { label: classifier.label, confidence: classifier.confidence } }, s);

  // 3. Retrieval — strictly within this organization
  s = performance.now();
  const topK = classifier.label === 'comparison' || classifier.label === 'decision' ? config.retrieval.topK + 2 : config.retrieval.topK;
  const retrieval = retrieve(org.id, question, { topK });
  step('retrieve', 'retrieval', {
    output: { chunks: retrieval.chunks.map((c) => ({ ref: c.ref, file: c.filename, page: c.page, score: c.score })), ...retrieval.stats },
  }, s);

  // 4. Answerability (System 1 score) — gate before spending LLM calls
  s = performance.now();
  const answerability = answerabilityModel(retrieval);
  step('answerability_gate', 'system1', { model: 'logistic@v1', output: answerability }, s);

  const finish = (payload) => finalize(org, question, classifier, payload, steps, t0);

  if (!answerability.answerable) {
    return finish({ outcome: 'no_answer', answer: noAnswerText(org), references: [] });
  }

  // 5. Understanding / decomposition (LLM #1)
  const llm = getLLM();
  s = performance.now();
  let understanding;
  try {
    understanding = await llm.understand({ question, chunks: retrieval.chunks, classifier });
    step('understand_decompose', 'llm', {
      model: understanding._model,
      output: {
        question_type: understanding.question_type,
        answerable_from_context: understanding.answerable_from_context,
        user_facts: understanding.user_facts,
        decisions: understanding.decisions.length,
      },
    }, s);
  } catch (err) {
    step('understand_decompose', 'llm', { error: err.code ?? err.message }, s);
    return finish(llmFailureFallback(err, retrieval.chunks));
  }

  // Decision specs extracted from the documents' rules prove the KB covers the topic, even if the
  // model flagged the question as unanswerable because the *user* left out details.
  if (!understanding.answerable_from_context && understanding.decisions.length === 0) {
    return finish({ outcome: 'no_answer', answer: noAnswerText(org), references: [] });
  }

  // 6. Routing — validate decision specs from the LLM; only well-formed ones reach System 1.
  const validRefs = new Set(retrieval.chunks.map((c) => c.ref));
  const decisions = [];
  const rejected = [];
  understanding.decisions.forEach((raw, i) => {
    const parsed = Decision.safeParse(raw);
    if (parsed.success) decisions.push({ ...parsed.data, id: parsed.data.id || `D${i + 1}` });
    else rejected.push({ index: i, issue: parsed.error.issues[0]?.message });
  });
  const facts = Object.fromEntries(understanding.user_facts.map((f) => [normKey(f.name), f.value]));
  const needsDecisions = decisions.length > 0;
  steps.push({
    name: 'route',
    kind: 'app',
    ms: 0,
    output: {
      structured_decisions_required: needsDecisions,
      reason: needsDecisions
        ? `${decisions.length} decision(s) extracted from document rules`
        : `question type "${understanding.question_type}" answered from retrieved text`,
      rejected_decision_specs: rejected,
    },
  });

  // 7 + 8. Execute System 1 decisions in parallel and combine
  let decisionResults = [];
  let combined = null;
  if (needsDecisions) {
    s = performance.now();
    decisionResults = await executeDecisions(decisions, facts);
    step('execute_decisions', 'system1', {
      parallel: true,
      facts,
      output: decisionResults.map((d) => ({ id: d.id, type: d.type, status: d.status, value: d.value, startedAtMs: d.startedAtMs, durationMs: d.durationMs })),
    }, s);

    s = performance.now();
    combined = combineDecisions(decisionResults, understanding.overall);
    step('combine_results', 'app', { output: combined }, s);
  }

  // 9. Answer generation (LLM #2)
  s = performance.now();
  const decisionSummary = needsDecisions ? summarizeDecisions(decisionResults, combined) : null;
  let generated;
  try {
    generated = await llm.generate({ question, chunks: retrieval.chunks, understanding, decisionSummary });
    step('generate_answer', 'llm', { model: generated.model }, s);
  } catch (err) {
    step('generate_answer', 'llm', { error: err.code ?? err.message }, s);
    if (combined) {
      // Decisions are still valid without the LLM: return a deterministic templated answer.
      return finish({
        outcome: 'needs_review',
        answer: templatedDecisionAnswer(combined, decisionResults),
        references: buildReferences(retrieval.chunks, collectDecisionSources(decisionResults)),
        decision: publicDecision(combined, decisionResults),
        warning: 'The AI writer is unavailable, so this answer was produced directly from the decision models.',
      });
    }
    return finish(llmFailureFallback(err, retrieval.chunks));
  }

  // 10. Grounding checks + references
  const text = normalizeLLMText(generated.text);
  if (/^\s*NO_ANSWER\b/.test(text) || (text.length < 40 && /NO_ANSWER/.test(text))) {
    return finish({ outcome: 'no_answer', answer: noAnswerText(org), references: [] });
  }
  const cited = [...new Set([...text.matchAll(/\[(S\d+)\]/g)].map((m) => m[1]))].filter((r) => validRefs.has(r));
  const cleaned = text.replace(/\[(S\d+)\]/g, (m, r) => (validRefs.has(r) ? m : '')); // drop hallucinated refs
  const refIds = cited.length
    ? cited
    : [...new Set([...collectDecisionSources(decisionResults), ...understanding.relevant_sources])].filter((r) => validRefs.has(r));

  const outcome =
    combined && (combined.verdict === 'insufficient_information' || combined.failedModels.length) ? 'needs_review' : 'answered';

  return finish({
    outcome,
    answer: cleaned,
    references: buildReferences(retrieval.chunks, refIds),
    decision: combined ? publicDecision(combined, decisionResults) : null,
    groundedCitations: cited.length,
  });
}

/** Normalise model quirks: 【S1】/【S1†L3】 style citations → [S1], exotic spaces/hyphens → ASCII. */
export function normalizeLLMText(t) {
  return String(t ?? '')
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .replace(/【\s*(S\d+)[^】]*】/g, '[$1]')
    .replace(/\[\s*(S\d+)\s*(?:[,;]\s*(S\d+)\s*)+\]/g, (m) => m.slice(1, -1).split(/[,;]/).map((r) => `[${r.trim()}]`).join(''))
    .replace(/[\u00a0\u2000-\u200b\u202f\u205f]/g, ' ')
    .replace(/[\u2010\u2011\u2012]/g, '-')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

function noAnswerText(org) {
  return `I couldn't find information about that in ${org.name}'s knowledge base, so I can't answer it reliably. Please contact ${org.name} directly or try rephrasing your question.`;
}

function llmFailureFallback(err, chunks) {
  return {
    outcome: 'error',
    answer: `${err.message ?? 'The AI service is unavailable.'} Meanwhile, these passages from the knowledge base look most relevant to your question.`,
    references: buildReferences(chunks, chunks.slice(0, 3).map((c) => c.ref)),
    errorCode: err.code ?? 'LLM_UNAVAILABLE',
  };
}

function collectDecisionSources(results) {
  const out = new Set();
  const walk = (o) => {
    if (!o || typeof o !== 'object') return;
    if (typeof o.source === 'string' && /^S\d+$/.test(o.source)) out.add(o.source);
    for (const v of Object.values(o)) if (typeof v === 'object') walk(v);
  };
  results.forEach(walk);
  return [...out];
}

function buildReferences(chunks, refIds) {
  const byRef = new Map(chunks.map((c) => [c.ref, c]));
  const seen = new Set();
  const refs = [];
  for (const id of refIds) {
    const c = byRef.get(id);
    if (!c) continue;
    const key = `${c.documentId}:${c.page}`;
    if (seen.has(key)) {
      refs.find((r) => r.key === key)?.refs.push(id);
      continue;
    }
    seen.add(key);
    refs.push({ key, refs: [id], filename: c.filename, page: c.page, heading: c.heading, snippet: c.text.slice(0, 240) + (c.text.length > 240 ? '…' : '') });
  }
  return refs.map(({ key, ...r }) => ({ ...r, label: `${r.filename} — Page ${r.page}` }));
}

function publicDecision(combined, results) {
  return {
    verdict: combined.verdict,
    question: combined.question,
    combine: combined.combine,
    missingFacts: combined.missingFacts,
    decisions: results.map((r) => ({
      id: r.id,
      type: r.type,
      question: r.question,
      status: r.status,
      value: r.value,
      ...(r.type === 'score' ? { band: r.band, upperBound: r.upperBound } : {}),
      ...(r.type === 'choice' ? { options: r.options?.map((o) => ({ label: o.label, result: o.result, matchRatio: o.matchRatio })) } : {}),
      conditions: (r.trace ?? r.options?.flatMap((o) => o.conditions) ?? []).map((l) => ({
        rule: l.ruleText ?? l.fact,
        result: l.result,
        reason: l.reason,
        source: l.source,
      })),
    })),
  };
}

function templatedDecisionAnswer(combined, results) {
  const head = {
    yes: 'Based on the rules in the documents, the answer is: yes.',
    no: 'Based on the rules in the documents, the answer is: no.',
    insufficient_information: 'I need a bit more information to decide.',
  }[combined.verdict];
  const lines = results.map((r) => `- ${r.question}: ${r.value === true ? 'met' : r.value === false ? 'not met' : r.value}`);
  const missing = combined.missingFacts.length ? `\nPlease tell me: ${combined.missingFacts.join(', ').replace(/_/g, ' ')}.` : '';
  return `${head}\n${lines.join('\n')}${missing}`;
}

function finalize(org, question, classifier, payload, steps, t0) {
  const latencyMs = Math.round(performance.now() - t0);
  const id = crypto.randomUUID();
  getDb()
    .prepare('INSERT INTO questions (id, organization_id, question, question_type, outcome, latency_ms, trace_json, created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(id, org.id, question, classifier.label, payload.outcome, latencyMs, JSON.stringify(steps), now());
  return { id, ...payload, questionType: classifier.label, latencyMs, trace: steps };
}
