import path from 'node:path';

const num = (v, d) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Number(v));

export const config = {
  port: num(process.env.PORT, 3000),
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || `http://localhost:${num(process.env.PORT, 3000)}`).replace(/\/$/, ''),
  dataDir: path.resolve(process.env.DATA_DIR || './data'),
  sessionTtlHours: num(process.env.SESSION_TTL_HOURS, 24),

  llm: {
    provider: (process.env.LLM_PROVIDER || 'groq').toLowerCase(),
    groqApiKey: process.env.GROQ_API_KEY || '',
    groqBaseUrl: process.env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1',
    understandingModel: process.env.GROQ_UNDERSTANDING_MODEL || 'openai/gpt-oss-120b',
    answerModel: process.env.GROQ_ANSWER_MODEL || 'qwen/qwen3.8-27b',
    timeoutMs: num(process.env.LLM_TIMEOUT_MS, 30000),
    maxRetryWaitMs: num(process.env.LLM_MAX_RETRY_WAIT_MS, 20000),
  },

  // Mandatory knowledge-base limits (assignment section 3)
  limits: {
    maxDocsPerOrg: 10,
    maxPagesPerPdf: 20,
    maxBytesPerPdf: 10 * 1024 * 1024,
    maxQuestionLength: 1000,
  },

  retrieval: {
    topK: 6,
    chunkTargetWords: 160,
    chunkOverlapWords: 40,
  },
};
