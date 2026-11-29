/* CodeLens static analyzer
 * Works with no AI model: splits code into lines, strips comments/strings,
 * classifies every line, builds a block tree (for the flowchart) and a
 * symbol table (variables, functions, classes).
 * Supports: python, javascript, c, cpp, java, asm
 */
(function (root) {
  'use strict';

  // ---------------------------------------------------------------- helpers
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const c = (s) => `<code>${esc(String(s).trim())}</code>`;
  const b = (s) => `<b>${esc(s)}</b>`;
  const short = (s, n = 60) => { s = String(s).trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

  const LANG_NAMES = { python: 'Python', javascript: 'JavaScript', c: 'C', cpp: 'C++', java: 'Java', asm: 'Assembly' };

  const KEYWORDS = {
    python: 'False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield self print range len int str float bool list dict set tuple input open type super isinstance enumerate zip map filter sorted sum min max abs round object Exception ValueError TypeError KeyError IndexError',
    javascript: 'await break case catch class const continue debugger default delete do else export extends false finally for function if import in instanceof let new null return super switch this throw true try typeof undefined var void while with yield async of console log Math JSON Array Object String Number Boolean Promise document window require module exports parseInt parseFloat prompt alert setTimeout setInterval Map Set Date Error NaN Infinity',
    c: 'auto break case char const continue default do double else enum extern float for goto if inline int long register restrict return short signed sizeof static struct switch typedef union unsigned void volatile while NULL printf scanf puts gets malloc calloc realloc free main include define stdio stdlib string size_t bool true false strlen strcpy strcmp fgets stdin stdout',
    cpp: 'alignas alignof and asm auto bool break case catch char class const constexpr const_cast continue decltype default delete do double dynamic_cast else enum explicit export extern false float for friend goto if inline int long mutable namespace new noexcept not nullptr operator or private protected public register reinterpret_cast return short signed sizeof static static_cast struct switch template this throw true try typedef typeid typename union unsigned using virtual void volatile while std cout cin endl string vector map set main include define printf scanf NULL size_t push_back size begin end auto pair make_pair',
    java: 'abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new null package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while true false String System out println print printf Scanner in nextInt nextLine next Math main args Integer Double ArrayList List HashMap Map length size add get',
    asm: ''
  };

  // ------------------------------------------------------- language detect
  function detectLanguage(code) {
    const s = code;
    const score = { python: 0, javascript: 0, c: 0, cpp: 0, java: 0, asm: 0 };
    if (/^\s*def\s+\w+\s*\(.*\)\s*(->.*)?:\s*$/m.test(s)) score.python += 5;
    if (/^\s*(elif|except|from\s+\S+\s+import)\b/m.test(s)) score.python += 4;
    if (/\bprint\s*\(/.test(s) && !/;\s*$/m.test(s)) score.python += 2;
    if (/^\s*(if|for|while)\b[^{;]*:\s*$/m.test(s)) score.python += 3;
    if (/\b(const|let|var)\s+\w+\s*=/.test(s)) score.javascript += 3;
    if (/console\.log|=>|document\.|function\s+\w*\s*\(/.test(s)) score.javascript += 4;
    if (/#include\s*<(stdio|stdlib|string|math)\.h>/.test(s)) score.c += 6;
    if (/\bprintf\s*\(|\bscanf\s*\(|\bmalloc\s*\(/.test(s)) score.c += 2;
    if (/#include\s*<(iostream|vector|string|map|algorithm)>|std::|cout\s*<<|cin\s*>>|using\s+namespace/.test(s)) score.cpp += 7;
    if (/public\s+(static\s+)?(class|void)|System\.out\.|public\s+static\s+void\s+main|import\s+java\./.test(s)) score.java += 7;
    if (/^\s*(section|segment)\s+\.(text|data|bss)|^\s*\.(text|data|globl|global|section)\b|^\s*(mov|push|pop|jmp|jne|je|call|ret|syscall|int)\s/im.test(s)) score.asm += 6;
    if (/^\s*\w+:\s*$/m.test(s) && /^\s*(mov|add|sub|cmp|jmp)\s/im.test(s)) score.asm += 4;
    let best = 'python', bv = -1;
    for (const k in score) if (score[k] > bv) { bv = score[k]; best = k; }
    return bv <= 0 ? null : best;
  }

  // ------------------------------------------- comments / strings masking
  // returns per line: { raw, code (comments removed), masked (strings blanked), comment, inBlockComment, docstring }
  function preprocess(src, lang) {
    const lines = src.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
    const out = [];
    let inBlock = false; // /* */
    let inTriple = null; // python ''' or """
    for (const raw of lines) {
      let code = '', masked = '', comment = '';
      let i = 0, n = raw.length;
      let wasBlock = inBlock, wasTriple = !!inTriple;
      let str = null;
      while (i < n) {
        const ch = raw[i], two = raw.substr(i, 2), three = raw.substr(i, 3);
        if (inBlock) {
          if (two === '*/') { inBlock = false; i += 2; continue; }
          comment += ch; i++; continue;
        }
        if (inTriple) {
          if (three === inTriple) { inTriple = null; code += three; masked += three; i += 3; continue; }
          code += ch; masked += ' '; i++; continue;
        }
        if (str) {
          code += ch;
          if (ch === '\\') { code += raw[i + 1] || ''; masked += '  '; i += 2; continue; }
          if (ch === str) { str = null; masked += ch; } else masked += ' ';
          i++; continue;
        }
        if (lang === 'python') {
          if (three === '"""' || three === "'''") { inTriple = three; code += three; masked += three; i += 3; continue; }
          if (ch === '#') { comment = raw.slice(i + 1); break; }
        } else if (lang === 'asm') {
          if (ch === ';' || (ch === '#' && /^\s*$/.test(raw.slice(0, i))) || two === '//') { comment = raw.slice(i + (two === '//' ? 2 : 1)); break; }
        } else {
          if (two === '//') { comment = raw.slice(i + 2); break; }
          if (two === '/*') { inBlock = true; i += 2; continue; }
        }
        if (ch === '"' || ch === "'" || (ch === '`' && lang === 'javascript')) {
          // in C-like languages a char literal like 'a' is a string too
          str = ch; code += ch; masked += ch; i++; continue;
        }
        code += ch; masked += ch; i++;
      }
      if (str) str = null; // unterminated string ends at line end (except JS template, kept simple)
      out.push({
        raw, code: code.replace(/\s+$/, ''), masked: masked.replace(/\s+$/, ''),
        comment: comment.replace(/^[\s*#;/]+/, '').trim(),
        commentOnly: code.trim() === '' && (comment.trim() !== '' || wasBlock || inBlock),
        docstring: lang === 'python' && (wasTriple || /^\s*[rbuf]?("""|''')/.test(code)) && !/=/.test(masked.replace(/("""|''')/g, '')),
        indent: (raw.match(/^\s*/) || [''])[0].length
      });
    }
    return out;
  }

  // balanced paren content starting at index of '('
  function parenContent(s, start) {
    let depth = 0;
    for (let i = start; i < s.length; i++) {
      if (s[i] === '(') depth++;
      else if (s[i] === ')') { depth--; if (depth === 0) return { inner: s.slice(start + 1, i), end: i }; }
    }
    return { inner: s.slice(start + 1), end: s.length };
  }

  function splitTop(s, sep = ',') {
    const parts = []; let depth = 0, cur = '', q = null;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (q) { cur += ch; if (ch === '\\') { cur += s[++i] || ''; } else if (ch === q) q = null; continue; }
      if (ch === '"' || ch === "'" || ch === '`') { q = ch; cur += ch; continue; }
      if ('([{'.includes(ch) || (ch === '<' && /\w/.test(s[i - 1] || '') && sep === ',')) depth++;
      else if (')]}'.includes(ch) || (ch === '>' && depth > 0 && s[i - 1] !== '-')) depth--;
      if (ch === sep && depth <= 0) { parts.push(cur); cur = ''; } else cur += ch;
    }
    if (cur.trim()) parts.push(cur);
    return parts.map((p) => p.trim()).filter(Boolean);
  }

  // ------------------------------------------- expression / condition text
  function describeCond(cond, lang) {
    let s = cond.trim();
    s = s.replace(/^\((.*)\)$/, '$1');
    const evenOdd = s.match(/^(\w+)\s*%\s*2\s*(==|===)\s*0$/);
    if (evenOdd) return `${c(evenOdd[1])} is even`;
    const odd = s.match(/^(\w+)\s*%\s*2\s*(!=|!==)\s*0$|^(\w+)\s*%\s*2\s*(==|===)\s*1$/);
    if (odd) return `${c(odd[1] || odd[3])} is odd`;
    const div = s.match(/^([\w.\[\]]+)\s*%\s*([\w.\[\]]+)\s*(==|===)\s*0$/);
    if (div) return `${c(div[1])} is divisible by ${c(div[2])} (no remainder)`;
    if (/^[\w.]+\s*\(.*\)$/.test(s) || /^(?!(True|true)$)[A-Za-z_]\w*$/.test(s)) return `${c(s)} is true`;
    if (/^(True|true|1)$/.test(s)) return 'always true (this repeats forever until something stops it)';
    let t = esc(s)
      .replace(/\s*!==?\s*/g, ' <i>is not equal to</i> ')
      .replace(/\s*===?\s*/g, ' <i>equals</i> ')
      .replace(/\s*&gt;=\s*/g, ' <i>is greater than or equal to</i> ')
      .replace(/\s*&lt;=\s*/g, ' <i>is less than or equal to</i> ')
      .replace(/\s+&gt;\s+|(?<=\w|\))&gt;(?=[\w(\s])/g, ' <i>is greater than</i> ')
      .replace(/\s+&lt;\s+|(?<=\w|\))&lt;(?=[\w(\s])/g, ' <i>is less than</i> ')
      .replace(/\s*&amp;&amp;\s*/g, ' <i>and</i> ')
      .replace(/\s*\|\|\s*/g, ' <i>or</i> ')
      .replace(/(^|[\s(])!(?=[\w(])/g, '$1<i>not</i> ');
    if (lang === 'python') {
      t = t.replace(/\bnot in\b/g, '<i>is not inside</i>').replace(/\bis not None\b/g, '<i>has a value</i>')
        .replace(/\bis None\b/g, '<i>has no value (None)</i>').replace(/(?<!<i>is not )\bin\b(?![^<]*<\/i>)/g, '<i>is inside</i>');
    }
    return `<span class="cond">${t.replace(/\s+/g, ' ').trim()}</span>`;
  }

  function inferType(expr, lang, known) {
    let e = (expr || '').trim().replace(/;$/, '');
    if (!e) return null;
    if (/^-?\d+$/.test(e) || /^0x[0-9a-f]+$/i.test(e)) return lang === 'python' ? 'int' : lang === 'javascript' ? 'number' : 'int';
    if (/^-?\d*\.\d+([eE][-+]?\d+)?f?$/.test(e)) return lang === 'python' ? 'float' : lang === 'javascript' ? 'number' : 'double';
    if (/^[rbuf]*(['"]).*\1$/i.test(e) || /^`.*`$/.test(e)) return lang === 'python' ? 'str' : 'string';
    if (/^(True|False)$/.test(e)) return 'bool';
    if (/^(true|false)$/.test(e)) return 'boolean';
    if (/^None$/.test(e)) return 'NoneType';
    if (/^null$/.test(e)) return 'null';
    if (/^undefined$/.test(e)) return 'undefined';
    if (/^\[.*\]$/.test(e)) return lang === 'python' ? 'list' : 'array';
    if (/^\{\s*\}$/.test(e)) return lang === 'python' ? 'dict' : 'object';
    if (/^\{.*:.*\}$/.test(e)) return lang === 'python' ? 'dict' : 'object';
    if (/^\{.*\}$/.test(e)) return lang === 'python' ? 'set' : 'object';
    if (/^\(.*,.*\)$/.test(e) && lang === 'python') return 'tuple';
    if (/^(int|float|str|bool|list|dict|set|tuple)\s*\(/.test(e) && lang === 'python') return e.match(/^(\w+)/)[1];
    if (/^input\s*\(/.test(e)) return 'str';
    if (/^len\s*\(/.test(e)) return 'int';
    if (/^range\s*\(/.test(e)) return 'range';
    if (/^lambda\b/.test(e) || /=>/.test(e) || /^function\b/.test(e)) return 'function';
    if (/^new\s+([\w.]+)/.test(e)) return e.match(/^new\s+([\w.]+)/)[1];
    if (/^(parseInt|Number|Math\.\w+)\s*\(/.test(e)) return 'number';
    if (/^(String|prompt)\s*\(/.test(e)) return 'string';
    if (/^document\.(getElementById|querySelector)/.test(e)) return 'HTMLElement';
    if (/^\w+$/.test(e) && known && known[e]) return known[e];
    if (/^[\w\s.]+(==|!=|<=|>=|<|>)[\w\s.]+$/.test(e) && !/[^=!<>]=[^=]/.test(e)) return lang === 'python' ? 'bool' : 'boolean';
    if (/^[-+*/%()\w\s.]+$/.test(e) && /[-+*/%]/.test(e)) {
      const ids = e.match(/[A-Za-z_]\w*/g) || [];
      const ts = ids.map((i) => known && known[i]).filter(Boolean);
      if (lang === 'python' && /\/(?!\/)/.test(e)) return 'float';
      if (/\d\.\d/.test(e) || ts.includes('float') || ts.includes('double')) return lang === 'python' ? 'float' : lang === 'javascript' ? 'number' : 'double';
      if (ts.includes('str') || ts.includes('string')) return ts[0];
      if (ts.length && ts.every((t) => t === ts[0])) return ts[0];
      if (!ids.length) return lang === 'python' ? 'int' : lang === 'javascript' ? 'number' : 'int';
    }
    return null;
  }

  const TYPE_WORDS = Object.assign(Object.create(null), {
    int: 'a whole number', float: 'a decimal number', double: 'a decimal number', number: 'a number', str: 'text', string: 'text', String: 'text',
    bool: 'True/False', boolean: 'true/false', list: 'a list', array: 'an array', dict: 'a dictionary (key → value pairs)', object: 'an object',
    set: 'a set of unique values', tuple: 'a tuple (fixed group of values)', function: 'a function', char: 'a single character',
    NoneType: 'nothing (None)', null: 'nothing (null)', range: 'a range of numbers', long: 'a large whole number'
  });

  function describeValue(expr, lang) {
    const e = expr.trim().replace(/;$/, '');
    if (/^int\s*\(\s*input\s*\(/.test(e)) return 'a whole number typed in by the user';
    if (/^float\s*\(\s*input\s*\(/.test(e)) return 'a decimal number typed in by the user';
    if (/^input\s*\(/.test(e)) return 'the text the user types in';
    if (/^prompt\s*\(/.test(e)) return 'the text the user types into a popup';
    if (/^len\s*\((.*)\)$/.test(e)) return `the length (number of items) of ${c(e.match(/^len\s*\((.*)\)$/)[1])}`;
    if (/^\[\s*\]$/.test(e)) return lang === 'python' ? 'an empty list' : 'an empty array';
    if (/^\{\s*\}$/.test(e)) return lang === 'python' ? 'an empty dictionary' : 'an empty object';
    if (/^new\s+([\w:<>]+)\s*\[(.+)\]$/.test(e)) { const mm = e.match(/^new\s+([\w:<>]+)\s*\[(.+)\]$/); return `a new array of ${c(mm[2])} ${c(mm[1])} values (allocated on the heap)`; }
    if (/^new\s+(\w+)/.test(e)) return `a new ${b(e.match(/^new\s+([\w<>, ]+)/)[1].trim())} object`;
    if (/^(malloc|calloc)\s*\(/.test(e)) return `newly allocated memory (${c(e)})`;
    if (/^\(.*\)\s*(malloc|calloc)\s*\(/.test(e)) return `newly allocated memory (${c(e)})`;
    if (/^\w[\w.]*\s*\(.*\)$/.test(e)) return `the result of calling ${c(e)}`;
    return c(e);
  }

  // ----------------------------------------------------------- C-like types
  const C_TYPE = String.raw`(?:(?:const|static|final|unsigned|signed|long|short|volatile|register|extern|public|private|protected|inline|constexpr|mutable)\s+)*(?:std::)?[A-Za-z_][\w:]*(?:\s*<[^;=()]*>)?(?:\s*\[\s*\])*(?:\s*[*&]+)?`;
  const NOT_TYPES = /^(return|else|case|goto|delete|throw|new|typedef|using|namespace|printf|cout|cin|if|while|for|switch|do|break|continue|sizeof|default|import|package)$/;

  // ------------------------------------------------------- line classifier
  function classify(line, lang, ctx) {
    const code = line.code.trim();
    const m0 = line.masked.trim();
    if (!code) {
      if (line.commentOnly) return { kind: 'comment', explain: line.comment ? `Comment (a note for humans, ignored by the computer): “${esc(short(line.comment, 160))}”` : 'Part of a comment block (ignored by the computer).' };
      return { kind: 'blank', explain: '' };
    }
    if (lang === 'python') return classifyPython(code, m0, line, ctx);
    if (lang === 'asm') return classifyAsm(code, m0, line, ctx);
    return classifyCLike(code, m0, line, lang, ctx);
  }

  // ---------------------------------------------------------------- python
  function classifyPython(code, m, line, ctx) {
    let r;
    if (line.docstring) return { kind: 'comment', explain: 'Docstring: text that documents what this module, class or function does.' };
    if ((r = code.match(/^import\s+(.+)$/))) return { kind: 'import', explain: `Loads the module(s) ${splitTop(r[1]).map(c).join(', ')} so its tools can be used in this program.`, imports: splitTop(r[1]).map((x) => x.split(/\s+as\s+/)[0]) };
    if ((r = code.match(/^from\s+(\S+)\s+import\s+(.+)$/))) return { kind: 'import', explain: `Takes ${splitTop(r[2].replace(/[()]/g, '')).map(c).join(', ')} out of the module ${c(r[1])} so they can be used directly.`, imports: [r[1]] };
    if ((r = code.match(/^@(\w[\w.]*)/))) return { kind: 'decorator', explain: `Decorator: wraps the function below with ${c(r[1])}, adding extra behaviour to it.` };
    if ((r = code.match(/^(async\s+)?def\s+(\w+)\s*\((.*)\)\s*(?:->\s*(.+?))?\s*:\s*(.*)$/))) {
      const params = splitTop(r[3]).filter((p) => p !== 'self' && p !== 'cls');
      const ps = params.length ? ` It takes ${params.length} input${params.length > 1 ? 's' : ''}: ${params.map((p) => c(p)).join(', ')}.` : ' It takes no inputs.';
      const ret = r[4] ? ` It is declared to return ${c(r[4])}.` : '';
      const kindTxt = ctx.inClass && params.length !== splitTop(r[3]).length ? 'method (a function that belongs to the class)' : 'function';
      if (r[2] === '__init__') return { kind: 'function', name: r[2], params: splitTop(r[3]), returnType: null, opener: true, explain: `Defines the <b>constructor</b> (<code>__init__</code>): it runs automatically when a new object of this class is created.${ps} <code>self</code> is the new object itself.` };
      return { kind: 'function', name: r[2], params: splitTop(r[3]), returnType: r[4] || null, opener: true, explain: `Defines a ${r[1] ? 'asynchronous ' : ''}${kindTxt} named ${b(r[2])}.${ps}${ret} The indented lines below are its body; they run only when it is called.` };
    }
    if ((r = code.match(/^class\s+(\w+)\s*(?:\((.*)\))?\s*:/))) return { kind: 'class', name: r[1], opener: true, explain: `Defines a class (a blueprint for objects) named ${b(r[1])}${r[2] ? `, which inherits from ${c(r[2])}` : ''}.` };
    if ((r = code.match(/^if\s+(.+):\s*(.*)$/))) return { kind: 'if', cond: r[1], opener: true, inline: r[2] || null, explain: `Checks whether ${describeCond(r[1], 'python')}. If so, the indented block below runs.` };
    if ((r = code.match(/^elif\s+(.+):\s*(.*)$/))) return { kind: 'elif', cond: r[1], opener: true, inline: r[2] || null, explain: `Otherwise, if ${describeCond(r[1], 'python')}, runs the block below. (Only checked when the conditions above were false.)` };
    if (/^else\s*:/.test(code)) return { kind: 'else', opener: true, explain: ctx.lastOpener === 'for' || ctx.lastOpener === 'while' ? 'Runs the block below once the loop above finishes without hitting <code>break</code>.' : 'Otherwise (when none of the conditions above were true), runs the block below.' };
    if ((r = code.match(/^for\s+(.+?)\s+in\s+(.+):\s*(.*)$/))) {
      const v = r[1], it = r[2].trim();
      let how;
      let rr;
      if ((rr = it.match(/^range\s*\((.*)\)$/))) {
        const a = splitTop(rr[1]);
        if (a.length === 1) how = `repeats ${c(a[0])} times, with ${c(v)} counting 0, 1, 2 … up to ${c(a[0])} − 1`;
        else if (a.length === 2) how = `counts ${c(v)} from ${c(a[0])} up to (but not including) ${c(a[1])}`;
        else how = `counts ${c(v)} from ${c(a[0])} to (not including) ${c(a[1])} in steps of ${c(a[2])}`;
      } else if ((rr = it.match(/^enumerate\s*\((.*)\)$/))) how = `goes through each item of ${c(rr[1])}, giving both its position and value as ${c(v)}`;
      else if ((rr = it.match(/^zip\s*\((.*)\)$/))) how = `walks through ${c(rr[1])} side by side, taking one item from each as ${c(v)}`;
      else if ((rr = it.match(/^(\w+)\.items\(\)$/))) how = `goes through every key/value pair of the dictionary ${c(rr[1])} as ${c(v)}`;
      else how = `goes through each item in ${c(it)}, storing the current one in ${c(v)}`;
      return { kind: 'for', loopVars: v.replace(/[()]/g, '').split(',').map((x) => x.trim()), iter: it, cond: `${v} in ${it}`, opener: true, inline: r[3] || null, explain: `Loop: ${how}. The indented block runs once per step.` };
    }
    if ((r = code.match(/^while\s+(.+):\s*(.*)$/))) return { kind: 'while', cond: r[1], opener: true, inline: r[2] || null, explain: `Loop: keeps repeating the block below as long as ${describeCond(r[1], 'python')}.` };
    if (/^try\s*:/.test(code)) return { kind: 'try', opener: true, explain: 'Starts a <i>try</i> block: runs the code below, but if an error happens it jumps to the matching <code>except</code> instead of crashing.' };
    if ((r = code.match(/^except\s*(.*?)(?:\s+as\s+(\w+))?\s*:/))) return { kind: 'except', opener: true, explain: r[1] ? `If an error of type ${c(r[1])} happened in the try block${r[2] ? ` (stored in ${c(r[2])})` : ''}, this block handles it.` : 'Handles any error that happened in the try block.', declares: r[2] ? [{ name: r[2], type: r[1] || 'Exception' }] : [] };
    if (/^finally\s*:/.test(code)) return { kind: 'finally', opener: true, explain: 'This block always runs at the end, whether or not an error happened.' };
    if ((r = code.match(/^with\s+(.+?)(?:\s+as\s+(\w+))?\s*:/))) return { kind: 'with', opener: true, explain: `Opens ${c(r[1])}${r[2] ? ` as ${c(r[2])}` : ''} and automatically closes/cleans it up when the indented block ends.`, declares: r[2] ? [{ name: r[2], type: /^open\s*\(/.test(r[1]) ? 'file' : null }] : [] };
    if ((r = code.match(/^return\b\s*(.*)$/))) return { kind: 'return', explain: r[1] ? `Ends the function and sends back ${describeValue(r[1], 'python')} to whoever called it.` : 'Ends the function here (returns nothing).' };
    if (/^break$/.test(code)) return { kind: 'break', explain: 'Immediately exits the nearest loop.' };
    if (/^continue$/.test(code)) return { kind: 'continue', explain: 'Skips the rest of this loop step and jumps to the next one.' };
    if (/^pass$/.test(code)) return { kind: 'statement', explain: 'Does nothing; a placeholder where Python requires a statement.' };
    if ((r = code.match(/^raise\s*(.*)$/))) return { kind: 'throw', explain: r[1] ? `Raises (throws) the error ${c(r[1])}, stopping normal execution.` : 'Re-raises the current error.' };
    if ((r = code.match(/^yield\s+(.*)$/))) return { kind: 'statement', explain: `Produces the value ${c(r[1])} and pauses here (this makes the function a generator).` };
    if ((r = code.match(/^(global|nonlocal)\s+(.+)$/))) return { kind: 'statement', explain: `Tells Python that ${splitTop(r[2]).map(c).join(', ')} refers to the ${r[1] === 'global' ? 'global (outside)' : 'enclosing function\'s'} variable, so it can be changed here.`, scopeDecl: { type: r[1], names: splitTop(r[2]) } };
    if ((r = code.match(/^assert\s+(.+)$/))) return { kind: 'statement', explain: `Safety check: stops with an error unless ${describeCond(splitTop(r[1])[0], 'python')}.` };
    if ((r = code.match(/^del\s+(.+)$/))) return { kind: 'statement', explain: `Deletes ${c(r[1])}.` };
    if ((r = code.match(/^print\s*\((.*)\)$/))) return { kind: 'output', explain: r[1].trim() ? `Prints (shows on screen) ${describeOutputArgs(r[1])}.` : 'Prints an empty line.' };
    // augmented assignment
    if ((r = m.match(/^([\w.\[\]]+)\s*(\+|-|\*|\/|\/\/|%|\*\*)=\s*(.+)$/))) {
      const target = code.match(/^([\w.\[\]'"]+)/)[1]; const val = code.slice(code.indexOf('=') + 1).trim();
      const op = { '+': 'Adds', '-': 'Subtracts', '*': 'Multiplies', '/': 'Divides', '//': 'Floor-divides', '%': 'Takes the remainder of', '**': 'Raises' }[r[2]];
      const tail = { '+': `${c(val)} to ${c(target)}`, '-': `${c(val)} from ${c(target)}`, '*': `${c(target)} by ${c(val)}`, '/': `${c(target)} by ${c(val)}`, '//': `${c(target)} by ${c(val)}`, '%': `${c(target)} divided by ${c(val)}`, '**': `${c(target)} to the power of ${c(val)}` }[r[2]];
      return { kind: 'assign', targets: [baseName(target)], value: val, augmented: true, explain: `${op} ${tail} and stores the result back in ${c(target)}.` };
    }
    // assignment (incl. annotated, multiple)
    if ((r = m.match(/^([\w.,\s\[\]()*]+?)(?:\s*:\s*([\w\[\], .]+?))?\s*=(?!=)\s*(.+)$/)) && !/^(if|while|for|return)\b/.test(m)) {
      const lhs = code.slice(0, r[1].length).trim();
      const eqPos = findAssignEq(m);
      const val = code.slice(eqPos + 1).trim();
      const targets = splitTop(lhs.replace(/^\(|\)$/g, '')).map((t) => t.replace(/^\*/, ''));
      const annType = r[2] ? r[2].trim() : null;
      if (targets.length > 1) {
        return { kind: 'assign', targets: targets.map(baseName), value: val, annType, explain: `Unpacks ${c(val)} into ${targets.length} variables at once: ${targets.map(c).join(', ')}.` };
      }
      const t = targets[0];
      const isAttr = /\./.test(t) || /\[/.test(t);
      if (/^lambda\b/.test(val)) return { kind: 'assign', targets: [baseName(t)], value: val, isFunc: true, explain: `Creates a small anonymous function (lambda) and stores it in ${c(t)}.` };
      let what = describeValue(val, 'python');
      const typ = annType || inferType(val, 'python', ctx.known);
      if (isAttr) return { kind: 'assign', targets: [baseName(t)], attr: t, value: val, explain: `${/\[/.test(t) ? 'Sets the element' : 'Sets the attribute'} ${c(t)} to ${what}.` };
      const first = !ctx.seen.has(scopeKey(ctx, t));
      return { kind: 'assign', targets: [t], value: val, annType, explain: `${first ? 'Creates the variable' : 'Updates the variable'} ${b(t)} and ${first ? 'sets it to' : 'changes it to'} ${what}${typ && TYPE_WORDS[typ] && !/user|length|result|empty|allocated/.test(what) ? ` (${TYPE_WORDS[typ]})` : ''}.` };
    }
    // method / function calls
    return describeCall(code, 'python') || { kind: 'statement', explain: `Runs the statement ${c(code)}.` };
  }

  function findAssignEq(m) {
    let depth = 0;
    for (let i = 0; i < m.length; i++) {
      const ch = m[i];
      if ('([{'.includes(ch)) depth++; else if (')]}'.includes(ch)) depth--;
      else if (ch === '=' && depth === 0 && m[i + 1] !== '=' && !'=!<>+-*/%&|^'.includes(m[i - 1] || '')) return i;
    }
    return m.indexOf('=');
  }
  const baseName = (t) => t.trim().replace(/^\*+|&/g, '').split(/[.\[\->]/)[0].trim();

  function describeOutputArgs(args) {
    const parts = splitTop(args).filter((p) => !/^(sep|end|file|flush)\s*=/.test(p));
    if (parts.length === 1) {
      const p = parts[0];
      if (/^f(['"])/.test(p)) return `the formatted text ${c(p)} (the parts in { } are replaced with values)`;
      if (/^(['"`]).*\1$/.test(p)) return `the text ${c(p)}`;
      return `the value of ${c(p)}`;
    }
    return parts.map((p) => (/^[rbf]?(['"`])/.test(p) ? c(p) : `the value of ${c(p)}`)).join(', ');
  }

  const METHODS = Object.assign(Object.create(null), {
    append: 'adds {a} to the end of the list {o}', push: 'adds {a} to the end of the array {o}', push_back: 'adds {a} to the end of the vector {o}',
    pop: 'removes (and returns) an item from {o}', extend: 'adds all items of {a} to {o}', insert: 'inserts {a} into {o}', remove: 'removes {a} from {o}',
    sort: 'sorts {o} in place', reverse: 'reverses the order of {o}', update: 'merges {a} into {o}', clear: 'empties {o}', add: 'adds {a} to {o}',
    put: 'stores the key/value {a} in {o}', write: 'writes {a} to {o}', close: 'closes {o}', join: 'joins the items of {a} using {o}',
    forEach: 'runs a function for every item of {o}', addEventListener: 'tells {o} to run a function when the event {a} happens', splice: 'removes/inserts items in {o}',
    shift: 'removes the first item of {o}', unshift: 'adds {a} to the start of {o}', set: 'sets {a} on {o}', delete: 'deletes {a} from {o}'
  });

  function describeCall(code, lang) {
    const s = code.replace(/;$/, '').trim();
    let r;
    if ((r = s.match(/^(?:await\s+)?([\w$]+(?:\.[\w$]+)*)\.([\w$]+)\s*\((.*)\)$/))) {
      const tpl = METHODS[r[2]];
      if (tpl) return { kind: 'call', calls: [r[2]], explain: cap(tpl.replace('{o}', c(r[1])).replace('{a}', r[3] ? c(r[3]) : 'it')) + '.' };
      return { kind: 'call', calls: [r[2]], explain: `Calls the method ${c(r[2])} on ${c(r[1])}${r[3] ? ` with ${c(r[3])}` : ''}.` };
    }
    if ((r = s.match(/^(?:await\s+)?([\w$]+)\s*\((.*)\)$/))) {
      return { kind: 'call', calls: [r[1]], explain: `Calls (runs) the function ${b(r[1])}${r[2].trim() ? ` and passes it ${splitTop(r[2]).map(c).join(', ')}` : ''}.` };
    }
    return null;
  }
  const cap = (s) => s.replace(/^(\s*(?:<[^>]+>)*)(\w)/, (m, a, ch) => a + ch.toUpperCase());

  // ------------------------------------------------------------- C-like
  function classifyCLike(code, m, line, lang, ctx) {
    let r;
    let s = code.replace(/^\}\s*/, '');
    let ms = m.replace(/^\}\s*/, '');
    const closes = /^\}/.test(code);
    const pre = closes ? 'Closes the previous block. ' : '';
    if (s === '' && closes) return { kind: 'close', explain: closeExplain(ctx) };
    if (s === '{') return { kind: 'open', explain: 'Opens a block of code.' };
    if (/^};?$/.test(s) || (closes && /^[)\];,]*$/.test(s))) return { kind: 'close', explain: closeExplain(ctx) };

    // preprocessor / imports
    if ((r = s.match(/^#\s*include\s*([<"])(.+?)[>"]/))) return { kind: 'import', explain: `Includes the ${r[1] === '<' ? 'standard library' : 'local'} header ${c(r[2])}${HEADERS[r[2]] ? `, which provides ${HEADERS[r[2]]}` : ''}.`, imports: [r[2]] };
    if ((r = s.match(/^#\s*define\s+(\w+)(\(.*?\))?\s*(.*)$/))) return { kind: 'define', explain: `Defines a constant/macro ${b(r[1])}${r[3] ? `; everywhere ${c(r[1])} appears it is replaced with ${c(r[3])}` : ''}.`, declares: [{ name: r[1], type: 'macro', value: r[3], constant: true }] };
    if (/^#/.test(s)) return { kind: 'statement', explain: `Preprocessor directive ${c(s)} (handled before compiling).` };
    if ((r = s.match(/^using\s+namespace\s+(\w+)/))) return { kind: 'import', explain: `Lets the code use names from the ${c(r[1])} namespace without writing ${c(r[1] + '::')} every time.` };
    if ((r = s.match(/^package\s+([\w.]+)/))) return { kind: 'import', explain: `Declares that this file belongs to the package ${c(r[1])}.` };
    if (lang === 'java' && (r = s.match(/^import\s+(static\s+)?([\w.*]+)\s*;/))) return { kind: 'import', explain: `Imports ${c(r[2])} so it can be used in this file.`, imports: [r[2]] };
    if (lang === 'javascript') {
      if ((r = s.match(/^import\s+(.+?)\s+from\s+(['"])(.+)\2/))) return { kind: 'import', explain: `Imports ${c(r[1])} from the module ${c(r[3])}.`, imports: [r[3]] };
      if ((r = s.match(/^(?:const|let|var)\s+(.+?)\s*=\s*require\((['"])(.+)\2\)/))) return { kind: 'import', explain: `Loads the module ${c(r[3])} and stores it in ${c(r[1])}.`, imports: [r[3]], declares: [{ name: r[1].replace(/[{}]/g, '').trim(), type: 'module' }] };
      s = s.replace(/^export\s+(default\s+)?/, ''); ms = ms.replace(/^export\s+(default\s+)?/, '');
    }

    // class / struct / interface / enum
    if ((r = ms.match(/^(?:(?:public|private|protected|abstract|final|static|export|default)\s+)*(class|struct|interface|enum|union)\s+(\w+)(.*)$/)) && !/;\s*$/.test(ms.replace(/\{.*\}/, '{}')) || (r && /\{/.test(ms))) {
      const ext = (r[3].match(/(?:extends|:)\s*(?:public\s+)?([\w<>, ]+?)(?:\s+implements|\s*\{|$)/) || [])[1];
      const words = { class: 'a class (a blueprint for objects)', struct: 'a struct (a group of related variables)', interface: 'an interface (a list of methods a class must provide)', enum: 'an enum (a fixed set of named values)', union: 'a union' };
      return { kind: 'class', name: r[2], opener: /\{/.test(ms), explain: pre + `Defines ${words[r[1]]} named ${b(r[2])}${ext ? `, which extends ${c(ext.trim())}` : ''}.` };
    }

    // control flow
    if ((r = ms.match(/^else\s+if\s*\(/))) {
      const p = parenContent(s, s.indexOf('(')); const rest = s.slice(p.end + 1).trim();
      return { kind: 'elif', cond: p.inner, opener: true, inline: rest && rest !== '{' ? rest.replace(/^\{|\}$/g, '').trim() : null, explain: pre + `Otherwise, if ${describeCond(p.inner, lang)}, runs the following block.` };
    }
    if (/^else\b/.test(ms)) {
      const rest = s.replace(/^else\s*/, '').trim();
      return { kind: 'else', opener: true, inline: rest && rest !== '{' ? rest.replace(/^\{|\}$/g, '').trim() : null, explain: pre + 'Otherwise (when the condition above was false), runs the following block.' };
    }
    if ((r = ms.match(/^(if|while|switch)\s*\(/))) {
      const p = parenContent(s, s.indexOf('(')); const rest = s.slice(p.end + 1).trim();
      const inline = rest && rest !== '{' && rest !== ';' ? rest.replace(/^\{|\}$/g, '').trim() : null;
      if (r[1] === 'while' && ctx.pendingDo && closes) return { kind: 'dowhile', cond: p.inner, explain: `…then checks whether ${describeCond(p.inner, lang)}; if so, jumps back to <code>do</code> and repeats.` };
      if (r[1] === 'if') return { kind: 'if', cond: p.inner, opener: true, inline, explain: pre + `Checks whether ${describeCond(p.inner, lang)}. If true, runs ${inline ? `${c(inline)} (on the same line)` : 'the block below'}.` };
      if (r[1] === 'while') return { kind: 'while', cond: p.inner, opener: rest !== ';', inline, explain: pre + `Loop: keeps repeating the block below as long as ${describeCond(p.inner, lang)}.` };
      return { kind: 'switch', cond: p.inner, opener: true, explain: pre + `Switch: picks which <code>case</code> below to run based on the value of ${c(p.inner)}.` };
    }
    if ((r = ms.match(/^for\s*\(/)) || (r = ms.match(/^for\s+(?:await\s*)?\(/))) {
      const p = parenContent(s, s.indexOf('(')); const rest = s.slice(p.end + 1).trim();
      const inline = rest && rest !== '{' ? rest.replace(/^\{|\}$/g, '').trim() : null;
      const parts = splitTop(p.inner, ';');
      let rr;
      if (p.inner.split(';').length >= 3) {
        const [init, cond, upd] = p.inner.split(';').map((x) => x.trim());
        const dm = init.match(new RegExp(`^(${C_TYPE}|let|var)\\s+(\\w+)\\s*=\\s*(.+)$`));
        const v = dm ? dm[2] : (init.match(/^(\w+)/) || [])[1];
        let updTxt = upd;
        if (/^\+\+\w+$|^\w+\+\+$/.test(upd)) updTxt = `adds 1 to ${c(v)}`;
        else if (/^--\w+$|^\w+--$/.test(upd)) updTxt = `subtracts 1 from ${c(v)}`;
        else if ((rr = upd.match(/^\w+\s*\+=\s*(.+)$/))) updTxt = `adds ${c(rr[1])} to ${c(v)}`;
        else updTxt = `runs ${c(upd)}`;
        const declares = dm ? [{ name: dm[2], type: dm[1] === 'let' || dm[1] === 'var' ? inferType(dm[3], lang) : dm[1], loopVar: true }] : [];
        return { kind: 'for', cond: cond || 'true', init, update: upd, loopVars: v ? [v] : [], declares, opener: true, inline, explain: pre + `Loop: starts with ${c(init || '(nothing)')}; repeats while ${cond ? describeCond(cond, lang) : 'forever'}; after each round it ${updTxt}.${inline ? ` Each round runs ${c(inline)}.` : ''}` };
      }
      if ((rr = p.inner.match(/^(?:(const|let|var)\s+)?(.+?)\s+(of|in)\s+(.+)$/)) || (rr = p.inner.match(/^(.+?)\s+(\w+)\s*(:)\s*(.+)$/))) {
        let v, coll, typ = null, verb;
        if (rr[3] === ':') { typ = rr[1]; v = rr[2]; coll = rr[4]; verb = 'item'; } else { v = rr[2]; coll = rr[4]; verb = rr[3] === 'in' ? 'key' : 'item'; }
        return { kind: 'for', cond: `${v} ${rr[3] === ':' ? 'in' : rr[3]} ${coll}`, loopVars: [v.replace(/[\[\]{}]/g, '').trim()], declares: [{ name: v.replace(/[\[\]{}]/g, '').trim(), type: typ === 'auto' ? null : typ, loopVar: true }], opener: true, inline, explain: pre + `Loop: goes through each ${verb} of ${c(coll)}, storing the current one in ${c(v)}.` };
      }
      return { kind: 'for', cond: p.inner, opener: true, inline, explain: pre + `Loop over ${c(p.inner)}.` };
    }
    if (/^do\b/.test(ms)) return { kind: 'do', opener: true, explain: pre + '<code>do</code> loop: runs the block below at least once, then checks the condition at the bottom.' };
    if ((r = ms.match(/^case\s+(.+?):(.*)$/))) return { kind: 'case', value: s.match(/^case\s+(.+?):/)[1], explain: `If the switch value equals ${c(s.match(/^case\s+(.+?):/)[1])}, execution starts here.` };
    if (/^default\s*:/.test(ms)) return { kind: 'case', value: 'default', explain: 'If no case matched, execution starts here (default case).' };
    if ((r = s.match(/^return\b\s*(.*?);?$/))) return { kind: 'return', explain: pre + (r[1] ? (ctx.fnName === 'main' && /^0$/.test(r[1]) ? 'Ends <code>main</code> and returns 0 to the operating system, meaning “finished successfully”.' : `Ends the function and sends back ${describeValue(r[1], lang)}.`) : 'Ends the function here.') };
    if (/^break\s*;?$/.test(s)) return { kind: 'break', explain: ctx.inSwitch ? 'Leaves the switch (stops running further cases).' : 'Immediately exits the nearest loop.' };
    if (/^continue\s*;?$/.test(s)) return { kind: 'continue', explain: 'Skips the rest of this loop round and goes to the next one.' };
    if (/^try\b/.test(ms)) return { kind: 'try', opener: true, explain: pre + 'Starts a <i>try</i> block: if an error (exception) happens inside, the matching <code>catch</code> handles it.' };
    if ((r = s.match(/^catch\s*\((.*)\)/))) {
      const parts = r[1].trim().split(/\s+/); const name = parts.pop(); const typ = parts.join(' ') || null;
      return { kind: 'except', opener: true, declares: name ? [{ name: name.replace(/[&*]/, ''), type: typ || 'error' }] : [], explain: pre + `If an error ${typ ? `of type ${c(typ)} ` : ''}happened in the try block, handles it here (the error is available as ${c(name)}).` };
    }
    if (/^catch\b/.test(s)) return { kind: 'except', opener: true, explain: pre + 'Handles an error from the try block.' };
    if (/^finally\b/.test(ms)) return { kind: 'finally', opener: true, explain: pre + 'This block always runs, error or not.' };
    if ((r = s.match(/^throw\s+(.+?);?$/))) return { kind: 'throw', explain: `Throws the error ${c(r[1])}, stopping normal execution.` };
    if (/^(public|private|protected)\s*:$/.test(s)) return { kind: 'statement', explain: `Members below are ${s.replace(':', '')}${s.startsWith('public') ? ' (usable from anywhere)' : ' (only usable inside the class)'}.` };

    // function definitions
    if (lang === 'javascript') {
      if ((r = s.match(/^(async\s+)?function\s*\*?\s*(\w+)\s*\((.*?)\)\s*\{?/))) return fnDef(r[2], r[3], null, !!r[1], pre, lang, /\{/.test(s), true);
      if ((r = s.match(/^(?:const|let|var)\s+(\w+)\s*=\s*(async\s+)?(?:function\s*\w*\s*\((.*?)\)|\(?([\w\s,={}\[\]]*)\)?\s*=>)\s*(\{)?(.*)$/))) {
        if (!r[5] && r[6] && !/^\s*$/.test(r[6])) return { kind: 'assign', targets: [r[1]], isFunc: true, declares: [{ name: r[1], type: 'function', constant: /^const/.test(s) }], explain: `Creates a short arrow function ${b(r[1])} that takes ${c(r[3] || r[4] || 'nothing')} and returns ${c(r[6].replace(/;$/, ''))}.`, fnInline: { name: r[1], params: r[3] || r[4] } };
        return fnDef(r[1], r[3] != null ? r[3] : r[4], null, !!r[2], pre, lang, !!r[5], false);
      }
      if (ctx.inClass && (r = s.match(/^(static\s+)?(async\s+)?(get\s+|set\s+)?(\w+)\s*\((.*?)\)\s*\{/)) && !NOT_TYPES.test(r[4]) && !/^(if|for|while|switch|catch|function)$/.test(r[4])) {
        return fnDef(r[4], r[5], null, !!r[2], pre, lang, true, false, true);
      }
    } else {
      const fnRe = new RegExp(`^((?:template\\s*<[^>]*>\\s*)?${C_TYPE})\\s+([\\w:~]+)\\s*\\(([^;]*)\\)\\s*(?:const\\s*)?(?:throws\\s+[\\w., ]+)?(?:noexcept\\s*)?(\\{.*)?$`);
      if ((r = ms.match(fnRe)) && !NOT_TYPES.test(r[1].trim().split(/\s+/).pop()) && !/=/.test(r[1])) {
        const rs = s.match(fnRe) || r;
        return fnDef(r[2], rs[3], cleanType(r[1]), false, pre, lang, !!r[4], false, ctx.inClass, r[1]);
      }
      // constructor in java / cpp: Name(params) {
      if (ctx.inClass && (r = ms.match(/^(?:(?:public|private|protected)\s+)?(\w+)\s*\(([^;]*)\)\s*(\{.*)?$/)) && r[1] === ctx.className) {
        return Object.assign(fnDef(r[1], (s.match(/\((.*)\)/) || [])[1] || '', null, false, pre, lang, !!r[3], false, true), { explain: pre + `Constructor for ${b(r[1])}: runs automatically when a new ${r[1]} object is created${r[2].trim() ? `, receiving ${c(r[2])}` : ''}.` });
      }
    }

    // output / input
    if ((r = s.match(/^printf\s*\((.*)\)\s*;?$/))) { const a = splitTop(r[1]); return { kind: 'output', explain: `Prints the formatted text ${c(a[0])}${a.length > 1 ? `, filling the % placeholders with ${a.slice(1).map(c).join(', ')}` : ''}.` + formatHelp(a[0]) }; }
    if ((r = s.match(/^puts\s*\((.*)\)\s*;?$/))) return { kind: 'output', explain: `Prints ${c(r[1])} followed by a new line.` };
    if ((r = s.match(/^scanf\s*\((.*)\)\s*;?$/))) { const a = splitTop(r[1]); return { kind: 'input', explain: `Reads input typed by the user (format ${c(a[0])}) and stores it into ${a.slice(1).map((x) => c(x.replace(/^&/, ''))).join(', ')}.` + (a.slice(1).some((x) => x.startsWith('&')) ? ' The <code>&</code> passes the variable\'s address so scanf can fill it in.' : ''), uses: a.slice(1).map((x) => x.replace(/^&/, '')), assignsTo: a.slice(1).map((x) => baseName(x.replace(/^&/, ''))) }; }
    if ((r = s.match(/^(?:std::)?cout\s*<<\s*(.*?);?$/))) {
      const parts = r[1].split(/\s*<<\s*/).filter(Boolean);
      return { kind: 'output', explain: `Prints ${parts.map((p) => /^(std::)?endl$/.test(p) ? 'a new line' : /^["']/.test(p) ? c(p) : `the value of ${c(p)}`).join(', then ')} to the screen.` };
    }
    if ((r = s.match(/^(?:std::)?cin\s*>>\s*(.*?);?$/))) { const vs = r[1].split(/\s*>>\s*/); return { kind: 'input', assignsTo: vs, explain: `Waits for the user to type value(s) and stores them in ${vs.map(c).join(', ')}.` }; }
    if ((r = s.match(/^System\.out\.(println|print|printf)\s*\((.*)\)\s*;?$/))) return { kind: 'output', explain: `Prints ${r[2] ? describeOutputArgs(r[2].replace(/\s*\+\s*/g, ' + ')) : 'an empty line'}${r[1] === 'println' ? ' and moves to a new line' : ''}.${/\+/.test(r[2]) ? ' The <code>+</code> joins pieces of text together.' : ''}` };
    if ((r = s.match(/^console\.(log|error|warn|info|table)\s*\((.*)\)\s*;?$/))) return { kind: 'output', explain: `Prints ${r[2] ? describeOutputArgs(r[2]) : 'an empty line'} to the ${r[1] === 'log' ? '' : r[1] + ' '}console.` };
    if ((r = s.match(/^free\s*\((.*)\)/))) return { kind: 'statement', explain: `Frees (gives back) the memory pointed to by ${c(r[1])} so it can be reused.` };
    if ((r = s.match(/^delete\s*(\[\])?\s*(\w+)/))) return { kind: 'statement', explain: `Deletes the object${r[1] ? ' array' : ''} ${c(r[2])} and frees its memory.` };

    // declarations
    if (lang === 'javascript' && (r = ms.match(/^(const|let|var)\s+(.+?);?$/))) {
      const decl = s.replace(/^(const|let|var)\s+/, '').replace(/;$/, '');
      const items = splitTop(decl);
      const decls = items.map((it) => { const eq = findAssignEq(it); return eq > 0 ? { name: it.slice(0, eq).trim(), value: it.slice(eq + 1).trim() } : { name: it.trim(), value: null }; });
      const kw = r[1];
      const dd = decls.map((d) => ({ name: d.name.replace(/[{}\[\]]/g, '').trim(), type: d.value ? inferType(d.value, lang, ctx.known) : 'undefined', value: d.value, constant: kw === 'const' }));
      const kwTxt = kw === 'const' ? 'a constant (cannot be reassigned)' : kw === 'let' ? 'a variable (block-scoped)' : 'a variable (function-scoped, older style)';
      if (decls.length === 1) {
        const d = decls[0];
        if (/^[{\[]/.test(d.name)) return { kind: 'declare', declares: splitTop(d.name.replace(/^[{\[]|[}\]]$/g, '')).map((n) => ({ name: n.split(':').pop().split('=')[0].trim(), constant: kw === 'const' })), explain: `Destructuring: pulls ${c(d.name)} out of ${c(d.value)} into separate ${kw} variables.` };
        const t = dd[0].type;
        return { kind: 'declare', declares: dd, explain: `Creates ${kwTxt} named ${b(d.name)}${d.value ? ` and sets it to ${describeValue(d.value, lang)}${t && TYPE_WORDS[t] && !/result|user|empty|new /.test(describeValue(d.value, lang)) ? ` (${TYPE_WORDS[t]})` : ''}` : ' with no value yet'}.` };
      }
      return { kind: 'declare', declares: dd, explain: `Creates ${decls.length} ${kw} variables: ${decls.map((d) => b(d.name) + (d.value ? ' = ' + c(d.value) : '')).join(', ')}.` };
    }
    if (lang !== 'javascript') {
      const declRe = new RegExp(`^(${C_TYPE})\\s+([*&]?\\s*\\w+.*?);?$`);
      if ((r = ms.match(declRe)) && !NOT_TYPES.test(r[1].trim().split(/\s+/)[0]) && !/\(/.test(r[1]) && !/^[\w.]+\s*\(/.test(ms) && !/^\w+\s*(=|\+=|-=|\+\+|--)/.test(ms)) {
        const typ = cleanType(r[1]);
        const rest = s.slice(s.length - (ms.length - r[1].length)).trim().replace(/;$/, '');
        const items = splitTop(rest);
        const decls = items.map((it) => {
          const eq = findAssignEq(it);
          let name = eq > 0 ? it.slice(0, eq).trim() : it.trim(); let value = eq > 0 ? it.slice(eq + 1).trim() : null;
          let ctor = name.match(/^(\w+)\s*\((.*)\)$/); if (ctor && !value) { name = ctor[1]; value = ctor[2]; }
          let ptr = /^\*/.test(name) || /\*\s*$/.test(r[1]), ref = /^&/.test(name) || /&\s*$/.test(r[1]);
          name = name.replace(/^[*&\s]+/, '');
          let arr = name.match(/^(\w+)\s*\[(.*)\]/);
          return { name: arr ? arr[1] : name, value, array: arr ? (arr[2] || '?') : null, ptr, ref };
        });
        const dd = decls.map((d) => ({ name: d.name, type: typ + (d.ptr && !/\*/.test(typ) ? '*' : '') + (d.array != null ? `[${d.array}]` : ''), value: d.value, constant: /\b(const|final)\b/.test(r[1]) }));
        if (/^\w+$/.test(dd[0].name)) {
          const typeTxt = TYPE_DESC(typ);
          if (decls.length === 1) {
            const d = decls[0];
            const what = d.array != null ? `an array of ${d.array || 'several'} ${c(typ)} values` : d.ptr ? `a pointer (memory address) to ${c(typ.replace(/\*/g, ''))}` : `${typeTxt}`;
            return { kind: 'declare', declares: dd, explain: `Declares ${dd[0].constant ? 'a constant' : 'a variable'} ${b(d.name)} that holds ${what}${d.value != null ? ` and sets it to ${describeValue(d.value, lang)}` : ' (no starting value yet)'}.` };
          }
          return { kind: 'declare', declares: dd, explain: `Declares ${decls.length} variables of type ${c(typ)}: ${decls.map((d) => b(d.name) + (d.value ? ' = ' + c(d.value) : '')).join(', ')}.` };
        }
      }
    }

    // increments
    if ((r = s.match(/^(\+\+|--)?([\w.\[\]>-]+?)(\+\+|--)?\s*;?$/)) && (r[1] || r[3])) {
      const inc = (r[1] || r[3]) === '++';
      return { kind: 'assign', targets: [baseName(r[2])], augmented: true, explain: `${inc ? 'Increases' : 'Decreases'} ${c(r[2])} by 1.` };
    }
    // augmented
    if ((r = ms.match(/^([\w.\[\]>*-]+?)\s*(\+|-|\*|\/|%|<<|>>|&|\||\^)=\s*(.+?);?$/))) {
      const t = s.match(/^([\w.\[\]>*'"-]+?)\s*[-+*/%<>&|^]+=/)[1]; const val = s.slice(s.indexOf('=') + 1).replace(/;$/, '').trim();
      const verb = { '+': `Adds ${c(val)} to ${c(t)}`, '-': `Subtracts ${c(val)} from ${c(t)}`, '*': `Multiplies ${c(t)} by ${c(val)}`, '/': `Divides ${c(t)} by ${c(val)}`, '%': `Sets ${c(t)} to the remainder of ${c(t)} ÷ ${c(val)}` }[r[2]] || `Applies ${c(r[2])} with ${c(val)} to ${c(t)}`;
      return { kind: 'assign', targets: [baseName(t)], value: val, augmented: true, explain: `${verb} (stores the result back in ${c(t)}).` };
    }
    // assignment
    const eq = findAssignEq(ms);
    if (eq > 0 && ms[eq] === '=' && /^[\w.\[\]>*()\s-]+$/.test(ms.slice(0, eq).replace(/'.*?'|".*?"/g, ''))) {
      const t = s.slice(0, eq).trim(); const val = s.slice(eq + 1).replace(/;$/, '').trim();
      const isAttr = /\.|->|\[/.test(t);
      if (/=>|^function\b/.test(val)) return { kind: 'assign', targets: [baseName(t)], value: val, isFunc: true, explain: `Stores a function in ${c(t)}.` };
      return { kind: 'assign', targets: [baseName(t)], attr: isAttr ? t : null, value: val, explain: `${isAttr ? 'Sets' : 'Assigns'} ${c(t)} ${isAttr ? 'to' : 'the value'} ${describeValue(val, lang)}${/\*/.test(t.slice(0, 1)) ? ' (writes through the pointer)' : ''}.` };
    }
    // call that passes a callback block:  btn.addEventListener("click", () => {
    if ((r = s.match(/^(?:await\s+)?([\w$.]+)\s*\((.*?)(?:(?:async\s+)?\(?[\w\s,]*\)?\s*=>|function\s*\w*\s*\([^)]*\))\s*\{$/))) {
      const tpl = METHODS[r[1].split('.').pop()];
      const obj = r[1].includes('.') ? r[1].slice(0, r[1].lastIndexOf('.')) : null;
      const first = splitTop(r[2]).filter(Boolean);
      const base = tpl && obj ? cap(tpl.replace('{o}', c(obj)).replace('{a}', first.length ? c(first.join(', ')) : 'it')) : `Calls ${c(r[1])}${first.length ? ` with ${first.map(c).join(', ')}` : ''}`;
      return { kind: 'call', opener: true, calls: [r[1].split('.').pop()], explain: pre + base + '. The indented block below is a <i>callback</i> function: it is handed over now and runs later, when ' + c(r[1].split('.').pop()) + ' decides to call it.' };
    }
    // calls
    const call = describeCall(s, lang);
    if (call) { call.explain = pre + call.explain; return call; }
    if (/;$/.test(s)) return { kind: 'statement', explain: pre + `Runs the statement ${c(s)}.` };
    return { kind: 'statement', explain: pre + `Part of a statement: ${c(s)}` };
  }

  function closeExplain(ctx) {
    const top = ctx.closing;
    if (!top) return 'Closes a block.';
    const nm = esc((top.info && top.info.name) || '');
    const map = { function: `Ends the function <b>${nm}</b>.`, class: `Ends the definition of <b>${nm}</b>.`, if: 'Ends the <code>if</code> block.', elif: 'Ends the <code>else if</code> block.', else: 'Ends the <code>else</code> block.', for: 'End of the loop body; goes back to the top of the <code>for</code> loop.', while: 'End of the loop body; goes back and re-checks the <code>while</code> condition.', switch: 'Ends the switch.', try: 'Ends the try block.', except: 'Ends the catch block.', finally: 'Ends the finally block.', do: 'End of the do-loop body.' };
    return Object.prototype.hasOwnProperty.call(map, top.kind) ? map[top.kind] : 'Closes a block.';
  }

  function fnDef(name, params, retType, isAsync, pre, lang, hasBrace, plain, isMethod, rawType) {
    const ps = splitTop(params || '');
    let explain = pre;
    if (name === 'main') explain += `Defines the <b>main</b> function: the program starts running here.`;
    else explain += `Defines a ${isAsync ? 'asynchronous ' : ''}${isMethod ? 'method' : 'function'} named ${b(name)}.`;
    explain += ps.length ? ` It takes ${ps.length} parameter${ps.length > 1 ? 's' : ''}: ${ps.map(c).join(', ')}.` : name === 'main' ? '' : ' It takes no parameters.';
    if (retType) explain += retType === 'void' ? ' It does not return a value (<code>void</code>).' : ` It returns a value of type ${c(retType)}.`;
    if (rawType && /\bstatic\b/.test(rawType) && lang === 'java') explain += ' <code>static</code> means it belongs to the class itself, not to an object.';
    return { kind: 'function', name, params: ps, returnType: retType, opener: hasBrace || true, explain };
  }

  function cleanType(t) {
    return t.replace(/\b(public|private|protected|static|inline|extern|virtual|constexpr|final|abstract|synchronized)\b/g, '').replace(/\s+/g, ' ').trim();
  }
  function TYPE_DESC(t) {
    const base = t.replace(/\b(const|unsigned|signed|final|static)\b/g, '').trim();
    const d = Object.assign(Object.create(null), { int: 'a whole number (int)', long: 'a large whole number (long)', short: 'a small whole number (short)', float: 'a decimal number (float)', double: 'a decimal number (double)', char: 'a single character (char)', bool: 'true/false (bool)', boolean: 'true/false (boolean)', String: 'text (String)', string: 'text (string)', 'std::string': 'text (std::string)', auto: 'a value whose type is figured out automatically (auto)', size_t: 'a size / count (size_t)' });
    if (d[base]) return d[base];
    if (/vector/.test(base)) return `a resizable list (${base})`;
    if (/(Array)?List/.test(base)) return `a list (${base})`;
    if (/Map/.test(base)) return `a key → value map (${base})`;
    if (/\[\]/.test(base)) return `an array (${base})`;
    if (/\*/.test(base)) return `a pointer (${base})`;
    return `an object of type ${base}`;
  }
  const HEADERS = Object.assign(Object.create(null), {
    'stdio.h': 'input/output functions like printf and scanf', 'stdlib.h': 'memory allocation (malloc/free), random numbers and conversions', 'string.h': 'string functions like strlen and strcpy',
    'math.h': 'math functions like sqrt and pow', 'stdbool.h': 'the bool type (true/false)', iostream: 'input/output streams (cout, cin)', vector: 'the vector (resizable array) container',
    string: 'the std::string text type', map: 'the map (key → value) container', algorithm: 'algorithms like sort and find', cmath: 'math functions', 'time.h': 'time and date functions'
  });
  function formatHelp(fmt) {
    const f = []; const s = fmt || '';
    if (/%d|%i/.test(s)) f.push('<code>%d</code> = whole number'); if (/%f|%lf/.test(s)) f.push('<code>%f</code> = decimal'); if (/%s/.test(s)) f.push('<code>%s</code> = text'); if (/%c/.test(s)) f.push('<code>%c</code> = character'); if (/\\n/.test(s)) f.push('<code>\\n</code> = new line');
    return f.length ? ` (${f.join(', ')})` : '';
  }

  // -------------------------------------------------------------- assembly
  const REG64 = 'rax rbx rcx rdx rsi rdi rbp rsp r8 r9 r10 r11 r12 r13 r14 r15 eax ebx ecx edx esi edi ebp esp ax bx cx dx si di bp sp al bl cl dl ah bh ch dh r0 r1 r2 r3 r4 r5 r6 r7 r12 lr pc sp x0 x1 x2 x3 x4 x5 x8 w0 w1 w2'.split(' ');
  const REG_NOTES = Object.assign(Object.create(null), { rax: 'accumulator / return value', eax: 'accumulator / return value', rsp: 'stack pointer', esp: 'stack pointer', rbp: 'base (frame) pointer', ebp: 'base (frame) pointer', rdi: '1st argument', rsi: '2nd argument', rdx: '3rd argument', rcx: 'counter / 4th argument', ecx: 'counter', lr: 'link register (return address)', pc: 'program counter', sp: 'stack pointer' });
  const isReg = (x) => REG64.includes(x.toLowerCase().replace(/^%/, ''));
  function opText(o) {
    o = o.trim();
    if (isReg(o)) { const r = o.replace(/^%/, '').toLowerCase(); return `register ${c(r)}${REG_NOTES[r] ? ` (${REG_NOTES[r]})` : ''}`; }
    if (/^\$?-?(0x[0-9a-f]+|\d+)h?$/i.test(o) || /^#-?\d+/.test(o)) return `the number ${c(o.replace(/^[$#]/, ''))}`;
    if (/^\[.*\]$/.test(o) || /\(.*\)/.test(o) || /^(byte|word|dword|qword)\s/i.test(o)) return `the memory at ${c(o)}`;
    if (/^'.*'$/.test(o)) return `the character ${c(o)}`;
    return c(o);
  }
  const JUMPS = Object.assign(Object.create(null), { jmp: 'always', je: 'if the compared values were equal', jz: 'if the result was zero', jne: 'if the compared values were not equal', jnz: 'if the result was not zero', jg: 'if greater (signed)', jge: 'if greater or equal (signed)', jl: 'if less (signed)', jle: 'if less or equal (signed)', ja: 'if above (unsigned)', jae: 'if above or equal (unsigned)', jb: 'if below (unsigned)', jbe: 'if below or equal (unsigned)', js: 'if the result was negative', jc: 'if the carry flag is set', loop: 'after decreasing ecx/rcx, if it is not zero', b: 'always', beq: 'if equal', bne: 'if not equal', bgt: 'if greater', blt: 'if less', bge: 'if greater or equal', ble: 'if less or equal', cbz: 'if zero', cbnz: 'if not zero' });

  function classifyAsm(code, m, line, ctx) {
    let s = code.trim(); let r;
    const labelM = s.match(/^([A-Za-z_.$][\w.$]*):\s*(.*)$/);
    if (labelM) {
      const rest = labelM[2];
      const lab = { kind: 'label', name: labelM[1], explain: `Label ${b(labelM[1])}: marks this spot so other instructions can jump here or call it.` };
      if (!rest) return lab;
      const sub = classifyAsm(rest, rest, line, ctx);
      return Object.assign({}, sub, { label: labelM[1], explain: `Label ${b(labelM[1])}. ` + sub.explain, name: sub.name || labelM[1], kind: sub.kind === 'data' ? 'data' : sub.kind });
    }
    if ((r = s.match(/^(section|segment)\s+\.?(\w+)/i)) || (r = s.match(/^\.(text|data|bss|rodata|section)\b\s*(\S*)/i))) {
      const sec = (r[2] || r[1]).replace(/^\./, '').toLowerCase();
      return { kind: 'section', explain: { text: 'Starts the <b>.text</b> section: the actual instructions (code) go here.', data: 'Starts the <b>.data</b> section: initialized variables/constants go here.', bss: 'Starts the <b>.bss</b> section: space for variables that start at zero.', rodata: 'Starts the read-only data section (constants).' }[sec] || `Starts the section ${c(sec)}.` };
    }
    if ((r = s.match(/^\.?(global|globl|extern)\s+(.+)$/i))) return { kind: 'directive', explain: r[1].toLowerCase() === 'extern' ? `Declares that ${c(r[2])} is defined in another file/library.` : `Makes ${c(r[2])} visible to the linker (usually the program\'s entry point).`, globals: splitTop(r[2]) };
    // data definitions: name db 'x', 0   |  name: .ascii "..."
    if ((r = s.match(/^([A-Za-z_]\w*)\s+(db|dw|dd|dq|resb|resw|resd|resq|equ|times)\s+(.*)$/i))) {
      const d = r[2].toLowerCase();
      const size = { db: 'bytes', dw: '2-byte words', dd: '4-byte double words', dq: '8-byte quad words' }[d];
      if (d === 'equ') return { kind: 'data', name: r[1], declares: [{ name: r[1], type: 'constant (equ)', value: r[3], constant: true }], explain: `Defines the constant ${b(r[1])} = ${c(r[3])}${/\$\s*-\s*\w+/.test(r[3]) ? ' (the <code>$ - label</code> trick computes the length of the data above)' : ''}.` };
      if (/^res/.test(d)) return { kind: 'data', name: r[1], declares: [{ name: r[1], type: `reserved ${d.slice(3)} x${r[3]}` }], explain: `Reserves space for ${c(r[3])} ${({ resb: 'bytes', resw: 'words', resd: 'double words', resq: 'quad words' })[d]} named ${b(r[1])} (a variable with no starting value).` };
      return { kind: 'data', name: r[1], declares: [{ name: r[1], type: /['"]/.test(r[3]) ? `string (${d})` : d, value: r[3] }], explain: `Defines data named ${b(r[1])} as ${size}: ${c(short(r[3], 50))}${/,\s*0\s*$/.test(r[3]) ? ' (the trailing 0 marks the end of the text)' : /,\s*10/.test(r[3]) ? ' (10 is the newline character)' : ''}.` };
    }
    if ((r = s.match(/^\.(ascii|asciz|string|byte|word|long|quad|int|space|zero)\s+(.*)$/i))) return { kind: 'data', explain: `Places ${r[1]} data here: ${c(short(r[2], 50))}.` };
    if (/^\./.test(s)) return { kind: 'directive', explain: `Assembler directive ${c(s)} (instructions for the assembler, not the CPU).` };
    const mm = s.match(/^(\w+)\s*(.*)$/); if (!mm) return { kind: 'statement', explain: c(s) };
    const op = mm[1].toLowerCase(); const ops = splitTop(mm[2]); const [a, bb] = ops;
    const intel = !/%/.test(mm[2]); // AT&T syntax uses %reg and src,dst
    const dst = intel ? a : ops[ops.length - 1], src = intel ? bb : a;
    const ins = (k, e, extra = {}) => Object.assign({ kind: k, op, operands: ops, explain: e }, extra);
    switch (op.replace(/[lqwb]$/, (x) => (['movl', 'movq', 'addl', 'addq', 'subl', 'subq', 'pushq', 'popq', 'cmpl', 'cmpq', 'movb', 'movw', 'leaq', 'leal', 'incl', 'decl', 'xorl', 'xorq', 'imull'].includes(op) ? '' : x))) {
      case 'mov': case 'movzx': case 'movsx': case 'ldr': case 'movabs': return ins('assign', `Copies ${opText(src)} into ${opText(dst)}.`, { regDst: dst, regSrc: src });
      case 'str': return ins('assign', `Stores ${opText(a)} into ${opText(bb)}.`);
      case 'lea': return ins('assign', `Loads the <i>address</i> of ${c(src)} (not its value) into ${opText(dst)}.`, { regDst: dst });
      case 'add': return ins('assign', `Adds ${opText(src)} to ${opText(dst)} (result stays in ${c(dst)}).`, { regDst: dst });
      case 'sub': return ins('assign', `Subtracts ${opText(src)} from ${opText(dst)}.${/sp$/.test(dst) ? ' Subtracting from the stack pointer reserves stack space.' : ''}`, { regDst: dst });
      case 'inc': return ins('assign', `Adds 1 to ${opText(a)}.`, { regDst: a });
      case 'dec': return ins('assign', `Subtracts 1 from ${opText(a)}.`, { regDst: a });
      case 'mul': case 'imul': return ins('assign', ops.length === 1 ? `Multiplies the accumulator (eax/rax) by ${opText(a)}.` : `Multiplies ${opText(dst)} by ${opText(src)}.`);
      case 'div': case 'idiv': return ins('assign', `Divides edx:eax by ${opText(a)}; the quotient goes into eax and the remainder into edx.`);
      case 'neg': return ins('assign', `Negates ${opText(a)} (flips its sign).`);
      case 'xor': if (a && bb && a.trim() === bb.trim()) return ins('assign', `XOR of ${c(a)} with itself: a fast way to set ${c(a)} to 0.`, { regDst: a }); return ins('assign', `Bitwise XOR of ${opText(dst)} with ${opText(src)}.`);
      case 'and': return ins('assign', `Bitwise AND of ${opText(dst)} with ${opText(src)}.`);
      case 'or': return ins('assign', `Bitwise OR of ${opText(dst)} with ${opText(src)}.`);
      case 'not': return ins('assign', `Flips every bit of ${opText(a)}.`);
      case 'shl': case 'sal': case 'lsl': return ins('assign', `Shifts ${opText(dst)} left by ${c(src || '1')} bits (multiplies by 2 per bit).`);
      case 'shr': case 'sar': case 'lsr': return ins('assign', `Shifts ${opText(dst)} right by ${c(src || '1')} bits (divides by 2 per bit).`);
      case 'cmp': return ins('compare', `Compares ${opText(intel ? a : bb)} with ${opText(intel ? bb : a)} (sets CPU flags used by the next conditional jump).`, { cmpA: intel ? a : bb, cmpB: intel ? bb : a });
      case 'test': return ins('compare', a && bb && a.trim() === bb.trim() ? `Checks whether ${c(a)} is zero (sets flags for the next jump).` : `Bitwise test of ${c(a)} and ${c(bb)} (sets flags).`, { cmpA: a, cmpB: bb });
      case 'push': return ins('statement', `Pushes ${opText(a)} onto the stack (saves it).`);
      case 'pop': return ins('assign', `Pops the top of the stack into ${opText(a)} (restores it).`, { regDst: a });
      case 'call': case 'bl': return ins('call', `Calls the function ${b(a)}: saves the return address and jumps to it; continues here after it returns.`, { target: a, calls: [a] });
      case 'ret': return ins('return', 'Returns from the current function back to whoever called it.');
      case 'int': return ins('syscall', /0x80|80h/.test(a) ? `Triggers interrupt 0x80: asks the Linux kernel to perform a system call (${sysName(ctx, false)}).` : `Triggers software interrupt ${c(a)}${/21h/i.test(a) ? ' (DOS services)' : ''}.`);
      case 'syscall': return ins('syscall', `Asks the operating system kernel to do something (system call: ${sysName(ctx, true)}).`);
      case 'nop': return ins('statement', 'Does nothing (no operation).');
      case 'leave': return ins('statement', 'Restores the previous stack frame (undoes the function prologue).');
      case 'hlt': return ins('return', 'Halts the CPU.');
      default:
        if (JUMPS[op] !== undefined) return ins(op === 'jmp' || op === 'b' ? 'jump' : 'cjump', op === 'jmp' || op === 'b' ? `Jumps to ${b(a)} (continues execution there).` : `Jumps to ${b(ops[ops.length - 1])} ${JUMPS[op]}; otherwise continues to the next line.`, { target: ops[ops.length - 1].trim(), cond: JUMPS[op] });
        return ins('statement', `Executes the instruction ${c(op)}${ops.length ? ` with ${ops.map(c).join(', ')}` : ''}.`);
    }
  }
  function sysName(ctx, x64) {
    const v = ctx.regs && (ctx.regs.rax ?? ctx.regs.eax);
    const names64 = { 0: 'read', 1: 'write', 2: 'open', 3: 'close', 60: 'exit', 231: 'exit_group' };
    const names32 = { 1: 'exit', 3: 'read', 4: 'write', 5: 'open', 6: 'close' };
    const n = v == null ? null : (x64 ? names64 : names32)[v];
    return n ? `<b>${n}</b>, chosen by the value ${v} in ${x64 ? 'rax' : 'eax'}` : 'which one is chosen by the value in rax/eax';
  }

  // =================================================== main analyze routine
  function analyze(src, lang) {
    lang = lang || detectLanguage(src) || 'python';
    const pre = preprocess(src, lang);
    const lines = [];
    const ctx = { seen: new Set(), known: Object.create(null), stack: [], regs: {}, inClass: false, className: null, fnName: null, pendingDo: false, inSwitch: false };
    const imports = [];
    const innerLines = [];
    // block tracking for python (indentation) and braces
    const pyStack = []; // {indent, node}
    const root = { kind: 'root', children: [], line: 0 };
    const braceStack = [{ node: root, viaBrace: true }];
        let pyPendingHeader = null;

    const nodeOf = (cls, i) => ({ kind: cls.kind, line: i + 1, endLine: i + 1, text: pre[i].code.trim(), info: cls, children: [] });

    for (let i = 0; i < pre.length; i++) {
      const L = pre[i];
      // python scope from indentation
      if (lang === 'python' && L.code.trim() && !L.docstring) {
        while (pyStack.length && L.indent <= pyStack[pyStack.length - 1].indent) {
          const p = pyStack.pop(); if (p.node.kind === 'class') ctx.inClass = pyStack.some((x) => x.node.kind === 'class');
        }
        ctx.fnName = (pyStack.slice().reverse().find((x) => x.node.kind === 'function') || {}).node?.info.name || null;
        ctx.scopeName = ctx.fnName;
      }
      if (lang !== 'python' && lang !== 'asm') {
        const fnTop = braceStack.slice().reverse().find((x) => x.node.kind === 'function');
        ctx.fnName = fnTop ? fnTop.node.info.name : null; ctx.scopeName = ctx.fnName;
        const clsTop = braceStack.slice().reverse().find((x) => x.node.kind === 'class');
        ctx.inClass = !!clsTop && (!fnTop || braceStack.indexOf(clsTop) > braceStack.indexOf(fnTop)); ctx.className = clsTop ? clsTop.node.info.name : null;
        ctx.inSwitch = braceStack.some((x) => x.node.kind === 'switch');
        ctx.closing = /^\s*\}/.test(L.code) ? braceStack[braceStack.length - 1].node : null;
      }
      if (lang === 'python') ctx.lastOpener = (lastChildAt(pyStack, root, L.indent) || {}).kind;
      const cls = classify(L, lang, ctx);
      cls.line = i + 1;
      // scope label
      cls.scope = lang === 'asm' ? (ctx.asmFn || 'global') : (ctx.scopeName || (ctx.inClass ? ctx.className : 'global'));
      if (lang === 'python') {
        const clsNode = pyStack.slice().reverse().find((x) => x.node.kind === 'class');
        if (!ctx.fnName && clsNode) cls.scope = clsNode.node.info.name + ' (class)';
      } else if (lang !== 'asm' && ctx.inClass && !ctx.fnName) cls.scope = ctx.className + ' (class)';
      if (cls.imports) imports.push(...cls.imports);
      // assembly register tracking for syscall names
      if (lang === 'asm') {
        if (cls.kind === 'label' || cls.label) { if (!/^\./.test(cls.label || cls.name)) ctx.asmFn = cls.label || cls.name; }
        if (cls.op && /^mov/.test(cls.op) && cls.regDst) { const v = (cls.regSrc || '').replace(/^\$/, ''); const n = /^\d+$/.test(v) ? +v : /^0x/i.test(v) ? parseInt(v, 16) : null; ctx.regs[cls.regDst.replace(/^%/, '').toLowerCase()] = n; }
        if (cls.kind === 'syscall') { const re = classifyAsm(L.code.trim(), L.masked, L, ctx); cls.explain = re.explain; }
      }
      lines.push({ n: i + 1, raw: L.raw, code: L.code, comment: L.comment, ...cls });

      // ---- build block tree
      if (cls.kind === 'blank' || cls.kind === 'comment') continue;
      if (lang === 'python') {
        const parent = pyStack.length ? pyStack[pyStack.length - 1].node : root;
        const node = nodeOf(cls, i);
        parent.children.push(node);
        if (cls.opener && !cls.inline) pyStack.push({ indent: L.indent, node });
        else if (cls.opener && cls.inline) { const sub = classifyPython(cls.inline, cls.inline, { code: cls.inline, masked: cls.inline }, ctx); node.children.push({ kind: sub.kind, line: i + 1, text: cls.inline, info: sub, children: [] }); }
        if (cls.kind === 'class') ctx.inClass = true;
        markSeen(ctx, cls, lang);
        continue;
      }
      if (lang === 'asm') { root.children.push(nodeOf(cls, i)); continue; }

      // brace languages
      const t = L.masked.trim();
      const top = () => braceStack[braceStack.length - 1];
      // leading close braces
      let k = 0; while (t[k] === '}') { k++; closeTop(i); }
      const afterClose = t.slice(k).trim();
      if (!afterClose || afterClose === ';') { markSeen(ctx, cls, lang); continue; }
      if (afterClose === '{') { // lone brace: belongs to previous header
        const tp = top();
        if (!tp.viaBrace && tp.awaiting) { tp.viaBrace = true; tp.awaiting = false; }
        else { const blk = { kind: 'block', line: i + 1, children: [], info: {} }; tp.node.children.push(blk); braceStack.push({ node: blk, viaBrace: true }); }
        continue;
      }
      if (top().awaiting) top().awaiting = false;
      const node = nodeOf(cls, i);
      if (cls.kind === 'dowhile') {
        const parent = top().node; const doNode = [...parent.children].reverse().find((x) => x.kind === 'do');
        if (doNode) { doNode.info.cond = cls.cond; doNode.endLine = i + 1; }
        ctx.pendingDo = false; markSeen(ctx, cls, lang); popBraceless(i); continue;
      }
      top().node.children.push(node);
      if (cls.kind === 'do') ctx.pendingDo = true;
      const opens = (afterClose.match(/\{/g) || []).length; const closesN = (afterClose.match(/\}/g) || []).length;
      if (cls.opener && cls.inline) {
        splitTop(cls.inline, ';').forEach((part) => {
          const st = part.trim() + ';';
          const sub = classifyCLike(st, st, { code: st, masked: st }, lang, ctx);
          node.children.push({ kind: sub.kind, line: i + 1, endLine: i + 1, text: st, info: sub, children: [] });
          markSeen(ctx, sub, lang);
        });
        popBraceless(i);
      } else if (opens > closesN) {
        for (let q = 0; q < opens - closesN; q++) braceStack.push({ node: q === 0 && (cls.opener || cls.kind === 'function' || cls.kind === 'class') ? node : { kind: 'block', children: [], info: {} }, viaBrace: true });
      } else if (cls.opener && opens === 0 && !/;\s*$/.test(afterClose)) {
        braceStack.push({ node, viaBrace: false, awaiting: true });
      } else {
        const body = cls.kind === 'function' && L.code.match(/\{(.*)\}\s*;?\s*$/);
        if (body) {
          splitTop(body[1], ';').forEach((part) => {
            const st = part.trim().replace(/;?$/, ';'); if (st === ';') return;
            const sub = classifyCLike(st, st, { code: st, masked: st }, lang, ctx); sub.line = i + 1;
            node.children.push({ kind: sub.kind, line: i + 1, endLine: i + 1, text: st, info: sub, children: [] });
            innerLines.push({ n: i + 1, raw: L.raw, code: st, comment: '', ...sub, _inner: true, scope: cls.name });
            markSeen(ctx, sub, lang);
          });
          node.endLine = i + 1;
          lines[lines.length - 1].explain += ` Its whole body is on this line: ${c(body[1].trim())}.`;
        } else if (cls.kind === 'function') node.kind = 'statement'; // prototype
        popBraceless(i);
      }
      markSeen(ctx, cls, lang);
    }
    function popBraceless(i) {
      while (braceStack.length > 1 && !braceStack[braceStack.length - 1].viaBrace) { const f = braceStack.pop(); f.node.endLine = i + 1; }
    }
    function closeTop(i, silent) {
      if (braceStack.length <= 1) return;
      const fr = braceStack.pop(); fr.node.endLine = i + 1;
      if (!silent) { while (braceStack.length > 1 && !braceStack[braceStack.length - 1].viaBrace) { const f2 = braceStack.pop(); f2.node.endLine = i + 1; } }
    }
    // fix endLines for python
    if (lang === 'python') setEnd(root, pre.length);

    const symbols = buildSymbols(lines.concat(innerLines), root, lang, pre);
    const summary = buildSummary(lines, symbols, lang, imports);
    return { lang, langName: LANG_NAMES[lang], lines, tree: root, symbols, summary, imports: [...new Set(imports)] };
  }

  function lastChildAt(pyStack, root, indent) {
    const parent = pyStack.length ? pyStack[pyStack.length - 1].node : root;
    const ch = parent.children; return ch[ch.length - 1];
  }
  function setEnd(node, max) {
    let end = node.line || 0;
    for (const ch of node.children) end = Math.max(end, setEnd(ch, max));
    node.endLine = Math.max(node.endLine || 0, end);
    return node.endLine;
  }
  function scopeKey(ctx, name) { return (ctx.scopeName || 'global') + '::' + name; }
  function markSeen(ctx, cls, lang) {
    (cls.targets || []).forEach((t) => { ctx.seen.add(scopeKey(ctx, t)); const ty = cls.annType || inferType(cls.value, lang, ctx.known); if (ty && !ctx.known[t]) ctx.known[t] = ty; });
    (cls.declares || []).forEach((d) => { ctx.seen.add(scopeKey(ctx, d.name)); if (d.type) ctx.known[d.name] = d.type; });
    (cls.loopVars || []).forEach((v) => ctx.seen.add(scopeKey(ctx, v)));
  }

  // ---------------------------------------------------------------- symbols
  function collectFunctions(node, out, parentClass) {
    for (const ch of node.children) {
      if (ch.kind === 'function') out.push({ name: ch.info.name, params: ch.info.params || [], returnType: ch.info.returnType, line: ch.line, endLine: ch.endLine || ch.line, className: parentClass, node: ch, complexity: 1 + countDecisions(ch) });
      if (ch.kind === 'class') collectFunctions(ch, out, ch.info.name); else if (ch.kind !== 'function') collectFunctions(ch, out, parentClass); else collectFunctions(ch, out, parentClass);
    }
    return out;
  }
  function countDecisions(n) { let k = 0; for (const ch of n.children) { if (['if', 'elif', 'for', 'while', 'case', 'except', 'do'].includes(ch.kind)) k++; if (ch.kind !== 'function') k += countDecisions(ch); } return k; }
  function collectClasses(node, out) { for (const ch of node.children) { if (ch.kind === 'class') out.push({ name: ch.info.name, line: ch.line, endLine: ch.endLine }); collectClasses(ch, out); } return out; }

  function buildSymbols(lines, root, lang, pre) {
    const funcs = collectFunctions(root, []);
    lines.filter((l) => l.fnInline).forEach((l) => funcs.push({ name: l.fnInline.name, params: splitTop(l.fnInline.params || ''), returnType: null, line: l.n, endLine: l.n, className: null, complexity: 1, inline: true }));
    const classes = collectClasses(root, []);
    const vars = new Map(); // key scope::name
    const kw = new Set((KEYWORDS[lang] || '').split(' '));
    funcs.forEach((f) => kw.add(f.name)); classes.forEach((c2) => kw.add(c2.name));
    const fnAt = (ln) => { let best = null; for (const f of funcs) if (ln >= f.line && ln <= f.endLine && (!best || f.line > best.line)) best = f; return best; };
    const clsAt = (ln) => classes.find((k) => ln >= k.line && ln <= k.endLine);
    const scopeOf = (ln) => { const f = fnAt(ln); if (f) return f.className ? `${f.className}.${f.name}` : f.name; const k = clsAt(ln); return k ? `${k.name} (class)` : 'global'; };

    const add = (name, scope, ln, info) => {
      if (!name || !/^[A-Za-z_$][\w$]*$/.test(name) || kw.has(name) && !(info && info.force)) return null;
      const key = scope + '::' + name;
      let v = vars.get(key);
      if (!v) { v = { name, scope, type: null, declaredAt: ln, assigned: [], used: [], kind: 'variable', constant: false, values: [] }; vars.set(key, v); }
      if (info) {
        if (info.type && (!v.type || v.type === 'undefined' || v.type === 'null' || v.type === 'NoneType')) v.type = info.type;
        if (info.kind) v.kind = info.kind;
        if (info.constant) v.constant = true;
        if (info.value != null && v.values.length < 4) v.values.push(info.value);
      }
      if (!v.assigned.includes(ln)) v.assigned.push(ln);
      return v;
    };

    // parameters
    for (const f of funcs) {
      for (const p0 of f.params) {
        let p = p0.replace(/=.*$/, '').trim(); let type = null; let name = p;
        if (lang === 'python') { const m = p.match(/^\*{0,2}(\w+)\s*(?::\s*(.+))?$/); if (m) { name = m[1]; type = m[2] || null; } if (name === 'self' || name === 'cls') continue; const dv = p0.match(/=\s*(.+)$/); if (!type && dv) type = inferType(dv[1], lang); }
        else if (lang === 'javascript') { name = p.replace(/^\.\.\./, '').replace(/[{}\[\]]/g, '').trim(); const dv = p0.match(/=\s*(.+)$/); if (dv) type = inferType(dv[1], lang); }
        else { const m = p.match(/^(.*?)([*&\s]+)?(\w+)\s*(\[\s*\])?$/); if (m) { name = m[3]; type = ((m[1] || '') + (m[2] || '').replace(/\s/g, '') + (m[4] ? '[]' : '')).trim() || null; } }
        const v = add(name, f.className ? `${f.className}.${f.name}` : f.name, f.line, { type, kind: 'parameter', force: true });
        if (v) v.kind = 'parameter';
      }
    }
    // declarations / assignments
    const known = Object.create(null);
    for (const L of lines) {
      const sc = lang === 'asm' ? 'global' : scopeOf(L.n);
      if (L.scopeDecl) { L.scopeDecl.names.forEach((nm) => { (L._globals = L._globals || []).push(nm); }); }
      (L.declares || []).forEach((d) => { const v = add(d.name, d.loopVar && lang !== 'javascript' && lang !== 'python' ? sc : sc, L.n, { type: d.type, constant: d.constant, value: d.value, kind: d.loopVar ? 'loop variable' : lang === 'asm' ? 'data' : null }); if (v && d.type) known[d.name] = d.type; });
      if (L.kind === 'for' && L.loopVars && !(L.declares || []).length) L.loopVars.forEach((lv) => add(lv, sc, L.n, { kind: 'loop variable', type: lang === 'python' && /^range\(/.test(L.iter || '') ? 'int' : null }));
      if (L.assignsTo) L.assignsTo.forEach((t) => add(t, resolveScope(t, sc), L.n));
      (L.targets || []).forEach((t) => {
        if (lang === 'asm') return;
        if (L.attr && /^(self|this)\./.test(L.attr)) {
          const attr = L.attr.split('.')[1].split('[')[0]; const k = clsAt(L.n);
          add(attr, (k ? k.name : 'object') + ' (attribute)', L.n, { type: inferType(L.value, lang, known), kind: 'attribute', value: L.value, force: true });
          return;
        }
        if (L.attr) return; // obj.x = … counts as use of obj
        const s2 = resolveScope(t, sc, L.n);
        const v = add(t, s2, L.n, { type: L.isFunc ? 'function' : (L.annType || inferType(L.value, lang, known)), value: L.augmented ? null : L.value });
        if (v && v.type) known[t] = v.type;
      });
    }
    function resolveScope(name, sc, ln) {
      if (sc === 'global') return sc;
      if (lang === 'python') {
        // python: assignment creates local unless declared global
        const f = fnAt(ln || 0);
        if (f && lines.some((x) => x.scopeDecl && x.n >= f.line && x.n <= f.endLine && x.scopeDecl.names.includes(name))) return 'global';
        return sc;
      }
      // brace langs: assignment to undeclared-in-scope name → look outward
      if (vars.has(sc + '::' + name)) return sc;
      if (vars.has('global::' + name)) return 'global';
      const k = clsAt(ln || 0); if (k && vars.has(`${k.name} (class)::${name}`)) return `${k.name} (class)`;
      return sc;
    }
    // uses
    const identRe = /[A-Za-z_$][\w$]*/g;
    for (const L of lines) {
      if (!L.code || L.kind === 'comment' || L.kind === 'import') continue;
      const masked = pre[L.n - 1].masked.replace(/(["'`])\s*\1/g, '');
      let text = masked;
      if (lang === 'python') { const fs = L.code.match(/\bf(["']).*?\1/g); if (fs) text += ' ' + fs.map((x) => (x.match(/\{([^}]*)\}/g) || []).join(' ')).join(' ').replace(/[{}]/g, ' '); }
      if (lang === 'javascript') { const ts = L.code.match(/`[^`]*`/g); if (ts) text += ' ' + ts.map((x) => (x.match(/\$\{([^}]*)\}/g) || []).join(' ')).join(' ').replace(/[${}]/g, ' '); }
      if (lang === 'asm') text = masked.replace(/^\s*[\w.]+:\s*/, '');
      const ids = new Set();
      let mm; identRe.lastIndex = 0;
      while ((mm = identRe.exec(text))) {
        const prev = text[mm.index - 1];
        if (prev === '.' && /(self|this)\.$/.test(text.slice(0, mm.index))) { ids.add('self.' + mm[0]); continue; }
        if (prev === '.') {
          for (const v of vars.values()) if (v.name === mm[0] && /\((class|attribute)\)$/.test(v.scope) && !v.assigned.includes(L.n)) pushU(v, L.n);
          continue;
        }
        ids.add(mm[0]);
      }
      const sc = scopeOf(L.n);
      for (const id of ids) {
        if (id.startsWith('self.')) { const k = clsAt(L.n); const v = vars.get(`${k ? k.name : 'object'} (attribute)::${id.slice(5)}`); if (v && !v.assigned.includes(L.n)) pushU(v, L.n); continue; }
        const v = findVar(id, sc, L.n);
        if (!v) continue;
        if (v.assigned.includes(L.n)) { if (L.augmented || (L.value && new RegExp(`\\b${id}\\b`).test(masked.slice(findAssignEq(masked) + 1))) || /^(if|while|for|elif|cjump|compare|output|return)$/.test(L.kind) || (lang === 'asm' && L.kind !== 'data') || L.kind === 'call') pushU(v, L.n); continue; }
        pushU(v, L.n);
      }
    }
    function pushU(v, n) { if (!v.used.includes(n)) v.used.push(n); }
    function findVar(id, sc, ln) {
      const chain = [sc];
      if (sc.includes('.')) chain.push(sc.split('.')[0] + ' (class)');
      chain.push('global');
      for (const s of chain) { const v = vars.get(s + '::' + id); if (v) return v; }
      return null;
    }
    // function call graph
    const callsBy = Object.create(null);
    const fnNames = new Set(funcs.map((f) => f.name));
    for (const L of lines) {
      if (!L.code || L.kind === 'function' && lang !== 'asm') continue;
      const masked = pre[L.n - 1].masked;
      for (const fn of fnNames) {
        const isM = funcs.some((f) => f.name === fn && f.className);
        const re = lang === 'asm' ? new RegExp(`^\\s*(call|bl)\\s+${fn}\\b`) : new RegExp(`(^|[^\\w${isM ? '' : '.'}])${fn}\\s*\\(`);
        if (re.test(masked) || (lang !== 'asm' && new RegExp(`(self|this)\\.${fn}\\s*\\(`).test(masked))) { (callsBy[fn] = callsBy[fn] || []).push({ line: L.n, from: scopeOf(L.n) }); }
      }
    }
    // assembly: functions = call targets + global entry labels
    if (lang === 'asm') {
      const labels = lines.filter((l) => l.kind === 'label' || l.label);
      const callT = new Set(lines.filter((l) => l.kind === 'call').map((l) => l.target));
      const globals = new Set(lines.flatMap((l) => l.globals || []));
      labels.forEach((l, idx) => {
        const name = l.label || l.name;
        if (callT.has(name) || globals.has(name)) {
          const next = labels.slice(idx + 1).find((x) => callT.has(x.label || x.name) || globals.has(x.label || x.name));
          funcs.push({ name, params: [], returnType: null, line: l.n, endLine: next ? next.n - 1 : lines.length, className: null, complexity: 1 + lines.filter((x) => x.kind === 'cjump' && x.n > l.n && (!next || x.n < next.n)).length, entry: globals.has(name) });
        }
      });
      lines.filter((l) => l.kind === 'call').forEach((l) => { (callsBy[l.target] = callsBy[l.target] || []).push({ line: l.n, from: 'asm' }); });
      // registers as "variables"
      const regs = new Map();
      for (const L of lines) {
        if (L.kind === 'syscall' && (!L.operands || !L.operands.length)) { (L.op === 'syscall' ? ['rax', 'rdi', 'rsi', 'rdx'] : ['eax', 'ebx', 'ecx', 'edx']).forEach((rg) => { const v = regs.get(rg); if (v && !v.used.includes(L.n)) v.used.push(L.n); }); continue; }
        if (!L.operands) continue;
        L.operands.forEach((o, idx) => {
          const found = (o.match(/%?\b[a-z][a-z0-9]{1,4}\b/gi) || []).map((x) => x.replace('%', '').toLowerCase()).filter((x) => REG64.includes(x));
          const isDst = (o.trim().replace('%', '').toLowerCase() === String(L.regDst || '').replace('%', '').toLowerCase());
          found.forEach((rg) => {
            if (!regs.has(rg)) regs.set(rg, { name: rg, scope: 'CPU register', type: /^r|^x/.test(rg) && rg.length <= 3 && !/^r\d$/.test(rg) ? '64-bit register' : /^e/.test(rg) || /^w/.test(rg) ? '32-bit register' : /^(al|bl|cl|dl|ah|bh|ch|dh)$/.test(rg) ? '8-bit register' : 'register', declaredAt: L.n, assigned: [], used: [], kind: 'register', values: [] });
            const v = regs.get(rg);
            if (isDst && L.kind === 'assign') { if (!v.assigned.includes(L.n)) v.assigned.push(L.n); if (/^mov/.test(L.op) && L.regSrc && v.values.length < 4) v.values.push(L.regSrc); if (!/^(mov|lea|pop|ldr)/.test(L.op) && !(/^xor/.test(L.op) && L.operands[0] === L.operands[1]) && !v.used.includes(L.n)) v.used.push(L.n); } else if (!v.used.includes(L.n)) v.used.push(L.n);
          });
        });
        if (L.kind === 'syscall') { (L.op === 'syscall' ? ['rax', 'rdi', 'rsi', 'rdx'] : ['eax', 'ebx', 'ecx', 'edx']).forEach((rg) => { const v = regs.get(rg); if (v && !v.used.includes(L.n)) v.used.push(L.n); }); }
        if (L.kind === 'data') return;
        // data labels used
        L.operands.forEach((o) => { (o.match(/[A-Za-z_]\w*/g) || []).forEach((id) => { const v = vars.get('global::' + id); if (v && !v.used.includes(L.n)) v.used.push(L.n); }); });
      }
      regs.forEach((v) => vars.set('reg::' + v.name, v));
    }

    const variables = [...vars.values()].map((v) => {
      v.assigned.sort((a, b2) => a - b2); v.used.sort((a, b2) => a - b2);
      v.declaredAt = v.assigned[0] || v.declaredAt;
      if (!v.type) v.type = '?';
      return v;
    }).sort((a, b2) => (a.scope === 'global' ? -1 : 0) - (b2.scope === 'global' ? -1 : 0) || a.declaredAt - b2.declaredAt);

    const functions = funcs.map((f) => ({ name: f.name, className: f.className, params: f.params, returnType: f.returnType, line: f.line, endLine: f.endLine, complexity: f.complexity, calledFrom: [...new Map((callsBy[f.name] || []).filter((c2) => !(c2.line === f.line && f.endLine === f.line)).map((c2) => [c2.line, c2])).values()], recursive: (callsBy[f.name] || []).some((c2) => c2.line > f.line && c2.line <= f.endLine), entry: f.entry || f.name === 'main', node: f.node, inline: !!f.inline }));
    // issues / tips
    const issues = [];
    for (const v of variables) {
      if (v.kind === 'register') continue;
      if (v.used.length === 0 && v.kind !== 'parameter' && v.type !== 'function' && v.type !== 'module' && v.kind !== 'attribute' && v.type !== 'macro' && !(v.kind === 'data')) issues.push({ level: 'info', line: v.declaredAt, text: `Variable <b>${esc(v.name)}</b> (${esc(v.scope)}) is given a value but never read.` });
      if (v.kind === 'parameter' && v.used.length === 0) issues.push({ level: 'info', line: v.declaredAt, text: `Parameter <b>${esc(v.name)}</b> of <b>${esc(v.scope)}</b> is never used.` });
      if (v.used.length && v.assigned.length && v.used[0] < v.assigned[0] && v.kind === 'variable' && lang !== 'python') issues.push({ level: 'warn', line: v.used[0], text: `<b>${esc(v.name)}</b> looks like it is used (line ${v.used[0]}) before it gets a value (line ${v.assigned[0]}).` });
    }
    for (const L of lines) {
      if (/\bgets\s*\(/.test(L.code) && (lang === 'c' || lang === 'cpp')) issues.push({ level: 'warn', line: L.n, text: '<code>gets()</code> is unsafe (buffer overflow); use <code>fgets()</code> instead.' });
      if (lang === 'python' && /==\s*None|!=\s*None/.test(L.code)) issues.push({ level: 'tip', line: L.n, text: 'In Python, compare with None using <code>is None</code> / <code>is not None</code>.' });
      if (lang === 'javascript' && /[^=!]==[^=]/.test(pre[L.n - 1].masked)) issues.push({ level: 'tip', line: L.n, text: 'Use <code>===</code> instead of <code>==</code> in JavaScript to avoid surprising type conversions.' });
      if (lang === 'javascript' && /^\s*var\s/.test(L.code)) issues.push({ level: 'tip', line: L.n, text: 'Prefer <code>let</code> or <code>const</code> over <code>var</code>.' });
      if ((L.kind === 'while') && /^(True|true|1)$/.test((L.cond || '').trim())) {
        const node = findNode(root, L.n);
        if (node && !hasBreak(node)) issues.push({ level: 'warn', line: L.n, text: 'This loop runs forever: its condition is always true and there is no <code>break</code> or <code>return</code> inside.' });
      }
      if (lang !== 'python' && lang !== 'asm' && (L.kind === 'if' || L.kind === 'while' || L.kind === 'elif') && /(^|[^=!<>])=([^=]|$)/.test((L.cond || '').replace(/(["']).*?\1/g, ''))) issues.push({ level: 'warn', line: L.n, text: 'The condition uses <code>=</code> (assignment). Did you mean <code>==</code> (comparison)?' });
      if ((lang === 'c' || lang === 'cpp') && /\bmalloc\s*\(/.test(L.code) && !lines.some((x) => /\bfree\s*\(/.test(x.code))) { issues.push({ level: 'warn', line: L.n, text: 'Memory is allocated with <code>malloc</code> but never freed with <code>free()</code> (memory leak).' }); }
      if (/\/\s*0(?![.\d])/.test(pre[L.n - 1].masked)) issues.push({ level: 'warn', line: L.n, text: 'Division by zero.' });
    }
    // switch without break (c-like)
    walk(root, (n) => { if (n.kind === 'switch') { const ch = n.children; ch.forEach((x, idx) => { if (x.kind === 'case' && idx > 0) { const prev = ch.slice(0, idx).reverse(); const lastCaseIdx = prev.findIndex((p) => p.kind === 'case'); const seg = lastCaseIdx === -1 ? prev : prev.slice(0, lastCaseIdx); if (seg.length && !seg.some((p) => ['break', 'return', 'throw', 'continue'].includes(p.kind))) issues.push({ level: 'info', line: x.line, text: 'The case above has no <code>break</code>, so it “falls through” into this case.' }); } }); } });
    functions.forEach((f) => { if (f.complexity >= 10) issues.push({ level: 'tip', line: f.line, text: `Function <b>${esc(f.name)}</b> has many branches (complexity ${f.complexity}); consider splitting it up.` }); });
    const uniq = new Map(); issues.forEach((x) => uniq.set(x.line + x.text, x));
    return { variables, functions, classes, issues: [...uniq.values()].sort((a, b2) => a.line - b2.line) };
  }
  function walk(n, fn) { fn(n); (n.children || []).forEach((c2) => walk(c2, fn)); }
  function findNode(n, line) { let f = null; walk(n, (x) => { if (x.line === line && !f) f = x; }); return f; }
  function hasBreak(n) { let f = false; walk(n, (x) => { if (x !== n && ['break', 'return', 'throw'].includes(x.kind)) f = true; if (x.kind === 'syscall') f = true; if (/\bexit\s*\(/.test(x.text || '')) f = true; }); return f; }

  // --------------------------------------------------------------- summary
  function buildSummary(lines, sym, lang, imports) {
    const count = (k) => lines.filter((l) => l.kind === k).length;
    const codeLines = lines.filter((l) => l.code && l.code.trim() && l.kind !== 'comment').length;
    const commentLines = lines.filter((l) => l.kind === 'comment' || l.comment).length;
    const parts = [];
    parts.push(`This is ${lang === 'asm' ? 'an' : 'a'} <b>${LANG_NAMES[lang]}</b> program with ${codeLines} line${codeLines === 1 ? '' : 's'} of code.`);
    const fns = sym.functions.filter((f) => f.name !== 'main');
    if (sym.classes.length) parts.push(`It defines ${sym.classes.length} class${sym.classes.length > 1 ? 'es' : ''} (${sym.classes.map((k) => b(k.name)).join(', ')}).`);
    if (fns.length) parts.push(`It defines ${fns.length} function${fns.length > 1 ? 's' : ''}: ${fns.slice(0, 8).map((f) => b(f.name)).join(', ')}${fns.length > 8 ? '…' : ''}.`);
    if (sym.functions.some((f) => f.name === 'main')) parts.push('Execution starts in <b>main</b>.');
    const loops = count('for') + count('while') + count('do'); const ifs = count('if');
    if (lang === 'asm') {
      const j = count('cjump'); if (j) parts.push(`It makes decisions with ${j} conditional jump${j > 1 ? 's' : ''}.`);
      const sc = count('syscall'); if (sc) parts.push(`It talks to the operating system with ${sc} system call${sc > 1 ? 's' : ''}.`);
    } else {
      if (ifs) parts.push(`It makes ${ifs} decision${ifs > 1 ? 's' : ''} (if statements)`);
      if (loops) parts[parts.length - 1] += (ifs ? ' and ' : 'It uses ') + `${loops} loop${loops > 1 ? 's' : ''}.`; else if (ifs) parts[parts.length - 1] += '.';
    }
    if (lines.some((l) => /\b(input|prompt|scanf|nextInt|nextLine|getline)\s*\(|cin\s*>>/.test(l.code || ''))) parts.push('It reads input from the user.');
    if (count('output')) parts.push('It prints output to the screen.');
    if (sym.functions.some((f) => f.recursive)) parts.push(`${sym.functions.filter((f) => f.recursive).map((f) => b(f.name)).join(', ')} ${sym.functions.filter((f) => f.recursive).length > 1 ? 'are' : 'is'} <b>recursive</b> (calls itself).`);
    const vcount = sym.variables.filter((v) => v.kind !== 'register').length;
    parts.push(`${vcount} variable${vcount === 1 ? '' : 's'} ${lang === 'asm' ? 'and data labels ' : ''}tracked.`);
    if (imports.length) parts.push(`Uses: ${[...new Set(imports)].slice(0, 6).map(c).join(', ')}.`);
    return { html: parts.join(' '), stats: { codeLines, commentLines, functions: sym.functions.length, classes: sym.classes.length, variables: vcount, loops, decisions: ifs + count('cjump') + count('switch') } };
  }

  const API = { analyze, detectLanguage, LANG_NAMES, preprocess, esc };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else root.CodeAnalyzer = API;
})(typeof window !== 'undefined' ? window : globalThis);
