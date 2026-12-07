/**
 * Deterministic, typed condition evaluation with three-valued (Kleene) logic:
 *   true | false | "unknown"  (unknown = the asker did not provide the fact)
 *
 * This is the core of the System 1 decision models. Given a structured
 * condition and the asker's facts, the outcome is computed — never generated.
 */

export const OPERATORS = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'between', 'in', 'not_in', 'is_true', 'is_false', 'exists'];

const OP_TEXT = {
  eq: '=', neq: '≠', gt: '>', gte: '≥', lt: '<', lte: '≤', between: 'between',
  in: 'one of', not_in: 'not one of', is_true: 'is true', is_false: 'is false', exists: 'is provided',
};

export const normKey = (k) => String(k ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

const WORD_NUMS = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };

export function toNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'boolean' || v == null) return null;
  const s = String(v).toLowerCase().replace(/,/g, '');
  const m = s.match(/-?\d+(\.\d+)?/);
  if (m) {
    let n = Number(m[0]);
    if (/\d\s*k\b/.test(s)) n *= 1000;
    return n;
  }
  for (const [w, n] of Object.entries(WORD_NUMS)) if (new RegExp(`\\b${w}\\b`).test(s)) return n;
  return null;
}

export function toBool(v) {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  const s = String(v ?? '').trim().toLowerCase();
  if (['true', 'yes', 'y', '1', 'has', 'holds', 'enrolled', 'active'].includes(s)) return true;
  if (['false', 'no', 'n', '0', 'none', 'not', 'inactive'].includes(s)) return false;
  return null;
}

const toStr = (v) => String(v ?? '').trim().toLowerCase();

function lookup(facts, name) {
  const key = normKey(name);
  if (Object.prototype.hasOwnProperty.call(facts, key)) return facts[key];
  return undefined;
}

/** Evaluate one leaf condition. */
function evalLeaf(c, facts) {
  const actual = lookup(facts, c.fact);
  const base = { fact: normKey(c.fact), operator: c.operator, expected: c.value, actual: actual ?? null, ruleText: c.rule_text ?? null, source: c.source ?? null };
  if (actual === undefined || actual === null || actual === '') {
    return { ...base, result: c.operator === 'exists' ? false : 'unknown', reason: `"${base.fact}" was not provided` };
  }
  let result;
  switch (c.operator) {
    case 'exists':
      result = true;
      break;
    case 'is_true':
    case 'is_false': {
      const b = toBool(actual);
      result = b === null ? 'unknown' : c.operator === 'is_true' ? b : !b;
      break;
    }
    case 'eq':
    case 'neq': {
      const an = toNumber(actual);
      const en = toNumber(c.value);
      const ab = toBool(actual);
      const eb = toBool(c.value);
      let eq;
      if (typeof c.value === 'boolean' || (eb !== null && ab !== null && an === null)) eq = ab === eb;
      else if (an !== null && en !== null) eq = an === en;
      else eq = toStr(actual) === toStr(c.value);
      result = c.operator === 'eq' ? eq : !eq;
      break;
    }
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      const a = toNumber(actual);
      const e = toNumber(c.value);
      if (a === null || e === null) result = 'unknown';
      else result = { gt: a > e, gte: a >= e, lt: a < e, lte: a <= e }[c.operator];
      break;
    }
    case 'between': {
      const a = toNumber(actual);
      const [lo, hi] = Array.isArray(c.value) ? c.value.map(toNumber) : [null, null];
      result = a === null || lo === null || hi === null ? 'unknown' : a >= lo && a <= hi;
      break;
    }
    case 'in':
    case 'not_in': {
      const list = (Array.isArray(c.value) ? c.value : [c.value]).map(toStr);
      const hit = list.includes(toStr(actual)) || (toNumber(actual) !== null && list.map(toNumber).includes(toNumber(actual)));
      result = c.operator === 'in' ? hit : !hit;
      break;
    }
    default:
      throw new Error(`Unsupported operator "${c.operator}"`);
  }
  const expectedText = Array.isArray(c.value) ? c.value.join(c.operator === 'between' ? '–' : ', ') : c.value;
  const reason = `${base.fact} (${JSON.stringify(actual)}) ${OP_TEXT[c.operator]}${c.operator.startsWith('is_') || c.operator === 'exists' ? '' : ` ${expectedText}`}`;
  return { ...base, result, reason };
}

/** Kleene AND / OR over tri-state values. */
export function and3(values) {
  if (values.some((v) => v === false)) return false;
  if (values.some((v) => v === 'unknown')) return 'unknown';
  return true;
}
export function or3(values) {
  if (values.some((v) => v === true)) return true;
  if (values.some((v) => v === 'unknown')) return 'unknown';
  return false;
}

/**
 * Evaluate a condition tree: a leaf {fact, operator, value} or a group {combine:'all'|'any', conditions:[...]}.
 * Returns the tri-state result plus a flat trace of every leaf for explainability.
 */
export function evaluateCondition(node, facts) {
  if (node && Array.isArray(node.conditions)) {
    const children = node.conditions.map((c) => evaluateCondition(c, facts));
    const result = (node.combine === 'any' ? or3 : and3)(children.map((c) => c.result));
    return { result, combine: node.combine ?? 'all', leaves: children.flatMap((c) => c.leaves) };
  }
  const leaf = evalLeaf(node, facts);
  return { result: leaf.result, leaves: [leaf] };
}
