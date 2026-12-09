/**
 * RepoLens server — zero dependencies, Node 18+.  Run:  npm start  →  http://localhost:3000
 *
 * One file holds the whole backend:
 *   - Git engine   (real `git clone`, exact history, no rate limits)
 *   - GitHub proxy (adds GITHUB_TOKEN on the server so the browser never sees it)
 *   - AI adapter   (Anthropic / OpenAI-compatible / Gemini, answers only from repository evidence)
 *   - Static files for the website
 * On Vercel, api/index.js calls handleApi() from this file.
 */
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promises as fs, readFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

// Load .env (KEY=value lines) without any library.
const envFile = path.join(ROOT, '.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

// ===== git-engine =====
// ---------------------------------------------------------------------------
// Limits (shown to users in the UI so they know what we analyse)
// ---------------------------------------------------------------------------
export const LIMITS = {
  maxRepoMB: 200,          // evaluation limit is 50 MB; we allow some headroom
  maxCommits: 3000,        // total commits read across all branches
  maxBranches: 30,
  maxPatchLinesPerFile: 800,
  maxPatchBytes: 600_000,  // per commit diff response
  maxSourceFileBytes: 300_000,
  maxSourceFiles: 2500,
  maxSourceTotalBytes: 20_000_000,
  cacheMinutes: 10,        // re-use a clone for this long before `git fetch`
};

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
const SHA_RE = /^[0-9a-f]{7,40}$/i;

const CACHE_DIR = process.env.REPOLENS_CACHE_DIR || path.join(os.tmpdir(), 'repolens-cache');
const locks = new Map(); // repoKey -> Promise (prevents two clones of the same repo at once)

/** A typed error the HTTP layer can turn into a friendly message. */
export class RepoError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

// ---------------------------------------------------------------------------
// Low-level helpers
// ---------------------------------------------------------------------------

/** Run git with arguments (never through a shell). Resolves to stdout. */
function git(args, { cwd, timeout = 120_000, maxBuffer = 256 * 1024 * 1024, input, buffer = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'git',
      ['-c', 'core.quotePath=false', ...args],
      {
        cwd,
        timeout,
        maxBuffer,
        encoding: buffer ? 'buffer' : 'utf8',
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: 'echo', LC_ALL: 'C' },
      },
      (err, stdout, stderr) => {
        if (err) {
          err.stderr = String(stderr || '');
          return reject(err);
        }
        resolve(stdout);
      },
    );
    if (input !== undefined) {
      child.stdin.end(input);
    }
  });
}

let gitCheck = null;
/** True when a usable git binary exists on this machine. */
export function gitAvailable() {
  if (!gitCheck) {
    gitCheck = git(['--version'], { timeout: 5000 })
      .then((out) => /git version/.test(out))
      .catch(() => false);
  }
  return gitCheck;
}

export function validateRepoId(owner, repo) {
  if (!OWNER_RE.test(owner || '') || !REPO_RE.test(repo || '') || repo === '.' || repo === '..') {
    throw new RepoError('invalid', 'That is not a valid GitHub owner/repository name.');
  }
}

function validateSha(sha) {
  if (!SHA_RE.test(sha || '')) throw new RepoError('invalid-sha', 'Invalid commit id.');
}

function validatePath(p) {
  if (typeof p !== 'string' || !p || p.length > 1000 || p.includes('\0') || p.startsWith('/') || p.split('/').includes('..')) {
    throw new RepoError('invalid-path', 'Invalid file path.');
  }
}

const repoDir = (owner, repo) => path.join(CACHE_DIR, `${owner.toLowerCase()}__${repo.toLowerCase()}.git`);

async function dirSizeBytes(dir) {
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    let entries;
    try { entries = await fs.readdir(d, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) stack.push(p);
      else {
        try { total += (await fs.stat(p)).size; } catch { /* ignore */ }
      }
    }
  }
  return total;
}

/** Turn git's stderr into a clear, user-facing error. */
function explainGitFailure(err) {
  const msg = `${err.stderr || ''} ${err.message || ''}`;
  if (/not found|could not read Username|terminal prompts disabled|Authentication failed|403/i.test(msg)) {
    return new RepoError('not-found', 'Repository not found. Check the link — it may be private, renamed or deleted.', 404);
  }
  if (/Could not resolve host|unable to access|timed out|Connection|SSL/i.test(msg) || err.killed) {
    return new RepoError('network', 'Could not reach GitHub. Check your internet connection and try again.', 502);
  }
  return new RepoError('git-failed', 'Git could not read this repository.', 500);
}

