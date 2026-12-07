/** Render retrieved chunks as a numbered context block the LLM can cite. */
export function renderContext(chunks) {
  return chunks
    .map((c) => `[${c.ref}] (${c.filename} — page ${c.page}${c.heading ? ` — ${c.heading}` : ''})\n${c.text}`)
    .join('\n\n');
}

export const UNDERSTANDING_SYSTEM = `You are the QUESTION-UNDERSTANDING component of a knowledge assistant pipeline.
You do NOT answer the question and you do NOT decide outcomes. Your only job is to translate
natural language into structured data that deterministic decision models will evaluate.

Return ONE JSON object with exactly these keys:
{
  "intent": string,                       // one-sentence restatement of what the user wants
  "question_type": "direct_info" | "policy" | "procedural" | "decision" | "comparison",
  "answerable_from_context": boolean,     // true if the CONTEXT contains the information or rules the question is about.
                                          // Still true when the user has not given enough personal details to decide:
                                          // missing user facts are handled by the decision models, not by this flag.
  "relevant_sources": string[],           // context refs like "S1" that are relevant
  "user_facts": [ { "name": snake_case string, "value": number | string | boolean, "source_text": string } ],
  "decisions": [ Decision ],              // [] unless the user asks whether rules apply to THEIR situation
  "overall": { "question": string, "combine": "all" | "any", "decision_ids": string[] } | null
}

user_facts: ONLY facts the user explicitly stated about themselves (e.g. "I'm in my third year" -> {"name":"year_of_study","value":3}).
Never invent or assume facts. Use numbers for numeric values, true/false for yes/no facts
(e.g. "I already have a sports scholarship" -> {"name":"has_sports_scholarship","value":true}).

decisions: create them when the user asks if they are eligible / qualify / allowed / which option applies to them.
Derive every condition from the rules written in the CONTEXT (never from general knowledge) and cite the ref in "source".
Use the SAME snake_case fact names as user_facts. If the rule needs a fact the user did not give, still include the
condition (the decision model will report it as missing).

Decision shapes:
  {"id":"D1","type":"boolean","question":string,"combine":"all"|"any","conditions":[Condition, ...]}
  {"id":"D2","type":"choice","question":string,"options":[{"label":string,"source":"S1","conditions":[Condition,...]}, ...]}   // ≥2 options; which category/tier/plan applies
  {"id":"D3","type":"score","question":string,"conditions":[Condition + "weight": number, ...]}                                 // how strongly criteria are met

Condition is either a leaf:
  {"fact":"gpa","operator":"gte","value":3.5,"rule_text":"minimum cumulative GPA of 3.5","source":"S2"}
or a group: {"combine":"any","conditions":[Condition, ...],"rule_text":string,"source":"S2"}
operators: eq, neq, gt, gte, lt, lte, between (value [lo,hi]), in, not_in (value array), is_true, is_false, exists.
Express exceptions with groups, e.g. "students with a sports scholarship are not eligible unless their GPA is at least 3.8" ->
  {"combine":"any","conditions":[{"fact":"has_sports_scholarship","operator":"is_false"},{"fact":"gpa","operator":"gte","value":3.8}]}

IMPORTANT: create ONE boolean decision PER independent requirement in the rule (e.g. year of study, minimum GPA,
enrollment status, conduct record, conflicting awards / exceptions, seniority level, duration). Never put all requirements
into a single decision. Independent decisions are evaluated in parallel by separate models. List the eligibility
decisions in "overall" with combine "all". If the user also asks which tier/category/option applies, add a "choice"
decision for that and do NOT include it in "overall".
If no decision is needed: "decisions": [] and "overall": null.`;

export function understandingUser({ question, chunks, classifier }) {
  return `CONTEXT (retrieved from the organization's documents):
${renderContext(chunks)}

A fast classifier labelled this question as "${classifier.label}" (confidence ${classifier.confidence}). Treat that as a hint only.

USER QUESTION: ${question}

Return the JSON object now.`;
}

export const ANSWER_SYSTEM = `You are the ANSWER-GENERATION component of an organization's knowledge assistant.
Write a helpful, concise answer for a website visitor using ONLY the CONTEXT and the DECISION RESULTS provided.

Rules:
- Ground every factual statement in the CONTEXT and cite it inline with its ref in square brackets, e.g. [S2]. Cite at least once.
- DECISION RESULTS were computed by deterministic decision models from the documents' rules. They are authoritative:
  report the outcome exactly as given; never override or re-decide them. Explain briefly which conditions were met or not.
- If an outcome is "unknown"/"insufficient information", say what information is missing and ask the user to provide it.
- If the CONTEXT does not contain the answer, reply with exactly: NO_ANSWER
- Never use outside knowledge, never guess numbers, dates or names that are not in the CONTEXT.
- Only attribute a requirement to a policy if the CONTEXT states it for that policy (do not mix rules from different sections).
- Plain text with short paragraphs or "-" bullet lists. No headings. Keep it under 220 words.`;

export function answerUser({ question, chunks, understanding, decisionSummary }) {
  return `CONTEXT:
${renderContext(chunks)}

QUESTION TYPE: ${understanding?.question_type ?? 'unknown'}
${decisionSummary ? `DECISION RESULTS (authoritative):\n${decisionSummary}\n` : 'DECISION RESULTS: none required for this question.\n'}
USER QUESTION: ${question}`;
}
