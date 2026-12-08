/** Gitwise — shared browser code: helpers, settings, header/footer, accounts, URL check, GitHub data. */

// ===== util =====
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

/** Mark a string as already-safe HTML. */
export const raw = (s) => ({ __html: String(s ?? '') });

const render = (v) => {
  if (v == null || v === false) return '';
  if (Array.isArray(v)) return v.map(render).join('');
  if (typeof v === 'object' && '__html' in v) return v.__html;
  return esc(v);
};

/** Tagged template: html`<p>${userText}</p>` escapes every value unless wrapped in raw(). */
export function html(strings, ...values) {
  let out = '';
  strings.forEach((s, i) => {
    out += s;
    if (i < values.length) out += render(values[i]);
  });
  return raw(out);
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** Replace an element's content with an html`` result. */
export function mount(el, tpl) {
  if (el) el.innerHTML = render(tpl);
}

export const shortSha = (sha) => String(sha || '').slice(0, 7);
export const plural = (n, w, p = `${w}s`) => `${n} ${n === 1 ? w : p}`;
export const fmtNum = (n) => Number(n || 0).toLocaleString();

export function fmtDate(iso, opts = { year: 'numeric', month: 'short', day: 'numeric' }) {
  const d = new Date(iso);
  if (Number.isNaN(+d)) return '';
  return opts.timeStyle ? d.toLocaleString(undefined, opts) : d.toLocaleDateString(undefined, opts);
}

export function relTime(iso) {
  const t = Date.parse(iso);
  if (!t) return '';
  const s = Math.round((Date.now() - t) / 1000);
  const steps = [[60, 'second'], [60, 'minute'], [24, 'hour'], [30, 'day'], [12, 'month'], [Infinity, 'year']];
  let v = s;
  for (const [k, unit] of steps) {
    if (Math.abs(v) < k) return `${v} ${unit}${v === 1 ? '' : 's'} ago`;
    v = Math.round(v / k);
  }
  return '';
}

export function debounce(fn, ms = 200) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export const store = {
  get(key, fallback = null) {
    try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
  },
  remove(key) { try { localStorage.removeItem(key); } catch { /* ignore */ } },
};

/** Brief message at the bottom of the screen (announced to screen readers). */
export function toast(message, kind = 'info') {
  let host = $('#toasts');
  if (!host) {
    host = document.createElement('div');
    host.id = 'toasts';
    host.setAttribute('role', 'status');
    host.setAttribute('aria-live', 'polite');
    document.body.append(host);
  }
  const el = document.createElement('div');
  el.className = `toast toast-${kind}`;
  el.textContent = message;
  host.append(el);
  setTimeout(() => el.remove(), 4200);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Copied');
  } catch {
    toast('Could not copy — select the text and press Ctrl+C', 'error');
  }
}

/**
 * Render answer text: a safe subset of Markdown plus reference chips.
 *   [[c:sha]] commit   [[f:path]] file   [[m:module]] module
 * @param {string} text
 * @param {{commit?:(sha)=>string, file?:(p)=>string, module?:(id)=>string}} labels
 */
