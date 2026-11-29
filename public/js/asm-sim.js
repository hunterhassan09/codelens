/* A small x86-64 simulator for beginner NASM programs (Linux syscalls write,
 * read and exit). It runs in the browser, so simple assembly runs instantly
 * and offline. Code it does not understand (for example "call printf") makes
 * simulate() return null, and the app then runs it on the server instead. */
(function (root) {
  'use strict';
  const M64 = (1n << 64n) - 1n;
  const REG64 = ['rax', 'rbx', 'rcx', 'rdx', 'rsi', 'rdi', 'rbp', 'rsp', 'r8', 'r9', 'r10', 'r11', 'r12', 'r13', 'r14', 'r15'];
  const SUB = {}; // name -> [base, bits, shift]
  REG64.forEach((r) => { SUB[r] = [r, 64, 0]; });
  [['eax', 'rax'], ['ebx', 'rbx'], ['ecx', 'rcx'], ['edx', 'rdx'], ['esi', 'rsi'], ['edi', 'rdi'], ['ebp', 'rbp'], ['esp', 'rsp']].forEach(([a, b]) => { SUB[a] = [b, 32, 0]; });
  [['ax', 'rax'], ['bx', 'rbx'], ['cx', 'rcx'], ['dx', 'rdx'], ['si', 'rsi'], ['di', 'rdi']].forEach(([a, b]) => { SUB[a] = [b, 16, 0]; });
  [['al', 'rax'], ['bl', 'rbx'], ['cl', 'rcx'], ['dl', 'rdx'], ['sil', 'rsi'], ['dil', 'rdi']].forEach(([a, b]) => { SUB[a] = [b, 8, 0]; });
  [['ah', 'rax'], ['bh', 'rbx'], ['ch', 'rcx'], ['dh', 'rdx']].forEach(([a, b]) => { SUB[a] = [b, 8, 8]; });
  for (let i = 8; i < 16; i++) { SUB['r' + i + 'd'] = ['r' + i, 32, 0]; SUB['r' + i + 'w'] = ['r' + i, 16, 0]; SUB['r' + i + 'b'] = ['r' + i, 8, 0]; }
  const SIZE = { byte: 1, word: 2, dword: 4, qword: 8 };
  const DSIZE = { db: 1, dw: 2, dd: 4, dq: 8 };
  const RSIZE = { resb: 1, resw: 2, resd: 4, resq: 8 };
  const JCC = { je: 'z', jz: 'z', jne: '!z', jnz: '!z', jg: 'g', jnle: 'g', jge: 'ge', jnl: 'ge', jl: 'l', jnge: 'l', jle: 'le', jng: 'le', ja: 'a', jnbe: 'a', jae: 'ae', jnb: 'ae', jnc: 'ae', jb: 'b', jnae: 'b', jc: 'b', jbe: 'be', jna: 'be', js: 's', jns: '!s', jo: 'o', jno: '!o' };
  const OPS = new Set(['mov', 'movzx', 'movsx', 'movsxd', 'lea', 'add', 'sub', 'inc', 'dec', 'imul', 'mul', 'div', 'idiv', 'xor', 'and', 'or', 'not', 'neg', 'shl', 'sal', 'shr', 'sar', 'cmp', 'test', 'jmp', 'call', 'ret', 'push', 'pop', 'nop', 'loop', 'syscall', 'int', 'cqo', 'cdq', 'leave', 'xchg', 'adc', 'sbb', ...Object.keys(JCC)]);

  class Unsupported extends Error {}
  const DEBUG = typeof process !== 'undefined' && process.env && process.env.ASMDEBUG;
  const fail = (msg) => { if (DEBUG) console.log('unsupported:', msg); throw new Unsupported(msg); };

  function splitOperands(s) {
    const out = []; let cur = '', q = null, depth = 0;
    for (const ch of s) {
      if (q) { cur += ch; if (ch === q) q = null; continue; }
      if (ch === '"' || ch === "'" || ch === '`') { q = ch; cur += ch; continue; }
      if (ch === '[') depth++; if (ch === ']') depth--;
      if (ch === ',' && !depth) { out.push(cur.trim()); cur = ''; continue; }
      cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }
  const stripComment = (line) => { let q = null; for (let i = 0; i < line.length; i++) { const c = line[i]; if (q) { if (c === q) q = null; } else if (c === '"' || c === "'" || c === '`') q = c; else if (c === ';') return line.slice(0, i); } return line; };

  function simulate(code, stdin, opts = {}) {
    const maxSteps = opts.maxSteps || 3e6;
    try { return exec(parse(code), stdin || '', maxSteps); } catch (e) { if (e instanceof Unsupported) return null; throw e; }
  }

  function parse(code) {
    const prog = { insns: [], labels: Object.create(null), data: [], consts: Object.create(null), lines: [] };
    let section = 'text', lastGlobal = '';
    code.split('\n').forEach((raw, idx) => {
      let line = stripComment(raw).trim();
      if (!line) return;
      const lower = line.toLowerCase();
      if (/^(section|segment)\s/.test(lower)) { const s = lower.split(/\s+/)[1]; section = /bss/.test(s) ? 'bss' : /data|rodata/.test(s) ? 'data' : 'text'; return; }
      if (/^(global|default|bits|cpu|align|alignb)\b/.test(lower)) return;
      if (/^(extern|%include|%macro|%define|%assign)\b/.test(lower) || /^\.(?![\w.$?@]*\s*:)/.test(lower)) fail('directive');
      // label
      let m = line.match(/^([A-Za-z_.$?@][\w.$?@]*)\s*:\s*(.*)$/);
      let label = null;
      if (m) { label = m[1]; line = m[2].trim(); }
      else {
        m = line.match(/^([A-Za-z_.$?@][\w.$?@]*)\s+(db|dw|dd|dq|resb|resw|resd|resq|equ|times)\b\s*(.*)$/i);
        if (m) { label = m[1]; line = m[2] + ' ' + m[3]; }
      }
      if (label) {
        const full = label.startsWith('.') ? lastGlobal + label : label;
        if (!label.startsWith('.')) lastGlobal = label;
        label = full;
      }
      const em = line.match(/^equ\s+(.*)$/i);
      if (em) { prog.consts[label] = { expr: em[1], here: prog.data.length ? prog.data[prog.data.length - 1] : null, at: prog.data.length }; return; }
      const dm = line.match(/^(db|dw|dd|dq|resb|resw|resd|resq|times)\b\s*(.*)$/i);
      if (dm || section !== 'text') {
        if (!dm) { if (!line) { if (label) prog.data.push({ label, kind: 'db', items: [], line: idx + 1 }); return; } fail('data'); }
        prog.data.push({ label, kind: dm[1].toLowerCase(), items: dm[2], line: idx + 1 });
        return;
      }
      if (label) prog.labels[label] = prog.insns.length;
      if (!line) return;
      const im = line.match(/^(\w+)\s*(.*)$/);
      if (!im) fail('syntax');
      const op = im[1].toLowerCase();
      if (/^rep/.test(op) || !OPS.has(op)) fail('op ' + op);
      const args = splitOperands(im[2]).map((a) => a.replace(/\b(rel|strict)\s+/i, '').trim()).map((a) => a.startsWith('.') ? lastGlobal + a : a);
      prog.insns.push({ op, args, line: idx + 1, scope: lastGlobal });
    });
    return prog;
  }

  function exec(prog, stdin, maxSteps) {
    const mem = new Uint8Array(1 << 20);
    const dv = new DataView(mem.buffer);
    const syms = Object.create(null);
    let addr = 0x1000;
    let out = '', err = '';
    const stdinBytes = new TextEncoder().encode(stdin); let stdinPos = 0;

    // expression evaluator for data and operands
    function value(expr, here) {
      const e = String(expr).trim();
      const tokens = e.match(/0x[0-9a-f]+|[0-9][0-9a-f]*[hb]?\b|'(?:[^'])*'|"(?:[^"])*"|`[^`]*`|\$\$|\$|[A-Za-z_.?@][\w.$?@]*|[-+*/()%]|\S/gi) || [];
      let i = 0;
      const peek = () => tokens[i], next = () => tokens[i++];
      function atom() {
        const t = next();
        if (t === undefined) fail('expr');
        if (t === '(') { const v = add(); next(); return v; }
        if (t === '-') return -atom();
        if (t === '+') return atom();
        if (t === '$') { if (here == null) fail('$'); return here; }
        if (/^0x/i.test(t)) return parseInt(t, 16);
        if (/^[0-9][0-9a-f]*h$/i.test(t)) return parseInt(t.slice(0, -1), 16);
        if (/^[01]+b$/i.test(t)) return parseInt(t.slice(0, -1), 2);
        if (/^[0-9]+$/.test(t)) return parseInt(t, 10);
        if (/^['"`]/.test(t)) { const s = t.slice(1, -1); let v = 0; for (let k = s.length - 1; k >= 0; k--) v = v * 256 + s.charCodeAt(k); return v; }
        if (t in syms) return syms[t];
        fail('symbol ' + t);
      }
      function mul() { let v = atom(); while (peek() === '*' || peek() === '/' || peek() === '%') { const o = next(); const r = atom(); v = o === '*' ? v * r : o === '/' ? Math.trunc(v / r) : v % r; } return v; }
      function add() { let v = mul(); while (peek() === '+' || peek() === '-') { const o = next(); const r = mul(); v = o === '+' ? v + r : v - r; } return v; }
      const v = add();
      if (i < tokens.length) fail('expr');
      return v;
    }
    const strBytes = (s) => { const body = s.slice(1, -1); const q = s[0]; if (q !== '`') return [...new TextEncoder().encode(body)]; return [...new TextEncoder().encode(body.replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\0/g, '\0').replace(/\\\\/g, '\\'))]; };

    // lay out data (two passes so forward references in equ work)
    const constEntries = Object.entries(prog.consts);
    const resolveConsts = (final) => {
      for (const [name, c] of constEntries) {
        try { syms[name] = value(c.expr, c.here ? c.endAddr : addr); } catch (e) { if (final) throw e; }
      }
    };
    prog.data.forEach((d, k) => {
      constEntries.forEach(([, c]) => { if (c.at === k && c.here) c.endAddr = addr; });
      if (d.label) syms[d.label] = addr;
      let kind = d.kind, items = d.items, times = 1;
      if (kind === 'times') { const tm = String(items).match(/^(\S+)\s+(db|dw|dd|dq)\s+(.*)$/i); if (!tm) fail('times'); times = value(tm[1]); kind = tm[2].toLowerCase(); items = tm[3]; }
      if (RSIZE[kind]) { addr += RSIZE[kind] * value(items); return; }
      const size = DSIZE[kind];
      for (let t = 0; t < times; t++) {
        for (const it of splitOperands(String(items))) {
          if (/^['"`]/.test(it) && (size === 1 || it.length > 3)) { for (const b of strBytes(it)) mem[addr++] = b; continue; }
          resolveConsts(false);
          let v = BigInt(Math.trunc(value(it, addr))) & M64;
          for (let b = 0; b < size; b++) { mem[addr++] = Number(v & 0xffn); v >>= 8n; }
        }
      }
    });
    constEntries.forEach(([, c]) => { if (c.at === prog.data.length && c.here) c.endAddr = addr; });
    resolveConsts(true);

    const R = Object.create(null); REG64.forEach((r) => { R[r] = 0n; });
    const STACK_TOP = mem.length - 16;
    R.rsp = BigInt(STACK_TOP);
    const F = { z: false, s: false, c: false, o: false };
    const RET_SENTINEL = 0xdead0000n;

    const getReg = (name) => { const [b, bits, sh] = SUB[name]; return (R[b] >> BigInt(sh)) & ((1n << BigInt(bits)) - 1n); };
    const setReg = (name, v) => {
      const [b, bits, sh] = SUB[name]; const mask = (1n << BigInt(bits)) - 1n; v &= mask;
      if (bits === 64) R[b] = v; else if (bits === 32) R[b] = v; else R[b] = (R[b] & ~(mask << BigInt(sh)) & M64) | (v << BigInt(sh));
    };
    const rd = (a, n) => { if (a < 0x1000 || a + n > mem.length) throw runtimeError('Segmentation fault (memory access out of range)'); let v = 0n; for (let i = n - 1; i >= 0; i--) v = (v << 8n) | BigInt(mem[a + i]); return v; };
    const wr = (a, n, v) => { if (a < 0x1000 || a + n > mem.length) throw runtimeError('Segmentation fault (memory access out of range)'); for (let i = 0; i < n; i++) { mem[a + i] = Number(v & 0xffn); v >>= 8n; } };
    let curLine = 0;
    function runtimeError(msg) { const e = new Error(msg); e.asmRuntime = true; e.line = curLine; return e; }

    function operand(s, hintSize) {
      let t = s.trim(); let size = null;
      const sm = t.match(/^(byte|word|dword|qword)\s+(?:ptr\s+)?(.*)$/i);
      if (sm) { size = SIZE[sm[1].toLowerCase()]; t = sm[2].trim(); }
      const lower = t.toLowerCase();
      if (SUB[lower]) return { kind: 'reg', name: lower, size: SUB[lower][1] / 8 };
      const mm = t.match(/^\[(.*)\]$/);
      if (mm) {
        let inner = mm[1].replace(/\b(rel)\s+/i, '');
        const parts = inner.replace(/\s+/g, '').replace(/-/g, '+-').split('+').filter(Boolean);
        return { kind: 'mem', size: size || hintSize || null, parts };
      }
      return { kind: 'imm', expr: t, size };
    }
    function memAddr(o) {
      let a = 0n;
      for (const p of o.parts) {
        const neg = p.startsWith('-'); const q = neg ? p.slice(1) : p;
        let v;
        const sc = q.match(/^([a-z0-9]+)\*(\d+)$/i) || q.match(/^(\d+)\*([a-z0-9]+)$/i);
        if (sc) { const reg = SUB[sc[1].toLowerCase()] ? sc[1] : sc[2]; const k = SUB[sc[1].toLowerCase()] ? sc[2] : sc[1]; v = getReg(reg.toLowerCase()) * BigInt(k); }
        else if (SUB[q.toLowerCase()]) v = getReg(q.toLowerCase());
        else v = BigInt(Math.trunc(value(q)));
        a += neg ? -v : v;
      }
      return Number(BigInt.asIntN(64, a));
    }
    function read(o, size) {
      if (o.kind === 'reg') return getReg(o.name);
      if (o.kind === 'imm') return BigInt(Math.trunc(value(o.expr))) & M64;
      return rd(memAddr(o), o.size || size || 8);
    }
    function write(o, v, size) {
      if (o.kind === 'reg') return setReg(o.name, v);
      if (o.kind === 'mem') return wr(memAddr(o), o.size || size || 8, v);
      fail('write imm');
    }
    const sizeOf = (a, b) => (a.kind === 'reg' ? a.size : a.size) || (b && (b.kind === 'reg' ? b.size : b.size)) || 8;
    const signed = (v, n) => BigInt.asIntN(n * 8, v);
    const setZS = (v, n) => { const m = (1n << BigInt(n * 8)) - 1n; v &= m; F.z = v === 0n; F.s = ((v >> BigInt(n * 8 - 1)) & 1n) === 1n; return v; };
    function arith(kind, a, b, n) {
      const m = (1n << BigInt(n * 8)) - 1n;
      let r;
      if (kind === 'add') { r = (a + b); F.c = r > m; r &= m; F.o = signed(a, n) + signed(b, n) !== signed(r, n); }
      else { r = (a - b) & m; F.c = a < b; F.o = signed(a, n) - signed(b, n) !== signed(r, n); }
      setZS(r, n); return r;
    }
    const cond = (c) => ({ z: F.z, '!z': !F.z, g: !F.z && F.s === F.o, ge: F.s === F.o, l: F.s !== F.o, le: F.z || F.s !== F.o, a: !F.c && !F.z, ae: !F.c, b: F.c, be: F.c || F.z, s: F.s, '!s': !F.s, o: F.o, '!o': !F.o })[c];
    const push = (v) => { R.rsp = (R.rsp - 8n) & M64; wr(Number(R.rsp), 8, v); };
    const pop = () => { const v = rd(Number(R.rsp), 8); R.rsp = (R.rsp + 8n) & M64; return v; };
    const target = (ins, s) => { const name = s.trim(); if (name in prog.labels) return prog.labels[name]; const loc = ins.scope + name; if (loc in prog.labels) return prog.labels[loc]; fail('jump target ' + name); };

    const entry = '_start' in prog.labels ? '_start' : 'main' in prog.labels ? 'main' : null;
    if (entry == null) fail('no entry');
    if (entry === 'main') push(RET_SENTINEL);
    let pc = prog.labels[entry], steps = 0, exitCode = null;
    const decoder = new TextDecoder();
    // check every operand once up front so unsupported code falls back before running
    prog.insns.forEach((ins) => { ins.ops = ins.args.map((a) => operand(a)); if (/^(j|call$|loop$)/.test(ins.op)) { if (!ins.args[0] || ins.ops[0].kind !== 'imm') fail('indirect jump'); target(ins, ins.args[0]); } });

    try {
      while (exitCode === null) {
        if (pc < 0 || pc >= prog.insns.length) { curLine = prog.insns.length ? prog.insns[prog.insns.length - 1].line : 0; throw runtimeError('Segmentation fault: the program ran past its last instruction (missing exit syscall?)'); }
        if (++steps > maxSteps) return { ran: true, phase: 'run', exitCode: null, stdout: out, stderr: 'Stopped: the program ran for too long (endless loop?).', timedOut: true, simulated: true };
        const ins = prog.insns[pc]; curLine = ins.line; pc++;
        const [A, B, C] = ins.ops; const op = ins.op;
        switch (op) {
          case 'nop': break;
          case 'mov': write(A, read(B, sizeOf(A, B)), sizeOf(A, B)); break;
          case 'movzx': write(A, read(B, B.size || 1)); break;
          case 'movsx': case 'movsxd': { const n = B.size || (op === 'movsxd' ? 4 : 1); write(A, BigInt.asUintN(64, signed(read(B, n), n))); break; }
          case 'lea': if (B.kind !== 'mem') fail('lea'); write(A, BigInt(memAddr(B)) & M64); break;
          case 'xchg': { const n = sizeOf(A, B); const x = read(A, n), y = read(B, n); write(A, y, n); write(B, x, n); break; }
          case 'add': case 'sub': case 'cmp': case 'adc': case 'sbb': {
            const n = sizeOf(A, B); let b = read(B, n) & ((1n << BigInt(n * 8)) - 1n);
            if (op === 'adc' || op === 'sbb') b += F.c ? 1n : 0n;
            const r = arith(op === 'add' || op === 'adc' ? 'add' : 'sub', read(A, n), b, n);
            if (op !== 'cmp') write(A, r, n); break;
          }
          case 'inc': case 'dec': { const n = sizeOf(A); const c = F.c; const r = arith(op === 'inc' ? 'add' : 'sub', read(A, n), 1n, n); F.c = c; write(A, r, n); break; }
          case 'neg': { const n = sizeOf(A); const v = read(A, n); const r = arith('sub', 0n, v, n); write(A, r, n); F.c = v !== 0n; break; }
          case 'not': { const n = sizeOf(A); write(A, ~read(A, n) & ((1n << BigInt(n * 8)) - 1n), n); break; }
          case 'and': case 'or': case 'xor': case 'test': {
            const n = sizeOf(A, B); const a = read(A, n), b = read(B, n);
            const r = setZS(op === 'or' ? a | b : op === 'xor' ? a ^ b : a & b, n); F.c = F.o = false;
            if (op !== 'test') write(A, r, n); break;
          }
          case 'shl': case 'sal': case 'shr': case 'sar': {
            const n = sizeOf(A); const k = BigInt(Number(read(B, 1)) & 63); const v = read(A, n);
            const r = op === 'sar' ? BigInt.asUintN(n * 8, signed(v, n) >> k) : op === 'shr' ? v >> k : (v << k);
            write(A, setZS(r, n), n); break;
          }
          case 'imul': {
            if (!B) { const n = sizeOf(A); const r = signed(getReg('rax'), n) * signed(read(A, n), n); setReg('rax', BigInt.asUintN(64, r)); if (n === 8) setReg('rdx', BigInt.asUintN(64, r >> 64n)); else if (n === 4) setReg('edx', BigInt.asUintN(32, r >> 32n)); break; }
            const n = sizeOf(A); const x = C ? read(B, n) : read(A, n); const y = C ? read(C, n) : read(B, n);
            const r = signed(x, n) * signed(y, n); F.c = F.o = r !== signed(BigInt.asUintN(n * 8, r), n); write(A, BigInt.asUintN(n * 8, r), n); break;
          }
          case 'mul': { const n = sizeOf(A); const r = (getReg('rax') & ((1n << BigInt(n * 8)) - 1n)) * read(A, n); if (n === 8) { setReg('rax', r & M64); setReg('rdx', r >> 64n); } else if (n === 4) { setReg('eax', r); setReg('edx', r >> 32n); } else setReg('rax', r & M64); F.c = F.o = (r >> BigInt(n * 8)) !== 0n; break; }
          case 'div': case 'idiv': {
            const n = sizeOf(A); const d = read(A, n);
            if (d === 0n) throw runtimeError('Floating point exception (division by zero)');
            const bits = BigInt(n * 8);
            const hi = n === 8 ? getReg('rdx') : n === 4 ? getReg('edx') : 0n; const lo = n === 8 ? getReg('rax') : n === 4 ? getReg('eax') : getReg('rax');
            let num = (hi << bits) | lo;
            if (op === 'idiv') { num = BigInt.asIntN(n * 16, num); const dd = signed(d, n); const q = num / dd, r = num % dd; setReg(n === 8 ? 'rax' : 'eax', BigInt.asUintN(n * 8, q)); setReg(n === 8 ? 'rdx' : 'edx', BigInt.asUintN(n * 8, r)); }
            else { setReg(n === 8 ? 'rax' : 'eax', num / d); setReg(n === 8 ? 'rdx' : 'edx', num % d); }
            break;
          }
          case 'cqo': setReg('rdx', signed(R.rax, 8) < 0n ? M64 : 0n); break;
          case 'cdq': setReg('edx', signed(getReg('eax'), 4) < 0n ? 0xffffffffn : 0n); break;
          case 'push': push(read(A, 8)); break;
          case 'pop': write(A, pop(), 8); break;
          case 'leave': R.rsp = R.rbp; R.rbp = pop(); break;
          case 'jmp': pc = target(ins, ins.args[0]); break;
          case 'call': push(BigInt(pc)); pc = target(ins, ins.args[0]); break;
          case 'ret': { const v = pop(); if (v === RET_SENTINEL) { exitCode = Number(R.rax & 0xffn); } else pc = Number(v); break; }
          case 'loop': R.rcx = (R.rcx - 1n) & M64; if (R.rcx !== 0n) pc = target(ins, ins.args[0]); break;
          case 'syscall': case 'int': {
            const linux32 = op === 'int';
            if (linux32 && Number(read(A)) !== 0x80) fail('int');
            const nr = Number(linux32 ? getReg('eax') : R.rax);
            const a1 = linux32 ? getReg('ebx') : R.rdi, a2 = linux32 ? getReg('ecx') : R.rsi, a3 = linux32 ? getReg('edx') : R.rdx;
            const WRITE = linux32 ? 4 : 1, READ = linux32 ? 3 : 0, EXIT = linux32 ? 1 : 60;
            if (nr === WRITE) {
              const fd = Number(a1), p = Number(a2), len = Number(a3);
              if (p < 0 || p + len > mem.length) throw runtimeError('write() was given a bad buffer address');
              const s = decoder.decode(mem.slice(p, p + len));
              if (fd === 2) err += s; else out += s;
              R.rax = BigInt(len);
            } else if (nr === READ) {
              const p = Number(a2), len = Number(a3); let k = 0;
              while (k < len && stdinPos < stdinBytes.length) { mem[p + k++] = stdinBytes[stdinPos++]; if (stdinBytes[stdinPos - 1] === 10) break; }
              R.rax = BigInt(k);
            } else if (nr === EXIT || nr === 231) exitCode = Number(a1 & 0xffn);
            else fail('syscall ' + nr);
            break;
          }
          default:
            if (JCC[op]) { if (cond(JCC[op])) pc = target(ins, ins.args[0]); break; }
            fail('op ' + op);
        }
        if (out.length + err.length > 64000) { out += '\n… output cut off (too long)'; break; }
      }
    } catch (e) {
      if (e instanceof Unsupported) throw e;
      if (!e.asmRuntime) fail('internal');
      return { ran: true, phase: 'run', exitCode: 139, stdout: out, stderr: err + `${e.message} (line ${e.line})`, timedOut: false, simulated: true };
    }
    return { ran: true, phase: 'run', exitCode: exitCode == null ? 0 : exitCode, stdout: out, stderr: err, timedOut: false, simulated: true, steps };
  }

  root.AsmSim = { simulate };
})(typeof window !== 'undefined' ? window : globalThis);
