/**
 * Deterministic offline stand-in for the LLM (LLM_PROVIDER=mock).
 * Used by the automated tests so the pipeline, decision models and tenant isolation
 * can be verified without network access or an API key. It is NOT a substitute
 * for the real model in the product.
 */
export const mockProvider = {
  name: 'mock',
  async understand({ chunks, classifier }) {
    return {
      intent: 'mock',
      question_type: classifier.label,
      answerable_from_context: chunks.length > 0,
      relevant_sources: chunks.map((c) => c.ref),
      user_facts: [],
      decisions: [],
      overall: null,
      _model: 'mock',
    };
  },
  async generate({ chunks }) {
    if (!chunks.length) return { text: 'NO_ANSWER', model: 'mock' };
    const first = chunks[0].text.split(/(?<=[.!?])\s/)[0];
    return { text: `According to the documents: ${first} [${chunks[0].ref}]`, model: 'mock' };
  },
};
