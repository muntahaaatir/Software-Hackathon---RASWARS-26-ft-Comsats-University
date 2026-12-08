import { LANGUAGES, currentLang, setLang, startTranslation } from './i18n.js';

/** RepoLens — shared browser code: helpers, settings, header/footer, accounts, URL check, GitHub data. */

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
export const APP_NAME = 'RepoLens';

/** Repositories provided by the RASathon organisers (shown as one-click examples). */
export const SAMPLE_REPOS = [
  { url: 'https://github.com/JosephDoUrden/Book-Store-Project', label: 'Book Store Project' },
  { url: 'https://github.com/upstash/jstack', label: 'jstack' },
];

/** Colours used for branch lanes and modules (CSS variables from styles.css). */
export const LINE_COLORS = ['var(--line-1)', 'var(--line-2)', 'var(--line-3)', 'var(--line-4)', 'var(--line-5)', 'var(--line-6)'];

// ===== auth =====
const USERS = 'repolens_users';
const SESSION = 'repolens_session';
const ATTEMPTS = 'repolens_login_attempts';
const ITERATIONS = 210_000;

export const ROLES = {
  student: { label: 'Student', blurb: 'Learning Git in a class, with a class code from your teacher' },
  maker: { label: 'Hobbyist / Professional', blurb: 'Building your own software or electronics projects' },
  teacher: { label: 'Teacher', blurb: 'Teaching Git and tracking a class' },
};
const LEGACY_ROLE = { developer: 'maker' };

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
export async function signUp({ name, email, password, role, classCode = '' }) {
  name = String(name || '').trim();
  email = normEmail(email);
  if (name.length < 2) return { ok: false, field: 'name', error: 'Enter your name (at least 2 characters).' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { ok: false, field: 'email', error: 'Enter a valid email address.' };
  if (String(password).length < 8) return { ok: false, field: 'password', error: 'Use at least 8 characters.' };
  if (passwordStrength(password).score < 2) return { ok: false, field: 'password', error: 'Add a number, a capital letter or a symbol to make it stronger.' };
  if (!ROLES[role]) return { ok: false, field: 'role', error: 'Choose how you will use RepoLens.' };
  const code = normCode(classCode);
  if (role === 'student' && code && !getClass(code)) return { ok: false, field: 'classCode', error: 'No class has this code. Check it with your teacher, or leave it empty and join later.' };
  const all = users();
  if (all[email]) return { ok: false, field: 'email', error: 'An account with this email already exists. Log in instead.' };
  const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
  all[email] = { name, email, role, salt, hash: await hashPassword(password, salt), iterations: ITERATIONS, createdAt: new Date().toISOString(),
    ...(role === 'student' && code ? { classCode: code, joinedAt: new Date().toISOString() } : {}) };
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

const publicUser = (u) => ({ name: u.name, email: u.email, role: LEGACY_ROLE[u.role] || u.role, createdAt: u.createdAt, classCode: u.classCode || null, joinedAt: u.joinedAt || null });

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
  if ('classCode' in changes) {
    if (changes.classCode) { u.classCode = changes.classCode; u.joinedAt = new Date().toISOString(); } else { delete u.classCode; delete u.joinedAt; }
  }
  store.set(USERS, all);
  return publicUser(u);
}

/** Per-user saved data (saved repos, lesson progress, classes). */
export function userData() {
  const me = currentUser();
  return me ? store.get(`repolens_data_${me.email}`, { savedRepos: [], progress: {}, classes: [] }) : null;
}

export function saveUserData(data) {
  const me = currentUser();
  if (me) store.set(`repolens_data_${me.email}`, data);
}

export function deleteAccount() {
  const me = currentUser();
  if (!me) return;
  const all = users();
  delete all[me.email];
  store.set(USERS, all);
  store.remove(`repolens_data_${me.email}`);
  logOut();
}

// ===== classes =====
// Teacher Studio data: classes with a join code, quizzes, and students' quiz attempts.
// Prototype: kept in this browser's storage, like accounts. A shared database is the next step.
const CLASSES = 'repolens_classes';
const ATTEMPTS_KEY = 'repolens_quiz_attempts';
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const normCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
const classes = () => store.get(CLASSES, {});

export function getClass(code) { return classes()[normCode(code)] || null; }

export function teacherClasses() {
  const me = currentUser();
  return me ? Object.values(classes()).filter((c) => c.teacher === me.email).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) : [];
}

