// POST /api/run  { lang, code, stdin }  ->  { ran, phase, exitCode, stdout, stderr, timedOut, time, compiler }
import { json, sameOrigin } from './_shared.js';
import { runCode, RUN_LIMITS } from './run-core.mjs';

const hits = new Map();
function limited(request) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 60000);
  list.push(now); hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > RUN_LIMITS.perMinute;
}

export async function onRequestPost({ request, env }) {
  if (!sameOrigin(request)) return json({ error: 'Forbidden' }, 403);
  if (limited(request)) return json({ error: 'You are running code very often. Please wait a minute and try again.' }, 429, { 'Retry-After': '60' });
  const raw = await request.text();
  if (raw.length > RUN_LIMITS.code + RUN_LIMITS.stdin + 2000) return json({ error: 'This code is too long to run here.' }, 413);
  let body;
  try { body = JSON.parse(raw); } catch (e) { return json({ error: 'Invalid request' }, 400); }
  const { status, body: out } = await runCode(body || {}, { base: (env && env.RUN_API_BASE) || 'https://godbolt.org' });
  return json(out, status);
}