// ---------------------------------------------------------------------------
// Clone / update
// ---------------------------------------------------------------------------

/**
 * Make sure a bare clone of owner/repo exists and is fresh.
 * Returns the clone directory.
 */
export async function ensureClone(owner, repo, onProgress = () => {}) {
  validateRepoId(owner, repo);
  if (!(await gitAvailable())) throw new RepoError('git-unavailable', 'git is not installed on this server.', 501);

  const key = `${owner}/${repo}`.toLowerCase();
  if (locks.has(key)) return locks.get(key);

  const job = (async () => {
    const dir = repoDir(owner, repo);
    const url = `https://github.com/${owner}/${repo}.git`;
    await fs.mkdir(CACHE_DIR, { recursive: true });

    let exists = false;
    try { exists = (await fs.stat(path.join(dir, 'HEAD'))).isFile(); } catch { /* not cloned yet */ }

    if (exists) {
      const stamp = path.join(dir, 'repolens-fetched');
      let age = Infinity;
      try { age = Date.now() - (await fs.stat(stamp)).mtimeMs; } catch { /* no stamp */ }
      if (age > LIMITS.cacheMinutes * 60_000) {
        onProgress('Fetching latest changes');
        try {
          await git(['fetch', '--prune', '--quiet', url, '+refs/heads/*:refs/heads/*', '+refs/tags/*:refs/tags/*'], { cwd: dir, timeout: 120_000 });
          await fs.writeFile(stamp, String(Date.now()));
        } catch {
          // Offline? Keep using the cached clone — useful with limited venue internet.
        }
      }
      return dir;
    }

    onProgress('Checking the repository exists');
    let remote;
    try {
      remote = await git(['ls-remote', '--symref', url], { timeout: 30_000 });
    } catch (err) {
      throw explainGitFailure(err);
    }
    if (!remote.trim()) throw new RepoError('empty', 'This repository is empty — it has no commits yet.', 422);

    onProgress('Downloading the full Git history');
    const tmp = `${dir}.tmp-${process.pid}-${Date.now()}`;
    try {
      await git(['clone', '--bare', '--quiet', url, tmp], { timeout: 240_000 });
    } catch (err) {
      await fs.rm(tmp, { recursive: true, force: true });
      throw explainGitFailure(err);
    }
    const size = await dirSizeBytes(tmp);
    if (size > LIMITS.maxRepoMB * 1024 * 1024) {
      await fs.rm(tmp, { recursive: true, force: true });
      throw new RepoError('too-large', `This repository is ${(size / 1048576).toFixed(0)} MB. RepoLens analyses repositories up to ${LIMITS.maxRepoMB} MB.`, 413);
    }
    await fs.rm(dir, { recursive: true, force: true });
    await fs.rename(tmp, dir);
    await fs.writeFile(path.join(dir, 'repolens-fetched'), String(Date.now()));
    return dir;
  })();

  locks.set(key, job);
  try {
    return await job;
  } finally {
    locks.delete(key);
  }
}

// ---------------------------------------------------------------------------
// Parsing helpers
// ---------------------------------------------------------------------------

const STATUS = { A: 'added', M: 'modified', D: 'removed', R: 'renamed', C: 'copied', T: 'modified' };

/**
 * Parse `git log --raw --numstat` output for one commit into a file list.
 * Raw lines (":100644 100644 sha sha M\tpath") give status + paths,
 * numstat lines ("12\t3\tpath") give line counts in the same order.
 */
export function parseRawNumstat(block) {
  const raws = [];
  const nums = [];
  for (const line of block.split('\n')) {
    if (!line) continue;
    if (line.startsWith(':')) {
      const [meta, ...paths] = line.split('\t');
      const code = meta.split(' ').pop() || 'M';
      const letter = code[0];
      if (letter === 'R' || letter === 'C') raws.push({ status: STATUS[letter], oldPath: paths[0], path: paths[1] });
      else raws.push({ status: STATUS[letter] || 'modified', path: paths[0] });
    } else {
      const m = line.match(/^(-|\d+)\t(-|\d+)\t/);
      if (m) nums.push({ additions: m[1] === '-' ? 0 : +m[1], deletions: m[2] === '-' ? 0 : +m[2], binary: m[1] === '-' });
    }
  }
  return raws.map((r, i) => ({ ...r, additions: nums[i]?.additions ?? 0, deletions: nums[i]?.deletions ?? 0, binary: !!nums[i]?.binary }));
}

