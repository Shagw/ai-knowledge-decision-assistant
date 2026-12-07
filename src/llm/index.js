import { config } from '../config.js';
import { groqChat } from './groq.js';
import { UNDERSTANDING_SYSTEM, understandingUser, ANSWER_SYSTEM, answerUser } from './prompts.js';
import { Understanding } from './schemas.js';
import { AppError } from '../errors.js';
import { mockProvider } from './mock.js';

/**
 * LLM responsibilities (and ONLY these):
 *   1. understand(): natural language -> structured understanding (facts, decision specs)
 *   2. generate():  structured results + context -> natural-language answer
 * Decisions themselves are made by System 1 models (src/system1).
 */
const groqProvider = {
  name: 'groq',
  async understand(input) {
    const { content, model } = await groqChat({
      model: config.llm.understandingModel,
      json: true,
      maxTokens: 6000,
      reasoningEffort: 'medium',
      messages: [
        { role: 'system', content: UNDERSTANDING_SYSTEM },
        { role: 'user', content: understandingUser(input) },
      ],
    });
    let parsed;
    try {
      parsed = Understanding.parse(JSON.parse(content));
    } catch (e) {
      console.error('[llm] understanding output rejected:', e.message?.slice(0, 300), '| raw:', String(content).slice(0, 300));
      throw new AppError(502, 'LLM_BAD_OUTPUT', 'The AI service returned an unexpected response. Please try rephrasing your question.', {
        reason: e.message?.slice(0, 200),
      });
    }
    return { ...parsed, _model: model };
  },
  async generate(input) {
    const { content, model } = await groqChat({
      model: config.llm.answerModel,
      temperature: 0.1,
      maxTokens: 3000,
      reasoningEffort: 'low',
      messages: [
        { role: 'system', content: ANSWER_SYSTEM },
        { role: 'user', content: answerUser(input) },
      ],
    });
    return { text: content.trim(), model };
  },
};

let provider = null;

export function getLLM() {
  if (provider) return provider;
  provider = config.llm.provider === 'mock' ? mockProvider : groqProvider;
  return provider;
}

/** Dependency injection hook (tests / LLM_PROVIDER=mock). */
export function setLLM(p) {
  provider = p;
}
