# RepoLens: plug into any repo and see how it was built

RepoLens helps students, teachers, hobbyists and beginners understand a GitHub repository, whether it holds a website, an Arduino robot or a class assignment. Paste a public repository link and you get:

| Problem-statement requirement | Where it is in RepoLens |
|---|---|
| 3.1 Repository input, clear errors, progress | URL box on every page: live **valid / invalid** check while you type, a check that the repository exists, step-by-step loading progress, and clear messages for invalid, private or missing, empty, oversized and rate-limited repositories. |
| 3.2 Interactive commit & branch graph | **History** tab: real Git history of **all branches**, lanes, branch and tag labels, merges drawn with **every parent**, commit details (author, date, message, parents, children, branches, changed files, diffs). Filters by branch, author, message/SHA, file and date. Keyboard navigation. Built from Git data only. |
| 3.3 Change explanations (commit + range) | Plain-English explanation of each commit, based on the message **and the real diff** (new files, functions and components, routes, dependencies). **Range summary**: Shift+click two commits, or “Summarise merged branch” on a merge. A reason (“why”) is shown **only when the message states one**, and anything not analysed is listed. |
| 3.4 Dependency map | **Dependency map** tab: modules (folders/packages) with edges from real `import`/`require`/`include` statements, plus **HTTP calls from front-end code to back-end routes**. Click a module to see its files, what it depends on, what depends on it (with file-level evidence) and its responsibility. Unsupported languages fall back to the folder structure. Circular dependencies are flagged. |
| 3.5 Ask-the-repository chatbot | **Ask the repo** tab: questions about a selected commit, range, module or file — or with nothing selected (“When was the retry feature added?”), in which case RepoLens finds the commits and files itself. Every answer has clickable commit/file references, and when the repository can't answer, RepoLens says so. A “why” is given only when a commit that did the thing asked about states a reason in its message; otherwise Iris says the repository does not explain it. An optional LLM rewrites answers from the same evidence; every commit ID and file path it cites is checked against the repository, and an answer with even one invented reference is discarded in favour of the built-in answer. With the Git engine, Iris can also find the first commit whose code contains a word (`git log -S`). |
| 4 Additional features | The three we ask to be assessed, all computed from the repository being explored: **Reading plan** (an order to read the code in, built from entry points, core modules, hotspots and the biggest merges), **Insights** (hotspots, files that change together, who knows each module and its bus factor, contributor activity) and **Compare with Time Machine** (two branches or two commits side by side, and the file tree as it was at any commit). Also included: Snapshot, Story, Git Academy and Classroom tools. |

## Submission links