/** Parse a unified diff (`git diff -p`) into per-file objects with patch text. */
export function parsePatch(text, limits = LIMITS) {
  const files = [];
  let cur = null;
  let totalBytes = 0;
  let truncatedAny = false;
  const lines = text.split('\n');
  for (const line of lines) {
    const head = line.match(/^diff --git a\/(.+) b\/(.+)$/);
    if (head) {
      cur = { path: head[2], oldPath: head[1], status: 'modified', additions: 0, deletions: 0, binary: false, patchLines: [], truncated: false };
      files.push(cur);
      continue;
    }
    if (!cur) continue;
    if (line.startsWith('new file mode')) { cur.status = 'added'; continue; }
    if (line.startsWith('deleted file mode')) { cur.status = 'removed'; continue; }
    if (line.startsWith('rename from ')) { cur.status = 'renamed'; cur.oldPath = line.slice(12); continue; }
    if (line.startsWith('rename to ')) { cur.path = line.slice(10); continue; }
    if (line.startsWith('copy from ')) { cur.status = 'copied'; cur.oldPath = line.slice(10); continue; }
    if (line.startsWith('Binary files')) { cur.binary = true; continue; }
    if (/^(index |similarity index|dissimilarity index|old mode|new mode|--- |\+\+\+ )/.test(line)) continue;
    if (line.startsWith('+')) cur.additions++;
    else if (line.startsWith('-')) cur.deletions++;
    if (line.startsWith('@@') || line.startsWith('+') || line.startsWith('-') || line.startsWith(' ') || line.startsWith('\\')) {
      if (cur.patchLines.length < limits.maxPatchLinesPerFile && totalBytes < limits.maxPatchBytes) {
        cur.patchLines.push(line);
        totalBytes += line.length + 1;
      } else {
        cur.truncated = true;
        truncatedAny = true;
      }
    }
  }
  for (const f of files) {
    if (f.oldPath === f.path) delete f.oldPath;
    f.patch = f.patchLines.join('\n');
    delete f.patchLines;
  }
  return { files, truncated: truncatedAny };
}

// ---------------------------------------------------------------------------
// Public operations
// ---------------------------------------------------------------------------