export function renderRich(text, labels = {}) {
  const lines = esc(text).split('\n');
  const out = [];
  let list = null;
  let code = null;
  const inline = (s) => s
    .replace(/\[\[c:([0-9a-f]{7,40})\]\]/g, (_, sha) => `<button type="button" class="ref ref-commit" data-commit="${sha}" title="Open commit ${sha.slice(0, 7)}">${labels.commit ? labels.commit(sha) : sha.slice(0, 7)}</button>`)
    .replace(/\[\[f:([^\]]+)\]\]/g, (_, p) => `<button type="button" class="ref ref-file" data-file="${p}" title="${p}">${p.split('/').pop()}</button>`)
    .replace(/\[\[m:([^\]]*)\]\]/g, (_, id) => `<button type="button" class="ref ref-module" data-module="${id}">${id || '(root)'}</button>`)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])_([^_]+)_(?=[\s.,)]|$)/g, '$1<em>$2</em>');
  for (const line of lines) {
    if (line.startsWith('```')) {
      if (code) { out.push(`<pre><code>${code.join('\n')}</code></pre>`); code = null; } else code = [];
      continue;
    }
    if (code) { code.push(line); continue; }
    const li = line.match(/^\s*[-*]\s+(.*)$/) || line.match(/^\s*\d+\.\s+(.*)$/);
    if (li) {
      if (!list) { list = []; }
      list.push(`<li>${inline(li[1])}</li>`);
      continue;
    }
    if (list) { out.push(`<ul>${list.join('')}</ul>`); list = null; }
    if (/^#{1,4}\s/.test(line)) out.push(`<p><strong>${inline(line.replace(/^#+\s/, ''))}</strong></p>`);
    else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push(`<ul>${list.join('')}</ul>`);
  if (code) out.push(`<pre><code>${code.join('\n')}</code></pre>`);
  return raw(out.join(''));
}

/** Download text as a file (CSV exports etc.). */
export function download(filename, text, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ===== config =====
export const APP_NAME = 'Gitwise';

/** Repositories provided by the RASathon organisers (shown as one-click examples). */
export const SAMPLE_REPOS = [
  { url: 'https://github.com/JosephDoUrden/Book-Store-Project', label: 'Book Store Project', tag: 'mandatory' },
  { url: 'https://github.com/upstash/jstack', label: 'jstack', tag: 'optional' },
];

/** Colours used for branch lanes and modules (CSS variables from styles.css). */
export const LINE_COLORS = ['var(--line-1)', 'var(--line-2)', 'var(--line-3)', 'var(--line-4)', 'var(--line-5)', 'var(--line-6)'];

// ===== auth =====
const USERS = 'gitwise_users';
const SESSION = 'gitwise_session';
const ATTEMPTS = 'gitwise_login_attempts';
const ITERATIONS = 210_000;

export const ROLES = {
  student: { label: 'Student', blurb: 'Learning Git for class or a first project' },
  developer: { label: 'Developer', blurb: 'Joining a team or exploring open source' },
  teacher: { label: 'Teacher', blurb: 'Teaching Git and reviewing student repositories' },
};

const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));

async function hashPassword(password, saltB64, iterations = ITERATIONS) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(saltB64), iterations }, key, 256);
  return b64(bits);
}

/** Compare without stopping at the first difference (avoids timing hints). */
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const users = () => store.get(USERS, {});
const normEmail = (e) => String(e || '').trim().toLowerCase();

export function passwordStrength(pw) {
  const p = String(pw || '');
  let score = 0;
  if (p.length >= 8) score++;
  if (p.length >= 12) score++;
  if (/[a-z]/.test(p) && /[A-Z]/.test(p)) score++;
  if (/\d/.test(p)) score++;
  if (/[^A-Za-z0-9]/.test(p)) score++;
  const label = ['Too short', 'Weak', 'Fair', 'Good', 'Strong', 'Very strong'][score];
  return { score, label };
}