export function createClass({ name, subject = '' }) {
  const me = currentUser();
  if (!me || me.role !== 'teacher') return { ok: false, error: 'Only teacher accounts can create classes.' };
  name = String(name || '').trim();
  if (name.length < 2) return { ok: false, error: 'Give the class a name, for example “BSCS 3A – Git lab”.' };
  const all = classes();
  let code;
  do code = Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => CODE_CHARS[b % CODE_CHARS.length]).join(''); while (all[code]);
  all[code] = { code, name, subject: String(subject).trim(), teacher: me.email, teacherName: me.name, createdAt: new Date().toISOString(), week: 1, quizzes: [] };
  store.set(CLASSES, all);
  return { ok: true, cls: all[code] };
}

export function updateClass(code, changes) {
  const all = classes();
  const c = all[normCode(code)];
  const me = currentUser();
  if (!c || !me || c.teacher !== me.email) return null;
  Object.assign(c, changes);
  store.set(CLASSES, all);
  return c;
}

export function deleteClass(code) {
  const all = classes();
  const me = currentUser();
  if (!all[code] || all[code].teacher !== me?.email) return;
  delete all[code];
  store.set(CLASSES, all);
  store.set(ATTEMPTS_KEY, store.get(ATTEMPTS_KEY, []).filter((a) => a.code !== code));
}

/** Students who joined with this code, with their lesson progress. */
export function classRoster(code) {
  return Object.values(users()).filter((u) => u.classCode === code && (LEGACY_ROLE[u.role] || u.role) === 'student').map((u) => ({
    name: u.name, email: u.email, joinedAt: u.joinedAt, progress: store.get(`repolens_data_${u.email}`, {}).progress || {},
  })).sort((a, b) => a.name.localeCompare(b.name));
}

export function removeStudent(code, email) {
  const me = currentUser();
  if (getClass(code)?.teacher !== me?.email) return;
  const all = users();
  if (all[email]?.classCode === code) { delete all[email].classCode; delete all[email].joinedAt; store.set(USERS, all); }
}

export function joinClass(code) {
  const c = getClass(code);
  if (!c) return { ok: false, error: 'No class has this code. Check it with your teacher.' };
  updateProfile({ classCode: c.code });
  return { ok: true, cls: c };
}

export function saveQuiz(code, quiz) {
  const all = classes();
  const c = all[code];
  if (!c || c.teacher !== currentUser()?.email) return null;
  const q = { id: quiz.id || `q${Date.now().toString(36)}`, title: quiz.title, questions: quiz.questions, due: quiz.due || null, createdAt: quiz.createdAt || new Date().toISOString() };
  c.quizzes = [q, ...c.quizzes.filter((x) => x.id !== q.id)];
  store.set(CLASSES, all);
  return q;
}

export function deleteQuiz(code, id) {
  const all = classes();
  if (all[code]?.teacher !== currentUser()?.email) return;
  all[code].quizzes = all[code].quizzes.filter((q) => q.id !== id);
  store.set(CLASSES, all);
  store.set(ATTEMPTS_KEY, store.get(ATTEMPTS_KEY, []).filter((a) => a.quizId !== id));
}

export function recordAttempt({ code, quizId, answers, score, total }) {
  const me = currentUser();
  if (!me) return;
  const list = store.get(ATTEMPTS_KEY, []);
  list.push({ code, quizId, email: me.email, name: me.name, answers, score, total, at: new Date().toISOString() });
  store.set(ATTEMPTS_KEY, list.slice(-5000));
}

export function quizAttempts({ code, quizId, email } = {}) {
  return store.get(ATTEMPTS_KEY, []).filter((a) => (!code || a.code === code) && (!quizId || a.quizId === quizId) && (!email || a.email === email));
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
  if (extra.length) result.note = 'The link points inside the repository — RepoLens will analyse the whole repository.';
  return result;
}