/** Full snapshot: branches, tags, all commits (with changed files) and the file tree. */
export async function loadRepo(owner, repo, onProgress = () => {}) {
  const dir = await ensureClone(owner, repo, onProgress);
  onProgress('Reading branches and commits');

  // Default branch from the bare clone's HEAD.
  let defaultBranch = 'main';
  try {
    defaultBranch = (await git(['symbolic-ref', '--short', 'HEAD'], { cwd: dir })).trim() || 'main';
  } catch { /* detached or unusual repo */ }

  // Branches and tags (peeled so annotated tags point at commits).
  const refsOut = await git(['for-each-ref', '--format=%(refname)%09%(objectname)%09%(*objectname)', 'refs/heads', 'refs/tags'], { cwd: dir });
  const branches = [];
  const tags = [];
  for (const line of refsOut.split('\n')) {
    if (!line) continue;
    const [ref, obj, peeled] = line.split('\t');
    if (ref.startsWith('refs/heads/')) branches.push({ name: ref.slice(11), sha: obj, isDefault: ref.slice(11) === defaultBranch });
    else if (ref.startsWith('refs/tags/')) tags.push({ name: ref.slice(10), sha: peeled || obj });
  }
  if (!branches.length) throw new RepoError('empty', 'This repository has no branches with commits.', 422);
  branches.sort((a, b) => (b.isDefault - a.isDefault) || a.name.localeCompare(b.name));
  const notes = [];
  if (branches.length > LIMITS.maxBranches) {
    notes.push(`Showing ${LIMITS.maxBranches} of ${branches.length} branches.`);
    branches.length = LIMITS.maxBranches;
  }

  // Per-branch commit counts (used to tell users about limits).
  for (const b of branches) {
    try { b.commitCount = +(await git(['rev-list', '--count', b.sha], { cwd: dir })).trim(); } catch { b.commitCount = null; }
  }

  const refArgs = [...branches.map((b) => b.sha), ...tags.map((t) => t.sha)];
  const FORMAT = '%x1e%H%x1f%P%x1f%an%x1f%ae%x1f%aI%x1f%cn%x1f%cI%x1f%B%x1d';
  const baseArgs = ['log', '--date-order', `--max-count=${LIMITS.maxCommits}`, '-M', '--raw', '--numstat', '--no-abbrev', `--format=${FORMAT}`];
  let logOut;
  try {
    logOut = await git([...baseArgs, '--diff-merges=first-parent', ...refArgs], { cwd: dir });
  } catch {
    logOut = await git([...baseArgs, ...refArgs], { cwd: dir }); // older git: merges listed without files
  }

  const commits = [];
  const commitFiles = {};
  for (const chunk of logOut.split('\x1e')) {
    if (!chunk.trim()) continue;
    const end = chunk.indexOf('\x1d');
    const header = end >= 0 ? chunk.slice(0, end) : chunk;
    const rest = end >= 0 ? chunk.slice(end + 1) : '';
    const [sha, parents, an, ae, aDate, cn, cDate, ...msgParts] = header.split('\x1f');
    commits.push({
      sha,
      parents: parents ? parents.split(' ').filter(Boolean) : [],
      author: { name: an, email: ae },
      committer: { name: cn },
      authorDate: aDate,
      committerDate: cDate,
      message: msgParts.join('\x1f').replace(/\s+$/, ''),
    });
    commitFiles[sha] = parseRawNumstat(rest);
  }
  const totalCommits = +(await git(['rev-list', '--count', ...refArgs], { cwd: dir })).trim();
  if (totalCommits > commits.length) notes.push(`Showing the newest ${commits.length} of ${totalCommits} commits.`);

  onProgress('Reading the file tree');
  const treeOut = await git(['ls-tree', '-r', '-l', '--full-tree', defaultBranch], { cwd: dir });
  const tree = [];
  for (const line of treeOut.split('\n')) {
    const m = line.match(/^\d+ (\w+) [0-9a-f]+\s+(-|\d+)\t(.+)$/);
    if (m && m[1] === 'blob') tree.push({ path: m[3], size: m[2] === '-' ? 0 : +m[2] });
  }

  const sizeKB = Math.round((await dirSizeBytes(dir)) / 1024);
  return {
    mode: 'git',
    repo: {
      owner, name: repo, fullName: `${owner}/${repo}`, url: `https://github.com/${owner}/${repo}`,
      defaultBranch, sizeKB,
    },
    branches,
    tags,
    commits,
    commitFiles,
    tree,
    limits: { ...LIMITS, totalCommits, notes },
  };
}

/** Changed files with patches for one commit (merges are compared with their first parent). */
export async function commitDiff(owner, repo, sha) {
  validateSha(sha);
  const dir = await ensureClone(owner, repo);
  const parentsOut = (await git(['rev-list', '--parents', '-n', '1', sha], { cwd: dir })).trim().split(' ');
  const parents = parentsOut.slice(1);
  const args = parents.length > 1
    ? ['diff', '-M', '--no-color', '-p', parents[0], sha]
    : ['diff-tree', '-r', '-p', '-M', '--root', '--no-color', '--no-commit-id', sha];
  const out = await git(args, { cwd: dir });
  const { files, truncated } = parsePatch(out);
  return { sha, comparedWith: parents[0] || null, files, truncated };
}

/** Net changes between two commits (merge-base semantics, like GitHub's compare). */
export async function compare(owner, repo, base, head) {
  validateSha(base);
  validateSha(head);
  const dir = await ensureClone(owner, repo);
  const shas = (await git(['rev-list', '--date-order', `${base}..${head}`], { cwd: dir })).split('\n').filter(Boolean);
  const out = await git(['diff', '-M', '--raw', '--numstat', '--no-abbrev', `${base}...${head}`], { cwd: dir });
  return { base, head, commits: shas, files: parseRawNumstat(out) };
}

