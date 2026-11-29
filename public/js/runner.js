/* Runs the user's program and returns its output.
 *  - JavaScript runs in your browser, inside a Web Worker (separate thread, stopped after 10 s).
 *  - Simple x86-64 NASM assembly runs in the built-in simulator (asm-sim.js).
 *  - C, C++, Java, Python and other assembly run on the server (/api/run -> Compiler Explorer).
 * Every runner resolves to { ran, phase, exitCode, stdout, stderr, timedOut, time, where }. */
(function (root) {
  'use strict';
  const JS_TIMEOUT = 10000;

  // Code that runs inside the worker before the user's program. It fakes the
  // bits of Node.js and the browser that beginner programs use for input/output.
  function prelude(STDIN) {
    const send = (stream, text) => postMessage({ type: 'out', stream, text });
    const lines = STDIN.length ? STDIN.replace(/\r/g, '').replace(/\n$/, '').split('\n') : [];
    let lineIdx = 0;
    const nextLine = () => (lineIdx < lines.length ? lines[lineIdx++] : null);
    const inspect = (v, depth, seen) => {
      depth = depth || 0; seen = seen || new Set();
      if (typeof v === 'string') return depth ? `'${v}'` : v;
      if (typeof v === 'bigint') return v + 'n';
      if (typeof v === 'symbol') return v.toString();
      if (typeof v === 'function') return v.toString().startsWith('class') ? `[class ${v.name || '(anonymous)'}]` : `[Function: ${v.name || '(anonymous)'}]`;
      if (v === null || typeof v !== 'object') return Object.is(v, -0) ? '-0' : String(v);
      if (seen.has(v)) return '[Circular]';
      if (v instanceof Error) return v.stack && depth === 0 ? `${v.name}: ${v.message}` : `[${v.name}: ${v.message}]`;
      if (v instanceof Date) return v.toISOString();
      if (v instanceof RegExp) return String(v);
      if (depth > 2) return Array.isArray(v) ? '[Array]' : '[Object]';
      seen.add(v);
      let s;
      if (Array.isArray(v)) s = v.length ? `[ ${v.map((x) => inspect(x, depth + 1, seen)).join(', ')} ]` : '[]';
      else if (v instanceof Map) s = `Map(${v.size}) { ${[...v].map(([k, x]) => `${inspect(k, depth + 1, seen)} => ${inspect(x, depth + 1, seen)}`).join(', ')} }`;
      else if (v instanceof Set) s = `Set(${v.size}) { ${[...v].map((x) => inspect(x, depth + 1, seen)).join(', ')} }`;
      else {
        const keys = Object.keys(v);
        const name = v.constructor && v.constructor !== Object && v.constructor.name ? v.constructor.name + ' ' : '';
        s = keys.length ? `${name}{ ${keys.map((k) => `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : `'${k}'`}: ${inspect(v[k], depth + 1, seen)}`).join(', ')} }` : name + '{}';
      }
      seen.delete(v);
      return s;
    };
    const format = (args) => {
      if (typeof args[0] === 'string' && /%[sdifoOjc%]/.test(args[0])) {
        let i = 1;
        const first = args[0].replace(/%([sdifoOjc%])/g, (m, c) => {
          if (c === '%') return '%';
          if (i >= args.length) return m;
          const a = args[i++];
          return c === 's' ? String(a) : c === 'd' || c === 'i' ? String(parseInt(a, 10)) : c === 'f' ? String(parseFloat(a)) : c === 'c' ? '' : c === 'j' ? JSON.stringify(a) : inspect(a, 1);
        });
        return [first, ...args.slice(i).map((a) => inspect(a))].join(' ');
      }
      return args.map((a) => inspect(a)).join(' ');
    };
    let groupIndent = '';
    const log = (stream) => (...a) => send(stream, format(a).split('\n').map((l) => groupIndent + l).join('\n') + '\n');
    const counts = {}, timers = {};
    self.console = {
      log: log('out'), info: log('out'), debug: log('out'), warn: log('err'), error: log('err'), trace: log('err'),
      table: (d) => send('out', inspect(d) + '\n'), dir: (d) => send('out', inspect(d) + '\n'),
      group: (...a) => { if (a.length) log('out')(...a); groupIndent += '  '; }, groupEnd: () => { groupIndent = groupIndent.slice(2); },
      count: (l = 'default') => { counts[l] = (counts[l] || 0) + 1; send('out', `${l}: ${counts[l]}\n`); },
      time: (l = 'default') => { timers[l] = performance.now(); }, timeEnd: (l = 'default') => { send('out', `${l}: ${(performance.now() - (timers[l] || 0)).toFixed(3)}ms\n`); },
      assert: (c, ...a) => { if (!c) send('err', 'Assertion failed' + (a.length ? ': ' + format(a) : '') + '\n'); }
    };
    console = self.console; // eslint-disable-line no-global-assign
    self.prompt = (msg) => { if (msg) send('out', String(msg)); return nextLine(); };
    self.alert = (msg) => send('out', String(msg) + '\n');
    self.confirm = (msg) => { if (msg) send('out', String(msg)); const l = nextLine(); return !!l && /^(y|yes|true|1|ok)$/i.test(l.trim()); };

    // timers: count what is still pending so we know when the program has finished
    let pending = 0;
    const live = new Set();
    const oSet = setTimeout, oClear = clearTimeout, oInt = setInterval, oClearInt = clearInterval;
    self.setTimeout = (fn, ms, ...a) => { pending++; const id = oSet(() => { if (live.delete(id)) pending--; typeof fn === 'function' ? fn(...a) : null; }, ms); live.add(id); return id; };
    self.clearTimeout = (id) => { if (live.delete(id)) pending--; oClear(id); };
    self.setInterval = (fn, ms, ...a) => { pending++; const id = oInt(fn, ms, ...a); live.add(id); return id; };
    self.clearInterval = (id) => { if (live.delete(id)) pending--; oClearInt(id); };
    self.setImmediate = (fn, ...a) => self.setTimeout(fn, 0, ...a);

    class Exit { constructor(code) { this.code = code; } }
    const stdinListeners = { data: [], end: [] };
    let stdinScheduled = false;
    const scheduleStdin = () => { if (stdinScheduled) return; stdinScheduled = true; self.setTimeout(() => { if (STDIN.length) stdinListeners.data.forEach((f) => f(STDIN)); stdinListeners.end.forEach((f) => f()); }, 0); };
    const stdinObj = { on(ev, f) { if (stdinListeners[ev]) { stdinListeners[ev].push(f); scheduleStdin(); } return this; }, once(ev, f) { return this.on(ev, f); }, setEncoding() { return this; }, resume() { return this; }, pause() { return this; }, fd: 0, isTTY: false };
    self.process = {
      argv: ['node', 'main.js'], env: {}, platform: 'browser', version: 'v20 (browser)', versions: {},
      stdout: { write: (s) => { send('out', String(s)); return true; }, isTTY: false },
      stderr: { write: (s) => { send('err', String(s)); return true; } },
      stdin: stdinObj,
      exit: (code) => { throw new Exit(code == null ? 0 : code); },
      nextTick: (fn, ...a) => Promise.resolve().then(() => fn(...a)),
      on() { return this; }, hrtime: Object.assign(() => [0, 0], { bigint: () => BigInt(Math.round(performance.now() * 1e6)) }),
      memoryUsage: () => ({ heapUsed: 0 }), cwd: () => '/', uptime: () => performance.now() / 1000
    };
    const readline = {
      createInterface() {
        const ls = { line: [], close: [] }; let closed = false, started = false;
        const start = () => { if (started) return; started = true; self.setTimeout(() => { let l; while (!closed && (l = nextLine()) !== null) ls.line.forEach((f) => f(l)); if (!closed) rl.close(); }, 0); };
        const rl = {
          on(ev, f) { if (ls[ev]) ls[ev].push(f); if (ev === 'line') start(); return rl; }, once(ev, f) { return rl.on(ev, f); },
          question(q, cb) { send('out', String(q)); const l = nextLine(); self.setTimeout(() => cb(l === null ? '' : l), 0); },
          close() { if (closed) return; closed = true; ls.close.forEach((f) => f()); },
          prompt() {}, setPrompt() {}, write() {}, pause() { return rl; }, resume() { return rl; },
          [Symbol.asyncIterator]() { return { next: async () => { const l = nextLine(); return l === null ? { done: true, value: undefined } : { done: false, value: l }; }, return: async () => ({ done: true }) }; }
        };
        return rl;
      }
    };
    const modules = {
      fs: { readFileSync(f, enc) { if (f === 0 || f === '/dev/stdin') return STDIN; throw new Error(`Files are not available here (tried to read "${f}"). Use the Input box instead.`); }, existsSync: () => false },
      readline, 'readline/promises': { createInterface() { return { question: async (q) => { send('out', String(q)); const l = nextLine(); return l === null ? '' : l; }, close() {} }; } },
      util: { inspect: (v) => inspect(v, 1), format: (...a) => format(a) },
      assert: Object.assign((c, m) => { if (!c) throw new Error(m || 'Assertion failed'); }, { strictEqual: (a, b, m) => { if (a !== b) throw new Error(m || `Expected ${inspect(a, 1)} to equal ${inspect(b, 1)}`); }, deepStrictEqual: (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(m || 'Values are not deeply equal'); } }),
      process: self.process, events: { EventEmitter: class { constructor() { this._e = {}; } on(n, f) { (this._e[n] = this._e[n] || []).push(f); return this; } emit(n, ...a) { (this._e[n] || []).forEach((f) => f(...a)); return true; } } }
    };
    modules['node:fs'] = modules.fs; modules['node:readline'] = modules.readline; modules['node:util'] = modules.util; modules['node:process'] = modules.process;
    self.require = (name) => { if (modules[name]) return modules[name]; throw new Error(`The module "${name}" is not available in the browser runner (only fs for stdin, readline, util, assert and events are).`); };
    self.module = { exports: {} }; self.exports = self.module.exports;
    self.global = self;

    const where = (err) => { const m = String(err && err.stack || '').match(/blob:[^\s)]*?:(\d+):(\d+)/); return m ? +m[1] : null; };
    const finish = (code, err) => postMessage({ type: 'done', code, error: err ? { name: err.name || 'Error', message: err.message == null ? String(err) : err.message, line: where(err) } : null });
    const fail = (e) => (e instanceof Exit ? finish(e.code) : finish(1, e));
    self.addEventListener('error', (ev) => { ev.preventDefault(); if (ev.error instanceof Exit) return finish(ev.error.code); finish(1, ev.error || { name: 'Error', message: ev.message, stack: `blob:x:${ev.lineno}:${ev.colno}` }); });
    self.addEventListener('unhandledrejection', (ev) => { ev.preventDefault(); fail(ev.reason); });
    self.__codelensStart = (main) => {
      Promise.resolve().then(main).then(() => {
        let idle = 0;
        const check = () => { if (pending === 0) { if (++idle > 1) return finish(0); } else idle = 0; oSet(check, 15); };
        oSet(check, 0);
      }, fail);
    };
  }

  function runJS(code, stdin) {
    return new Promise((resolve) => {
      const head = `(${prelude.toString()})(${JSON.stringify(stdin || '')});\n__codelensStart(async function () {\n`;
      const offset = head.split('\n').length - 1; // user line 1 sits on this line number + 1
      const src = head + code + '\n});\n';
      let url, w;
      const t0 = performance.now();
      let stdout = '', stderr = '', size = 0, done = false;
      const end = (r) => {
        if (done) return; done = true; clearTimeout(timer); try { w.terminate(); } catch (e) { /* gone */ } URL.revokeObjectURL(url);
        resolve(Object.assign({ ran: true, phase: 'run', stdout, stderr, timedOut: false, time: Math.round(performance.now() - t0), where: 'browser' }, r));
      };
      try { url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' })); w = new Worker(url); } catch (e) {
        return resolve({ ran: false, phase: 'run', stdout: '', stderr: 'Your browser blocked the JavaScript runner (' + e.message + ').', exitCode: null, where: 'browser' });
      }
      const timer = setTimeout(() => end({ timedOut: true, exitCode: null, stderr: stderr + (stderr && !stderr.endsWith('\n') ? '\n' : '') + `Stopped after ${JS_TIMEOUT / 1000} seconds (endless loop, or a timer that never stops?).` }), JS_TIMEOUT);
      w.onmessage = (ev) => {
        const m = ev.data || {};
        if (m.type === 'out') {
          size += m.text.length;
          if (size > 64000) { stdout += '\n… output cut off (too long)'; return end({ exitCode: null, timedOut: false }); }
          if (m.stream === 'err') stderr += m.text; else stdout += m.text;
        } else if (m.type === 'done') {
          if (m.error) {
            const line = m.error.line != null && m.error.line > offset ? m.error.line - offset : null;
            stderr += `${m.error.name}: ${m.error.message}${line ? ` (line ${line})` : ''}\n`;
          }
          end({ exitCode: typeof m.code === 'number' ? m.code : 0, errorLine: m.error && m.error.line > offset ? m.error.line - offset : null });
        }
      };
      w.onerror = (ev) => {
        // syntax errors: the file never started
        ev.preventDefault();
        const line = ev.lineno && ev.lineno > offset ? ev.lineno - offset : null;
        end({ ran: false, phase: 'compile', exitCode: null, stderr: `${(ev.message || 'SyntaxError').replace(/^Uncaught /, '')}${line ? ` (line ${line})` : ''}\n`, errorLine: line });
      };
    });
  }

  async function runServer(lang, code, stdin, signal) {
    const t0 = performance.now();
    let r, data;
    try {
      r = await fetch('api/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lang, code, stdin }), signal });
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      return { ran: false, phase: 'network', stdout: '', stderr: 'Could not reach the CodeLens server to run this code. Check your internet connection and try again.', exitCode: null, where: 'server' };
    }
    try { data = await r.json(); } catch (e) { data = null; }
    if (!r.ok || !data || data.error) {
      const msg = data && data.error ? data.error : r.status === 404 || r.status === 405 ? 'Running this language needs the CodeLens server (open the website link, or start it with "node server.js").' : `The server could not run the code (HTTP ${r.status}).`;
      return { ran: false, phase: 'network', stdout: '', stderr: msg, exitCode: null, where: 'server' };
    }
    return Object.assign({ time: Math.round(performance.now() - t0) }, data, { where: 'server' });
  }

  async function run({ lang, code, stdin, signal }) {
    if (lang === 'javascript') return runJS(code, stdin);
    if (lang === 'asm' && root.AsmSim) {
      const t0 = performance.now();
      try {
        const sim = root.AsmSim.simulate(code, stdin);
        if (sim) return Object.assign(sim, { time: Math.round(performance.now() - t0), where: 'simulator' });
      } catch (e) { /* fall through to the server */ }
    }
    return runServer(lang, code, stdin, signal);
  }

  // Find "line N" references in compiler / interpreter messages.
  function errorLines(text, lang) {
    const found = new Set();
    const res = [/your code:(\d+)(?::\d+)?/g, /line (\d+)/gi, /\.(?:c|cpp|cc|java|py|asm|s):(\d+)/g, /^(\d+):\d+:/gm];
    res.forEach((re) => { let m; while ((m = re.exec(text))) found.add(+m[1]); });
    void lang;
    return [...found].filter((n) => n > 0).sort((a, b) => a - b);
  }

  root.CodeRunner = { run, runJS, errorLines };
})(typeof window !== 'undefined' ? window : globalThis);