// ===== repo-client =====
export class RepoLoadError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const TOKEN_KEY = 'repolens_github_token';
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
      throw new RepoLoadError('network', 'Could not reach the RepoLens server. Is it still running?');
    }
    const data = await readJson(res);
    if (!res.ok) throw new RepoLoadError(data?.error || 'server', data?.message || `Server error (${res.status}).`);
    return data;
  }

  load() { return this.call({ action: 'load' }); }
  async commitDetail(sha) { return { ...(await this.call({ action: 'diff', sha })), patchesIncluded: true }; }
  compare(base, head) { return this.call({ action: 'compare', base, head }); }
  async sources(paths) { return this.call({ action: 'sources' }, { paths }); }
  treeAt(sha) { return this.call({ action: 'tree', sha }); }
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
      throw new RepoLoadError('rate-limit', `GitHub's hourly request limit was reached (resets at ${when}). Add a GitHub token in Settings, or run RepoLens with its local server.`);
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
    if (meta.size > 1024 * 1024) throw new RepoLoadError('too-large', `This repository is about ${Math.round(meta.size / 1024)} MB. RepoLens analyses repositories up to 1 GB in GitHub mode.`);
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

  async treeAt(sha) {
    const { data } = await this.gh(`${this.base()}/git/trees/${sha}?recursive=1`);
    return { sha, tree: data.tree.filter((t) => t.type === 'blob').map((t) => ({ path: t.path, size: t.size || 0 })), truncated: !!data.truncated };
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

const SAMPLE = 'explore.html?repo=JosephDoUrden%2FBook-Store-Project';

/** Every RepoLens feature, grouped by the question it answers (landing page catalogue and footers). */
export const FEATURES = [
  { group: 'Understand the project', items: [
    ['Repo Snapshot', 'overview', 'Files, folders, commits, branches and contributors at a glance.'],
    ['Purpose Finder', 'overview', 'What the project does, from its README, description and code.'],
    ['Stack Detector', 'overview', 'Languages, frameworks and libraries, each with the file that proves it.'],
    ['Language Mix', 'overview', 'Share of each programming language, as a chart.'],
    ['Entry Points', 'overview', 'Where the program starts, so you know what to read first.'],
    ['Config Guide', 'overview', 'Important settings files explained in one line each.'],
    ['Docs Health', 'overview', 'Whether the README, licence, setup steps and tests exist.'],
  ] },
  { group: 'Trace how it evolved', items: [
    ['Project Story', 'story', 'The history as chapters: how it began, what came next, what changed last.'],
    ['Feature Finder', 'story', 'Ask when something was added and get the earliest commit.'],
    ['Recent Activity', 'overview', 'Whether the project is active, and what changed recently.'],
    ['Change Size', 'history', 'Spot the large and small changes in the history.'],
    ['Bug-fix Tracker', 'story', 'Every commit that fixed a bug, in one list.'],
  ] },
  { group: 'Read every commit', items: [
    ['Commit Graph', 'history', 'Every branch and merge, drawn from real Git data.'],
    ['Commit Explainer', 'history', 'Author, date, message, changed files and a plain-English explanation.'],
    ['Search and Filters', 'history', 'By keyword, contributor, date range, file, kind and size.'],
    ['Compare', 'compare', 'Any two commits or two branches, side by side.'],
    ['File Story', 'files', 'Every commit that changed one file, with who and when.'],
    ['Time Machine', 'files', 'Browse the project’s folders as they were at any commit.'],
  ] },
  { group: 'See how it connects', items: [
    ['Dependency Map', 'map', 'Which file and module depends on which, plus front-end to back-end calls.'],
    ['Hotspots and Related Changes', 'insights', 'Files changed most, and files that always change together.'],
    ['Code Owners', 'insights', 'Who knows each part of the code best.'],
    ['Reading Plan', 'guide', 'A step-by-step order to read an unfamiliar project.'],
    ['Ask Iris', 'ask', 'Our assistant answers questions about the repo, with the proof linked.'],
  ] },
];
export const featureHref = (tab) => `${SAMPLE}#${tab}`;

const NAV = [
  { href: 'explore.html', label: 'Explore a repo' },
  { href: 'index.html#features', label: 'What it does' },
  { href: 'learn.html', label: 'Git Academy' },
  { href: 'classroom.html', label: 'Teacher Studio' },
  { href: 'info.html#about', label: 'About us' },
];

const FOOTER_BAND = [
  ['Repo Snapshot', featureHref('overview')], ['Project Story', featureHref('story')], ['Feature Finder', featureHref('story')],
  ['Compare branches', featureHref('compare')], ['Time Machine', featureHref('files')], ['Dependency Map', featureHref('map')],
  ['Ask Iris', featureHref('ask')], ['Teacher Studio', 'classroom.html'], ['Git Academy', 'learn.html'],
];

const FOOTER = [
  { title: 'Explore', links: [
    ['explore.html', 'Explore a repository'], [featureHref('overview'), 'Snapshot'], [featureHref('story'), 'Story'], [featureHref('history'), 'Commit history'],
    [featureHref('compare'), 'Compare'], [featureHref('files'), 'Files and Time Machine'], [featureHref('map'), 'Dependency map'], [featureHref('insights'), 'Insights'], [featureHref('ask'), 'Ask Iris'] ] },
  { title: 'Learn', links: [
    ['learn.html', 'Git Academy'], ['learn.html#explainer', 'Command explainer'], ['learn.html#coach', 'Commit message coach'],
    ['learn.html#fixes', 'Undo a mistake'], ['learn.html#cheatsheet', 'Cheat sheet'], ['learn.html#glossary', 'Glossary'], ['index.html#why', 'Why GitHub'] ] },
  { title: 'Teach', links: [
    ['classroom.html#classes', 'Teacher Studio'], ['classroom.html#roadmap', 'Course roadmap'], ['classroom.html#quizzes', 'Quiz maker'],
    ['classroom.html#tracker', 'Quiz tracker'], ['classroom.html#checker', 'Assignment checker'], ['classroom.html#kit', 'Lab activities'] ] },
  { title: 'Account', links: [
    ['account.html?mode=signup', 'Create account'], ['account.html?mode=login', 'Log in'], ['account.html', 'Your dashboard'],
    ['index.html#join', 'Roles'] ] },
  { title: 'RepoLens', links: [
    ['info.html#about', 'About Team Scubatronics'], ['info.html#privacy', 'Privacy policy'], ['info.html#cookies', 'Cookies and data storage'],
    ['info.html#terms', 'Terms of use'], ['index.html#ai', 'How we use AI'] ] },
];


const langSelect = (id) => html`<label class="sr-only" for="${id}">Language</label><select class="lang-select" id="${id}" translate="no">${LANGUAGES.map((l) => html`<option value="${l.code}" ${l.code === currentLang() ? raw('selected') : ''}>${l.name}</option>`)}</select>`;

export function initLayout() {

  const page = location.pathname.split('/').pop().replace('.html', '') || 'index';
  const current = (href) => {
    const [file, hash] = href.split('#');
    if (file.replace('.html', '') !== page) return false;
    return hash ? location.hash === `#${hash}` : !(page === 'index' && location.hash);
  };
  const user = currentUser();
  mount($('#site-header'), html`
    <a class="skip-link" href="#main">Skip to content</a>
    <nav class="site-nav" aria-label="Main">
      <a class="brand" href="index.html" translate="no"><span class="brand-name">RepoLens</span><span class="brand-team">Team Scubatronics</span></a>
      <button class="nav-toggle btn btn-small btn-quiet" type="button" aria-expanded="false" aria-controls="nav-links">Menu</button>
      <div class="nav-links" id="nav-links">
        <div class="nav-tabs">
          ${NAV.map((n) => html`<a href="${n.href}" ${current(n.href) ? raw('aria-current="page"') : ''}>${n.label}</a>`)}
        </div>
        <span class="nav-spacer"></span>
        <a class="btn btn-outline btn-small" href="${featureHref('ask')}">Ask Iris</a>
        ${langSelect('lang-top')}
      </div>
    </nav>`);

  mount($('#site-footer'), html`
    <div class="footer-stripes" aria-hidden="true"></div>
    <div class="footer-band">
      <span class="band-title">Popular tools</span>
      <nav aria-label="Popular tools">${FOOTER_BAND.map(([label, href]) => html`<a href="${href}">${label}</a>`)}</nav>
    </div>
    <div class="footer-inner">
      <div class="footer-brand">
        <a class="brand" href="index.html" translate="no"><span class="brand-name">RepoLens</span><span class="brand-team">Team Scubatronics</span></a>
        <p>Every repository has a story. RepoLens helps students, teachers, hobbyists and professionals read it, with the evidence for every answer.</p>
        ${langSelect('lang-foot')}
      </div>
      <div class="footer-cols">
        ${FOOTER.map((col) => html`<div><h4>${col.title}</h4>${col.links.map(([href, label]) => html`<a href="${href}">${label}</a>`)}</div>`)}
      </div>
    </div>
    <div class="footer-base">
      <p>© ${new Date().getFullYear()} Team Scubatronics, Lahore</p>
      <p>Built for RASathon 1.0, Raswars ’26, COMSATS University</p>
      <p>No cookies · No ad trackers</p>
      <p>Repository data from GitHub. Not affiliated with GitHub.</p>
    </div>`);

  // Account: a tab on the side of every page. Logged out it opens the sign-up / log-in panel.
  const side = document.createElement('div');
  side.className = 'side-account';
  side.innerHTML = user
    ? `<a class="side-tab" href="account.html"><span class="avatar" translate="no">${esc(user.name.slice(0, 1).toUpperCase())}</span><span>${esc(user.name.split(' ')[0])}</span></a><button class="side-out" type="button" data-logout>Log out</button>`
    : '<button class="side-tab" type="button" data-side-open>Log in · Sign up</button>';
  document.body.append(side);
  side.querySelector('[data-side-open]')?.addEventListener('click', () => openAuth());

  $$('[data-logout]').forEach((b) => b.addEventListener('click', () => { logOut(); location.href = 'index.html'; }));
  $$('.lang-select').forEach((sel) => sel.addEventListener('change', (e) => { setLang(e.target.value); $$('.lang-select').forEach((x) => { x.value = e.target.value; }); }));
  const toggle = $('.nav-toggle');
  toggle?.addEventListener('click', () => {
    const open = toggle.getAttribute('aria-expanded') !== 'true';
    toggle.setAttribute('aria-expanded', String(open));
    $('#nav-links').classList.toggle('open', open);
  });
  addEventListener('hashchange', () => $$('.nav-tabs a').forEach((a) => (current(a.getAttribute('href')) ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'))));
  startTranslation();
}

// ===== auth card (landing page and account page) =====
const ROLE_FEATURES = {
  student: ['Join your class with a code', 'Your teacher’s weekly roadmap and quizzes', 'Git Academy progress and the commit message coach'],
  maker: ['A workspace of your repositories', 'Snapshot, Story, Compare and Time Machine for each', 'GitHub profile checklist'],
  teacher: ['Classes with join codes and a student roster', 'Six-week roadmap, quiz maker and quiz tracker', 'Assignment checker for student repositories'],
};

export function authCard() {
  return html`
    <div class="auth-card">
      <div class="auth-tabs seg" role="group" aria-label="Log in or create an account">
        <button type="button" id="tab-login" data-mode="login" aria-pressed="false">Log in</button>
        <button type="button" id="tab-signup" data-mode="signup" aria-pressed="true">Create account</button>
      </div>
      <form id="signup-form" novalidate>
        <div class="field"><label for="su-name">Name</label><input id="su-name" autocomplete="name" required><p class="field-error" data-for="name"></p></div>
        <div class="field"><label for="su-email">Email</label><input id="su-email" type="email" autocomplete="email" required><p class="field-error" data-for="email"></p></div>
        <div class="field">
          <label for="su-pass">Password</label>
          <input id="su-pass" type="password" autocomplete="new-password" required aria-describedby="su-strength">
          <div class="strength" aria-hidden="true"><span id="su-bar" style="width:0"></span></div>
          <p class="hint" id="su-strength">At least 8 characters, with a number, capital or symbol.</p>
          <p class="field-error" data-for="password"></p>
        </div>
        <fieldset class="role-field">
          <legend>Choose your role</legend>
          <div class="roles" id="roles">${Object.entries(ROLES).map(([key, r], i) => html`
            <label class="role-opt"><input type="radio" name="role" value="${key}" ${i === 0 ? raw('checked') : ''}><span><strong>${key === 'student' ? 'Student with class code' : r.label}</strong><span class="small muted">${r.blurb}</span></span></label>`)}</div>
          <p class="field-error" data-for="role"></p>
        </fieldset>
        <div class="field" id="code-field">
          <label for="su-code">Class code <span class="muted">(optional)</span></label>
          <input id="su-code" autocomplete="off" spellcheck="false" maxlength="8" placeholder="e.g. K7M2QX" class="mono">
          <p class="hint">Your teacher gives you this. You can also join later from your dashboard.</p>
          <p class="field-error" data-for="classCode"></p>
        </div>
        <button class="btn btn-primary btn-block" type="submit">Create account</button>
      </form>
      <form id="login-form" novalidate hidden>
        <div class="field"><label for="li-email">Email</label><input id="li-email" type="email" autocomplete="email" required></div>
        <div class="field"><label for="li-pass">Password</label><input id="li-pass" type="password" autocomplete="current-password" required></div>
        <label class="check-line"><input type="checkbox" id="li-remember" checked> Keep me logged in for 30 days</label>
        <p class="field-error" id="li-error" role="alert"></p>
        <button class="btn btn-primary btn-block" type="submit">Log in</button>
      </form>
      <p class="small muted auth-note">Accounts are stored in this browser. Passwords are saved only as salted PBKDF2 hashes. <a href="info.html#privacy">Privacy</a></p>
    </div>`;
}

/** Go to a page, or reload when it is the page we are on (a hash change alone would not reload). */
const go = (url) => { const u = new URL(url, location.href); if (u.pathname === location.pathname && u.search === location.search) location.reload(); else location.href = u.href; };

export function wireAuth(host, { next = 'account.html', mode = 'signup', role = '' } = {}) {
  mount(host, authCard());
  const setMode = (m, focus = true) => {
    const signup = m === 'signup';
    $('#login-form').hidden = signup;
    $('#signup-form').hidden = !signup;
    $('#tab-login').setAttribute('aria-pressed', String(!signup));
    $('#tab-signup').setAttribute('aria-pressed', String(signup));
    if (focus) (signup ? $('#su-name') : $('#li-email')).focus();
  };
  $$('[data-mode]', host).forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
  const syncRole = () => { $('#code-field').hidden = new FormData($('#signup-form')).get('role') !== 'student'; };
  if (ROLES[role]) $(`#roles input[value="${role}"]`).checked = true;
  $('#roles').addEventListener('change', syncRole);
  syncRole();
  $('#su-code').addEventListener('input', (e) => { e.target.value = normCode(e.target.value); });
  $('#su-pass').addEventListener('input', (e) => {
    const s = passwordStrength(e.target.value);
    const bar = $('#su-bar');
    bar.style.width = `${(s.score / 5) * 100}%`;
    bar.style.background = s.score >= 4 ? 'var(--add)' : s.score >= 2 ? 'var(--line-3)' : 'var(--del)';
    $('#su-strength').textContent = e.target.value ? `Strength: ${s.label}` : 'At least 8 characters, with a number, capital or symbol.';
  });
  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.submitter || e.target.querySelector('button[type=submit]');
    btn.disabled = true;
    const res = await logIn({ email: $('#li-email').value, password: $('#li-pass').value, remember: $('#li-remember').checked });
    btn.disabled = false;
    if (res.ok) go(next);
    else { $('#li-error').textContent = res.error; $('#li-pass').select(); }
  });
  $('#signup-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $$('#signup-form [data-for]').forEach((p) => { p.textContent = ''; });
    const btn = e.submitter || e.target.querySelector('button[type=submit]');
    btn.disabled = true;
    const r = new FormData(e.target).get('role');
    const res = await signUp({ name: $('#su-name').value, email: $('#su-email').value, password: $('#su-pass').value, role: r, classCode: r === 'student' ? $('#su-code').value : '' });
    btn.disabled = false;
    if (res.ok) { go(next === 'account.html' ? 'account.html?welcome=1' : next); return; }
    const slot = $(`#signup-form [data-for="${res.field}"]`);
    if (slot) slot.textContent = res.error;
    ({ name: $('#su-name'), email: $('#su-email'), password: $('#su-pass'), classCode: $('#su-code') })[res.field]?.focus();
  });
  setMode(mode, false);
}


/** Slide-out panel with the sign-up / log-in card. The account page shows its own card instead. */
export function openAuth({ mode = 'login', role = '' } = {}) {
  if (document.body.dataset.page === 'account') { $('#su-name, #li-email')?.focus(); return; }
  let drawer = $('#auth-drawer');
  if (!drawer) {
    drawer = document.createElement('div');
    drawer.id = 'auth-drawer';
    drawer.className = 'drawer';
    drawer.innerHTML = '<div class="drawer-shade" data-close></div><aside class="drawer-panel" role="dialog" aria-modal="true" aria-label="Log in or create an account"><button class="drawer-close" type="button" data-close aria-label="Close">Close</button><div id="drawer-card"></div></aside>';
    document.body.append(drawer);
    drawer.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeAuth(); });
    addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAuth(); });
  }
  const next = `${location.pathname.split('/').pop() || 'index.html'}${location.search}${location.hash}`;
  wireAuth($('#drawer-card'), { next: /index\.html|^$/.test(next) ? 'account.html' : next, mode, role });
  drawer.classList.add('open');
  document.body.style.overflow = 'hidden';
  setTimeout(() => (mode === 'signup' ? $('#su-name') : $('#li-email'))?.focus(), 250);
}
function closeAuth() {
  $('#auth-drawer')?.classList.remove('open');
  document.body.style.overflow = '';
}

// Draw the header/footer on every page (skipped when tests run in Node).
if (typeof document !== 'undefined') initLayout();