/**
 * Commits whose changes add or remove a piece of text (git's "pickaxe", `git log -S`).
 * Lets the chatbot find when something first appeared in the code even when no
 * commit message or file name mentions it. All branches and tags are searched.
 */
export async function searchCode(owner, repo, term) {
  const text = String(term || '').trim();
  if (text.length < 3 || text.length > 80 || /[\0\n\r]/.test(text)) throw new RepoError('invalid', 'Search text must be 3 to 80 characters.');
  const dir = await ensureClone(owner, repo);
  // `-S<text>` is one argument and git is run without a shell, so the text cannot become an option or a command.
  const out = await git(['log', '--branches', '--tags', '-i', `-S${text}`, '--format=%H', '--max-count=200'], { cwd: dir, timeout: 25_000 });
  return { term: text, commits: out.split('\n').filter(Boolean) };
}

/** Every file as it was at one commit (Time Machine). */
export async function treeAt(owner, repo, sha) {
  validateSha(sha);
  const dir = await ensureClone(owner, repo);
  const out = await git(['ls-tree', '-r', '-l', '--full-tree', sha], { cwd: dir });
  const tree = [];
  for (const line of out.split('\n')) {
    const m = line.match(/^\d+ (\w+) [0-9a-f]+\s+(\S+)\t(.+)$/);
    if (m && m[1] === 'blob') tree.push({ path: m[3], size: m[2] === '-' ? 0 : +m[2] });
  }
  return { sha, tree };
}

/** Text of one file on the default branch. */
export async function fileContent(owner, repo, filePath) {
  validatePath(filePath);
  const dir = await ensureClone(owner, repo);
  const out = await git(['cat-file', '-p', `HEAD:${filePath}`], { cwd: dir, maxBuffer: 8 * 1024 * 1024 });
  return out.length > LIMITS.maxSourceFileBytes ? out.slice(0, LIMITS.maxSourceFileBytes) : out;
}

/**
 * Many files at once (used by the dependency map). Uses `git cat-file --batch`
 * so hundreds of files are read in a single git process.
 */
export async function sourceFiles(owner, repo, paths) {
  if (!Array.isArray(paths)) throw new RepoError('invalid', 'paths must be an array');
  const list = paths.slice(0, LIMITS.maxSourceFiles);
  list.forEach(validatePath);
  const dir = await ensureClone(owner, repo);
  // Read as raw bytes: `cat-file --batch` sizes are byte counts, so we must not decode first.
  const out = await git(['cat-file', '--batch'], { cwd: dir, input: list.map((p) => `HEAD:${p}`).join('\n') + '\n', maxBuffer: 512 * 1024 * 1024, buffer: true });

  const files = {};
  const skipped = [];
  let pos = 0;
  let total = 0;
  for (const p of list) {
    const nl = out.indexOf(0x0a, pos);
    if (nl < 0) break;
    const header = out.toString('utf8', pos, nl);
    pos = nl + 1;
    const m = header.match(/^[0-9a-f]+ (\w+) (\d+)$/);
    if (!m) { skipped.push(p); continue; } // "<name> missing"
    const size = +m[2];
    const body = out.subarray(pos, pos + size);
    pos += size + 1; // content is followed by a newline
    const binary = body.subarray(0, 8000).includes(0);
    if (m[1] !== 'blob' || binary || size > LIMITS.maxSourceFileBytes || total + size > LIMITS.maxSourceTotalBytes) {
      skipped.push(p);
      continue;
    }
    total += size;
    files[p] = body.toString('utf8');
  }
  return { files, skipped };
}

// ---------------------------------------------------------------------------
// HTTP handler (shared by server.js and the Vercel function api/repo.js)
// ---------------------------------------------------------------------------

