/* Builds an expert prompt from the user's code + the static analysis, and
 * opens it in Claude, ChatGPT or Gemini ("as if we helped you write the prompt"). */
(function (root) {
  'use strict';
  const strip = (h) => String(h || '').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"');
  const FENCE = { python: 'python', javascript: 'javascript', c: 'c', cpp: 'cpp', java: 'java', asm: 'asm' };

  function build(result, code, opts = {}) {
    const lang = result.langName;
    const sym = result.symbols;
    const fns = sym.functions.map((f) => `- ${f.className ? f.className + '.' : ''}${f.name}(${f.params.join(', ')})${f.returnType ? ' -> ' + f.returnType : ''}, lines ${f.line}-${f.endLine}${f.recursive ? ', recursive' : ''}${f.calledFrom.length ? ', called from line ' + f.calledFrom.map((c) => c.line).join(', ') : ''}`).join('\n') || '- none';
    const vars = sym.variables.filter((v) => v.kind !== 'register').slice(0, 40).map((v) => `- ${v.name} (${v.type === '?' ? 'type unknown' : v.type}, ${v.kind}, scope: ${v.scope}; set on line ${v.assigned.join(', ') || '?'}; used on line ${v.used.join(', ') || 'never'})`).join('\n') || '- none';
    const issues = sym.issues.map((i) => `- line ${i.line}: ${strip(i.text)}`).join('\n') || '- none found';
    const level = opts.level || 'beginner';
    const run = opts.run;
    const runText = run ? `\n## What happened when I ran it${opts.stdin && opts.stdin.trim() ? `\nInput I gave it:\n\`\`\`\n${opts.stdin.trim().slice(0, 2000)}\n\`\`\`` : ''}\nOutput${run.exitCode != null ? ` (exit code ${run.exitCode})` : ''}:\n\`\`\`\n${((run.stdout || '') + (run.stderr ? '\n' + run.stderr : '')).trim().slice(0, 3000) || '(no output)'}\n\`\`\`\n` : '';
    return `You are an expert ${lang} developer and a patient programming teacher. Help me fully understand the code below. I am a ${level}, so use simple words and explain any technical term the first time you use it.

## My code (${lang})
\`\`\`${FENCE[result.lang] || ''}
${code.replace(/\s+$/, '')}
\`\`\`

## What an automatic analyzer already found (use it as a starting point, correct it if it is wrong)
Summary: ${strip(result.summary.html)}

Functions:
${fns}

Variables:
${vars}

Possible issues:
${issues}
${runText}
## Please give me, in this order:
1. **Big picture**: what the program does and how it works, in 3-5 sentences, plus a real-life analogy.
2. **Line-by-line explanation**: go through the code in order. For every line (or small group of closely related lines) quote it, then explain what it does and *why* it is there.
3. **Flow of execution**: describe step by step what happens when the program runs, then draw a flowchart as a Mermaid diagram (\`\`\`mermaid flowchart TD ... \`\`\`).
4. **Variables table**: a table with columns Name | Type | Scope | Purpose | Where it changes.
5. **Functions**: for each function, its inputs, output, and what it is responsible for.
6. **Example run**: ${run ? 'using the run above, ' : ''}pick a realistic input and trace the values of the important variables step by step, then show the exact output.
7. **Bugs and risks**: ${run && (run.stderr || run.exitCode) ? 'first explain the error from my run and how to fix it, then ' : ''}anything that could crash, give a wrong result, be slow, or be insecure, with the line number and a fix.
8. **How to improve it**: cleaner or more efficient versions of the key parts, with short code examples.
9. **Check my understanding**: 3 short quiz questions about this code, with the answers hidden at the very end.

Be accurate: do not invent code that is not there. If something depends on input or the environment, say so.`;
  }

  // Claude and ChatGPT accept a prompt in the URL; Gemini does not, so we copy it.
  const TARGETS = {
    claude: { name: 'Claude', url: (q) => 'https://claude.ai/new?q=' + encodeURIComponent(q), home: 'https://claude.ai/new', prefill: true },
    chatgpt: { name: 'ChatGPT', url: (q) => 'https://chatgpt.com/?q=' + encodeURIComponent(q), home: 'https://chatgpt.com/', prefill: true },
    gemini: { name: 'Gemini', url: () => 'https://gemini.google.com/app', home: 'https://gemini.google.com/app', prefill: false }
  };
  const MAX_URL = 7000; // long prompts don't fit in a link; we copy them instead

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (e) {
      try {
        const t = document.createElement('textarea'); t.value = text; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
        document.body.appendChild(t); t.select(); const ok = document.execCommand('copy'); t.remove(); return ok;
      } catch (e2) { return false; }
    }
  }

  // Must be called from inside a click handler (popup + clipboard permission).
  function open(target, prompt) {
    const t = TARGETS[target];
    const fits = t.prefill && t.url(prompt).length <= MAX_URL;
    const win = window.open(fits ? t.url(prompt) : t.home, '_blank', 'noopener');
    const copied = copy(prompt);
    return { fits, opened: !!win || true, copied, name: t.name };
  }

  root.PromptKit = { build, open, copy, TARGETS };
})(typeof window !== 'undefined' ? window : globalThis);
