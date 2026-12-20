#!/usr/bin/env node
/* CodeLens local server: serves the website and proxies AI requests to an
 * open-source model server (Ollama / any OpenAI-compatible API), so the
 * browser never runs into CORS problems. No npm install needed.
 *
 *   node server.js                     -> http://localhost:3000
 *   PORT=8080 node server.js
 *   AI_BASE_URL=http://localhost:11434 AI_PROVIDER=ollama node server.js
 *   AI_API_KEY=sk-...   (used when the browser does not send its own key)
 *   ALLOWED_AI_HOSTS=localhost,127.0.0.1,ollama,openrouter.ai   (restrict proxy targets)
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = +process.env.PORT || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const ROOT = path.join(__dirname, 'public');
const DEFAULT_BASE = process.env.AI_BASE_URL || '';
const DEFAULT_PROVIDER = process.env.AI_PROVIDER || '';
const SERVER_KEY = process.env.AI_API_KEY || '';
const DEFAULT_MODEL = process.env.AI_MODEL || 'qwen2.5-coder:7b';
const SECURITY = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self' https: http://localhost:* http://127.0.0.1:*; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; object-src 'none'" };
const ALLOWED = (process.env.ALLOWED_AI_HOSTS || 'localhost,127.0.0.1,::1,host.docker.internal,ollama,openrouter.ai,api.groq.com,api.together.xyz,api.deepinfra.com,api-inference.huggingface.co,router.huggingface.co')
  .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8' };

function send(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); }

function readBody(req, limit = 2e6) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('Request too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function proxy(req, res) {
  let body;
  try { body = JSON.parse(await readBody(req)); } catch (e) { return send(res, 400, { error: 'Invalid JSON body' }); }
  const provider = body.provider || DEFAULT_PROVIDER || 'ollama';
  const base = String(body.baseUrl || DEFAULT_BASE || 'http://localhost:11434').replace(/\/+$/, '');
  let url;
  try { url = new URL(base); } catch (e) { return send(res, 400, { error: 'Invalid model server URL' }); }
  if (!/^https?:$/.test(url.protocol)) return send(res, 400, { error: 'Only http(s) model servers are allowed' });
  if (ALLOWED[0] !== '*' && !ALLOWED.includes(url.hostname.toLowerCase())) return send(res, 403, { error: `Host ${url.hostname} is not in ALLOWED_AI_HOSTS` });
  const kind = body.kind === 'models' ? 'models' : 'chat';
  const target = provider === 'ollama' ? base + (kind === 'models' ? '/api/tags' : '/api/chat') : base + (kind === 'models' ? '/models' : '/chat/completions');
  const headers = { 'Content-Type': 'application/json' };
  const key = body.apiKey || SERVER_KEY;
  if (key) headers.Authorization = 'Bearer ' + key;
  try {
    const r = await fetch(target, kind === 'models' ? { headers } : { method: 'POST', headers, body: JSON.stringify(body.payload || {}) });
    const text = await r.text();
    if (!r.ok) return send(res, 502, { error: `Model server answered ${r.status}: ${text.slice(0, 300)}` });
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(text);
  } catch (e) {
    send(res, 502, { error: `Could not reach the model server at ${base} (${e.cause ? e.cause.code || e.cause.message : e.message}). Is it running?` });
  }
}

// Same contract as the Cloudflare function: { messages } -> { content, model }, using AI_BASE_URL
async function builtinChat(req, res) {
  if (!DEFAULT_BASE) return send(res, 503, { error: 'Set AI_BASE_URL (for example http://localhost:11434) to switch on the built-in AI.' });
  let body; try { body = JSON.parse(await readBody(req, 200000)); } catch (e) { return send(res, 400, { error: 'Invalid request' }); }
  const provider = DEFAULT_PROVIDER || 'ollama'; const base = DEFAULT_BASE.replace(/\/+$/, '');
  const messages = (Array.isArray(body.messages) ? body.messages : []).slice(-20);
  const headers = { 'Content-Type': 'application/json' }; if (SERVER_KEY) headers.Authorization = 'Bearer ' + SERVER_KEY;
  try {
    const r = await fetch(provider === 'ollama' ? base + '/api/chat' : base + '/chat/completions', { method: 'POST', headers, body: JSON.stringify(provider === 'ollama' ? { model: DEFAULT_MODEL, messages, stream: false, options: { temperature: 0.2 }, ...(body.json ? { format: 'json' } : {}) } : { model: DEFAULT_MODEL, messages, temperature: 0.2 }) });
    const data = await r.json();
    if (!r.ok) return send(res, 502, { error: 'Model server error: ' + JSON.stringify(data).slice(0, 200) });
    send(res, 200, { content: provider === 'ollama' ? data.message.content : data.choices[0].message.content, model: DEFAULT_MODEL });
  } catch (e) { send(res, 502, { error: 'Could not reach the model server at ' + base }); }
}

// Runs C, C++, Java, Python and Assembly on Compiler Explorer (same code as the Cloudflare Worker).
const RUN_BASE = process.env.RUN_API_BASE || 'https://godbolt.org';
let runCore = null;
async function runHandler(req, res) {
  let body; try { body = JSON.parse(await readBody(req, 70000)); } catch (e) { return send(res, 400, { error: 'Invalid request' }); }
  try {
    runCore = runCore || await import('./functions/api/run-core.mjs');
    const { status, body: out } = await runCore.runCode(body || {}, { base: RUN_BASE });
    send(res, status, out);
  } catch (e) { send(res, 500, { error: 'Could not run the code: ' + e.message }); }
}

function serveStatic(req, res) {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/') p = '/index.html';
  const file = path.normalize(path.join(ROOT, p));
  if (!file.startsWith(ROOT + path.sep) || /(^|[\\/])\./.test(path.relative(ROOT, file)) || path.basename(file) === '_headers') { res.writeHead(404); return res.end('Not found'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', ...SECURITY });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (p === '/api/health') return send(res, 200, { ok: true, proxy: true, builtinAI: !!DEFAULT_BASE, host: 'local' });
  if (p === '/api/chat' && req.method === 'POST') return builtinChat(req, res);
  if (p === '/api/ai' && req.method === 'POST') return proxy(req, res);
  if (p === '/api/run' && req.method === 'POST') return runHandler(req, res);
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  serveStatic(req, res);
});

server.listen(PORT, HOST, () => {
  console.log(`CodeLens running at http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  console.log('AI proxy allowed hosts:', ALLOWED.join(', '));
});
