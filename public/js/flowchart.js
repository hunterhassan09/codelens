/* Builds Mermaid flowchart text from the analyzer's block tree. */
(function (root) {
  'use strict';

  const SIMPLE = new Set(['assign', 'declare', 'statement', 'import', 'define', 'block', 'decorator', 'directive', 'data', 'section']);
  const SKIP = new Set(['comment', 'blank', 'close', 'open']);

  function label(t, max = 46) {
    t = String(t || '').replace(/\s+/g, ' ').trim();
    if (t.length > max) t = t.slice(0, max - 1) + '…';
    return t.replace(/#/g, '#35;').replace(/"/g, '#quot;').replace(/</g, '#lt;').replace(/>/g, '#gt;');
  }
  function wrap(t, n) {
    const words = t.split(' '); const lines = []; let cur = '';
    for (const w of words) { if (cur && (cur + ' ' + w).replace(/#\w+;/g, 'x').length > n) { lines.push(cur); cur = w; } else cur = cur ? cur + ' ' + w : w; }
    if (cur) lines.push(cur);
    return lines.join('<br/>');
  }
  const stripEnd = (t) => String(t || '').replace(/[;{]\s*$/, '').replace(/:\s*$/, '').replace(/^\}\s*/, '').trim();

  function makeBuilder() {
    let id = 0;
    const out = [], lines = {}, classes = {};
    const node = (shape, text, line, cls) => {
      const k = 'n' + id++;
      if (shape === 'diamond' || shape === 'hex') text = wrap(text, 24);
      const t = `"${text}"`;
      const w = { hex: `{{${t}}}`, box: `[${t}]`, diamond: `{${t}}`, round: `(${t})`, stadium: `([${t}])`, io: `[/${t}/]`, sub: `[[${t}]]`, circle: `((${t}))` }[shape];
      out.push(`  ${k}${w}`);
      if (line) lines[k] = line;
      if (cls) (classes[cls] = classes[cls] || []).push(k);
      return k;
    };
    const link = (preds, to) => {
      for (const p of preds) out.push(`  ${p.id} -->${p.label ? `|"${label(p.label, 20)}"|` : ''} ${to}`);
    };
    return { node, link, out, lines, classes };
  }

  // ------------------------------------------------------------ structured
  function buildStructured(nodes, lang, userFns, title) {
    const B = makeBuilder();
    const start = B.node('stadium', label(title || 'Start'), null, 'term');
    let endId = null;
    const end = () => (endId = endId || B.node('stadium', 'End', null, 'term'));

    function seq(children, preds, loop) {
      let i = 0;
      let cur = preds;
      while (i < children.length) {
        const n = children[i];
        if (SKIP.has(n.kind)) { i++; continue; }
        if (!cur.length && !['function', 'class'].includes(n.kind)) {
          // unreachable code after return/break: still draw it, disconnected
        }
        // group simple statements
        if (SIMPLE.has(n.kind) || (n.kind === 'call' && !isUserCall(n))) {
          const group = [];
          while (i < children.length && (SIMPLE.has(children[i].kind) || (children[i].kind === 'call' && !isUserCall(children[i])) || SKIP.has(children[i].kind)) && group.length < 3) {
            if (!SKIP.has(children[i].kind) && !(children[i].kind === 'block' && children[i].children.length)) group.push(children[i]);
            if (children[i].kind === 'block' && children[i].children.length) break;
            i++;
          }
          if (i < children.length && children[i].kind === 'block' && children[i].children.length) {
            if (group.length) { const k = B.node('box', group.map((g) => label(stripEnd(g.text))).join('<br/>'), group[0].line, 'proc'); B.link(cur, k); cur = [{ id: k }]; }
            cur = seq(children[i].children, cur, loop); i++; continue;
          }
          if (group.length) {
            const k = B.node('box', group.map((g) => label(stripEnd(g.text))).join('<br/>'), group[0].line, 'proc');
            B.link(cur, k); cur = [{ id: k }];
          }
          continue;
        }
        i++;
        switch (n.kind) {
          case 'output': case 'input': {
            const k = B.node('io', (n.kind === 'output' ? 'Output: ' : 'Input: ') + label(stripEnd(n.text), 40), n.line, 'io');
            B.link(cur, k); cur = [{ id: k }]; break;
          }
          case 'call': {
            const k = B.node('sub', label(stripEnd(n.text)), n.line, 'call');
            B.link(cur, k); cur = [{ id: k }]; break;
          }
          case 'function': {
            const k = B.node('sub', 'define ' + label(n.info.name) + '()', n.line, 'def');
            B.link(cur, k); cur = [{ id: k }]; break;
          }
          case 'class': {
            const k = B.node('sub', 'define class ' + label(n.info.name), n.line, 'def');
            B.link(cur, k); cur = [{ id: k }]; break;
          }
          case 'if': {
            let d = B.node('diamond', label(n.info.cond) + '?', n.line, 'dec');
            B.link(cur, d);
            let exits = seq(n.children, [{ id: d, label: 'Yes' }], loop);
            let lastD = d;
            while (i < children.length && (children[i].kind === 'elif' || children[i].kind === 'else')) {
              const br = children[i]; i++;
              if (br.kind === 'elif') {
                const d2 = B.node('diamond', label(br.info.cond) + '?', br.line, 'dec');
                B.link([{ id: lastD, label: 'No' }], d2);
                exits = exits.concat(seq(br.children, [{ id: d2, label: 'Yes' }], loop));
                lastD = d2;
              } else {
                exits = exits.concat(seq(br.children, [{ id: lastD, label: 'No' }], loop));
                lastD = null; break;
              }
            }
            if (lastD) exits.push({ id: lastD, label: 'No' });
            cur = exits; break;
          }
          case 'elif': case 'else': cur = seq(n.children, cur, loop); break; // orphan
          case 'for': case 'while': {
            const txt = n.kind === 'for' ? (lang === 'python' ? 'for ' + n.info.cond : (n.info.init != null ? n.info.cond : 'for ' + n.info.cond)) : n.info.cond;
            let initPreds = cur;
            if (n.kind === 'for' && n.info.init) { const ik = B.node('box', label(n.info.init), n.line, 'proc'); B.link(cur, ik); initPreds = [{ id: ik }]; }
            const d = B.node('hex', label(txt) + '?', n.line, 'loop');
            B.link(initPreds, d);
            const ctx = { head: d, breaks: [], update: null };
            let backTarget = d;
            if (n.kind === 'for' && n.info.update) { const uk = B.node('box', label(n.info.update), n.line, 'proc'); B.link([{ id: uk }], d); backTarget = uk; ctx.head = uk; }
            const bodyExits = seq(n.children, [{ id: d, label: n.kind === 'for' && lang === 'python' ? 'next item' : 'Yes' }], ctx);
            B.link(bodyExits, backTarget);
            let exits = [{ id: d, label: n.kind === 'for' && lang === 'python' ? 'done' : 'No' }];
            if (lang === 'python' && i < children.length && children[i].kind === 'else') { const el = children[i]; i++; exits = seq(el.children, exits, loop); }
            cur = exits.concat(ctx.breaks); break;
          }
          case 'do': {
            const k = B.node('circle', 'do', n.line, 'loop');
            B.link(cur, k);
            const ctx = { head: null, breaks: [] };
            const d = B.node('hex', label(n.info.cond || 'condition') + '?', n.endLine, 'loop');
            ctx.head = d;
            const bodyExits = seq(n.children, [{ id: k }], ctx);
            B.link(bodyExits, d);
            B.link([{ id: d, label: 'Yes' }], k);
            cur = [{ id: d, label: 'No' }].concat(ctx.breaks); break;
          }
          case 'switch': {
            const d = B.node('diamond', 'switch ' + label(n.info.cond), n.line, 'dec');
            B.link(cur, d);
            const ctx = { head: loop ? loop.head : null, breaks: [], isSwitch: true, outer: loop };
            let fall = []; let hasDefault = false;
            const kids = n.children; let j = 0;
            while (j < kids.length) {
              if (kids[j].kind === 'case') {
                const cs = kids[j]; j++;
                if (cs.info.value === 'default') hasDefault = true;
                const body = [];
                while (j < kids.length && kids[j].kind !== 'case') body.push(kids[j++]);
                fall = seq(body, [{ id: d, label: cs.info.value === 'default' ? 'default' : '= ' + cs.info.value }].concat(fall), ctx);
              } else j++;
            }
            cur = ctx.breaks.concat(fall);
            if (!hasDefault) cur.push({ id: d, label: 'no match' });
            break;
          }
          case 'case': break;
          case 'return': case 'throw': {
            const k = B.node('round', label(stripEnd(n.text)), n.line, n.kind === 'throw' ? 'err' : 'ret');
            B.link(cur, k); B.link([{ id: k }], end()); cur = []; break;
          }
          case 'break': {
            const target = loop;
            if (target) { target.breaks.push(...cur); }
            cur = []; break;
          }
          case 'continue': {
            let t = loop; while (t && t.isSwitch) t = t.outer;
            if (t && t.head) B.link(cur, t.head);
            cur = []; break;
          }
          case 'try': {
            const k = B.node('box', 'try', n.line, 'proc');
            B.link(cur, k);
            let exits = seq(n.children, [{ id: k }], loop);
            while (i < children.length && (children[i].kind === 'except' || children[i].kind === 'finally' || (children[i].kind === 'else' && lang === 'python'))) {
              const br = children[i]; i++;
              if (br.kind === 'except') { const ek = B.node('box', label(stripEnd(br.text)), br.line, 'err'); B.link([{ id: k, label: 'error' }], ek); exits = exits.concat(seq(br.children, [{ id: ek }], loop)); }
              else if (br.kind === 'else') exits = seq(br.children, exits, loop);
              else { const fk = B.node('box', 'finally', br.line, 'proc'); B.link(exits, fk); exits = seq(br.children, [{ id: fk }], loop); }
            }
            cur = exits; break;
          }
          case 'with': {
            const k = B.node('box', label(stripEnd(n.text)), n.line, 'proc');
            B.link(cur, k); cur = seq(n.children, [{ id: k }], loop); break;
          }
          case 'except': case 'finally': cur = seq(n.children, cur, loop); break;
          default: {
            const k = B.node('box', label(stripEnd(n.text)), n.line, 'proc');
            B.link(cur, k); cur = [{ id: k }];
            if (n.children && n.children.length) cur = seq(n.children, cur, loop);
          }
        }
      }
      return cur;
    }
    function isUserCall(n) {
      const t = n.text || '';
      return userFns.some((f) => new RegExp(`(^|[^\\w])${f}\\s*\\(`).test(t));
    }
    const exits = seq(nodes, [{ id: start }], null);
    if (exits.length || !endId) B.link(exits, end());
    return finish(B);
  }

  function finish(B) {
    const css = [
      'classDef kterm fill:#1f2937,stroke:#1f2937,color:#fff',
      'classDef kdec fill:#fef3c7,stroke:#d97706,color:#78350f',
      'classDef kloop fill:#dbeafe,stroke:#2563eb,color:#1e3a8a',
      'classDef kio fill:#dcfce7,stroke:#16a34a,color:#14532d',
      'classDef kcall fill:#ede9fe,stroke:#7c3aed,color:#4c1d95',
      'classDef kdef fill:#f3e8ff,stroke:#9333ea,color:#581c87',
      'classDef kret fill:#fee2e2,stroke:#dc2626,color:#7f1d1d',
      'classDef kerr fill:#ffe4e6,stroke:#e11d48,color:#881337',
      'classDef kproc fill:#f8fafc,stroke:#64748b,color:#0f172a'
    ];
    const cls = Object.entries(B.classes).map(([k, ids]) => `  class ${ids.join(',')} k${k}`);
    return { code: ['flowchart TD', ...B.out, ...css.map((x) => '  ' + x), ...cls].join('\n'), lines: B.lines };
  }

  // --------------------------------------------------------------- assembly
  const CMP_OP = { je: '==', jz: '== 0', jne: '!=', jnz: '!= 0', jg: '>', jge: '>=', jl: '<', jle: '<=', ja: '>', jae: '>=', jb: '<', jbe: '<=', beq: '==', bne: '!=', bgt: '>', blt: '<', bge: '>=', ble: '<=', loop: 'loop' };
  function buildAsm(lines, range, title) {
    const B = makeBuilder();
    const code = lines.filter((l) => l.n >= range[0] && l.n <= range[1] && !['blank', 'comment', 'section', 'directive', 'data'].includes(l.kind));
    const start = B.node('stadium', label(title || 'Start'), null, 'term');
    let endId = null; const end = () => (endId = endId || B.node('stadium', 'End', null, 'term'));
    const labelNode = {}; const pending = [];
    let cur = [{ id: start }];
    let group = []; let lastCmp = null;
    const flush = () => {
      if (!group.length) return;
      const k = B.node('box', group.map((g) => label(g.code.trim().replace(/^[\w.]+:\s*/, ''), 32)).join('<br/>'), group[0].n, 'proc');
      B.link(cur, k); cur = [{ id: k }]; group = [];
    };
    for (const l of code) {
      const lab = l.kind === 'label' ? l.name : l.label;
      if (lab) {
        flush();
        const k = B.node('circle', label(lab, 20), l.n, 'def');
        B.link(cur, k); cur = [{ id: k }]; labelNode[lab] = k;
        if (l.kind === 'label') continue;
      }
      if (l.kind === 'compare') { lastCmp = l; group.push(l); continue; }
      if (l.kind === 'cjump') {
        flush();
        let txt = l.op;
        const sym = CMP_OP[l.op];
        if (lastCmp && sym && lastCmp.cmpA) txt = /0$/.test(sym) && lastCmp.op === 'test' ? `${lastCmp.cmpA.trim()} ${sym}` : `${lastCmp.cmpA.trim()} ${sym.replace(' 0', '')} ${(lastCmp.cmpB || '').trim()}`;
        else if (sym === 'loop') txt = 'rcx/ecx - 1 != 0';
        const d = B.node('diamond', label(txt) + '?', l.n, 'dec');
        B.link(cur, d); pending.push({ from: d, label: 'Yes → ' + l.target, target: l.target, line: l.n });
        cur = [{ id: d, label: 'No' }]; lastCmp = null; continue;
      }
      if (l.kind === 'jump') { flush(); pending.push({ preds: cur, target: l.target }); cur = []; continue; }
      if (l.kind === 'call') { flush(); const k = B.node('sub', 'call ' + label(l.target), l.n, 'call'); B.link(cur, k); cur = [{ id: k }]; continue; }
      if (l.kind === 'syscall') { flush(); const k = B.node('io', 'system call' + (/<b>(\w+)<\/b>/.test(l.explain) ? ': ' + l.explain.match(/<b>(\w+)<\/b>/)[1] : ''), l.n, 'io'); B.link(cur, k); cur = [{ id: k }]; if (/<b>(exit|exit_group)<\/b>/.test(l.explain)) { B.link(cur, end()); cur = []; } continue; }
      if (l.kind === 'return') { flush(); const k = B.node('round', l.op === 'hlt' ? 'halt' : 'ret (return)', l.n, 'ret'); B.link(cur, k); cur = []; continue; }
      group.push(l); if (group.length >= 4) flush();
    }
    flush();
    for (const p of pending) {
      const to = labelNode[p.target] || (labelNode[p.target] = B.node('circle', label(p.target, 20) + ' (outside)', null, 'def'));
      if (p.from) B.link([{ id: p.from, label: 'Yes' }], to); else B.link(p.preds, to);
    }
    if (cur.length) B.link(cur, end());
    return finish(B);
  }

  // ---------------------------------------------------------- public entry
  function scopes(result) {
    const list = [{ id: '__program', name: result.lang === 'asm' ? 'Whole program' : 'Main program flow' }];
    result.symbols.functions.forEach((f, i) => { if (!f.inline) list.push({ id: 'fn' + i, name: (f.className ? f.className + '.' : '') + f.name + '()', fn: f }); });
    return list;
  }

  function build(result, scopeId) {
    const fns = result.symbols.functions;
    const userFns = fns.map((f) => f.name);
    if (result.lang === 'asm') {
      if (!scopeId || scopeId === '__program') return buildAsm(result.lines, [1, result.lines.length], 'Start');
      const f = fns[+scopeId.slice(2)];
      return buildAsm(result.lines, [f.line, f.endLine], f.name);
    }
    if (!scopeId || scopeId === '__program') {
      const main = fns.find((f) => f.name === 'main' && f.node);
      if (main && result.lang !== 'python' && result.lang !== 'javascript') return buildStructured(main.node.children, result.lang, userFns, 'Start: main()');
      // top-level statements, skipping definitions of classes (shown as boxes)
      const top = result.tree.children;
      return buildStructured(top, result.lang, userFns, 'Start');
    }
    const f = fns[+scopeId.slice(2)];
    if (!f || !f.node) return buildStructured([], result.lang, userFns, 'Start');
    return buildStructured(f.node.children, result.lang, userFns, (f.name) + '(' + (f.params || []).join(', ') + ')');
  }

  const API = { build, scopes };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else root.FlowChart = API;
})(typeof window !== 'undefined' ? window : globalThis);
