/* Optional AI layer: talks to an open-source model through Ollama or any
 * OpenAI-compatible server (LM Studio, llama.cpp, vLLM, OpenRouter, Groq …).
 * Falls back to the bundled server.js proxy (/api/ai) when the browser can't
 * reach the model directly (CORS). */
(function (root) {
  'use strict';
  const KEY = 'codelens.ai.v1';
  const PRESETS = {
    builtin: { label: 'Free AI on this website (Qwen-Coder / Llama)', provider: 'builtin', baseUrl: '', model: 'auto' },
    ollama: { label: 'Ollama (local, free)', provider: 'ollama', baseUrl: 'http://localhost:11434', model: 'qwen2.5-coder:7b' },
    lmstudio: { label: 'LM Studio (local)', provider: 'openai', baseUrl: 'http://localhost:1234/v1', model: 'qwen2.5-coder-7b-instruct' },
    llamacpp: { label: 'llama.cpp server (local)', provider: 'openai', baseUrl: 'http://localhost:8080/v1', model: 'local' },
    openrouter: { label: 'OpenRouter (hosted open models)', provider: 'openai', baseUrl: 'https://openrouter.ai/api/v1', model: 'qwen/qwen-2.5-coder-32b-instruct' },
    groq: { label: 'Groq (hosted Llama)', provider: 'openai', baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile' },
    custom: { label: 'Custom OpenAI-compatible', provider: 'openai', baseUrl: 'http://localhost:8000/v1', model: 'deepseek-coder' }
  };
  const DEFAULTS = { enabled: false, preset: 'builtin', provider: 'builtin', baseUrl: '', model: 'auto', apiKey: '', route: 'auto' };

  function load() { try { return Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { return Object.assign({}, DEFAULTS); } }
  function save(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { /* storage blocked */ } }

  let proxyAvailable = null;
  const preferProxy = {};
  async function hasProxy() {
    if (proxyAvailable !== null) return proxyAvailable;
    try { const r = await fetch('api/health', { cache: 'no-store' }); proxyAvailable = r.ok && (await r.json()).proxy === true; } catch (e) { proxyAvailable = false; }
    return proxyAvailable;
  }

  function endpoint(s, kind) {
    const base = s.baseUrl.replace(/\/+$/, '');
    if (s.provider === 'ollama') return kind === 'models' ? base + '/api/tags' : base + '/api/chat';
    return kind === 'models' ? base + '/models' : base + '/chat/completions';
  }
  function body(s, messages, json) {
    if (s.provider === 'builtin') return { messages, ...(json ? { format: 'json' } : {}) };
    if (s.provider === 'ollama') return { model: s.model, messages, stream: false, options: { temperature: 0.2 }, ...(json ? { format: 'json' } : {}) };
    return { model: s.model, messages, temperature: 0.2 };
  }
  function headers(s) { const h = { 'Content-Type': 'application/json' }; if (s.apiKey) h.Authorization = 'Bearer ' + s.apiKey; return h; }

  async function direct(s, kind, payload, signal) {
    const r = await fetch(endpoint(s, kind), kind === 'models' ? { headers: headers(s), signal } : { method: 'POST', headers: headers(s), body: JSON.stringify(payload), signal });
    if (!r.ok) throw new Error(`Model server answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return r.json();
  }
  async function viaProxy(s, kind, payload, signal) {
    const r = await fetch('api/ai', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal, body: JSON.stringify({ provider: s.provider, baseUrl: s.baseUrl, apiKey: s.apiKey, kind, payload }) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || `Proxy error ${r.status}`);
    return data;
  }
  let health = null;
  async function siteHealth() {
    if (health) return health;
    try { const r = await fetch('api/health', { cache: 'no-store' }); health = r.ok ? await r.json() : { ok: false }; } catch (e) { health = { ok: false }; }
    return health;
  }
  async function builtin(kind, payload, signal) {
    if (kind === 'models') {
      const h = await siteHealth();
      if (!h.builtinAI) throw new Error('The free built-in AI is not available on this copy of the site. Use the Claude / ChatGPT / Gemini buttons, or pick another model below.');
      return { models: ['auto'] };
    }
    const r = await fetch('api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal, body: JSON.stringify({ messages: payload.messages, json: !!payload.format }) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || (r.status === 404 ? 'The free built-in AI is not available on this copy of the site. Use the Claude / ChatGPT / Gemini buttons instead.' : `Free AI error ${r.status}`));
    return data;
  }
  async function call(s, kind, payload, signal) {
    if (s.provider === 'builtin') return builtin(kind, payload, signal);
    const routeKey = s.baseUrl;
    if (s.route === 'proxy' || (s.route === 'auto' && preferProxy[routeKey])) return viaProxy(s, kind, payload, signal);
    try { return await direct(s, kind, payload, signal); } catch (e) {
      if (s.route === 'direct' || e.name === 'AbortError' || /answered \d/.test(e.message)) throw e;
      if (await hasProxy()) { preferProxy[routeKey] = true; return viaProxy(s, kind, payload, signal); }
      throw new Error(`Could not reach ${s.baseUrl}. ${s.provider === 'ollama' ? 'Start Ollama with OLLAMA_ORIGINS="*" so the browser may call it, or run the bundled server (node server.js) which proxies requests.' : 'The server may block browser requests (CORS); run the bundled server (node server.js) to proxy them.'} (${e.message})`);
    }
  }
  const textOf = (s, data) => (s.provider === 'builtin' ? data.content : s.provider === 'ollama' ? data.message && data.message.content : data.choices && data.choices[0] && data.choices[0].message.content) || '';

  async function listModels(s) {
    const data = await call(s, 'models');
    if (s.provider === 'ollama' || s.provider === 'builtin') return (data.models || []).map((m) => m.name || m);
    return (data.data || []).map((m) => m.id);
  }

  async function chat(s, messages, { json = false, signal } = {}) {
    const data = await call(s, 'chat', body(s, messages, json), signal);
    return textOf(s, data);
  }

  function parseJSON(t) {
    t = String(t).replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
    try { return JSON.parse(t); } catch (e) { /* try to cut out the object */ }
    const a = t.indexOf('{'), z = t.lastIndexOf('}');
    if (a >= 0 && z > a) { try { return JSON.parse(t.slice(a, z + 1)); } catch (e) { /* ignore */ } }
    return null;
  }

  const SYSTEM = 'You are a patient programming teacher. You explain code to beginners clearly and accurately. Never invent code that is not there.';

  async function explain(s, code, langName, staticFacts, signal) {
    const numbered = code.split('\n').map((l, i) => `${i + 1}: ${l}`).join('\n');
    const prompt = `Explain this ${langName} program for a beginner.

CODE (line numbers added):
${numbered}

Facts already found by a static analyzer (may be incomplete):
${staticFacts}

Reply with ONLY a JSON object of this exact shape:
{
  "summary": "3-5 sentences: what the program does overall and how",
  "lines": [ {"line": <number>, "explanation": "what this line does and WHY, 1-2 sentences"} ],
  "variables": [ {"name": "...", "type": "...", "purpose": "what it is used for"} ],
  "bugs": [ {"line": <number>, "problem": "...", "fix": "..."} ],
  "improvements": ["short suggestion", "..."],
  "example_run": "what the program would print for a typical input"
}
Include an entry in "lines" for every non-empty line that is not just a brace.`;
    const text = await chat(s, [{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt }], { json: true, signal });
    const obj = parseJSON(text);
    if (!obj) return { summary: text, lines: [], variables: [], bugs: [], improvements: [], raw: true };
    return obj;
  }

  async function ask(s, code, langName, history, question, signal) {
    const msgs = [{ role: 'system', content: SYSTEM + ` The user is asking about this ${langName} code:\n\n${code}` }, ...history, { role: 'user', content: question }];
    return chat(s, msgs, { signal });
  }

  root.CodeAI = { PRESETS, load, save, listModels, explain, ask, hasProxy, siteHealth };
})(typeof window !== 'undefined' ? window : globalThis);
