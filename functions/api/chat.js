// POST /api/chat  { messages: [{role, content}], json?: boolean }  ->  { content, model }
import { MODELS, LIMITS, json, sameOrigin, rateLimited } from './_shared.js';

export async function onRequestPost({ request, env }) {
  if (!env.AI) return json({ error: 'The free AI is not switched on for this site yet (missing Workers AI binding).' }, 503);
  if (!sameOrigin(request)) return json({ error: 'Forbidden' }, 403);
  if (rateLimited(request)) return json({ error: 'Too many requests. Please wait a minute and try again.' }, 429, { 'Retry-After': '60' });

  const raw = await request.text();
  if (raw.length > LIMITS.bodyBytes) return json({ error: 'This code is too long for the free AI. Try a shorter piece, or use the Claude / ChatGPT / Gemini buttons.' }, 413);
  let body;
  try { body = JSON.parse(raw); } catch (e) { return json({ error: 'Invalid request' }, 400); }

  const messages = Array.isArray(body.messages) ? body.messages.slice(-LIMITS.messages) : [];
  const clean = messages
    .filter((m) => m && ['system', 'user', 'assistant'].includes(m.role) && typeof m.content === 'string')
    .map((m) => ({ role: m.role, content: m.content.slice(0, LIMITS.chars) }));
  if (!clean.length) return json({ error: 'No question was sent' }, 400);
  if (clean.reduce((n, m) => n + m.content.length, 0) > LIMITS.chars) return json({ error: 'This code is too long for the free AI. Try a shorter piece, or use the Claude / ChatGPT / Gemini buttons.' }, 413);

  let lastErr = null;
  for (const model of MODELS) {
    try {
      const out = await env.AI.run(model, { messages: clean, max_tokens: 3000, temperature: 0.2 });
      let content = out && out.response;
      if (content && typeof content !== 'string') content = JSON.stringify(content);
      if (content) return json({ content, model });
    } catch (e) { lastErr = e; }
  }
  return json({ error: 'The free AI is busy right now. Please try again in a moment, or use the Claude / ChatGPT / Gemini buttons.', detail: String(lastErr && lastErr.message || lastErr || '') }, 502);
}

export const onRequest = () => json({ error: 'Method not allowed' }, 405, { Allow: 'POST' });
