import { createApp } from './app.js';
import { config } from './config.js';
import { getDb } from './db.js';

getDb();
const app = createApp();
app.listen(config.port, () => {
  console.log(`AI Knowledge & Decision Assistant running at ${config.publicBaseUrl}`);
  console.log(`LLM provider: ${config.llm.provider}${config.llm.provider === 'groq' && !config.llm.groqApiKey ? ' (WARNING: GROQ_API_KEY is not set)' : ''}`);
});
