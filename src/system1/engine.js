import { MODELS } from './models.js';

/**
 * Executes independent structured decisions concurrently.
 *
 * Each decision is dispatched to its System 1 model as an isolated task
 * (Promise.allSettled): one failing model never takes down the others, and
 * every result carries its own timing so the trace shows the fan-out.
 * Today the models are in-process rule evaluators; because the engine only
 * depends on the async `run(decision, facts)` contract, any model could be
 * swapped for a remote one (e.g. a hosted System 1 service) without changes here.
 */
export async function executeDecisions(decisions, facts, { timeoutMs = 2000 } = {}) {
  const started = performance.now();
  const tasks = decisions.map(async (d) => {
    const t0 = performance.now();
    const model = MODELS[d.type];
    if (!model) throw new Error(`No System 1 model for decision type "${d.type}"`);
    const out = await Promise.race([
      Promise.resolve().then(() => model(d, facts)),
      new Promise((_, rej) => setTimeout(() => rej(new Error('decision model timed out')), timeoutMs).unref?.()),
    ]);
    return { ...out, startedAtMs: Number((t0 - started).toFixed(2)), durationMs: Number((performance.now() - t0).toFixed(2)) };
  });

  const settled = await Promise.allSettled(tasks);
  return settled.map((s, i) => {
    const d = decisions[i];
    const head = { id: d.id, question: d.question, type: d.type };
    if (s.status === 'fulfilled') return { ...head, status: 'ok', ...s.value };
    return { ...head, status: 'error', value: 'unknown', error: s.reason?.message ?? String(s.reason), missingFacts: [] };
  });
}
