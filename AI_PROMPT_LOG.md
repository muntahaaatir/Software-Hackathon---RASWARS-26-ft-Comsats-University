# AI usage record — Gitwise (RASathon 1.0)

The rules require a complete record of AI assistance: the tool, the prompts, the responses, and how the output was **modified, tested and integrated**. Each session below links to the shared chat. Where no link is available, the exact prompts are copied.

> **Team:** add every AI session you use (Claude, ChatGPT, Copilot, Cursor …) as a new entry, and fill in the “Our review” sections in your own words. Judges look for evidence that we reviewed and improved the output instead of accepting it blindly.

---

## Session 1 — Git setup and the first build of Gitwise

- **Tool:** Claude (claude.ai), Claude Opus model
- **Date:** 8 December 2026 (Day 2 — development sprint)
- **Shared chat link:** `PASTE THE SHARE LINK HERE` (claude.ai → Share chat)

### Prompts (exact text)

1. Uploaded the problem statement PDF and the resources file, then asked:
   > I am participating in a software hackathon, this is the problem statement and following are the mandatory features to be included. I am sharing URL's for layout and visual inspiration, we will train the AI model well using NLP and maybe LLM. [list of inspiration sites] [rulebook text] We will be using vercel to deploy, VS code for code, and this is our github repository but it is mandatory to do commits. Tell me when is it best to make commits and how can I include them in my VS code so they get pushed … How can I make it private for now

2. Follow-ups while setting up Git in VS Code (screenshots attached): “Publishing this folder to github is the best option?”, “What commit to push first?”, “explain simply”, and two requests to fix the `git config user.email` command.

3. The build request:
   > Start building the website now. I need separate files for vs code, not zipped. Following are the inspirational websites for visual layout: https://askdev.ai/ https://explaingithub.com/ https://intl.nothing.tech/ https://pitch.com/ https://arc.net/ https://resend.com/ https://parwaaz-lab-saanssat.vercel.app/ (the front page only)
   > It must include the following features:
   > 1) tell the user whether the URL link of repo is valid or invalid
   > 2) use from their given repos, both optional + manadatory
   > 3) commits graph
   > 4) Simplified explanation of commits in detail yet summarised
   > 5) dependecy graph which file is dependent on which
   > 6) what changed in this specific commit
   > 7) Chatbot should tell in detail about the overall repository as well as specific commits.
   > 8) Additional features have extra marks if they give meaningful info
   > 9) chatbot will explain commits, click a commit and it will tell u info. U can ask anything abt the repo, for example when and in which commit was ths feature added.
   > 10) we need to include features that help developers and beginners + students naviagte github, git, and everything related to this. … We can also include features for teachers/professors … Make it like a business model and add a personal approach to it. In the website, include account creation and login system as well as footer

### What the AI produced

- Advice on when to commit, how to connect the VS Code folder to the existing GitHub repository, and how to make it private.
- The full Gitwise code base (all files listed in the README; later merged into fewer files on request). The AI read the problem statement first and built against sections 3.1–3.5 and 5. It also cloned the two provided repositories (Book-Store-Project and jstack) inside its sandbox to test against real data.

### How the AI tested its own output in that session

- Ran the Git engine on both sample repositories: 6 branches and 33 commits for Book-Store, 102 commits for jstack.
- Checked that the graph is topologically ordered and that every merge has an edge to each parent.
- Compared “unmerged branches” against `git branch --no-merged`.
- Asked the chatbot judge-style questions (selected commit, range, module, “find it yourself”, and an unanswerable “why” question). Fixed issues it found: wrong “earliest commit”, “CORS” mis-read as a branch question, empty “top contributor” answer, lockfiles skewing explanations.
- Tested GitHub-API mode against a mocked GitHub API built from the real clone; the result was the same graph as the Git engine.
- Drove every page in headless Chrome (landing, explore tabs, chat, map, learn, classroom, sign-up, log-in) and fixed the bugs found: date formatting, a hidden graph node, map scaling, and form submission.
- 20 unit tests (`npm test`) pass.

### Our review, changes and testing (team: fill this in)

- What we read and understood: …
- What we changed and why: …
- What we tested ourselves (which repositories, which questions): …
- Problems we found and fixed: …

---

## Session 2 — …

- **Tool:**
- **Link / prompts:**
- **What we changed:**

## Session 1 (continued) — making the code base compact

- **Prompt:** “Give me a short summary of all these files and why so many?” then “Try to make the files very direct and compact, too many files are a cluster”
- **What the AI did:** merged 56 files into 19 without removing features: all browser logic into `js/core.js`, `js/analysis.js`, `js/explore.js` and `js/pages.js`; the whole backend into `server.js` (Vercel uses `api/index.js`); log-in and account into one page; all tests into `test.js`. Re-ran the unit tests and the browser tests after merging.

## Session 3: rename, redesign and Python CLI (8 Dec 2026)

