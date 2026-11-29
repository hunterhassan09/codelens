// Shared helpers for the Cloudflare Pages Functions.
export const MODELS = [
  '@cf/qwen/qwen2.5-coder-32b-instruct',      // open-source coding model (Alibaba Qwen)
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast', // open-source general model (Meta Llama)
  '@cf/meta/llama-3.1-8b-instruct'            // small, fast fallback
];

export const LIMITS = { bodyBytes: 80000, messages: 20, chars: 60000, perMinute: 10 };

export function json(obj, status = 200, extra = {}) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra } });
}

// Only allow calls from this website itself (stops other sites from using the free AI quota).
export function sameOrigin(request) {
  const origin = request.headers.get('Origin');
  if (!origin) return false;
  try { return new URL(origin).host === new URL(request.url).host; } catch (e) { return false; }
}

// Best-effort per-IP limit inside one Worker isolate. For strict limits add a
// Cloudflare rate-limiting rule on /api/* in the dashboard (see README).
const hits = new Map();
export function rateLimited(request) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 60000);
  list.push(now); hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > LIMITS.perMinute;
}
