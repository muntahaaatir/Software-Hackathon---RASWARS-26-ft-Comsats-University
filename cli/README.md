# RepoLens CLI (Python)

A terminal companion to the RepoLens website. It clones a GitHub repository, reads its full history and answers questions about it with Google Gemini, quoting the commits and files it used.

## Set up (once)

```bash
cd cli
python -m pip install -r requirements.txt
```

Create a file called `keys.env` **inside this `cli` folder** (it is git-ignored, so it never goes to GitHub):

```env
GITHUB_TOKEN=your_github_token        # optional for public repos
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=your_gemini_flash_model
```

## Run

```bash
python backend.py
```

Paste a GitHub link when asked. You get a summary (commits, branches, contributors, languages), then you can ask questions such as *“When was the delete feature added?”*. Cloned repositories go to `cli/repo_workspaces/` (git-ignored). Delete that folder any time to free space.

## What it can do

| Function | What it does |
|---|---|
| `validate_github_repo(url)` | Checks the link format and that the repo exists on GitHub |
| `clone_repository(url)` | Clones safely, with size, branch and commit limits |
| `extract_git_history(repo)` | All commits on every branch, with parents and changed files |
| `build_commit_graph(commits)` | Commit graph as React Flow JSON, and as a PNG via matplotlib |
| `get_commit_diff(repo, sha)` / `explain_commit(sha)` | What changed in one commit, explained by Gemini |
| `get_file_history(path)` / `get_file_at_commit(path, sha)` | A file’s history, or its contents at any commit |
| `analyze_dependencies(repo)` | Which file imports which (Python AST, JS/TS imports) |
| `search_repository(query)` | Finds when text was added or removed (`git log -S`) |
| `repository_chat(question)` | Evidence-grounded answers from Gemini |

Limits can be changed with environment variables: `MAX_REPO_SIZE_KB` (default 512000), `MAX_COMMITS` (1000), `MAX_BRANCHES` (50), `MAX_DIFF_CHARS` (12000), `MAX_FILES_ANALYZED` (1000).

This tool runs on your own computer only. The live website on Vercel uses RepoLens’s built-in JavaScript engine instead.