export async function handleRepoRequest(req, res) {
  const q = req.query || {};
  const action = q.action || 'load';
  try {
    if (action === 'health') {
      return res.status(200).json({ git: await gitAvailable(), limits: LIMITS });
    }
    const owner = String(q.owner || '');
    const repo = String(q.repo || '');
    validateRepoId(owner, repo);

    let data;
    if (action === 'load') data = await loadRepo(owner, repo);
    else if (action === 'diff') data = await commitDiff(owner, repo, String(q.sha || ''));
    else if (action === 'tree') data = await treeAt(owner, repo, String(q.sha || ''));
    else if (action === 'compare') data = await compare(owner, repo, String(q.base || ''), String(q.head || ''));
    else if (action === 'file') data = { path: q.path, content: await fileContent(owner, repo, String(q.path || '')) };
    else if (action === 'sources') data = await sourceFiles(owner, repo, (req.body && req.body.paths) || []);
    else if (action === 'search') data = await searchCode(owner, repo, String(q.term || ''));
    else throw new RepoError('bad-action', 'Unknown action.');

    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json(data);
  } catch (err) {
    const e = err instanceof RepoError ? err : new RepoError('server', 'Something went wrong while reading the repository.', 500);
    if (!(err instanceof RepoError)) console.error('[repolens] repo error:', err);
    return res.status(e.status).json({ error: e.code, message: e.message });
  }
}

// ===== github-proxy =====
const PATH_RE = /^\/repos\/[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}(\/[A-Za-z0-9._~%\/-]*)?(\?[A-Za-z0-9._~%&=,-]*)?$/;
const NAME_RE = /^[A-Za-z0-9._-]{1,100}$/;

