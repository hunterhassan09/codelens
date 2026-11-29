# CodeLens: online compiler and code explainer

Paste code in **Python, JavaScript, C, C++, Java or Assembly** and get:

- **Run your code (online compiler)**: press **Run** (or Ctrl/⌘ + Enter) to see the program's output, errors and exit code, with an **Input** box for programs that read from the keyboard (`input()`, `scanf`, `cin`, `Scanner`, `prompt()`, `readline`). Error lines are highlighted and clickable, and an **Explain this error** button asks the AI about it.
  - JavaScript runs in your browser in a Web Worker (stopped after 10 seconds).
  - Simple x86-64 NASM programs run in a built-in simulator (`public/js/asm-sim.js`).
  - C, C++, Java, Python and other assembly run on [Compiler Explorer](https://godbolt.org) through the Worker's `/api/run` endpoint (free, no key; the newest stable GCC, JDK, CPython and NASM are picked automatically).
- **Line-by-line explanation** in plain English (every line, including loops, conditions, I/O, pointers, syscalls…)
- **Flowchart** of the control flow (whole program or one function at a time), rendered with Mermaid. Click a box to jump to its line; download as SVG.
- **Variables table**: name, type (declared or inferred), kind (variable / parameter / loop variable / constant / attribute / register), scope, lines where it is set and where it is used, and sample values.
- **Functions**: signature, parameters, return type, where it is called from, recursion, complexity.
- **Issues**: unused variables, `=` vs `==` in conditions, infinite loops, `gets()`, missing `free()`, switch fall-through, `==` in JS, `== None` in Python…
- **Optional AI tutor** powered by an open-source model (Qwen2.5-Coder, DeepSeek-Coder, Llama, CodeLlama…) for richer explanations, bug review, an example run and a chat about the code.

- **Explain with Claude / ChatGPT / Gemini** buttons: one click opens that AI with an expert prompt already written for you (your code + everything the analyzer found + a request for a line-by-line walkthrough, flowchart, variable table, example run, bug review and a quiz).

Everything except the AI runs **in the browser with no server and no internet**: the built-in analyzer (`js/analyzer.js`) is the fallback, so the site always works even without a model.

## Put it online (Cloudflare Workers, free)

The site runs on Cloudflare Workers: static files in `public/`, the Worker in `src/worker.js` (serves the site and the free AI at `/api/chat`, using Workers AI with open-source models: Qwen2.5-Coder-32B, then Llama 3.3 70B, then Llama 3.1 8B), and the settings in `wrangler.toml`.

1. Sign in at https://dash.cloudflare.com (a free account is enough).
2. **Workers & Pages → Create → Import a repository**, allow GitHub and pick this repository.
3. Build command: *(leave empty)*. Deploy command: `npx wrangler deploy`. Click **Deploy**.
4. The site is live at `https://codelens.<your-account>.workers.dev`.

Every push to `main` redeploys automatically. The Workers AI binding (`AI`) and the static files come from `wrangler.toml`.

Optional:
- **Own domain** (e.g. `codelens.dev`): **Settings → Domains & Routes → Add → Custom domain** on the Worker. Domains bought through Cloudflare Registrar are sold at cost.
- **Stricter abuse protection**: add a rate-limiting rule for `/api/*` under **Security → WAF**. The function already rejects other websites, oversized code and more than 10 requests per minute per visitor.
- **Free AI quota**: Workers AI's free plan includes a daily allowance (10,000 "neurons"); when it runs out, visitors still get the built-in explanation and the Claude / ChatGPT / Gemini buttons.

Security headers (CSP, HSTS, no framing) are set in `public/_headers`.

## Run it on your own computer

Requires Node.js 18+ (no `npm install` needed).

```bash
node server.js
# open http://localhost:3000
```

You can also just open `public/index.html` directly in a browser; everything works except the AI proxy.

## Add an open-source AI (optional)

### Option A: Ollama on your computer (free, private)

1. Install Ollama from https://ollama.com
2. Download a coding model (pick one that fits your RAM):
   ```bash
   ollama pull qwen2.5-coder:7b        # recommended, ~5 GB
   ollama pull qwen2.5-coder:1.5b      # small/fast laptops
   ollama pull deepseek-coder-v2:16b   # stronger, needs ~16 GB RAM
   ollama pull llama3.1:8b             # general model
   ```
3. Start the site with `node server.js`, open the **AI tutor** tab, pick the **Ollama** preset, press **Test connection**, tick **Use AI to enrich explanations**, then **Run AI explanation**.

The browser talks to Ollama through `server.js` (`/api/ai`), so no CORS setup is needed. If you open `index.html` without the server, start Ollama with `OLLAMA_ORIGINS="*" ollama serve` so the page may call it directly.

### Option B: any OpenAI-compatible server

Works with LM Studio, llama.cpp `server`, vLLM, LocalAI, text-generation-webui, and hosted open-model APIs (OpenRouter, Groq, Together, DeepInfra). Choose a preset or **Custom OpenAI-compatible**, set the server URL (ending in `/v1`), the model name and, for hosted services, an API key.

### Option C: Docker (site + Ollama together)

```bash
docker compose up -d
docker compose exec ollama ollama pull qwen2.5-coder:7b
```
Open http://localhost:3000 → **AI tutor** → Server URL `http://ollama:11434`, Connection **Through server.js proxy**.

### Server settings (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | Port |
| `HOST` | `127.0.0.1` | Use `0.0.0.0` to allow other devices |
| `AI_BASE_URL` / `AI_PROVIDER` / `AI_MODEL` | — | Model used by the proxy and by the “Free AI” button when running locally (e.g. `AI_BASE_URL=http://localhost:11434 AI_MODEL=qwen2.5-coder:7b`) |
| `AI_API_KEY` | — | Key used when the browser sends none (keeps the key off the client) |
| `ALLOWED_AI_HOSTS` | localhost + known AI hosts | Hosts the proxy may contact; `*` allows any (don't do that on a public server) |

### Running code: settings

| Variable | Default | Meaning |
|---|---|---|
| `RUN_API_BASE` | `https://godbolt.org` | Compiler Explorer server used by `/api/run` (you can self-host Compiler Explorer and point this at it) |

`/api/run` rejects other websites, code over 50,000 characters and more than 15 runs per minute per visitor.

## Project layout

```
public/             the website (what Cloudflare serves)
  index.html        page layout
  styles.css        styles (light + dark)
  _headers          security headers (applied by Cloudflare)
src/worker.js       Cloudflare Worker: routes /api/* and serves public/
functions/api/      API handlers: chat.js (free AI, origin check, size + rate limits), health.js, run.js + run-core.mjs (runs code on Compiler Explorer)
wrangler.toml       Cloudflare settings (assets folder + Workers AI binding)
public/js/analyzer.js      static analyzer: comments/strings, line classifier, block tree, symbol table, issues
public/js/flowchart.js     block tree -> Mermaid flowchart (structured code and assembly jumps)
public/js/prompt.js        builds the expert prompt and opens Claude / ChatGPT / Gemini
public/js/ai.js            free built-in AI, Ollama / OpenAI-compatible client + prompts
public/js/runner.js        runs programs (browser worker for JS, simulator, /api/run)
js/asm-sim.js       small x86-64 simulator for NASM programs
js/app.js           UI (editor with highlighting, tabs, tables, AI tutor)
public/js/examples.js      example programs for each language
public/vendor/mermaid.min.js  Mermaid 10.9.1 (MIT), bundled so the site works offline
server.js           local zero-dependency server (serves public/, AI proxy, /api/chat via AI_BASE_URL)
test/analyzer.test.js  smoke tests (npm test)
```

## How the analysis works

The built-in analyzer is heuristic (regex + structure, no compiler). It masks strings/comments, classifies each line (declaration, assignment, loop, condition, call, I/O, return…), builds a block tree from indentation (Python) or braces (C-family, including brace-less `if`/`for` bodies), and tracks scopes to build the variable/function tables. Assembly is handled per instruction (NASM/Intel and AT&T syntax, basic ARM), with labels and jumps turned into the flowchart. Unusual formatting can confuse it; the AI mode covers those cases with a full explanation.

## Licence

MIT. Mermaid is MIT licensed (see `public/vendor/mermaid.LICENSE`).