**Prompt (summary):** Deploy-ready changes; remove junk from our Python backend; rename the project to something creative for students, teachers, hobbyists and beginners in software and electronics; professional colour theme that looks less "vibe coded"; remove the logo; an opening animation like the Prototype Lab panel on our Parwaaz Lab site with a tagline; proper navigation; footer tabs for Privacy + Cookies & Data Storage, Terms of Use and About Team Scubatronics (our own text).

**What the AI produced:** renamed Gitwise to RepoLens; new palette (navy, copper, cool grey) and IBM Plex fonts; animated signal panel with scrambling Git verbs and a ticker; new header tabs and footer; `info.html` with About, Privacy and Terms tabs written to match what the app actually stores; a "Why put your project on GitHub" section; hobbyist audience; `.ino` (Arduino) support in the dependency map; our `backend.py` moved to `cli/` with requirements and README, `Downloads` paths fixed, caches and cloned repos removed.

**How we checked it:** 20 unit tests pass; pages screenshotted on desktop and mobile in light and dark themes; privacy text checked against the code (local storage only, no cookies). TEAM: add your own review notes here.

## Session 4: RepoLens feature set, roles, Teacher Studio, languages (8 Dec 2026)

**Prompt (summary):** Rename to RepoLens. A developer should understand what any public repo does, how it was built, how components connect, how it evolved and where to find things. Our list: overview, AI summary, purpose detector, tech stack, statistics, language distribution, folder explorer, entry points, config files, documentation health, timeline, recent activity, commit graph with all commits explained, search, contributor and date filters, file history, compare commits and branches, six interface languages, how the project began, latest changes, large vs small changes, chronological story, when a feature was introduced, structure at a past commit, related changes, bug fixes. Name the features and remove repetition. Roles at sign-up (Student with class code, Hobbyist/Professional, Teacher), each with different features; teacher page with roadmap, lesson content, quiz maker, quiz tracker and student tracking. Light professional theme with dark accents, a named chatbot, feature links in an upper footer and all links in the lower footer.

**What the AI produced:** 23 named features in four groups; new Explore tabs (Snapshot, Story, Compare, Files with File Story and Time Machine) and new History filters (kind, size); chatbot named Iris; accounts with three roles and class codes; Teacher Studio (classes, roadmap, quiz maker, quiz tracker, assignment checker, lab activities); student and hobbyist dashboards; language switcher (`js/i18n.js`); separate Cookies and data storage page; two-level footer.

**How we checked it:** 30 unit tests pass (new ones cover stack detection, docs health, entry points, story, Feature Finder, File Story with renames, branch comparison and translation coverage). End-to-end browser test: teacher signs up, creates a class and a quiz, a student signs up with the code and takes it, and the tracker shows the result. Real Book-Store repo checked in every tab, in English, Urdu and Japanese. TEAM: add your own review notes, and ask native speakers to check the translations.

## Session 5: Parwaaz Lab look, landing page rebuild (9 Dec 2026)

**Prompt (summary):** Use the front-page aesthetics of our Parwaaz Lab site (screenshots supplied), keep it light, change the tagline, keep the font and word animation the same, remove small decorative markers, add a proper description and mission, remove “mandatory/optional” labels and the repeated Book Store repo, remove pricing, make it cinematic, keep log in available at the side at all times.

**What the AI produced:** new palette and fonts matched by eye from the screenshots (DM Serif Display, Space Grotesk, IBM Plex Sans, Space Mono, Archivo for the big word), new tagline “Every repository has a story. We help you read it.”, the navy word panel with outline/filled word changes and ticker, About and Mission section, four numbered feature sections that rise into view, roles band, Why GitHub band, “Evidence first, AI second” box, striped navy footer, and a side Log in · Sign up tab that opens a sliding panel on every page. Pricing, the transit map, tags and status dots were removed.

**How we checked it:** 30 unit tests pass; every page and Explore tab screenshotted on desktop and mobile with no console errors. TEAM: the fonts were matched from screenshots, not from the Parwaaz Lab source code; compare them side by side.

## Session 6: organisation and beginner explanations (9 Dec 2026)

**Prompt (summary):** The word animation should fill the first screen; remove hackathon references from the site; more detailed, simpler descriptions for beginners instead of bullet pointers; log in in the top footer too; explain the dashboard under the welcome; move settings (my info, delete account) to their own page linked from the footer; explain security and how files are handled in the privacy page; make the information tools interactive and well structured; shorter footer; less clutter overall.

**What the AI produced:** full-screen opening with the tagline; plain-language sections (Start here, What RepoLens is, four features as short paragraphs, roles, Why GitHub); new settings page; dashboards rebuilt as one column with an explanation; Explore side menu grouped by question with an explanation at the top of every tool; interactive Snapshot (click a language to list its files, click a tool to learn what it does, open each docs check to see why it matters); expanded Privacy and security page; three-column footer with Log in and Sign up in its top band.

**How we checked it:** 30 unit tests pass; sign-up, dashboard, settings, Explore and privacy pages screenshotted with no console errors. TEAM: add your own review notes.
