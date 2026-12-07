import { z } from 'zod';
import { OPERATORS } from '../system1/conditions.js';
import { LABELS } from '../system1/classifier.js';

const scalar = z.union([z.string(), z.number(), z.boolean()]);

const Leaf = z.object({
  fact: z.string().min(1),
  operator: z.enum(OPERATORS),
  value: z.union([scalar, z.array(scalar)]).nullish(),
  rule_text: z.string().nullish(),
  source: z.string().nullish(),
  weight: z.number().nullish(),
});

/** Condition tree: leaf or {combine, conditions[]} (max depth enforced by recursion of the schema). */
export const Condition = z.lazy(() =>
  z.union([
    Leaf,
    z.object({
      combine: z.enum(['all', 'any']).default('all'),
      conditions: z.array(Condition).min(1),
      weight: z.number().nullish(),
      rule_text: z.string().nullish(),
      source: z.string().nullish(),
    }),
  ])
);

const BooleanDecision = z.object({
  id: z.string().default(""),
  type: z.literal('boolean'),
  question: z.string(),
  combine: z.enum(['all', 'any']).default('all'),
  conditions: z.array(Condition).min(1),
});

const ChoiceDecision = z.object({
  id: z.string().default(""),
  type: z.literal('choice'),
  question: z.string(),
  options: z
    .array(
      z.object({
        label: z.string(),
        combine: z.enum(['all', 'any']).default('all'),
        conditions: z.array(Condition).default([]),
        source: z.string().nullish(),
      })
    )
    .min(2),
});

const ScoreDecision = z.object({
  id: z.string().default(""),
  type: z.literal('score'),
  question: z.string(),
  conditions: z.array(Condition).min(1),
});

export const Decision = z.discriminatedUnion('type', [BooleanDecision, ChoiceDecision, ScoreDecision]);

/**
 * Top-level understanding output. Lenient by design: a malformed optional field falls back to a
 * safe default instead of failing the whole request. Decision specs are validated strictly,
 * one by one, in the pipeline.
 */
export const Understanding = z.object({
  intent: z.string().catch(''),
  question_type: z.enum(LABELS).catch('direct_info'),
  answerable_from_context: z.boolean().catch(true),
  relevant_sources: z.array(z.string()).catch([]),
  user_facts: z
    .array(
      z.object({
        name: z.string(),
        value: z.preprocess((v) => (Array.isArray(v) ? v.join(', ') : v && typeof v === 'object' ? JSON.stringify(v) : v), scalar.nullable()),
        source_text: z.string().nullish().catch(null),
      })
    )
    .catch([]),
  decisions: z.array(z.unknown()).catch([]),
  overall: z
    .object({
      question: z.string().catch('Overall result'),
      combine: z.enum(['all', 'any']).catch('all'),
      decision_ids: z.array(z.string()).min(1),
    })
    .nullish()
    .catch(null),
});
