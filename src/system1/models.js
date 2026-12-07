import { evaluateCondition, and3, or3 } from './conditions.js';

/**
 * System 1 model — BOOLEAN decision: "is condition-set X satisfied?"
 * Output: true | false | "unknown" + per-condition trace.
 */
export function booleanModel(decision, facts) {
  const ev = evaluateCondition({ combine: decision.combine ?? 'all', conditions: decision.conditions }, facts);
  return {
    type: 'boolean',
    value: ev.result,
    trace: ev.leaves,
    missingFacts: [...new Set(ev.leaves.filter((l) => l.result === 'unknown').map((l) => l.fact))],
  };
}

/**
 * System 1 model — CHOICE decision: "which option (policy category, plan, tier) applies?"
 * Each option has its own condition set. The selected option is the most specific one
 * (most conditions) whose conditions are all satisfied. If none is fully satisfied but
 * some could be with more information, the result is "unknown" and the candidates are listed.
 */
export function choiceModel(decision, facts) {
  const ranked = decision.options.map((opt, i) => {
    const ev = evaluateCondition({ combine: opt.combine ?? 'all', conditions: opt.conditions ?? [] }, facts);
    const leaves = ev.leaves;
    const satisfied = leaves.filter((l) => l.result === true).length;
    return {
      label: opt.label,
      order: i,
      result: ev.result,
      matchRatio: leaves.length ? Number((satisfied / leaves.length).toFixed(3)) : 1,
      specificity: leaves.length,
      source: opt.source ?? null,
      trace: leaves,
    };
  });

  const satisfied = ranked.filter((r) => r.result === true).sort((a, b) => b.specificity - a.specificity || a.order - b.order);
  const possible = ranked.filter((r) => r.result === 'unknown').sort((a, b) => b.matchRatio - a.matchRatio);
  const value = satisfied[0]?.label ?? (possible.length ? 'unknown' : 'none');

  return {
    type: 'choice',
    value,
    options: ranked.map(({ trace, ...r }) => ({ ...r, conditions: trace })),
    candidates: value === 'unknown' ? possible.map((p) => p.label) : [],
    missingFacts: value === 'unknown' ? [...new Set(possible.flatMap((p) => p.trace.filter((l) => l.result === 'unknown').map((l) => l.fact)))] : [],
  };
}

/**
 * System 1 model — SCORE decision: "how strongly does the policy support this outcome?"
 * Weighted share of satisfied criteria in [0,1]. Unknown criteria contribute half
 * their weight to an optimistic bound, so the model reports a [min, max] band.
 */
export function scoreModel(decision, facts) {
  let total = 0;
  let got = 0;
  let unknown = 0;
  const trace = [];
  for (const c of decision.conditions) {
    const w = Number(c.weight ?? 1) || 1;
    const ev = evaluateCondition(c, facts);
    total += w;
    if (ev.result === true) got += w;
    if (ev.result === 'unknown') unknown += w;
    trace.push(...ev.leaves.map((l) => ({ ...l, weight: w })));
  }
  const score = total ? got / total : 0;
  const max = total ? (got + unknown) / total : 0;
  const band = score >= 0.8 ? 'strong' : score >= 0.5 ? 'moderate' : score > 0 ? 'weak' : 'none';
  return {
    type: 'score',
    value: Number(score.toFixed(3)),
    upperBound: Number(max.toFixed(3)),
    band,
    trace,
    missingFacts: [...new Set(trace.filter((l) => l.result === 'unknown').map((l) => l.fact))],
  };
}

/**
 * System 1 model — SCORE decision used by the pipeline itself: answerability.
 * Logistic model over retrieval features. Decides (before any generation) whether the
 * knowledge base plausibly contains an answer. Cheap gate that avoids hallucination-prone
 * LLM calls when nothing relevant was retrieved.
 */
export function answerabilityModel(retrieval) {
  const top = retrieval.chunks[0];
  if (!top) return { type: 'score', value: 0, answerable: false, features: { reason: 'no matching passages' } };
  const coverage = Math.max(...retrieval.chunks.map((c) => c.coverage));
  const features = {
    topScore: top.score,
    bestCoverage: coverage,
    matchedTerms: top.matchedTerms.length,
    queryTerms: retrieval.queryTerms.length,
  };
  // Hand-calibrated weights (see README: would be fit on labelled logs in production).
  const z = -3.0 + 4.2 * coverage + 0.35 * Math.min(top.score, 8) + 0.25 * Math.min(top.matchedTerms.length, 5);
  const p = 1 / (1 + Math.exp(-z));
  return { type: 'score', value: Number(p.toFixed(3)), answerable: p >= 0.35, features };
}

export const MODELS = { boolean: booleanModel, choice: choiceModel, score: scoreModel };

/** Kleene combination helpers re-exported for the application-logic combiner. */
export { and3, or3 };
