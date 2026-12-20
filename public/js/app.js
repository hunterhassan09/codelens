/* CodeLens UI */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const A = window.CodeAnalyzer, F = window.FlowChart, AI = window.CodeAI;
  const esc = A.esc;
  const store = { get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } } };

  const ta = $('code'), hl = $('hl'), gutter = $('gutter');
  const R = window.CodeRunner;
  let result = null; let aiResult = null; let lastRun = null; let errLines = new Set(); let running = null; let aiLines = Object.create(null); let chatHistory = []; let zoom = 1; let activeLine = null; let lastLang = null;

  // ------------------------------------------------- syntax highlighting
  const KW = {
    python: 'and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield True False None self',
    javascript: 'async await break case catch class const continue debugger default delete do else export extends false finally for function if import in instanceof let new null of return static super switch this throw true try typeof undefined var void while yield',
    c: 'auto break case char const continue default do double else enum extern float for goto if inline int long register return short signed sizeof static struct switch typedef union unsigned void volatile while NULL bool true false',
    cpp: 'auto bool break case catch char class const constexpr continue default delete do double else enum explicit extern false float for friend if inline int long namespace new nullptr operator private protected public return short signed sizeof static struct switch template this throw true try typedef typename union unsigned using virtual void while string vector cout cin endl std',
    java: 'abstract boolean break byte case catch char class continue default do double else enum extends final finally float for if implements import instanceof int interface long new null package private protected public return short static super switch this throw throws try void while true false String',
    asm: 'mov movl movq lea add sub inc dec mul imul div idiv cmp test jmp je jz jne jnz jg jge jl jle ja jae jb jbe call ret push pop int syscall xor and or not shl shr sar nop loop leave ldr str b bl beq bne bx section segment global extern db dw dd dq resb resw resd resq equ'
  };
  function highlightLine(line, lang) {
    const kw = new Set((KW[lang] || '').split(' '));
    const commentStart = lang === 'python' ? /#/ : lang === 'asm' ? /;|#|\/\// : /\/\//;
    let out = '', i = 0;
    const re = lang === 'asm' ? /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(;.*$|\/\/.*$)|(\b0x[0-9a-fA-F]+\b|\b\d+(?:\.\d+)?h?\b)|(%?[A-Za-z_.$][\w$.]*)/g
      : /("(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?|`(?:\\.|[^`\\])*`?)|(\/\/.*$|#(?!include|define|pragma|ifn?def|endif|if|else).*$|\/\*.*?(?:\*\/|$))|(\b0x[0-9a-fA-F]+\b|\b\d+(?:\.\d+)?[fFlLuU]?\b)|([A-Za-z_$][\w$]*)/g;
    let m;
    while ((m = re.exec(line))) {
      out += esc(line.slice(i, m.index));
      const [tok, s, cm, num, word] = m;
      if (s) out += `<span class="tk-str">${esc(tok)}</span>`;
      else if (cm && !(lang !== 'python' && lang !== 'asm' && cm[0] === '#')) out += `<span class="tk-com">${esc(tok)}</span>`;
      else if (cm) out += esc(tok);
      else if (num) out += `<span class="tk-num">${esc(tok)}</span>`;
      else if (word) {
        const w = word.replace(/^%/, '');
        if (kw.has(w) || kw.has(w.toLowerCase()) && lang === 'asm') out += `<span class="tk-kw">${esc(tok)}</span>`;
        else if (/^[A-Z]/.test(w) && lang !== 'asm') out += `<span class="tk-ty">${esc(tok)}</span>`;
        else if (/^\s*\(/.test(line.slice(m.index + tok.length))) out += `<span class="tk-fn">${esc(tok)}</span>`;
        else out += esc(tok);
      }
      i = m.index + tok.length;
      if (tok === '') re.lastIndex++;
    }
    out += esc(line.slice(i));
    if (lang === 'python') out = out.replace(/(^|[^"'\w])(#.*)$/, (x, a, b) => a + `<span class="tk-com">${b}</span>`);
    void commentStart;
    return out;
  }
  // multi-line aware: use analyzer preprocess to know block comments
  function renderEditor() {
    const lang = currentLang();
    const lines = ta.value.split('\n');
    let inBlock = false;
    hl.innerHTML = lines.map((l, idx) => {
      let html;
      if (lang !== 'python' && lang !== 'asm' && (inBlock || /\/\*/.test(l))) {
        const startIdx = inBlock ? 0 : l.indexOf('/*');
        const endIdx = l.indexOf('*/', startIdx + (inBlock ? 0 : 2));
        if (endIdx >= 0) { inBlock = false; html = highlightLine(l.slice(0, startIdx), lang) + `<span class="tk-com">${esc(l.slice(startIdx, endIdx + 2))}</span>` + highlightLine(l.slice(endIdx + 2), lang); }
        else { inBlock = true; html = highlightLine(l.slice(0, startIdx), lang) + `<span class="tk-com">${esc(l.slice(startIdx))}</span>`; }
      } else html = highlightLine(l, lang);
      return activeLine === idx + 1 ? `<span class="line-on">${html || ' '}</span>` : errLines.has(idx + 1) ? `<span class="line-err">${html || ' '}</span>` : html;
    }).join('\n') + '\n';
    updateChrome(lang, lines.length);
    gutter.innerHTML = lines.map((_, i) => `<div data-l="${i + 1}" class="${activeLine === i + 1 ? 'on' : errLines.has(i + 1) ? 'err' : ''}">${i + 1}</div>`).join('');
    syncScroll();
  }
  const EXT = { python: 'py', javascript: 'js', c: 'c', cpp: 'cpp', java: 'java', asm: 'asm' };
  function fileNameFor(lang) {
    if (lang === 'java') { const m = /public\s+(?:final\s+)?class\s+([A-Za-z_]\w*)/.exec(ta.value); return (m ? m[1] : 'Main') + '.java'; }
    return 'main.' + (EXT[lang] || 'txt');
  }
  function updateChrome(lang, nLines) {
    $('fileName').textContent = fileNameFor(lang);
    $('langDot').dataset.lang = lang;
    $('sbLines').textContent = `${nLines} ${nLines === 1 ? 'line' : 'lines'} · ${A.LANG_NAMES[lang] || lang}`;
  }
  function updatePos() {
    const before = ta.value.slice(0, ta.selectionStart).split('\n');
    const sel = Math.abs(ta.selectionEnd - ta.selectionStart);
    $('sbPos').textContent = `Ln ${before.length}, Col ${before[before.length - 1].length + 1}` + (sel ? ` (${sel} selected)` : '');
  }
  ['keyup', 'click', 'select', 'focus'].forEach((ev) => ta.addEventListener(ev, updatePos));
  function syncScroll() { hl.scrollTop = ta.scrollTop; hl.scrollLeft = ta.scrollLeft; gutter.scrollTop = ta.scrollTop; }
  ta.addEventListener('scroll', syncScroll);
  ta.addEventListener('input', () => { if (errLines.size) errLines = new Set(); renderEditor(); store.set('codelens.code', ta.value); updateDetected(); if (lastRun) $('runMeta').textContent = 'Code changed since this run'; updateInputHint(); });
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const s = ta.selectionStart, en = ta.selectionEnd;
      ta.value = ta.value.slice(0, s) + '    ' + ta.value.slice(en); ta.selectionStart = ta.selectionEnd = s + 4; renderEditor();
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); runAll(); }
  });
  gutter.addEventListener('click', (e) => { const l = e.target.dataset.l; if (l) focusLine(+l, true); });

  function currentLang() { const v = $('lang').value; return v === 'auto' ? (A.detectLanguage(ta.value) || 'python') : v; }
  function updateDetected() { const v = $('lang').value; const d = A.detectLanguage(ta.value); $('detected').textContent = v === 'auto' && ta.value.trim() ? (d ? `Detected: ${A.LANG_NAMES[d]}` : 'Language not recognised: pick one') : ''; }
  $('lang').onchange = () => { renderEditor(); updateDetected(); store.set('codelens.lang', $('lang').value); if (result) run(); };

  // ------------------------------------------------------------- tabs
  document.querySelectorAll('.tabs button').forEach((b) => b.onclick = () => showTab(b.dataset.tab));
  function showTab(t) {
    document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === t));
    document.querySelectorAll('.tab-body').forEach((d) => d.classList.toggle('hidden', d.id !== 'tab-' + t));
    if (t === 'flow' && result) renderFlow();
  }

  // ------------------------------------------------------- file actions
  const LANG_BY_EXT = { py: 'python', js: 'javascript', mjs: 'javascript', cjs: 'javascript', c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', java: 'java', asm: 'asm', s: 'asm', nasm: 'asm' };
  function setCode(code, lang) {
    ta.value = code; errLines = new Set(); activeLine = null;
    if (lang && $('lang').value !== 'auto') { $('lang').value = lang; store.set('codelens.lang', lang); }
    store.set('codelens.code', ta.value); renderEditor(); updateDetected(); updateInputHint(); run();
  }
  async function openCodeFile(file) {
    if (!file) return;
    if (file.size > 500 * 1024) { toast('That file is too big for the editor (the limit is 500 KB).'); return; }
    const ext = (/\.([a-z0-9]+)$/i.exec(file.name) || [])[1];
    const lang = LANG_BY_EXT[(ext || '').toLowerCase()];
    const text = await file.text();
    if (/\u0000/.test(text)) { toast('That file does not look like code (it contains binary data).'); return; }
    setCode(text.replace(/\r\n/g, '\n'), lang);
    toast(`Opened ${file.name}.`);
  }
  $('openBtn').onclick = () => $('openFile').click();
  $('openFile').onchange = () => { openCodeFile($('openFile').files[0]); $('openFile').value = ''; };
  $('saveBtn').onclick = () => {
    if (!ta.value.trim()) { toast('The editor is empty.'); return; }
    const a = document.createElement('a'); const url = URL.createObjectURL(new Blob([ta.value], { type: 'text/plain;charset=utf-8' }));
    a.href = url; a.download = fileNameFor(currentLang()); document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 20000);
  };
  async function copyText(text) { try { await navigator.clipboard.writeText(text); return true; } catch (e) { return false; } }
  $('copyCode').onclick = async () => { toast(await copyText(ta.value) ? 'Code copied.' : 'Could not copy. Select the code and press Ctrl+C.'); };
  // Share: the code is packed into the link itself (after #), so nothing is stored on a server.
  const b64u = { enc: (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); },
    dec: (str) => { const s = atob(str.replace(/-/g, '+').replace(/_/g, '/')); const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b; } };
  async function pack(text) {
    const data = new TextEncoder().encode(text);
    if (typeof CompressionStream === 'undefined') return 'u' + b64u.enc(data);
    const buf = await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer();
    return 'z' + b64u.enc(new Uint8Array(buf));
  }
  async function unpack(str) {
    const bytes = b64u.dec(str.slice(1));
    if (str[0] === 'u') return new TextDecoder().decode(bytes);
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    const out = await new Response(stream).arrayBuffer();
    if (out.byteLength > 200000) throw new Error('too large');
    return new TextDecoder().decode(out);
  }
  $('shareBtn').onclick = async () => {
    if (!ta.value.trim()) { toast('Write or paste some code first.'); return; }
    const lang = currentLang();
    const link = `${location.origin}${location.pathname}#lang=${lang}&code=${await pack(ta.value)}`;
    if (link.length > 60000) { toast('This code is too long to fit in a link. Use Download instead.'); return; }
    history.replaceState(null, '', link);
    toast(await copyText(link) ? 'Link copied. Anyone who opens it sees this code.' : 'The link is in the address bar. Copy it from there.');
  };
  async function loadFromHash() {
    const h = new URLSearchParams(location.hash.slice(1));
    const code = h.get('code'); if (!code) return false;
    try {
      const text = await unpack(code);
      const lang = h.get('lang'); const known = Object.prototype.hasOwnProperty.call(EXT, lang);
      if (known && $('lang').value !== 'auto') $('lang').value = lang;
      ta.value = text; store.set('codelens.code', text);
      history.replaceState(null, '', location.pathname + location.search);
      return true;
    } catch (e) { toast('This share link is damaged, so your saved code was opened instead.'); return false; }
  }
  // drop a code file onto the editor
  const edBox = $('editor');
  edBox.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); edBox.classList.add('drop-on'); } });
  edBox.addEventListener('dragleave', () => edBox.classList.remove('drop-on'));
  edBox.addEventListener('drop', (e) => { const f = e.dataTransfer?.files?.[0]; if (!f) return; e.preventDefault(); edBox.classList.remove('drop-on'); openCodeFile(f); });

  // ------------------------------------------------------------- examples
  // sample keyboard input for the examples that read input
  const EXAMPLE_INPUT = { python: '30\n', c: '1\n', java: '3\n95\n82\n67\n', javascript: '', cpp: '', asm: '' };
  function loadExample(lang) {
    if (!lang) { const v = $('lang').value; lang = v !== 'auto' ? v : 'python'; }
    ta.value = window.CODE_EXAMPLES[lang]; lastLang = lang;
    $('stdin').value = EXAMPLE_INPUT[lang] || ''; saveStdin();
    if ($('lang').value !== 'auto') { $('lang').value = lang; store.set('codelens.lang', lang); }
    store.set('codelens.code', ta.value); errLines = new Set(); renderEditor(); updateDetected();
    runAll();
  }
  $('tryExample').onclick = () => loadExample('python');
  $('clearBtn').onclick = () => { ta.value = ''; result = null; lastRun = null; errLines = new Set(); store.set('codelens.code', ''); renderEditor(); updateDetected(); $('lineList').innerHTML = ''; $('summary').classList.add('hidden'); $('emptyState').classList.remove('hidden'); setCounts(); resetConsole(); updateInputHint(); ta.focus(); };

  // ------------------------------------------------------------- run
  $('runBtn').onclick = () => runAll();
  function run() {
    const code = ta.value;
    if (!code.trim()) { ta.focus(); return; }
    const lang = currentLang(); lastLang = lang;
    try { result = A.analyze(code, lang); } catch (err) { console.error(err); $('lineList').innerHTML = `<div class="issue warn"><span class="lvl">error</span><div>The analyzer could not read this code: ${esc(err.message)}</div></div>`; return; }
    aiResult = null; aiLines = Object.create(null); chatHistory = []; $('chatLog').innerHTML = '';
    $('emptyState').classList.add('hidden');
    renderSummary(); renderLines(); renderVars(); renderFuncs(); renderIssues(); fillScopes(); setCounts(); updateInputHint();
    if (!$('tab-flow').classList.contains('hidden')) renderFlow();
    const s = AI.load(); if (s.enabled) runAI();
  }

  function setCounts() {
    $('cVars').textContent = result ? result.symbols.variables.filter((v) => v.kind !== 'register').length || '' : '';
    $('cFuncs').textContent = result ? result.symbols.functions.length || '' : '';
    $('cIssues').textContent = result ? (result.symbols.issues.length + (aiResult && aiResult.bugs ? aiResult.bugs.length : 0) + (runIssue() ? 1 : 0)) || '' : '';
  }

  function renderSummary() {
    const st = result.summary.stats;
    const tiles = [[st.codeLines, 'code lines'], [st.functions, 'functions'], [st.variables, 'variables'], [st.loops, 'loops'], [st.decisions, 'decisions'], st.classes ? [st.classes, 'classes'] : null].filter(Boolean);
    let html = `<div class="stats">${tiles.map(([n, l]) => `<span class="stat"><b>${n}</b><span>${l}</span></span>`).join('')}</div><div class="summary-text">${result.summary.html}</div>`;
    if (aiResult && aiResult.summary) html += `<div class="ai-summary"><span class="kind" style="color:var(--ai);border-color:var(--ai)">AI</span>${esc(aiResult.summary)}</div>`;
    if (lastRun && lastRun.code === ta.value) {
      const o = (lastRun.res.stdout || '') + (lastRun.res.stderr ? (lastRun.res.stdout ? '\n' : '') + lastRun.res.stderr : '');
      html += `<div class="run-recap"><b>When you ran it</b> <span class="run-state ${stateOf(lastRun.res).cls}">${esc(stateOf(lastRun.res).label)}</span><pre>${esc(o.slice(0, 4000)) || '<span class="muted">(no output)</span>'}</pre></div>`;
    }
    html += `<div class="boost"><div class="boost-title">Want a deeper explanation?</div><div class="send-row" data-send></div></div>`;
    $('summary').innerHTML = html; $('summary').classList.remove('hidden');
    renderSendRows();
  }

  const KIND_LABEL = { function: 'function', class: 'class', if: 'decision', elif: 'decision', else: 'decision', for: 'loop', while: 'loop', do: 'loop', dowhile: 'loop', switch: 'decision', case: 'case', return: 'return', break: 'jump', continue: 'jump', assign: 'assign', declare: 'declare', output: 'output', input: 'input', import: 'import', define: 'macro', call: 'call', try: 'error handling', except: 'error handling', finally: 'error handling', throw: 'error', comment: 'comment', close: 'end', label: 'label', cjump: 'branch', jump: 'jump', compare: 'compare', syscall: 'system call', data: 'data', section: 'section', directive: 'directive' };
  function renderLines() {
    const lang = result.lang;
    $('lineList').innerHTML = result.lines.map((l) => {
      if (l.kind === 'blank') return '';
      const ai = aiLines[l.n];
      return `<div class="ln k-${l.kind}${errLines.has(l.n) ? ' has-err' : ''}" data-l="${l.n}"><div class="num">${l.n}</div><div><pre>${highlightLine(l.raw, lang) || ' '}</pre><div class="ex">${Object.prototype.hasOwnProperty.call(KIND_LABEL, l.kind) ? `<span class="kind">${KIND_LABEL[l.kind]}</span>` : ''}${l.explain}</div>${l.comment && l.kind !== 'comment' ? `<div class="cm">Comment on this line: “${esc(l.comment)}”</div>` : ''}${ai ? `<div class="ai-ex">${esc(ai)}</div>` : ''}</div></div>`;
    }).join('');
    $('lineList').querySelectorAll('.ln').forEach((d) => d.onclick = () => focusLine(+d.dataset.l, false));
  }

  function focusLine(n, scrollList) {
    activeLine = n; renderEditor();
    const top = (n - 1) * 20; if (top < ta.scrollTop || top > ta.scrollTop + ta.clientHeight - 40) { ta.scrollTop = Math.max(0, top - ta.clientHeight / 3); syncScroll(); }
    document.querySelectorAll('.ln.on').forEach((x) => x.classList.remove('on'));
    const row = document.querySelector(`.ln[data-l="${n}"]`);
    if (row) { row.classList.add('on'); if (scrollList) { showTab('explain'); row.scrollIntoView({ block: 'center', behavior: 'smooth' }); } }
  }

  // ------------------------------------------------------------- vars
  const lineLinks = (arr, cls) => arr.map((n) => `<span class="lnk ${cls || ''}" data-l="${n}">${n}</span>`).join('');
  function renderVars() {
    const f = ($('varFilter').value || '').toLowerCase();
    const vs = result.symbols.variables.filter((v) => !f || v.name.toLowerCase().includes(f) || v.scope.toLowerCase().includes(f) || String(v.type).toLowerCase().includes(f));
    const ai = Object.create(null); (aiResult && aiResult.variables || []).forEach((v) => { if (v && v.name) ai[v.name] = v; });
    $('varBody').innerHTML = vs.map((v) => {
      const kindCls = v.kind === 'parameter' ? 'parameter' : v.kind === 'loop variable' ? 'loop' : v.kind === 'register' ? 'reg' : v.constant ? 'const' : '';
      const type = v.type === '?' && ai[v.name] && ai[v.name].type ? `${esc(ai[v.name].type)} <span class="muted small">(AI)</span>` : v.type === '?' ? '<span class="muted">unknown</span>' : `<code>${esc(v.type)}</code>`;
      const purpose = ai[v.name] && ai[v.name].purpose ? `<div class="muted small">${esc(ai[v.name].purpose)}</div>` : '';
      return `<tr><td class="name">${esc(v.name)}${purpose}</td><td class="type">${type}</td><td><span class="badge ${kindCls}">${esc(v.constant && v.kind === 'variable' ? 'constant' : v.kind)}</span></td><td>${esc(v.scope)}</td><td>${lineLinks(v.assigned, 'set')}</td><td>${v.used.length ? lineLinks(v.used) : '<span class="muted small">never</span>'}</td><td class="vals" title="${esc(v.values.join(' | '))}">${esc(v.values.slice(0, 3).join(', '))}</td></tr>`;
    }).join('') || `<tr><td colspan="7" class="muted">No variables found.</td></tr>`;
    $('varNote').textContent = result.lang === 'asm' ? 'Registers and data labels act as the variables in assembly.' : '';
    bindLinks($('varBody'));
  }
  $('varFilter').oninput = () => result && renderVars();
  function bindLinks(el) { el.querySelectorAll('.lnk').forEach((x) => x.onclick = (e) => { e.stopPropagation(); focusLine(+x.dataset.l, true); }); }

  // ------------------------------------------------------------- funcs
  function renderFuncs() {
    const { functions, classes } = result.symbols;
    let html = '';
    classes.forEach((k) => { html += `<div class="card"><h3>class ${esc(k.name)}</h3><dl><dt>Lines</dt><dd>${lineLinks([k.line])}–${k.endLine}</dd><dt>Methods</dt><dd>${functions.filter((f) => f.className === k.name).map((f) => esc(f.name)).join(', ') || '—'}</dd></dl></div>`; });
    functions.forEach((f) => {
      const sig = `${f.returnType ? f.returnType + ' ' : ''}${f.className ? f.className + '.' : ''}${f.name}(${f.params.join(', ')})`;
      const callers = f.calledFrom.length ? f.calledFrom.map((c2) => `<span class="lnk" data-l="${c2.line}">${c2.line}</span>`).join('') : (f.entry ? '<span class="muted">program entry point</span>' : '<span class="muted">not called in this code</span>');
      const badges = [f.entry ? '<span class="badge const">entry point</span>' : '', f.recursive ? '<span class="badge loop">recursive</span>' : '', f.className ? '<span class="badge parameter">method</span>' : ''].join(' ');
      html += `<div class="card"><h3>${esc(f.name)} ${badges}</h3><div class="sig">${esc(sig)}</div><dl>
        <dt>Lines</dt><dd>${lineLinks([f.line])}${f.endLine > f.line ? '–' + f.endLine : ''}</dd>
        <dt>Parameters</dt><dd>${f.params.length ? f.params.map((p) => `<code>${esc(p)}</code>`).join(', ') : 'none'}</dd>
        <dt>Returns</dt><dd>${f.returnType ? `<code>${esc(f.returnType)}</code>` : result.lang === 'python' || result.lang === 'javascript' ? (hasReturn(f) ? 'a value (type not declared)' : 'nothing') : '—'}</dd>
        <dt>Called from</dt><dd>${callers}</dd>
        <dt>Complexity</dt><dd>${f.complexity} <span class="muted small">(${f.complexity <= 4 ? 'simple' : f.complexity <= 9 ? 'moderate' : 'complex'})</span></dd>
        </dl>${f.node || result.lang === 'asm' ? `<div class="row mt"><button class="ghost" data-flow="${result.symbols.functions.indexOf(f)}">Show flowchart</button></div>` : ''}</div>`;
    });
    $('funcList').innerHTML = html || '<p class="muted">No functions or classes defined.</p>';
    bindLinks($('funcList'));
    $('funcList').querySelectorAll('[data-flow]').forEach((b) => b.onclick = () => { $('flowScope').value = 'fn' + b.dataset.flow; showTab('flow'); });
  }
  function hasReturn(f) { return result.lines.some((l) => l.n > f.line && l.n <= f.endLine && l.kind === 'return' && /sends back/.test(l.explain)); }

  // ------------------------------------------------------------- issues
  function renderIssues() {
    const list = result.symbols.issues.slice();
    const ri = runIssue(); if (ri) list.push(ri);
    (aiResult && aiResult.bugs || []).forEach((b) => b && list.push({ level: 'ai', line: b.line || 0, text: `${esc(b.problem || '')}${b.fix ? `<div class="muted small">Fix: ${esc(b.fix)}</div>` : ''}` }));
    list.sort((a, b) => a.line - b.line);
    $('issueList').innerHTML = list.length ? list.map((i) => `<div class="issue ${i.level}"><span class="lvl">${i.level === 'ai' ? 'AI' : i.level}</span><div>${i.line ? `<span class="lnk" data-l="${i.line}">line ${i.line}</span> ` : ''}${i.text}</div></div>`).join('')
      : '<div class="issues-empty"><b>No problems spotted.</b><p class="muted small">The quick checks found nothing. Run the program to catch runtime errors, or use Ask AI for a deeper bug review.</p></div>';
    bindLinks($('issueList'));
  }

  // ------------------------------------------------------------- flow
  function fillScopes() {
    const sel = $('flowScope'); const prev = sel.value;
    sel.innerHTML = F.scopes(result).map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
    if ([...sel.options].some((o) => o.value === prev)) sel.value = prev;
  }
  $('flowScope').onchange = () => renderFlow();
  let flowSeq = 0;
  if (window.mermaid) window.mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'base', flowchart: { curve: 'basis', htmlLabels: true, useMaxWidth: false }, themeVariables: { fontFamily: 'Geist, system-ui, sans-serif', fontSize: '13px', lineColor: '#64748b' } });
  async function renderFlow() {
    const { code, lines } = F.build(result, $('flowScope').value);
    $('flowSrc').textContent = code;
    const el = $('flow');
    if (!window.mermaid) { el.innerHTML = `<div class="flow-error">The chart library could not be loaded (offline?). The Mermaid source is below; you can paste it into <a href="https://mermaid.live" target="_blank" rel="noopener">mermaid.live</a>.</div>`; return; }
    try {
      const { svg } = await window.mermaid.render('flowsvg' + (++flowSeq), code);
      el.innerHTML = svg; applyZoom();
      el.querySelectorAll('.node').forEach((n) => {
        const m = n.id.match(/-(n\d+)-/) || n.id.match(/(n\d+)/);
        const ln = m && lines[m[1]];
        if (ln) { n.addEventListener('click', () => { el.querySelectorAll('.node.hit').forEach((x) => x.classList.remove('hit')); n.classList.add('hit'); focusLine(ln, false); }); n.setAttribute('title', 'Line ' + ln); const t = document.createElementNS('http://www.w3.org/2000/svg', 'title'); t.textContent = 'Line ' + ln + ' (click to highlight)'; n.prepend(t); }
      });
    } catch (err) {
      console.error(err);
      el.innerHTML = `<div class="flow-error">Could not draw this flowchart (${esc(err.message || err)}). The generated Mermaid source is below.</div>`;
    }
  }
  function applyZoom() { $('flow').style.transform = `scale(${zoom})`; $('zoomReset').textContent = Math.round(zoom * 100) + '%'; }
  $('zoomIn').onclick = () => { zoom = Math.min(2.5, zoom + 0.15); applyZoom(); };
  $('zoomOut').onclick = () => { zoom = Math.max(0.3, zoom - 0.15); applyZoom(); };
  $('zoomReset').onclick = () => { zoom = 1; applyZoom(); };
  $('dlSvg').onclick = () => {
    const svg = $('flow').querySelector('svg'); if (!svg) return;
    const blob = new Blob([svg.outerHTML], { type: 'image/svg+xml' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'flowchart.svg'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  // ------------------------------------------------------------- AI
  function aiForm() {
    const s = AI.load();
    $('aiPreset').innerHTML = Object.entries(AI.PRESETS).map(([k, p]) => `<option value="${k}">${esc(p.label)}</option>`).join('');
    $('aiPreset').value = s.preset; $('aiProvider').value = s.provider; $('aiBase').value = s.baseUrl; $('aiModel').value = s.model; $('aiKey').value = s.apiKey; $('aiRoute').value = s.route; $('aiEnabled').checked = s.enabled;
    updatePill(s.enabled ? 'on' : '');
    toggleAdv();
  }
  function toggleAdv() { const builtin = $('aiProvider').value === 'builtin'; document.querySelectorAll('.form .adv').forEach((l) => { l.hidden = builtin && !/API style/.test(l.textContent); }); }
  function readForm() { return { enabled: $('aiEnabled').checked, preset: $('aiPreset').value, provider: $('aiProvider').value, baseUrl: $('aiBase').value.trim(), model: $('aiModel').value.trim(), apiKey: $('aiKey').value.trim(), route: $('aiRoute').value }; }
  function persist() { const s = readForm(); AI.save(s); updatePill(s.enabled ? 'on' : ''); return s; }
  function updatePill(state) { const p = $('aiBtn'); p.classList.toggle('on', state === 'on'); p.classList.toggle('err', state === 'err'); $('aiLabel').textContent = state === 'on' ? 'AI: ' + (AI.load().provider === 'builtin' ? 'free' : AI.load().model || 'on') : state === 'err' ? 'AI error' : 'AI off'; }
  $('aiPreset').onchange = () => { const p = AI.PRESETS[$('aiPreset').value]; $('aiProvider').value = p.provider; $('aiBase').value = p.baseUrl; $('aiModel').value = p.model; persist(); toggleAdv(); };
  $('aiProvider').addEventListener('change', toggleAdv);
  ['aiProvider', 'aiBase', 'aiModel', 'aiKey', 'aiRoute', 'aiEnabled'].forEach((id) => $(id).addEventListener('change', persist));
  $('aiBtn').onclick = () => showTab('ai');
  const status = (html, cls) => { const s = $('aiStatus'); s.innerHTML = html; s.className = 'status small ' + (cls || 'muted'); };
  $('aiTest').onclick = async () => {
    const s = persist(); status('<span class="spin"></span>Connecting…');
    try {
      const models = await AI.listModels(s);
      $('aiModels').innerHTML = models.map((m) => `<option value="${esc(m)}">`).join('');
      const has = models.includes(s.model) || models.some((m) => m.startsWith(s.model));
      status(`Connected. ${models.length} model${models.length === 1 ? '' : 's'} available${models.length ? ': ' + esc(models.slice(0, 6).join(', ')) + (models.length > 6 ? '…' : '') : ''}.${!has && models.length ? ` <b>${esc(s.model)}</b> is not installed${s.provider === 'ollama' ? ` (run <code>ollama pull ${esc(s.model)}</code>)` : ''}.` : ''}`, 'ok');
    } catch (e) { status(esc(e.message), 'bad'); updatePill('err'); }
  };
  $('aiRun').onclick = () => { if (!result) run(); if (!$('aiEnabled').checked) { $('aiEnabled').checked = true; persist(); } runAI(); };

  let aiAbort = null;
  async function runAI() {
    if (!result) return;
    const s = AI.load(); if (s.provider !== 'builtin' && (!s.model || !s.baseUrl)) { status('Pick a server URL and model first.', 'bad'); return; }
    if (aiAbort) aiAbort.abort();
    aiAbort = new AbortController();
    const snapshot = result;
    status(`<span class="spin"></span>${s.provider === 'builtin' ? 'Asking the free AI… this usually takes 10–30 seconds.' : `Asking ${esc(s.model)}… local models can take 10–60 seconds.`}`);
    $('aiRun').disabled = true;
    $('aiOut').innerHTML = '<span class="spin"></span>Thinking…';
    const facts = [
      'Functions: ' + (snapshot.symbols.functions.map((f) => `${f.name}(${f.params.join(', ')}) lines ${f.line}-${f.endLine}`).join('; ') || 'none'),
      'Variables: ' + (snapshot.symbols.variables.filter((v) => v.kind !== 'register').slice(0, 40).map((v) => `${v.name}:${v.type} [${v.scope}]`).join(', ') || 'none'),
      'Static issues: ' + (snapshot.symbols.issues.map((i) => `line ${i.line}: ${i.text.replace(/<[^>]+>/g, '')}`).join('; ') || 'none')
    ].join('\n');
    try {
      const r = await AI.explain(s, ta.value, snapshot.langName, facts, aiAbort.signal);
      if (snapshot !== result) return;
      aiResult = r; aiLines = Object.create(null);
      (r.lines || []).forEach((x) => { if (x && x.line && x.explanation) aiLines[+x.line] = x.explanation; });
      renderSummary(); renderLines(); renderVars(); renderIssues(); setCounts(); renderAIOut();
      status(`Done. The model explained ${Object.keys(aiLines).length} lines.`, 'ok'); updatePill('on');
    } catch (e) {
      if (e.name === 'AbortError') return;
      $('aiOut').innerHTML = `<span class="muted">No AI result. The built-in explanation is still shown.</span>`;
      status(esc(e.message), 'bad'); updatePill('err');
    } finally { $('aiRun').disabled = false; }
  }
  function renderAIOut() {
    const r = aiResult; if (!r) return;
    let h = '';
    if (r.summary) h += `<h4>Summary</h4><p>${esc(r.summary)}</p>`;
    if (r.bugs && r.bugs.length) h += `<h4>Possible bugs</h4><ul>${r.bugs.map((b) => `<li>${b.line ? `<span class="lnk" data-l="${+b.line}">line ${+b.line}</span> ` : ''}${esc(b.problem || '')}${b.fix ? ` <span class="muted">Fix: ${esc(b.fix)}</span>` : ''}</li>`).join('')}</ul>`;
    if (r.improvements && r.improvements.length) h += `<h4>Ideas to improve it</h4><ul>${r.improvements.map((x) => `<li>${esc(typeof x === 'string' ? x : JSON.stringify(x))}</li>`).join('')}</ul>`;
    if (r.example_run) h += `<h4>Example run</h4><pre class="sig">${esc(typeof r.example_run === 'string' ? r.example_run : JSON.stringify(r.example_run, null, 2))}</pre>`;
    $('aiOut').innerHTML = h || esc(JSON.stringify(r)); $('aiOut').classList.remove('muted'); bindLinks($('aiOut'));
  }
  $('chatForm').onsubmit = async (e) => {
    e.preventDefault();
    const q = $('chatInput').value.trim(); if (!q) return;
    if (!ta.value.trim()) { status('Paste some code first.', 'bad'); return; }
    const s = persist(); $('chatInput').value = '';
    const log = $('chatLog');
    log.insertAdjacentHTML('beforeend', `<div class="msg user">${esc(q)}</div><div class="msg bot"><span class="spin"></span>Thinking…</div>`);
    const bot = log.lastElementChild; log.scrollTop = log.scrollHeight;
    try {
      const ans = await AI.ask(s, ta.value, (result || { langName: A.LANG_NAMES[currentLang()] }).langName, chatHistory.slice(-8), q);
      chatHistory.push({ role: 'user', content: q }, { role: 'assistant', content: ans });
      bot.textContent = ans;
    } catch (err) { bot.innerHTML = `<span style="color:#dc2626">${esc(err.message)}</span>`; }
    log.scrollTop = log.scrollHeight;
  };

  // ------------------------------------------------- send to other AIs
  let freeAI = false;
  function renderSendRows() {
    document.querySelectorAll('[data-send]').forEach((row) => {
      row.innerHTML = (freeAI ? '<button class="primary" data-go="free">Explain with free AI</button>' : '') +
        '<button class="ghost brand-btn" data-go="claude"><span class="bd claude"></span>Claude</button>' +
        '<button class="ghost brand-btn" data-go="chatgpt"><span class="bd chatgpt"></span>ChatGPT</button>' +
        '<button class="ghost brand-btn" data-go="gemini"><span class="bd gemini"></span>Gemini</button>' +
        '<button class="ghost" data-go="copy">Copy prompt</button>';
      row.querySelectorAll('[data-go]').forEach((b) => b.onclick = () => sendTo(b.dataset.go));
    });
  }
  function currentPrompt() {
    if (!result || !ta.value.trim()) return null;
    return window.PromptKit.build(result, ta.value, { run: lastRun && lastRun.code === ta.value ? lastRun.res : null, stdin: $('stdin').value });
  }
  async function sendTo(where) {
    if (!result) run();
    const prompt = currentPrompt();
    if (!prompt) { toast('Paste some code first.'); return; }
    if (where === 'free') { const s = Object.assign(AI.load(), { provider: 'builtin', preset: 'builtin', model: 'auto', baseUrl: '' }); AI.save(s); aiForm(); showTab('ai'); runAI(); return; }
    if (where === 'copy') { const ok = await window.PromptKit.copy(prompt); toast(ok ? 'Prompt copied. Paste it into any AI chat.' : 'Could not copy automatically. Open the AI tutor tab and copy the prompt from there.'); return; }
    const r = window.PromptKit.open(where, prompt);
    const ok = await r.copied;
    if (r.fits) toast(`Opening ${r.name} with your prompt filled in. Press Enter there to send it.`);
    else toast(ok ? `Opening ${r.name}. Your prompt is copied: paste it (Ctrl+V / ⌘V) and press Enter.` : `Opening ${r.name}. Copy the prompt from the AI tutor tab and paste it there.`, 7000);
  }
  $('promptDetails').addEventListener('toggle', () => { if ($('promptDetails').open) $('promptPrev').value = currentPrompt() || 'Paste some code and press Run first.'; });
  let toastTimer = null;
  function toast(msg, ms = 4500) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, ms); }


  // ------------------------------------------------------- run program
  const RUN_WHERE = { browser: 'ran in your browser', simulator: 'ran in the built-in x86-64 simulator', server: 'ran on the compile server' };
  function stateOf(r) {
    if (!r) return { label: '', cls: '' };
    if (r.phase === 'network') return { label: 'Could not run', cls: 'warn' };
    if (r.phase === 'compile') return { label: result && result.lang === 'javascript' || result && result.lang === 'python' ? 'Syntax error' : 'Compile error', cls: 'bad' };
    if (r.timedOut) return { label: 'Stopped: too slow', cls: 'warn' };
    if (r.exitCode === 0) return { label: 'Finished', cls: 'ok' };
    if (r.exitCode == null) return { label: 'Finished', cls: 'ok' };
    return { label: (r.stderr ? 'Error' : 'Exited') + ' (exit code ' + r.exitCode + ')', cls: 'bad' };
  }
  function runIssue() {
    if (!lastRun || lastRun.code !== ta.value) return null;
    const r = lastRun.res;
    if (r.phase === 'network' || (r.exitCode === 0 && !r.timedOut) || (r.exitCode == null && !r.timedOut && r.phase === 'run')) return null;
    const first = (r.stderr || '').split('\n').filter((l) => l.trim()).slice(-3).join(' ').slice(0, 300);
    const ln = [...errLines][0] || 0;
    return { level: 'run', line: ln, text: `${esc(stateOf(r).label)} when the program ran: <code>${esc(first || 'no message')}</code>` };
  }
  function setConsoleTab(t) {
    document.querySelectorAll('.seg-btn').forEach((b) => { const on = b.dataset.con === t; b.classList.toggle('active', on); b.setAttribute('aria-selected', on); });
    $('conOut').hidden = t !== 'out'; $('conIn').hidden = t !== 'in';
    if (t === 'in') $('stdin').focus();
  }
  document.querySelectorAll('[data-con]').forEach((b) => b.addEventListener('click', () => setConsoleTab(b.dataset.con)));
  function saveStdin() { store.set('codelens.stdin', $('stdin').value); const n = $('stdin').value.split('\n').filter((l) => l.length).length; $('stdinCount').textContent = n ? n : ''; updateInputHint(); }
  $('stdin').addEventListener('input', saveStdin);
  function readsInput() { return !!result && result.lines.some((l) => l.kind === 'input'); }
  function updateInputHint() { $('inputHint').hidden = !(readsInput() && !$('stdin').value.trim() && ta.value.trim()); }
  function resetConsole() {
    $('outEmpty').hidden = false; $('output').hidden = true; $('outSkel').hidden = true; $('outActions').hidden = true; $('runState').hidden = true; $('runMeta').textContent = ''; $('copyOut').hidden = true;
  }
  function setRunning(on, lang) {
    $('runBtn').disabled = on;
    $('runLabel').textContent = on ? 'Running' : 'Run';
    if (on) {
      setConsoleTab('out');
      $('outEmpty').hidden = true; $('output').hidden = true; $('outActions').hidden = true; $('outSkel').hidden = false; $('copyOut').hidden = true;
      const rs = $('runState'); rs.hidden = false; rs.className = 'run-state'; rs.textContent = 'Running';
      $('runMeta').textContent = lang === 'javascript' ? 'In your browser' : lang === 'asm' ? 'Simulator or server' : 'On the compile server, usually 2 to 6 seconds';
    } else $('outSkel').hidden = true;
  }
  function linkLines(text) {
    // turn "line 12" / "your code:12:" into clickable references
    return esc(text).replace(/(your code:)(\d+)|\b(line )(\d+)/gi, (m, a, n1, b, n2) => { const n = +(n1 || n2); return n > 0 && n <= ta.value.split('\n').length ? `${a || b}<span class="lnk" data-l="${n}">${n}</span>` : m; });
  }
  function renderOutput(res) {
    const st = stateOf(res);
    const rs = $('runState'); rs.hidden = false; rs.className = 'run-state ' + st.cls; rs.textContent = st.label;
    const parts = [];
    if (res.stdout) parts.push(esc(res.stdout));
    if (res.stderr) parts.push(`<span class="err">${linkLines(res.stderr)}</span>`);
    if (!res.stdout && !res.stderr) parts.push('<span class="sys">The program finished without printing anything.</span>');
    $('output').innerHTML = parts.join(res.stdout && !res.stdout.endsWith('\n') ? '\n' : '');
    $('output').hidden = false; $('outEmpty').hidden = true; $('copyOut').hidden = false;
    bindLinks($('output'));
    const secs = res.time != null ? (res.time / 1000).toFixed(res.time < 1000 ? 2 : 1) + ' s' : '';
    $('runMeta').textContent = [RUN_WHERE[res.where] || '', secs].filter(Boolean).join(', ');
    // help with errors
    const failed = st.cls === 'bad' || res.timedOut;
    const acts = $('outActions');
    if (failed) {
      acts.innerHTML = (freeAI ? '<button class="primary" data-err="free">Explain this error</button>' : '') +
        '<button class="ghost brand-btn" data-err="claude"><span class="bd claude"></span>Ask Claude</button><button class="ghost brand-btn" data-err="chatgpt"><span class="bd chatgpt"></span>Ask ChatGPT</button>' +
        (errLines.size ? `<button class="ghost" data-err="goto">Go to line ${[...errLines][0]}</button>` : '');
      acts.hidden = false;
      acts.querySelectorAll('[data-err]').forEach((b) => b.onclick = () => explainError(b.dataset.err));
    } else if (readsInput() && !$('stdin').value.trim()) {
      acts.innerHTML = '<span class="muted small">Your program reads input but got none. Add it in the Input tab, then run again.</span>';
      acts.hidden = false;
    } else acts.hidden = true;
  }
  function errorQuestion() {
    const r = lastRun && lastRun.res; if (!r) return '';
    return `When I run this code I get this ${stateOf(r).label.toLowerCase()}:\n\n${(r.stderr || '').slice(0, 3000)}\n\nWhat does it mean, which line causes it, and how do I fix it?`;
  }
  function explainError(kind) {
    if (kind === 'goto') return focusLine([...errLines][0], true);
    if (kind === 'free') { showTab('ai'); $('chatInput').value = errorQuestion(); $('chatForm').requestSubmit(); return; }
    const prompt = `You are a patient programming teacher. Explain this error to a beginner in simple words, point to the exact line, and show the corrected code.\n\n## My code (${result ? result.langName : ''})\n\`\`\`\n${ta.value.replace(/\s+$/, '')}\n\`\`\`\n${$('stdin').value.trim() ? `\n## Input I gave it\n\`\`\`\n${$('stdin').value.trim()}\n\`\`\`\n` : ''}\n## ${errorQuestion()}`;
    const r = window.PromptKit.open(kind, prompt);
    Promise.resolve(r.copied).then((ok) => toast(r.fits ? `Opening ${r.name} with your question filled in.` : ok ? `Opening ${r.name}. Your question is copied: paste it there.` : `Opening ${r.name}.`, 6000));
  }
  async function runAll() {
    const code = ta.value;
    if (!code.trim()) { ta.focus(); toast('Paste or type some code first.'); return; }
    run();
    if (!result) return;
    if (running) running.abort();
    const ctrl = new AbortController(); running = ctrl;
    const lang = result.lang;
    setRunning(true, lang);
    let res;
    try { res = await R.run({ lang, code, stdin: $('stdin').value, signal: ctrl.signal }); }
    catch (e) { if (e.name === 'AbortError') return; res = { ran: false, phase: 'network', stdout: '', stderr: 'Something went wrong while running: ' + e.message, exitCode: null }; }
    finally { if (running === ctrl) { running = null; setRunning(false); } }
    if (ta.value !== code) return; // code changed while running
    lastRun = { code, res };
    errLines = new Set(res.errorLine ? [res.errorLine] : res.phase === 'network' ? [] : R.errorLines(res.stderr || '', lang).filter((n) => n <= code.split('\n').length).slice(0, 5));
    renderOutput(res);
    renderEditor(); renderSummary(); renderLines(); renderIssues(); setCounts();
  }
  $('copyOut').onclick = async () => { const ok = await window.PromptKit.copy($('output').textContent); toast(ok ? 'Output copied.' : 'Could not copy.'); };

  // drag the bar between the editor and the console
  (function splitter() {
    const sp = $('splitter'), pane = document.querySelector('.editor-pane');
    const set = (pct) => { pct = Math.max(15, Math.min(75, pct)); pane.style.setProperty('--console-h', pct + '%'); return pct; };
    const saved = +store.get('codelens.consoleH', 0); if (saved) set(saved);
    let drag = false;
    sp.addEventListener('pointerdown', (e) => { drag = true; sp.classList.add('drag'); sp.setPointerCapture(e.pointerId); });
    sp.addEventListener('pointermove', (e) => { if (!drag) return; const r = pane.getBoundingClientRect(); store.set('codelens.consoleH', set(((r.bottom - e.clientY) / r.height) * 100)); });
    const stop = () => { drag = false; sp.classList.remove('drag'); };
    sp.addEventListener('pointerup', stop); sp.addEventListener('pointercancel', stop);
    sp.addEventListener('keydown', (e) => { if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return; e.preventDefault(); const cur = parseFloat(pane.style.getPropertyValue('--console-h')) || 34; store.set('codelens.consoleH', set(cur + (e.key === 'ArrowUp' ? 4 : -4))); });
  })();

  // ------------------------------------------------------------- init
  if (window.CODELENS_DEMO) {
    $('dlSvg').classList.add('hidden');
    status('This hosted demo cannot reach a model on your computer. Download the project and run <code>node server.js</code> to use Ollama or another open-source model; the built-in explanations, flowcharts and variable tables work here as they are.', 'muted');
  }
  aiForm();
  AI.siteHealth().then((h) => { freeAI = !!h.builtinAI; renderSendRows(); });
  renderSendRows();
  const savedLang = store.get('codelens.lang', 'auto'); $('lang').value = savedLang;
  if (/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)) $('runKbd').textContent = '⌘ ↵';
  $('stdin').value = store.get('codelens.stdin', ''); saveStdin();
  const saved = store.get('codelens.code', '');
  ta.value = saved || window.CODE_EXAMPLES.python;
  if (!saved && !$('stdin').value) { $('stdin').value = EXAMPLE_INPUT.python; saveStdin(); }
  renderEditor(); updateDetected(); run(); updatePos();
  loadFromHash().then((ok) => { if (ok) { errLines = new Set(); renderEditor(); updateDetected(); run(); toast('Opened the shared code.'); } });
})();
