# Gitwise — read any GitHub repository like a map

Gitwise helps new developers, students and teachers understand an unfamiliar GitHub repository. Paste a public repository link and you get:

| Problem-statement requirement | Where it is in Gitwise |
|---|---|
| 3.1 Repository input, clear errors, progress | URL box on every page: live **valid / invalid** check while you type, a check that the repository exists, step-by-step loading progress, and clear messages for invalid, private or missing, empty, oversized and rate-limited repositories. |
| 3.2 Interactive commit & branch graph | **History** tab: real Git history of **all branches**, lanes, branch and tag labels, merges drawn with **every parent**, commit details (author, date, message, parents, children, branches, changed files, diffs). Filters by branch, author, message/SHA, file and date. Keyboard navigation. Built from Git data only. |
| 3.3 Change explanations (commit + range) | Plain-English explanation of each commit, based on the message **and the real diff** (new files, functions and components, routes, dependencies). **Range summary**: Shift+click two commits, or “Summarise merged branch” on a merge. A reason (“why”) is shown **only when the message states one**, and anything not analysed is listed. |
| 3.4 Dependency map | **Dependency map** tab: modules (folders/packages) with edges from real `import`/`require`/`include` statements, plus **HTTP calls from front-end code to back-end routes**. Click a module to see its files, what it depends on, what depends on it (with file-level evidence) and its responsibility. Unsupported languages fall back to the folder structure. Circular dependencies are flagged. |
| 3.5 Ask-the-repository chatbot | **Ask the repo** tab: questions about a selected commit, range, module or file — or with nothing selected (“When was the retry feature added?”), in which case Gitwise finds the commits and files itself. Every answer has clickable commit/file references, and when the repository can't answer, Gitwise says so. An optional LLM rewrites answers from the same evidence, and invented commit IDs are flagged automatically. |
| 4 Additional features | **Start here** (a reading plan built from entry points, core modules, hotspots and key merges), **Insights** (hotspots, files that change together, who knows each module and its bus factor, contributor activity), plus **Git Academy** and **Classroom tools** for students and teachers. |

## Run it locally (recommended)

Requirements: **Node.js 18+** and **Git** installed.

```bash
git clone <this repository>
cd <folder>
npm start            # same as: node server.js
```

Open **http://localhost:3000**. No `npm install` is needed — there are no dependencies.

Locally Gitwise uses its **Git engine**: the server runs a real `git clone`, so the history and diffs are exact and there are no GitHub rate limits. Clones are cached, so a repository opened once still works if the venue internet drops.

### Optional settings (`.env`)

Copy `.env.example` to `.env` and fill in only what you need:

- `GITHUB_TOKEN` — raises GitHub API limits (only used in GitHub-API mode).
- `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `GEMINI_API_KEY` — turns on AI-written explanations and answers. `LLM_BASE_URL` supports any OpenAI-compatible server (Groq, OpenRouter, Ollama). Without a key, the built-in engine still answers every question with evidence.

**Never commit `.env`.** It is already in `.gitignore`.

### VS Code Live Server

Live Server serves the files without the Node server. Gitwise then calls the GitHub API straight from the browser, which GitHub limits to 60 requests an hour. Add a GitHub token on the account page, or use `npm start`.

## Deploy to Vercel

1. Import the GitHub repository in Vercel (framework preset: **Other**, no build command).
2. Add environment variables: `GITHUB_TOKEN` (strongly recommended) and, optionally, an LLM key.
3. Deploy. `api/index.js` becomes the serverless function for every `/api/*` route.

On Vercel, Gitwise uses **GitHub-API mode** by default (serverless functions have short time limits). The `/api/github` proxy adds the server's token, so the browser never sees it. Set `GITWISE_ENABLE_GIT=1` to try the Git engine on Vercel.

## How it works — 19 files

```
index.html  explore.html  learn.html  classroom.html  account.html   the five pages
style.css                                                           all styling

js/core.js      shared by every page: helpers, header/footer, accounts, URL check, GitHub data
js/analysis.js  the logic: commit graph, explanations, dependency map, NLP chatbot,
                insights, Git lessons, teacher grading (no screen code, unit-tested)
js/explore.js   the Explore page and its five tabs
js/pages.js     home, Git Academy, classroom and account pages (<body data-page> picks one)

server.js       the whole backend: Git engine, GitHub proxy, AI adapter, local web server
api/index.js    3-line entry point Vercel needs; it calls server.js

test.js  package.json  vercel.json  .gitignore  .env.example  README.md  AI_PROMPT_LOG.md
```

**What AI does and doesn't do:** the commit graph, dependency map, search and every reference come from Git data and source code. The LLM (optional) only rewrites explanations and answers from evidence the app computed, and its commit references are checked against the repository.

## Limits we apply

- Up to 3,000 commits and 30 branches (Git engine); 300 commits per branch (GitHub-API mode). The evaluation limits (100 commits per branch, 10 branches, 50 MB) are well inside these.
- Repositories up to 200 MB (Git engine).
- The dependency map reads up to 2,500 source files of at most 300 KB each (600 files in GitHub-API mode).
- Explanations list anything they could not analyse (binary files, very large diffs).

## Security practices

- No secrets in the code; keys only in environment variables. `.env` is git-ignored.
- All git commands use `execFile` (no shell) with validated owner/repo names, SHAs and paths.
- The GitHub proxy forwards only read-only `GET /repos/...` paths.
- Everything shown on screen is HTML-escaped (`esc()` / `html` template), so commit messages can't inject scripts.
- Content-Security-Policy and other security headers (`vercel.json`, `server.js`).
- Accounts (prototype): passwords stored as salted PBKDF2-SHA256 hashes (210k iterations) and slowed down after repeated failed logins. Accounts live in the browser's storage; a production launch would move this to a hosted auth service.
- CSV exports are protected against spreadsheet formula injection.
- Simple per-IP rate limit on the AI endpoint.

## Tests

```bash
npm test     # Node 22+: 20 unit tests for URL parsing, graph, explanations, dependencies, chatbot and grading
```

## AI usage

This project was built with help from AI assistants. The full prompt log, and how each output was reviewed, tested and changed, is in [`AI_PROMPT_LOG.md`](AI_PROMPT_LOG.md).

## Team

Built for **RASathon 1.0** at Raswars ’26, COMSATS University. <!-- TEAM: add your names and roles here -->
