import { config } from '../config.js';
import { AppError } from '../errors.js';

/**
 * Minimal Groq client (OpenAI-compatible chat completions API) using fetch.
 * Retries once on rate-limit / transient errors; maps failures to user-safe errors.
 */
export async function groqChat({ model, messages, json = false, temperature = 0, maxTokens = 1200, reasoningEffort }) {
  if (!config.llm.groqApiKey || config.llm.groqApiKey === 'your_groq_api_key_here') {
    throw new AppError(503, 'LLM_NOT_CONFIGURED', 'The AI service is not configured (missing GROQ_API_KEY).');
  }
  const body = {
    model,
    messages,
    temperature,
    max_tokens: maxTokens,
    ...(json ? { response_format: { type: 'json_object' } } : {}),
    // gpt-oss / qwen reasoning models: keep reasoning short and out of the content
    ...(reasoningEffort && /gpt-oss|qwen/.test(model) ? { reasoning_effort: reasoningEffort } : {}),
  };

  let lastErr;
  const maxAttempts = 3;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const res = await fetch(`${config.llm.groqBaseUrl}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.llm.groqApiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(config.llm.timeoutMs),
      });
      if (res.ok) {
        const data = await res.json();
        const content = data.choices?.[0]?.message?.content ?? '';
        return { content, usage: data.usage ?? null, model: data.model ?? model };
      }
      const text = await res.text().catch(() => '');
      lastErr = new Error(`Groq HTTP ${res.status}: ${text.slice(0, 300)}`);
      lastErr.status = res.status;
      if (res.status === 401 || res.status === 403) break;
      if (res.status === 400 && json && /json/i.test(text)) continue; // model produced invalid JSON — retry once
      if ((res.status === 429 || res.status >= 500) && attempt < maxAttempts - 1) {
        // Honour Groq's hint ("Please try again in 2.4s" / retry-after header), capped so visitors aren't left waiting forever.
        const hinted = Number(text.match(/try again in ([\d.]+)s/)?.[1]) * 1000 || Number(res.headers.get('retry-after')) * 1000 || 1500;
        const wait = Math.min(hinted + 250, config.llm.maxRetryWaitMs);
        if (hinted > config.llm.maxRetryWaitMs) break;
        await new Promise((r) => setTimeout(r, wait));
        continue;
      }
      break;
    } catch (e) {
      lastErr = e;
      if (e.name === 'TimeoutError' || e.name === 'AbortError') break;
    }
  }
  console.error('[groq]', lastErr?.message);
  if (lastErr?.status === 401 || lastErr?.status === 403) {
    throw new AppError(503, 'LLM_AUTH_FAILED', 'The AI service rejected our credentials. Please contact the site owner.');
  }
  if (lastErr?.status === 429) {
    throw new AppError(503, 'LLM_RATE_LIMITED', 'The AI service is busy right now. Please try again in a moment.');
  }
  throw new AppError(502, 'LLM_UNAVAILABLE', 'The AI service is temporarily unavailable. Please try again shortly.');
}
