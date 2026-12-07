import { and3, or3 } from '../system1/models.js';

/** Map any System 1 result onto the tri-state domain used for combination. */
export function toTriState(d) {
  if (d.status !== 'ok') return 'unknown';
  switch (d.type) {
    case 'boolean':
      return d.value;
    case 'choice':
      return d.value === 'unknown' ? 'unknown' : d.value !== 'none';
    case 'score':
      if (d.value >= 0.5) return true;
      if (d.upperBound < 0.5) return false;
      return 'unknown';
    default:
      return 'unknown';
  }
}

/**
 * Application logic: combine independent decision results into one overall result.
 * Deterministic and auditable — no model involved.
 */
export function combineDecisions(results, overallSpec) {
  if (!results.length) return null;
  const ids = overallSpec?.decision_ids?.length ? overallSpec.decision_ids : results.map((r) => r.id);
  const included = results.filter((r) => ids.includes(r.id));
  const used = included.length ? included : results;
  const states = used.map(toTriState);
  const combine = overallSpec?.combine === 'any' ? 'any' : 'all';
  const value = (combine === 'any' ? or3 : and3)(states);

  return {
    question: overallSpec?.question ?? 'Overall result',
    combine,
    value,
    verdict: value === true ? 'yes' : value === false ? 'no' : 'insufficient_information',
    blocking: used.filter((r, i) => states[i] === false).map((r) => r.id),
    undetermined: used.filter((r, i) => states[i] === 'unknown').map((r) => r.id),
    missingFacts: [...new Set(used.flatMap((r) => r.missingFacts ?? []))],
    failedModels: used.filter((r) => r.status !== 'ok').map((r) => r.id),
  };
}

const fmt = (v) => (v === true ? 'YES' : v === false ? 'NO' : String(v).toUpperCase());

/** Compact, LLM-readable rendering of decision results (input to answer generation). */
export function summarizeDecisions(results, combined) {
  const lines = [];
  for (const r of results) {
    if (r.status !== 'ok') {
      lines.push(`${r.id} [${r.type}] ${r.question} -> COULD NOT BE EVALUATED (${r.error})`);
      continue;
    }
    if (r.type === 'choice') {
      lines.push(`${r.id} [choice] ${r.question} -> ${r.value === 'none' ? 'NO OPTION APPLIES' : fmt(r.value)}${r.candidates?.length ? ` (candidates: ${r.candidates.join(', ')})` : ''}`);
      for (const o of r.options) lines.push(`   option "${o.label}": ${fmt(o.result)} (${Math.round(o.matchRatio * 100)}% of criteria met)`);
    } else if (r.type === 'score') {
      lines.push(`${r.id} [score] ${r.question} -> ${r.value} (${r.band}; up to ${r.upperBound} if missing info is favourable)`);
    } else {
      lines.push(`${r.id} [boolean] ${r.question} -> ${fmt(r.value)}`);
    }
    const leaves = r.trace ?? r.options?.flatMap((o) => o.conditions) ?? [];
    for (const l of leaves) {
      lines.push(`   - ${l.ruleText ?? l.fact}: ${fmt(l.result)} — ${l.reason}${l.source ? ` [${l.source}]` : ''}`);
    }
  }
  if (combined) {
    lines.push(`OVERALL (${combined.combine.toUpperCase()} of ${results.map((r) => r.id).join(', ')}): ${combined.question} -> ${combined.verdict.toUpperCase()}`);
    if (combined.missingFacts.length) lines.push(`MISSING INFORMATION: ${combined.missingFacts.join(', ')}`);
  }
  return lines.join('\n');
}