/** @returns {Promise<{ok:true, user}|{ok:false, error:string, field?:string}>} */
export async function signUp({ name, email, password, role }) {
  name = String(name || '').trim();
  email = normEmail(email);
  if (name.length < 2) return { ok: false, field: 'name', error: 'Enter your name (at least 2 characters).' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { ok: false, field: 'email', error: 'Enter a valid email address.' };
  if (String(password).length < 8) return { ok: false, field: 'password', error: 'Use at least 8 characters.' };
  if (passwordStrength(password).score < 2) return { ok: false, field: 'password', error: 'Add a number, a capital letter or a symbol to make it stronger.' };
  if (!ROLES[role]) return { ok: false, field: 'role', error: 'Choose how you will use Gitwise.' };
  const all = users();
  if (all[email]) return { ok: false, field: 'email', error: 'An account with this email already exists. Log in instead.' };
  const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
  all[email] = { name, email, role, salt, hash: await hashPassword(password, salt), iterations: ITERATIONS, createdAt: new Date().toISOString() };
  store.set(USERS, all);
  startSession(email, true);
  return { ok: true, user: publicUser(all[email]) };
}

export async function logIn({ email, password, remember = true }) {
  email = normEmail(email);
  const attempts = store.get(ATTEMPTS, {});
  const a = attempts[email] || { count: 0, until: 0 };
  if (a.until > Date.now()) return { ok: false, error: `Too many attempts. Try again in ${Math.ceil((a.until - Date.now()) / 1000)} seconds.` };
  const u = users()[email];
  // Hash even when the user doesn't exist so both cases take similar time.
  const hash = await hashPassword(String(password || ''), u?.salt || b64(new Uint8Array(16)), u?.iterations || ITERATIONS);
  if (!u || !safeEqual(hash, u.hash)) {
    a.count++;
    if (a.count >= 5) { a.until = Date.now() + 30_000 * 2 ** Math.min(a.count - 5, 4); }
    attempts[email] = a;
    store.set(ATTEMPTS, attempts);
    return { ok: false, error: 'Email or password is incorrect.' };
  }
  delete attempts[email];
  store.set(ATTEMPTS, attempts);
  startSession(email, remember);
  return { ok: true, user: publicUser(u) };
}

function startSession(email, remember) {
  const token = b64(crypto.getRandomValues(new Uint8Array(24)));
  const session = { email, token, expires: Date.now() + (remember ? 30 : 1) * 86_400_000 };
  store.set(SESSION, session);
}

export function logOut() {
  store.remove(SESSION);
}

const publicUser = (u) => ({ name: u.name, email: u.email, role: u.role, createdAt: u.createdAt });

/** The logged-in user, or null. */
export function currentUser() {
  const s = store.get(SESSION);
  if (!s || s.expires < Date.now()) return null;
  const u = users()[s.email];
  return u ? publicUser(u) : null;
}

export function updateProfile(changes) {
  const me = currentUser();
  if (!me) return null;
  const all = users();
  const u = all[me.email];
  if (changes.name && changes.name.trim().length >= 2) u.name = changes.name.trim();
  if (changes.role && ROLES[changes.role]) u.role = changes.role;
  store.set(USERS, all);
  return publicUser(u);
}

/** Per-user saved data (saved repos, lesson progress, classes). */
export function userData() {
  const me = currentUser();
  return me ? store.get(`gitwise_data_${me.email}`, { savedRepos: [], progress: {}, classes: [] }) : null;
}

export function saveUserData(data) {
  const me = currentUser();
  if (me) store.set(`gitwise_data_${me.email}`, data);
}

export function deleteAccount() {
  const me = currentUser();
  if (!me) return;
  const all = users();
  delete all[me.email];
  store.set(USERS, all);
  store.remove(`gitwise_data_${me.email}`);
  logOut();
}

// ===== url =====
const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;

// First path segments on github.com that are GitHub pages, not user accounts.
const RESERVED = new Set([
  'about', 'apps', 'codespaces', 'collections', 'contact', 'customer-stories', 'enterprise', 'events',
  'explore', 'features', 'issues', 'join', 'login', 'logout', 'marketplace', 'new', 'notifications',
  'orgs', 'organizations', 'pricing', 'pulls', 'search', 'security', 'settings', 'site', 'sponsors',
  'team', 'topics', 'trending', 'readme', 'users',
]);

const fail = (reason) => ({ valid: false, reason });

/**
 * Parse anything a user might paste: full URLs, URLs with /tree/branch,
 * `.git` clone URLs, SSH URLs, `github.com/owner/repo`, or just `owner/repo`.
 * @param {string} input
 * @returns {{valid:true, owner:string, repo:string, fullName:string, url:string, note?:string} | {valid:false, reason:string}}
 */
export function parseRepoUrl(input) {
  let s = String(input ?? '').trim();
  if (!s) return fail('Paste a GitHub repository link, for example https://github.com/owner/repo');
  if (s.length > 300) return fail('That link is too long to be a GitHub repository URL.');
  if (/\s/.test(s)) return fail('A link cannot contain spaces.');

  let owner;
  let repo;
  let extra = [];

  const ssh = s.match(/^git@github\.com:([^/]+)\/([^/]+?)\/?$/i);
  if (ssh) {
    [, owner, repo] = ssh;
  } else {
    s = s.replace(/^git\+/, '');
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
      if (/^(www\.)?github\.com\//i.test(s)) s = `https://${s}`;
      else if (/^[^/\s:]+\/[^/\s:]+\/?$/.test(s) && !/^[^/]*\.[a-z]{2,}\//i.test(s)) s = `https://github.com/${s}`;
      else return fail("That doesn't look like a GitHub link. It should start with https://github.com/");
    }
    let u;
    try {
      u = new URL(s);
    } catch {
      return fail('That is not a valid web address.');
    }
    if (!['https:', 'http:', 'git:', 'ssh:'].includes(u.protocol)) return fail('Use an https:// link.');
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'gist.github.com') return fail('That is a Gist, not a repository.');
    if (host !== 'github.com') return fail(`Only GitHub repositories are supported (this link is on "${u.hostname}").`);
    const parts = u.pathname.split('/').filter(Boolean).map((p) => {
      try { return decodeURIComponent(p); } catch { return p; }
    });
    if (parts.length === 0) return fail('That is the GitHub homepage. Add /owner/repository to the link.');
    if (parts.length === 1) return fail(`The link is missing the repository name. Expected https://github.com/${parts[0]}/repository-name`);
    [owner, repo, ...extra] = parts;
  }

  repo = repo.replace(/\.git$/i, '');
  if (RESERVED.has(owner.toLowerCase())) return fail('That link points to a GitHub page, not a repository.');
  if (!OWNER_RE.test(owner)) return fail(`"${owner}" is not a valid GitHub username (letters, numbers and single hyphens only).`);
  if (!REPO_RE.test(repo) || repo === '.' || repo === '..') return fail(`"${repo}" is not a valid repository name.`);

  const result = {
    valid: true,
    owner,
    repo,
    fullName: `${owner}/${repo}`,
    url: `https://github.com/${owner}/${repo}`,
  };
  if (extra.length) result.note = 'The link points inside the repository — Gitwise will analyse the whole repository.';
  return result;
}

// ===== repo-client =====
export class RepoLoadError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const TOKEN_KEY = 'gitwise_github_token';
export const getUserToken = () => { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; } };
export const setUserToken = (t) => { try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch { /* storage blocked */ } };