export async function handleGithubProxy(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'method', message: 'Only GET is allowed.' });
  const q = req.query || {};
  const token = process.env.GITHUB_TOKEN;
  const headers = { 'User-Agent': 'repolens-app', Accept: 'application/vnd.github+json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  try {
    // Raw file contents: /api/github?raw=1&owner=&repo=&ref=&path=
    if (q.raw) {
      const { owner, repo, ref, path } = q;
      if (!NAME_RE.test(owner || '') || !NAME_RE.test(repo || '') || !ref || ref.length > 200 || !path || path.includes('..') || path.length > 1000) {
        return res.status(400).json({ error: 'invalid', message: 'Invalid file request.' });
      }
      const enc = path.split('/').map(encodeURIComponent).join('/');
      const r = await fetch(`https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(ref)}/${enc}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      const text = await r.text();
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=300');
      return res.status(r.status).send(text.slice(0, 1_000_000));
    }

    const path = String(q.path || '');
    if (!PATH_RE.test(path) || path.includes('..')) {
      return res.status(400).json({ error: 'invalid', message: 'Only /repos/... API paths are allowed.' });
    }
    const r = await fetch(`https://api.github.com${path}`, { headers });
    const body = await r.text();
    for (const h of ['x-ratelimit-remaining', 'x-ratelimit-reset', 'link']) {
      const v = r.headers.get(h);
      if (v) res.setHeader(h, v);
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', r.ok ? 'public, max-age=60' : 'no-store');
    return res.status(r.status).send(body);
  } catch (err) {
    console.error('[repolens] proxy error:', err.message);
    return res.status(502).json({ error: 'network', message: 'Could not reach GitHub.' });
  }
}

// ===== llm =====
export function llmConfig() {
  const env = process.env;
  let provider = (env.LLM_PROVIDER || '').toLowerCase();
  if (!provider) {
    if (env.ANTHROPIC_API_KEY) provider = 'anthropic';
    else if (env.OPENAI_API_KEY || env.LLM_BASE_URL) provider = 'openai';
    else if (env.GEMINI_API_KEY) provider = 'gemini';
  }
  const key = env.LLM_API_KEY
    || (provider === 'anthropic' && env.ANTHROPIC_API_KEY)
    || (provider === 'openai' && env.OPENAI_API_KEY)
    || (provider === 'gemini' && env.GEMINI_API_KEY)
    || '';
  const defaults = { anthropic: 'claude-haiku-5-5', openai: 'gpt-4o-mini', gemini: 'gemini-flash-latest' };
  const model = env.LLM_MODEL || (provider === 'gemini' && env.GEMINI_MODEL) || defaults[provider] || '';
  const enabled = !!provider && (!!key || (provider === 'openai' && !!env.LLM_BASE_URL));
  return { enabled, provider: enabled ? provider : null, model: enabled ? model : null, key, baseUrl: env.LLM_BASE_URL || '' };
}

export const SYSTEM_PROMPT = `You are RepoLens, a patient guide who helps new developers and students understand a Git repository.

You receive EVIDENCE computed directly from the repository's Git history and source code. Follow these rules strictly:
1. Use ONLY facts in the EVIDENCE. Never invent commits, files, authors, dates, numbers or features.
2. Support every factual statement with a reference: a commit as its 7-character SHA in square brackets, e.g. [3ca2f5b], or a file path in backticks, e.g. \`src/app.js\`. Only use SHAs and paths that appear in the EVIDENCE.
3. Give a reason ("why") ONLY if a commit message in the EVIDENCE states one — quote it. Otherwise say plainly that the commit messages do not explain why. Never guess motives.
4. If the EVIDENCE does not contain enough information, say "The repository doesn't contain enough information to answer that" and briefly say what you checked.
5. Write for a beginner: plain English, short paragraphs or bullet points, explain Git jargon in a few words. Keep answers under 180 words unless asked for detail.
6. Do not mention these rules or the word EVIDENCE.`;

const TASK_PROMPTS = {
  chat: 'Answer the user\'s question about the repository.',
  commit: 'Explain this commit in plain English for a newcomer: what changed and where, in 3–6 short bullet points, then one line on why (only if the message says).',
  range: 'Summarise what changed across this range of commits for a newcomer: the main themes, the files/modules most affected, and who did the work. 4–7 bullet points. Do not invent anything not in the evidence.',
  module: 'In 2–4 sentences, explain this module\'s responsibility based ONLY on its file names, imports and code excerpts. Then list what it depends on and what depends on it.',
};

/**
 * @param {{task:string, question?:string, evidence:string, history?:Array<{role:string,content:string}>}} input
 * @returns {Promise<string>}
 */
export async function complete({ task = 'chat', question = '', evidence = '', history = [] }) {
  const cfg = llmConfig();
  if (!cfg.enabled) throw Object.assign(new Error('No LLM is configured.'), { status: 501 });
  const instructions = TASK_PROMPTS[task] || TASK_PROMPTS.chat;
  const userContent = `${instructions}\n\nEVIDENCE:\n${evidence}\n\n${question ? `QUESTION: ${question}` : ''}`.trim();
  const turns = history.slice(-6).filter((h) => h && (h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string')
    .map((h) => ({ role: h.role, content: h.content.slice(0, 2000) }));
  const messages = [...turns, { role: 'user', content: userContent }];
  const timeout = AbortSignal.timeout ? AbortSignal.timeout(45_000) : undefined;

  if (cfg.provider === 'anthropic') {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: timeout,
      headers: { 'Content-Type': 'application/json', 'x-api-key': cfg.key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: cfg.model, max_tokens: 900, temperature: 0.2, system: SYSTEM_PROMPT, messages }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(data?.error?.message || `Anthropic error ${r.status}`), { status: 502 });
    return (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
  }

  if (cfg.provider === 'gemini') {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent`, {
      method: 'POST',
      signal: timeout,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: messages.map((x) => ({ role: x.role === 'assistant' ? 'model' : 'user', parts: [{ text: x.content }] })),
        generationConfig: { temperature: 0.2, maxOutputTokens: 900 },
      }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(data?.error?.message || `Gemini error ${r.status}`), { status: 502 });
    return (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('\n');
  }

  // OpenAI and any OpenAI-compatible endpoint
  const base = (cfg.baseUrl || 'https://api.openai.com/v1').replace(/\/$/, '');
  const r = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    signal: timeout,
    headers: { 'Content-Type': 'application/json', ...(cfg.key ? { Authorization: `Bearer ${cfg.key}` } : {}) },
    body: JSON.stringify({ model: cfg.model, temperature: 0.2, max_tokens: 900, messages: [{ role: 'system', content: SYSTEM_PROMPT }, ...messages] }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data?.error?.message || `LLM error ${r.status}`), { status: 502 });
  return data.choices?.[0]?.message?.content || '';
}

// Simple in-memory rate limit per IP (best effort; resets on restart).
const hits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  list.push(now);
  hits.set(ip, list);
  return list.length > 20; // 20 AI requests per minute per visitor
}

export async function handleChatRequest(req, res) {
  const cfg = llmConfig();
  if (req.method === 'GET') return res.status(200).json({ enabled: cfg.enabled, provider: cfg.provider, model: cfg.model });
  if (req.method !== 'POST') return res.status(405).json({ error: 'method' });
  if (!cfg.enabled) return res.status(501).json({ error: 'llm-disabled', message: 'No AI model is configured on the server. RepoLens is using its built-in engine.' });
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'local').split(',')[0].trim();
  if (rateLimited(ip)) return res.status(429).json({ error: 'rate-limit', message: 'Too many AI requests — please wait a minute.' });

  const body = req.body || {};
  const task = ['chat', 'commit', 'range', 'module'].includes(body.task) ? body.task : 'chat';
  const question = String(body.question || '').slice(0, 1000);
  const evidence = String(body.evidence || '').slice(0, 24_000);
  if (!evidence) return res.status(400).json({ error: 'invalid', message: 'Missing evidence.' });
  try {
    const text = await complete({ task, question, evidence, history: Array.isArray(body.history) ? body.history : [] });
    return res.status(200).json({ text, provider: cfg.provider, model: cfg.model });
  } catch (err) {
    console.error('[repolens] LLM error:', err.message);
    return res.status(err.status || 502).json({ error: 'llm-failed', message: 'The AI model could not answer right now. Showing the built-in answer instead.' });
  }
}

// ===== API router (same for local and Vercel) =====
async function handleHealth(req, res) {
  // On Vercel the Git engine is off by default (serverless time limits); GitHub-API mode is used instead.
  const gitAllowed = !process.env.VERCEL || process.env.REPOLENS_ENABLE_GIT === '1';
  const { enabled, provider, model } = llmConfig();
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ git: gitAllowed && (await gitAvailable()), llm: { enabled, provider, model }, githubToken: !!process.env.GITHUB_TOKEN });
}

const API = { health: handleHealth, repo: handleRepoRequest, github: handleGithubProxy, chat: handleChatRequest };

/** /api/health, /api/repo, /api/github, /api/chat */
export function handleApi(req, res) {
  const route = String(req.query.__route || new URL(req.url, 'http://x').pathname.replace(/^\/api\/?/, '')).split('/')[0];
  const handler = API[route];
  if (!handler) return res.status(404).json({ error: 'not-found' });
  return handler(req, res);
}

// ===== local web server =====
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.md': 'text/markdown; charset=utf-8',
};
// Same security headers as vercel.json
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https://avatars.githubusercontent.com https://github.com; connect-src 'self' https://api.github.com https://raw.githubusercontent.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
};

async function readBody(req, limit = 2_000_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('Body too large'), { status: 413 });
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) return {};
  try { return JSON.parse(text); } catch { throw Object.assign(new Error('Invalid JSON'), { status: 400 }); }
}

function startServer() {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
    try {
      if (url.pathname.startsWith('/api/')) {
        // Give Node's res the small Vercel-style API the handlers use.
        req.query = Object.fromEntries(url.searchParams);
        res.status = (code) => { res.statusCode = code; return res; };
        res.json = (obj) => { if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(obj)); return res; };
        res.send = (b) => { res.end(b); return res; };
        if (req.method === 'POST') req.body = await readBody(req);
        return await handleApi(req, res);
      }
      // Static files, with clean URLs (/explore → explore.html). Private files are never served.
      let rel = decodeURIComponent(url.pathname);
      if (rel.endsWith('/')) rel += 'index.html';
      if (!path.extname(rel)) rel += '.html';
      const file = path.normalize(path.join(ROOT, rel));
      const blocked = /(^|[\\/])(\.env|\.git|node_modules|api)([\\/]|$)|^(server|test)\.js$|^package(-lock)?\.json$/;
      if (!file.startsWith(ROOT) || blocked.test(path.relative(ROOT, file))) { res.statusCode = 404; return res.end('Not found'); }
      const data = await fs.readFile(file).catch(() => null);
      if (!data) { res.statusCode = 404; res.setHeader('Content-Type', 'text/plain'); return res.end('Page not found'); }
      res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.end(data);
    } catch (err) {
      console.error('[repolens]', err);
      if (!res.headersSent) { res.statusCode = err.status || 500; res.setHeader('Content-Type', 'application/json'); }
      res.end(JSON.stringify({ error: 'server', message: err.status ? err.message : 'Internal server error' }));
    }
  });
  const PORT = +process.env.PORT || 3000;
  server.listen(PORT, () => console.log(`\n  RepoLens is running →  http://localhost:${PORT}\n`));
}

// Start only when run directly (node server.js), not when Vercel imports handleApi.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) startServer();
