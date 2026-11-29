// Cloudflare Worker entry: serves the static site from ./public and the free AI API.
import { onRequestPost as chat } from '../functions/api/chat.js';
import { onRequestGet as health } from '../functions/api/health.js';
import { onRequestPost as run } from '../functions/api/run.js';
import { json } from '../functions/api/_shared.js';

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/health') return request.method === 'GET' ? health({ request, env }) : json({ error: 'Method not allowed' }, 405);
    if (pathname === '/api/chat') return request.method === 'POST' ? chat({ request, env }) : json({ error: 'Method not allowed' }, 405, { Allow: 'POST' });
    if (pathname === '/api/run') return request.method === 'POST' ? run({ request, env }) : json({ error: 'Method not allowed' }, 405, { Allow: 'POST' });
    if (pathname.startsWith('/api/')) return json({ error: 'Not found' }, 404);
    return env.ASSETS.fetch(request);
  }
};