let healthJob = null;
/** What our server supports: { git, llm:{enabled,provider,model}, githubToken } or null on static hosting. */
export function serverHealth() {
  if (!healthJob) {
    healthJob = fetch('/api/health', { headers: { Accept: 'application/json' } })
      .then((r) => (r.ok && (r.headers.get('content-type') || '').includes('json') ? r.json() : null))
      .catch(() => null);
  }
  return healthJob;
}

async function readJson(res) {
  const type = res.headers.get('content-type') || '';
  if (!type.includes('json')) return null;
  try { return await res.json(); } catch { return null; }
}

/** Run async tasks with limited concurrency. */
async function pool(items, limit, worker, onProgress) {
  let next = 0;
  let done = 0;
  const run = async () => {
    while (next < items.length) {
      const i = next++;
      await worker(items[i], i);
      done++;
      onProgress?.(done, items.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
}

// ---------------------------------------------------------------------------
// Git engine (our server)
// ---------------------------------------------------------------------------

export class GitClient {
  constructor(owner, repo) {
    this.owner = owner;
    this.repo = repo;
    this.mode = 'git';
    this.maxSourceFiles = 2500;
  }

  url(params) {
    const q = new URLSearchParams({ owner: this.owner, repo: this.repo, ...params });
    return `/api/repo?${q}`;
  }

  async call(params, body) {
    let res;
    try {
      res = await fetch(this.url(params), body
        ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
        : { headers: { Accept: 'application/json' } });
    } catch {
      throw new RepoLoadError('network', 'Could not reach the Gitwise server. Is it still running?');
    }
    const data = await readJson(res);
    if (!res.ok) throw new RepoLoadError(data?.error || 'server', data?.message || `Server error (${res.status}).`);
    return data;
  }

  load() { return this.call({ action: 'load' }); }
  async commitDetail(sha) { return { ...(await this.call({ action: 'diff', sha })), patchesIncluded: true }; }
  compare(base, head) { return this.call({ action: 'compare', base, head }); }
  async sources(paths) { return this.call({ action: 'sources' }, { paths }); }
}

// ---------------------------------------------------------------------------
// GitHub REST API
// ---------------------------------------------------------------------------

const STATUS_MAP = { added: 'added', removed: 'removed', modified: 'modified', renamed: 'renamed', copied: 'copied', changed: 'modified', unchanged: 'modified' };
const normalizeFiles = (files = []) => files.map((x) => ({
  path: x.filename,
  ...(x.previous_filename ? { oldPath: x.previous_filename } : {}),
  status: STATUS_MAP[x.status] || 'modified',
  additions: x.additions || 0,
  deletions: x.deletions || 0,
  binary: !x.patch && x.changes === 0 && x.status !== 'renamed',
  truncated: !x.patch && x.changes > 0,
  patch: x.patch || '',
}));

export class GitHubApiClient {
  constructor(owner, repo, { proxy = false } = {}) {
    this.owner = owner;
    this.repo = repo;
    this.proxy = proxy;
    this.mode = 'api';
    this.maxSourceFiles = 600;
    this.rate = { remaining: null, reset: null };
  }

  base() { return `/repos/${this.owner}/${this.repo}`; }

  async gh(path) {
    const token = getUserToken();
    const url = this.proxy ? `/api/github?path=${encodeURIComponent(path)}` : `https://api.github.com${path}`;
    const headers = { Accept: 'application/vnd.github+json' };
    if (!this.proxy && token) headers.Authorization = `Bearer ${token}`;
    let res;
    try {
      res = await fetch(url, { headers });
    } catch {
      throw new RepoLoadError('network', 'Could not reach GitHub. Check your internet connection.');
    }
    const remaining = res.headers.get('x-ratelimit-remaining');
    if (remaining !== null) this.rate = { remaining: +remaining, reset: +res.headers.get('x-ratelimit-reset') * 1000 };
    const data = await readJson(res);
    if (res.ok) return { data, link: res.headers.get('link') };
    if (res.status === 404) throw new RepoLoadError('not-found', 'Repository not found. It may be private, renamed or deleted.');
    if (res.status === 409) throw new RepoLoadError('empty', 'This repository is empty — it has no commits yet.');
    if ((res.status === 403 || res.status === 429) && (this.rate.remaining === 0 || /rate limit/i.test(data?.message || ''))) {
      const when = this.rate.reset ? new Date(this.rate.reset).toLocaleTimeString() : 'later';
      throw new RepoLoadError('rate-limit', `GitHub's hourly request limit was reached (resets at ${when}). Add a GitHub token in Settings, or run Gitwise with its local server.`);
    }
    throw new RepoLoadError('github', data?.message || `GitHub returned an error (${res.status}).`);
  }

  async raw(ref, path) {
    const enc = path.split('/').map(encodeURIComponent).join('/');
    const url = this.proxy
      ? `/api/github?raw=1&owner=${encodeURIComponent(this.owner)}&repo=${encodeURIComponent(this.repo)}&ref=${encodeURIComponent(ref)}&path=${encodeURIComponent(path)}`
      : `https://raw.githubusercontent.com/${this.owner}/${this.repo}/${encodeURIComponent(ref)}/${enc}`;
    const res = await fetch(url);
    if (!res.ok) return null;
    return res.text();
  }

  async load(onProgress = () => {}) {
    onProgress('Checking the repository');
    const { data: meta } = await this.gh(this.base());
    this.defaultRef = meta.default_branch;
    const notes = [];
    if (meta.size > 1024 * 1024) throw new RepoLoadError('too-large', `This repository is about ${Math.round(meta.size / 1024)} MB. Gitwise analyses repositories up to 1 GB in GitHub mode.`);
    if (meta.size > 50 * 1024) notes.push(`This repository is ${Math.round(meta.size / 1024)} MB — larger than the 50 MB evaluation limit, so loading may be slow.`);

    onProgress('Reading branches');
    const { data: branchList } = await this.gh(`${this.base()}/branches?per_page=100`);
    if (!branchList.length) throw new RepoLoadError('empty', 'This repository has no branches with commits.');
    let branches = branchList.map((b) => ({ name: b.name, sha: b.commit.sha, isDefault: b.name === meta.default_branch }))
      .sort((a, b) => (b.isDefault - a.isDefault) || a.name.localeCompare(b.name));
    if (branches.length > 30) { notes.push(`Showing 30 of ${branches.length} branches.`); branches = branches.slice(0, 30); }
    let tags = [];
    try { tags = (await this.gh(`${this.base()}/tags?per_page=100`)).data.map((t) => ({ name: t.name, sha: t.commit.sha })); } catch { /* optional */ }

    // Commits of every branch (up to 300 per branch). Shared history is fetched once.
    const seen = new Map();
    let fullDefault = true;
    for (let bi = 0; bi < branches.length; bi++) {
      const b = branches[bi];
      onProgress(`Reading commits of ${b.name} (${bi + 1}/${branches.length})`);
      for (let page = 1; page <= 3; page++) {
        const { data } = await this.gh(`${this.base()}/commits?sha=${encodeURIComponent(b.sha)}&per_page=100&page=${page}`);
        let overlap = false;
        for (const x of data) {
          if (seen.has(x.sha)) { overlap = true; continue; }
          seen.set(x.sha, {
            sha: x.sha,
            parents: x.parents.map((p) => p.sha),
            author: { name: x.commit.author?.name || x.author?.login || 'unknown', email: x.commit.author?.email || '', login: x.author?.login || null, avatar: x.author?.avatar_url || null },
            committer: { name: x.commit.committer?.name || '' },
            authorDate: x.commit.author?.date,
            committerDate: x.commit.committer?.date || x.commit.author?.date,
            message: x.commit.message,
          });
        }
        if (data.length < 100) break;
        if (page === 3) { if (b.isDefault) fullDefault = false; notes.push(`Branch ${b.name}: showing its newest 300 commits.`); }
        if (overlap && fullDefault && !b.isDefault) break;
      }
    }

    onProgress('Reading the file tree');
    const { data: treeData } = await this.gh(`${this.base()}/git/trees/${encodeURIComponent(meta.default_branch)}?recursive=1`);
    if (treeData.truncated) notes.push('The file tree is very large; GitHub returned only part of it.');
    const tree = treeData.tree.filter((t) => t.type === 'blob').map((t) => ({ path: t.path, size: t.size || 0 }));

    return {
      mode: 'api',
      repo: {
        owner: this.owner, name: this.repo, fullName: meta.full_name, url: meta.html_url, defaultBranch: meta.default_branch,
        description: meta.description, stars: meta.stargazers_count, forks: meta.forks_count, license: meta.license?.spdx_id || null,
        createdAt: meta.created_at, pushedAt: meta.pushed_at, sizeKB: meta.size, avatar: meta.owner?.avatar_url, topics: meta.topics || [],
      },
      branches,
      tags,
      commits: [...seen.values()],
      commitFiles: null,
      tree,
      limits: { notes, perBranch: 300 },
    };
  }

  async commitDetail(sha) {
    const { data } = await this.gh(`${this.base()}/commits/${sha}`);
    let files = normalizeFiles(data.files);
    let comparedWith = data.parents?.[0]?.sha || null;
    // For merges, compare against the first parent so the change list is meaningful.
    if ((data.parents || []).length > 1) {
      try {
        const cmp = await this.gh(`${this.base()}/compare/${data.parents[0].sha}...${sha}`);
        files = normalizeFiles(cmp.data.files);
      } catch { /* keep what we have */ }
    }
    return { sha, comparedWith, files, truncated: files.length >= 300, patchesIncluded: true };
  }

  async compare(base, head) {
    const { data } = await this.gh(`${this.base()}/compare/${base}...${head}`);
    return { base, head, commits: (data.commits || []).map((x) => x.sha), files: normalizeFiles(data.files).map(({ patch, ...rest }) => rest) };
  }

  async sources(paths, onProgress) {
    const files = {};
    const skipped = [];
    const list = paths.slice(0, this.maxSourceFiles);
    if (paths.length > list.length) skipped.push(...paths.slice(list.length));
    await pool(list, 8, async (p) => {
      const text = await this.raw(this.defaultRef || 'HEAD', p).catch(() => null);
      if (text == null || text.slice(0, 8000).includes('\0')) skipped.push(p);
      else files[p] = text;
    }, onProgress);
    return { files, skipped };
  }

  /** Fetch the changed-file list of every commit (needed for search, hotspots, history). */
  async indexCommits(order, commitFiles, onProgress) {
    const todo = order.filter((c) => !commitFiles[c.sha]).slice(0, 500);
    await pool(todo, 6, async (c) => {
      if (this.rate.remaining !== null && this.rate.remaining < 5) return; // keep a little budget for the user
      try {
        const d = await this.commitDetail(c.sha);
        commitFiles[c.sha] = d.files.map(({ patch, ...rest }) => rest);
      } catch { /* skip this commit */ }
    }, onProgress);
  }
}

/** Pick the best client for this deployment. */
export async function createClient(owner, repo) {
  const health = await serverHealth();
  if (health?.git) return new GitClient(owner, repo);
  return new GitHubApiClient(owner, repo, { proxy: !!health });
}

/**
 * Quick existence check for the "valid / invalid" indicator (one GitHub request).
 * @returns {Promise<{exists:boolean, reason?:string, info?:object}>}
 */
export async function checkRepoExists(owner, repo) {
  const health = await serverHealth();
  const client = new GitHubApiClient(owner, repo, { proxy: !!health });
  try {
    const { data } = await client.gh(client.base());
    return { exists: true, info: { fullName: data.full_name, description: data.description, stars: data.stargazers_count, defaultBranch: data.default_branch, sizeKB: data.size, empty: data.size === 0 } };
  } catch (e) {
    if (e.code === 'not-found') return { exists: false, reason: 'No public repository at this address. It may be private, renamed or deleted.' };
    return { exists: null, reason: e.code === 'rate-limit' ? 'Link looks valid (GitHub limit reached, so existence was not checked).' : 'Link looks valid (could not reach GitHub to confirm).' };
  }
}

// ===== layout =====
export const LOGO = `<svg class="logo-mark" viewBox="0 0 32 32" aria-hidden="true"><path d="M7 4v24" stroke="var(--line-1)" stroke-width="3.5" stroke-linecap="round"/><path d="M7 20c0-6 4-8 10-8h8" stroke="var(--line-2)" stroke-width="3.5" fill="none" stroke-linecap="round"/><circle cx="7" cy="20" r="4.2" fill="var(--paper)" stroke="var(--ink)" stroke-width="2.4"/><circle cx="25" cy="12" r="4.2" fill="var(--paper)" stroke="var(--ink)" stroke-width="2.4"/></svg>`;

const NAV = [
  { href: 'explore.html', label: 'Explore a repo' },
  { href: 'learn.html', label: 'Git Academy' },
  { href: 'classroom.html', label: 'For teachers' },
  { href: 'index.html#pricing', label: 'Pricing' },
];

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  store.set('gitwise_theme', theme);
}

export function initLayout() {
  const saved = store.get('gitwise_theme');
  applyTheme(saved || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));

  const page = location.pathname.split('/').pop() || 'index.html';
  const user = currentUser();
  mount($('#site-header'), html`
    <a class="skip-link" href="#main">Skip to content</a>
    <nav class="site-nav" aria-label="Main">
      <a class="brand" href="index.html">${{ __html: LOGO }}<span>Gitwise</span></a>
      <button class="nav-toggle btn btn-small btn-quiet" type="button" aria-expanded="false" aria-controls="nav-links">Menu</button>
      <div class="nav-links" id="nav-links">
        ${NAV.map((n) => html`<a href="${n.href}" ${page === n.href || page === n.href.replace('.html', '') ? { __html: 'aria-current="page"' } : ''}>${n.label}</a>`)}
        <span class="nav-spacer"></span>
        <button class="icon-btn theme-btn" type="button" aria-label="Switch light/dark theme" title="Switch theme">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9z" fill="currentColor"/></svg>
        </button>
        ${user
          ? html`<a class="nav-user" href="account.html" title="Your account"><span class="avatar">${user.name.slice(0, 1).toUpperCase()}</span><span>${user.name.split(' ')[0]}</span><span class="role-tag">${ROLES[user.role]?.label}</span></a>
                 <button class="btn btn-quiet" type="button" data-logout>Log out</button>`
          : html`<a class="btn btn-quiet" href="account.html">Log in</a><a class="btn btn-primary" href="account.html?mode=signup">Create account</a>`}
      </div>
    </nav>`);

  mount($('#site-footer'), html`
    <div class="footer-inner">
      <div class="footer-brand">
        <a class="brand" href="index.html">${{ __html: LOGO }}<span>Gitwise</span></a>
        <p>Read any GitHub repository like a map. Built for new developers, students and the teachers who guide them.</p>
      </div>
      <div class="footer-cols">
        <div><h4>Product</h4><a href="explore.html">Explore a repo</a><a href="explore.html#history">Commit graph</a><a href="explore.html#map">Dependency map</a><a href="explore.html#ask">Ask the repo</a></div>
        <div><h4>Learn</h4><a href="learn.html">Git Academy</a><a href="learn.html#fixes">Undo a mistake</a><a href="learn.html#cheatsheet">Cheat sheet</a><a href="learn.html#glossary">Glossary</a></div>
        <div><h4>Educators</h4><a href="classroom.html">Classroom tools</a><a href="classroom.html#checker">Assignment checker</a><a href="index.html#pricing">Classroom plan</a></div>
        <div><h4>Company</h4><a href="index.html#story">Our story</a><a href="index.html#ai">How we use AI</a><a href="account.html">Your account</a></div>
      </div>
    </div>
    <div class="footer-base">
      <p>© ${new Date().getFullYear()} Gitwise. Made for RASathon 1.0 at Raswars ’26, COMSATS University.</p>
      <p>Repository data comes from GitHub. Gitwise is not affiliated with GitHub.</p>
    </div>`);

  $('.theme-btn')?.addEventListener('click', () => applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
  $('[data-logout]')?.addEventListener('click', () => { logOut(); location.href = 'index.html'; });
  const toggle = $('.nav-toggle');
  toggle?.addEventListener('click', () => {
    const open = toggle.getAttribute('aria-expanded') !== 'true';
    toggle.setAttribute('aria-expanded', String(open));
    $('#nav-links').classList.toggle('open', open);
  });
}

// Draw the header/footer on every page (skipped when tests run in Node).
if (typeof document !== 'undefined') initLayout();
