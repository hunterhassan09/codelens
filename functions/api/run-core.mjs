// Runs code on Compiler Explorer (godbolt.org), a free public service that can
// compile and execute C, C++, Java, Python and Assembly. Used by the Cloudflare
// Worker (/api/run) and by the local server.js. No API key needed.

export const RUN_LIMITS = { code: 50000, stdin: 10000, output: 64000, perMinute: 15 };

// Compiler Explorer language ids, plus how to pick the best compiler for each.
const LANGS = {
  c: { ce: 'c', fallback: 'cg142', pick: (c) => /^x86-64 gcc \d/i.test(c.name), args: '-O1 -lm' },
  cpp: { ce: 'c++', fallback: 'g142', pick: (c) => /^x86-64 gcc \d/i.test(c.name), args: '-O1 -std=c++20' },
  java: { ce: 'java', fallback: 'java2602', pick: (c) => /^java\d+$/.test(c.id), args: '' },
  python: { ce: 'python', fallback: 'python313', pick: (c) => /^python3\d+$/.test(c.id), args: '' },
  nasm: { ce: 'assembly', fallback: 'nasm300', pick: (c) => /^nasm\d+$/.test(c.id), args: '' },
  gas: { ce: 'assembly', fallback: 'gnuas151', pick: (c) => /^gnuas\d+$/.test(c.id), args: '' }
};

const cache = new Map(); // ce language -> { at, list }
const version = (c) => (String(c.semver || c.name || '').match(/\d+(?:\.\d+)*/) || ['0'])[0].split('.').map(Number);
const newer = (a, b) => { const x = version(a), y = version(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (y[i] || 0) - (x[i] || 0); } return 0; };
const unstable = (c) => /trunk|snapshot|assert|preview|experimental|nightly|wasm/i.test(c.name + ' ' + c.id);

async function compilerFor(key, base, fetchImpl) {
  const L = LANGS[key];
  const hit = cache.get(L.ce);
  let list = hit && Date.now() - hit.at < 6 * 3600e3 ? hit.list : null;
  if (!list) {
    try {
      const r = await fetchImpl(`${base}/api/compilers/${encodeURIComponent(L.ce)}?fields=id,name,semver,supportsExecute`, { headers: { Accept: 'application/json', 'User-Agent': 'CodeLens code explainer' } });
      if (r.ok) { list = await r.json(); cache.set(L.ce, { at: Date.now(), list }); }
    } catch (e) { /* use the fallback id */ }
  }
  const ok = (list || []).filter((c) => c && c.supportsExecute && L.pick(c) && !unstable(c)).sort(newer);
  return ok.length ? ok[0].id : L.fallback;
}

// NASM uses "section .text" / "global"; GNU as uses ".text" / ".globl" and %registers.
export function asmFlavour(code) {
  if (/^\s*\.(globl|global|text|data|section|intel_syntax|att_syntax)\b/m.test(code) || /%[re]?[a-d]x\b|%r\d+|%[re]?(si|di|sp|bp)\b/.test(code)) return 'gas';
  return 'nasm';
}

// Java: Compiler Explorer saves the file under its own name, so a "public class X"
// would not compile. Dropping "public" from top-level types keeps line numbers.
const fixJava = (code) => code.replace(/^public\s+((?:final\s+|abstract\s+)*(?:class|interface|enum|record)\s)/gm, '$1');

const join = (arr) => (Array.isArray(arr) ? arr.map((x) => (x && typeof x.text === 'string' ? x.text : '')).join('\n') : typeof arr === 'string' ? arr : '');
const clip = (s) => (s.length > RUN_LIMITS.output ? s.slice(0, RUN_LIMITS.output) + '\n… output cut off (too long)' : s);
// Compiler Explorer names the file <source>, example.c, /app/example.py, ...: make that readable.
const tidy = (s) => s.replace(/<source>|\/app\/example\.\w+|\/tmp\/compiler-explorer-compiler[^\s:]*\/(output|example)\.\w+|example\.\w+/g, 'your code');

export async function runCode({ lang, code, stdin }, { base = 'https://godbolt.org', fetchImpl = fetch } = {}) {
  let key = lang === 'asm' ? asmFlavour(code) : lang;
  if (!LANGS[key]) return { status: 400, body: { error: 'This language cannot be run on the server.' } };
  if (typeof code !== 'string' || !code.trim()) return { status: 400, body: { error: 'There is no code to run.' } };
  if (code.length > RUN_LIMITS.code) return { status: 413, body: { error: 'This code is too long to run here (limit 50,000 characters).' } };
  stdin = typeof stdin === 'string' ? stdin.slice(0, RUN_LIMITS.stdin) : '';
  const L = LANGS[key];
  const compiler = await compilerFor(key, base, fetchImpl);
  const source = key === 'java' ? fixJava(code) : code;
  const payload = {
    source, compiler, lang: L.ce, allowStoreCodeDebug: false,
    options: {
      userArguments: L.args,
      executeParameters: { args: [], stdin, runtimeTools: [] },
      compilerOptions: { executorRequest: true, skipAsm: true },
      filters: { execute: true },
      tools: [], libraries: []
    }
  };
  const t0 = Date.now();
  let r, data;
  try {
    r = await fetchImpl(`${base}/api/compiler/${encodeURIComponent(compiler)}/compile`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'CodeLens code explainer' }, body: JSON.stringify(payload) });
  } catch (e) {
    return { status: 502, body: { error: 'The code-running service could not be reached. Please try again in a moment.' } };
  }
  const text = await r.text();
  if (r.status === 429) return { status: 429, body: { error: 'The code-running service is busy. Please wait a few seconds and run again.' } };
  try { data = JSON.parse(text); } catch (e) { return { status: 502, body: { error: 'The code-running service gave an unexpected answer' + (r.ok ? '.' : ` (HTTP ${r.status}).`) } }; }
  if (!r.ok) return { status: 502, body: { error: 'The code-running service had a problem (HTTP ' + r.status + ').' } };
  return { status: 200, body: normalise(data, compiler, Date.now() - t0) };
}

// Works with both answer shapes: an execution-only result, or a compile result with execResult inside.
export function normalise(d, compiler, ms) {
  const ex = d.execResult || d;
  const build = ex.buildResult || (d.execResult ? d : null);
  const buildOut = build ? [join(build.stdout), join(build.stderr)].filter(Boolean).join('\n') : '';
  const buildFailed = build && typeof build.code === 'number' && build.code !== 0;
  const didRun = ex.didExecute !== false && !buildFailed;
  const out = {
    compiler,
    ran: didRun,
    phase: didRun ? 'run' : 'compile',
    exitCode: didRun && typeof ex.code === 'number' ? ex.code : null,
    stdout: didRun ? clip(join(ex.stdout)) : '',
    stderr: clip(tidy(didRun ? join(ex.stderr) : buildOut || join(ex.stderr) || join(d.stderr))),
    timedOut: !!(ex.timedOut || (build && build.timedOut)),
    time: typeof ex.execTime === 'number' || typeof ex.execTime === 'string' ? +ex.execTime : ms
  };
  if (!didRun && !out.stderr) out.stderr = 'The program could not be built.';
  return out;
}