| | |
|---|---|
| Live site | https://gitwise-scubatronics.vercel.app/ |
| Source code | https://github.com/muntahaaatir/Software-Hackathon---RASWARS-26-ft-Comsats-University |
| Presentation | [`presentation/RepoLens-RASathon.pptx`](presentation/RepoLens-RASathon.pptx) |
| AI usage record | [`AI_PROMPT_LOG.md`](AI_PROMPT_LOG.md), with the shared chats: [Claude chat 1](https://claude.ai/share/02200e3f-b937-4c8d-9c51-3216a9231314) · [Claude chat 2](https://claude.ai/share/5e6755df-7662-42e5-9509-ed63989b2f14) |

For the evaluation, run RepoLens locally with `npm start` (see below): it uses the Git engine, which reads the full history with `git clone`. The live site on Vercel uses GitHub-API mode.


## Run it locally (recommended)

Requirements: **Node.js 18+** and **Git** installed.

```bash
git clone <this repository>
cd <folder>
npm start            # same as: node server.js
```

Open **http://localhost:3000**. No `npm install` is needed — there are no dependencies.

Locally RepoLens uses its **Git engine**: the server runs a real `git clone`, so the history and diffs are exact and there are no GitHub rate limits. Clones are cached, so a repository opened once still works if the venue internet drops.

### Optional settings (`.env`)

Copy `.env.example` to `.env` and fill in only what you need:

- `GITHUB_TOKEN` — raises GitHub API limits (only used in GitHub-API mode).
- `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `GEMINI_API_KEY` — turns on AI-written explanations and answers. The Gemini default is the `gemini-flash-latest` alias; set `GEMINI_MODEL` (or `LLM_MODEL`) to pin a model. `LLM_BASE_URL` supports any OpenAI-compatible server (Groq, OpenRouter, Ollama). Without a key, the built-in engine still answers every question with evidence.

**Never commit `.env`.** It is already in `.gitignore`.

### VS Code Live Server

Live Server serves the files without the Node server. RepoLens then calls the GitHub API straight from the browser, which GitHub limits to 60 requests an hour. Add a GitHub token on the account page, or use `npm start`.

## For the evaluation

Run RepoLens locally with `npm start` and check that the pill next to the link box says **Git engine**. In that mode everything is computed on this machine from a real `git clone`: nothing is delegated to GitHub's API or any other service, the history is complete, and a repository opened once keeps working offline. Put the LLM key in `.env` and the second pill changes to **Iris + AI**. If the key or the internet is missing, every feature still answers from Git data and says so.

## Deploy to Vercel

1. Import the GitHub repository in Vercel (framework preset: **Other**, no build command).
2. Add environment variables: `GITHUB_TOKEN` (strongly recommended) and, optionally, an LLM key.
3. Deploy. `api/index.js` becomes the serverless function for every `/api/*` route.

On Vercel, RepoLens uses **GitHub-API mode** by default (serverless functions have short time limits). The `/api/github` proxy adds the server's token, so the browser never sees it. Set `REPOLENS_ENABLE_GIT=1` to try the Git engine on Vercel.

## Features by name

| Group | Features |
|---|---|
| Understand the project (Snapshot tab) | Repo Snapshot, Purpose Finder, Stack Detector, Language Mix, Entry Points, Config Guide, Docs Health, Recent Activity |
| Trace how it evolved (Story tab) | Project Story (how it began, chapters, latest and biggest changes), Feature Finder, Bug-fix Tracker, Change Size |
| Read every commit (History, Compare, Files) | Commit Graph, Commit Explainer, Search and Filters (keyword, contributor, date range, file, kind, size), Compare two commits or branches, File Story, Time Machine |
| See how it connects | Dependency Map, Hotspots and Related Changes, Code Owners, Reading Plan, **Ask Iris** (our repository assistant) |

**Roles.** Sign-up asks for name, email, password and a role:
- **Student with class code:** joins a teacher’s class, sees this week’s roadmap step, takes quizzes, tracks Git Academy progress.
- **Hobbyist / Professional:** a workspace of saved repositories with quick links, project tools and a GitHub profile checklist.
- **Teacher:** **Teacher Studio** with classes and join codes, student roster with progress, a six-week course roadmap, a quiz maker with a question bank, a quiz tracker (completion, averages, hardest questions, CSV) and the assignment checker.

**Languages.** English, Urdu (right-to-left), Hindi, Chinese, Japanese and German for menus, headings, buttons and labels (`js/i18n.js`). Repository content stays as it is. Translations were drafted with AI help and should be checked by native speakers.

**Prototype limits.** Accounts, classes, quizzes and results are stored in the browser (`localStorage`), so a teacher and students must use the same browser for the class features. A shared database is the next step.

## How it works

```
index.html  explore.html  learn.html  classroom.html  account.html   the main pages
info.html                         About us, Privacy and security, Cookies and data, Terms of use
settings.html                     Account settings: my information, role, token, download data, delete account
style.css                                                           all styling

js/core.js      shared by every page: helpers, header/footers, accounts, classes and quizzes, URL check, GitHub data
js/i18n.js      the six interface languages
js/analysis.js  the logic: commit graph, explanations, dependency map, NLP chatbot,
                insights, Git lessons, teacher grading (no screen code, unit-tested)
js/explore.js   the Explore page and its nine tabs
js/pages.js     home, Git Academy, Teacher Studio, sign-up and role dashboards (<body data-page> picks one)

server.js       the whole backend: Git engine, GitHub proxy, AI adapter, local web server
api/index.js    3-line entry point Vercel needs; it calls server.js

cli/            optional Python companion (backend.py): clone a repo and chat with Gemini
                in the terminal. See cli/README.md. Not deployed to Vercel.

test.js  package.json  vercel.json  .vercelignore  .gitignore  .env.example  README.md  AI_PROMPT_LOG.md
```

**What AI does and doesn't do:** the commit graph, dependency map, search and every reference come from Git data and source code. The LLM (optional) only rewrites explanations and answers from evidence the app computed, and its commit references are checked against the repository.

## Limits we apply

- Up to 3,000 commits and 30 branches (Git engine); 300 commits per branch (GitHub-API mode). The evaluation limits (100 commits per branch, 10 branches, 50 MB) are well inside these.
- Repositories up to 200 MB including history (both modes). Larger ones get a clear “too large” message.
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
npm test     # Node 22+: 40 unit tests for URL parsing, graph, explanations, dependencies, chatbot rules and grading
```

## AI usage

This project was built with help from AI assistants. The full prompt log, and how each output was reviewed, tested and changed, is in [`AI_PROMPT_LOG.md`](AI_PROMPT_LOG.md).

Shared chats: [Claude chat 1](https://claude.ai/share/02200e3f-b937-4c8d-9c51-3216a9231314) · [Claude chat 2](https://claude.ai/share/5e6755df-7662-42e5-9509-ed63989b2f14)

## Team

Built by **Team Scubatronics** (Muntaha Aatir, Shizza Kashif) for **RASathon 1.0** at Raswars ’26, COMSATS University.
