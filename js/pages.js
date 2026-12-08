/** Gitwise — page scripts. Each HTML page sets <body data-page="…"> and the matching function below runs. */
import { esc, raw, html, $, $$, mount, shortSha, plural, fmtNum, fmtDate, relTime, debounce, store, toast, copyText, renderRich, download, APP_NAME, SAMPLE_REPOS, LINE_COLORS, ROLES, passwordStrength, signUp, logIn, logOut, currentUser, updateProfile, userData, saveUserData, deleteAccount, parseRepoUrl, RepoLoadError, getUserToken, setUserToken, serverHealth, GitClient, GitHubApiClient, createClient, checkRepoExists, LOGO, initLayout } from './core.js';
import { indexCommits, findCommit, topoSort, ancestors, branchMembership, rangeCommits, describeMerge, layoutLanes, originBranches, TYPE_INFO, subjectOf, bodyOf, classifyMessage, cleanSubject, extractReason, AREA_LABEL, isLockfile, fileArea, analyzePatch, sizeLabel, explainCommit, summarizeRange, LANG_BY_EXT, LANG_NAME, extOf, langOf, isIgnoredPath, filesToFetch, joinPath, stripCComments, parseJsonc, extractImports, packageName, createResolver, detectModules, moduleLabel, analyzeDependencies, findCycles, stem, tokenize, expandQuery, BM25, detectIntents, extractEntities, topicOf, GLOSSARY, lookupTerm, LESSONS, FIXES, CHEATSHEET, explainCommand, scoreCommitMessage, hotspots, coChange, contributors, ownership, activityByWeek, findEntryPoints, learningPath, typeMix, DEFAULT_RUBRIC, gradeRepository, createChatEngine, buildEvidence, verifyReferences, buildKnowledge } from './analysis.js';

const PAGES = {};

PAGES.home = () => {
// ===== home =====
// ---------- URL check ----------
const input = $('#repo-url');
const out = $('#repo-validity');

function show(state, text) {
  out.className = `validity ${state}`;
  mount(out, html`<span class="dot"></span><span>${text}</span>`);
}

let lastChecked = '';
const checkExists = debounce(async (parsed) => {
  lastChecked = parsed.fullName;
  show('', `Format is valid. Checking that ${parsed.fullName} exists…`);
  const res = await checkRepoExists(parsed.owner, parsed.repo);
  if (lastChecked !== parsed.fullName) return; // user kept typing
  if (res.exists === true) {
    const i = res.info;
    show(i.empty ? 'bad' : 'ok', i.empty ? `${i.fullName} exists but is empty — there is no history to explore.` : `Valid: ${i.fullName} is a public repository${i.description ? ` — ${i.description}` : ''}.`);
  } else if (res.exists === false) show('bad', `Invalid: ${res.reason}`);
  else show('ok', res.reason);
}, 500);

function validate() {
  const value = input.value.trim();
  if (!value) return show('', 'We check the link as you type.');
  const parsed = parseRepoUrl(value);
  if (!parsed.valid) { lastChecked = ''; return show('bad', `Invalid: ${parsed.reason}`); }
  checkExists(parsed);
}
input.addEventListener('input', validate);

$('#repo-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const parsed = parseRepoUrl(input.value);
  if (!parsed.valid) { show('bad', `Invalid: ${parsed.reason}`); input.focus(); return; }
  location.href = `explore.html?repo=${encodeURIComponent(parsed.fullName)}`;
});

// ---------- sample repos ----------
const samples = $('#samples');
for (const s of SAMPLE_REPOS) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'sample';
  b.innerHTML = `${esc(s.label)} <span class="tag">${esc(s.tag)}</span>`;
  b.addEventListener('click', () => { input.value = s.url; validate(); input.focus(); });
  samples.append(b);
}

// ---------- transit map (illustration of the Book-Store history) ----------
// Stations are real commits from JosephDoUrden/Book-Store-Project, simplified.
const MAIN_Y = 150;
const MAIN = [
  { x: 30, label: 'first commit', sha: '89edd4a' },
  { x: 110, label: 'db connection', sha: 'f8ad16f' },
  { x: 220, label: 'PR #1', sha: '1d04191', merge: true },
  { x: 300, label: 'PR #2', sha: 'ef4501d', merge: true },
  { x: 360, label: 'PR #3', sha: 'eafbe2d', merge: true },
  { x: 470, label: 'PR #4', sha: 'bcb06fd', merge: true },
  { x: 560, label: 'PR #5', sha: 'e94f680', merge: true },
  { x: 625, label: 'book modal', sha: '3ca2f5b' },
];
const BRANCHES = [
  { name: 'models', color: 'var(--line-4)', from: 110, to: 220, y: 70, stops: [{ x: 142, label: 'schema' }, { x: 192, label: 'CRUD' }] },
  { name: 'router', color: 'var(--line-3)', from: 220, to: 300, y: 235, stops: [{ x: 260, label: 'router' }] },
  { name: 'CORS', color: 'var(--line-5)', from: 260, to: 360, y: 275, stops: [{ x: 318, label: 'CORS' }] },
  { name: 'frontend', color: 'var(--line-2)', from: 360, to: 470, y: 70, stops: [{ x: 392, label: 'React' }, { x: 440, label: 'create' }] },
  { name: 'card', color: 'var(--line-6)', from: 470, to: 560, y: 235, stops: [{ x: 505, label: 'cards' }, { x: 530, label: '' }] },
];

function branchPath(b) {
  const r = 26;
  const startY = b.from === 260 ? 235 : MAIN_Y; // CORS branches off the router line
  return `M${b.from} ${startY} C${b.from + r} ${startY} ${b.from + 4} ${b.y} ${b.from + r + 8} ${b.y} L${b.to - r - 8} ${b.y} C${b.to - 4} ${b.y} ${b.to - r} ${MAIN_Y} ${b.to} ${MAIN_Y}`;
}

function drawTransit() {
  const host = $('#transit-map');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const svg = `
  <svg viewBox="0 0 660 310" role="img" aria-label="Commit history as a transit map" class="${reduce ? '' : 'draw-in'}">
    ${BRANCHES.map((b) => `<path class="track" d="${branchPath(b)}" fill="none" stroke="${b.color}" stroke-width="7" stroke-linecap="round" style="--len:420"/>`).join('')}
    <path class="track" d="M${MAIN[0].x} ${MAIN_Y} L${MAIN.at(-1).x} ${MAIN_Y}" stroke="var(--line-1)" stroke-width="9" stroke-linecap="round" style="--len:620"/>
    <g class="stations">
      ${BRANCHES.map((b) => b.stops.map((s) => `<circle cx="${s.x}" cy="${b.y}" r="6" fill="var(--surface)" stroke="var(--ink)" stroke-width="3"/>${s.label ? `<text class="station-label" x="${s.x}" y="${b.y < MAIN_Y ? b.y - 13 : b.y + 22}" text-anchor="middle">${esc(s.label)}</text>` : ''}`).join('')).join('')}
      ${MAIN.map((s) => s.merge
        ? `<rect x="${s.x - 9}" y="${MAIN_Y - 9}" width="18" height="18" rx="9" fill="var(--surface)" stroke="var(--ink)" stroke-width="3.5"/>`
        : `<circle cx="${s.x}" cy="${MAIN_Y}" r="7" fill="var(--surface)" stroke="var(--ink)" stroke-width="3.5"/>`).join('')}
      ${MAIN.map((s, i) => `<text class="station-label" x="${s.x}" y="${MAIN_Y + (i % 2 ? -18 : 28)}" text-anchor="${i === 0 ? 'start' : i === MAIN.length - 1 ? 'end' : 'middle'}">${esc(s.label)}</text>`).join('')}
    </g>
  </svg>`;
  host.innerHTML = svg;
  const legend = $('#transit-legend');
  legend.innerHTML = [`<span><i style="background:var(--line-1)"></i>main</span>`, ...BRANCHES.map((b) => `<span><i style="background:${b.color}"></i>${esc(b.name)}</span>`), '<span>Rounded stations are merges: two lines joining</span>'].join('');
}
drawTransit();
};

PAGES.learn = () => {
// ===== learn =====
const user = currentUser();
const data = user ? userData() : null;
const progress = data?.progress || {};

function saveProgress(id) {
  if (!user) return;
  progress[id] = { done: true, at: new Date().toISOString() };
  data.progress = progress;
  saveUserData(data);
}

function progressLine() {
  const done = LESSONS.filter((l) => progress[l.id]?.done).length;
  mount($('#progress-line'), user
    ? html`<strong>${done} of ${LESSONS.length}</strong> lessons finished${done === LESSONS.length ? ' — you know the essentials!' : ''}`
    : html`<a href="account.html?next=learn.html">Log in</a> to save your progress.`);
}

// ---------- lessons ----------
function renderLessons() {
  mount($('#lesson-list'), html`${LESSONS.map((l, i) => html`
    <details class="lesson ${progress[l.id]?.done ? 'done' : ''}" id="lesson-${l.id}">
      <summary><span class="num">${i + 1}</span><span><h3>${l.title}</h3><span class="meta">${l.level} · ${l.minutes} min${progress[l.id]?.done ? ' · finished' : ''}</span></span></summary>
      <div class="lesson-body">
        <p>${l.intro}</p>
        <ul>${l.points.map((p) => html`<li>${p}</li>`)}</ul>
        <ul class="cmds">${l.commands.map((c) => html`<li><code>${c.cmd}</code><span>${c.what}</span></li>`)}</ul>
        <form class="quiz" data-lesson="${l.id}">
          ${l.quiz.map((q, qi) => html`<fieldset>
            <legend>Quick check: ${q.q}</legend>
            ${q.options.map((o, oi) => html`<label><input type="radio" name="q${qi}" value="${oi}" required> ${o}</label>`)}
          </fieldset>`)}
          <button class="btn btn-small btn-primary" type="submit">Check answer</button>
          <div class="result" aria-live="polite"></div>
        </form>
      </div>
    </details>`)}`);
  document.querySelectorAll('.quiz').forEach((form) => form.addEventListener('submit', (e) => {
    e.preventDefault();
    const lesson = LESSONS.find((l) => l.id === form.dataset.lesson);
    let correct = 0;
    lesson.quiz.forEach((q, qi) => { if (+new FormData(form).get(`q${qi}`) === q.answer) correct++; });
    const all = correct === lesson.quiz.length;
    mount(form.querySelector('.result'), all
      ? html`<strong style="color:var(--add)">Correct.</strong> ${lesson.quiz.map((q) => q.why).join(' ')}${user ? ' Lesson marked as finished.' : ''}`
      : html`<strong style="color:var(--del)">Not quite.</strong> Read the points above and try again.`);
    if (all) { saveProgress(lesson.id); form.closest('.lesson').classList.add('done'); progressLine(); }
  }));
}

// ---------- command explainer ----------
function explain() {
  const r = explainCommand($('#cmd-input').value);
  if (!r.ok) { mount($('#cmd-out'), html`<p class="muted">${r.message}</p>`); return; }
  mount($('#cmd-out'), html`
    <div class="token-row">${r.parts.map((p) => html`<code>${p.token}</code><span>${p.meaning}</span>`)}</div>
    ${r.warning ? html`<div class="danger">${r.warning}</div>` : ''}`);
}
$('#cmd-form').addEventListener('submit', (e) => { e.preventDefault(); explain(); });
$('#cmd-input').addEventListener('input', debounce(explain, 300));

// ---------- commit message coach ----------
function coach() {
  const r = scoreCommitMessage($('#msg-input').value);
  const colour = r.score >= 75 ? 'var(--add)' : r.score >= 50 ? 'var(--line-3)' : 'var(--del)';
  mount($('#msg-out'), html`
    <p><span class="score" style="color:${colour}">${r.score}</span><span class="muted">/100 · grade ${r.grade}</span></p>
    <ul class="checks">${r.checks.map((c) => html`<li class="${c.ok ? 'ok' : ''}">${c.text}</li>`)}</ul>
    ${r.tip ? html`<p class="small"><strong>Tip:</strong> ${r.tip}</p>` : ''}`);
}
$('#msg-input').addEventListener('input', debounce(coach, 200));

// ---------- reference material ----------
mount($('#fix-list'), html`${FIXES.map((f) => html`<details><summary>${f.problem}</summary>
  <ul class="cmds">${f.steps.map((s) => html`<li><code>${s.cmd}</code><span>${s.what}</span></li>`)}</ul>
  ${f.warning ? html`<div class="danger">${f.warning}</div>` : ''}</details>`)}`);

mount($('#cheat-list'), html`${CHEATSHEET.map((g) => html`<div class="cheat"><h3>${g.group}</h3><dl>${g.items.map(([cmd, what]) => html`<dt><code tabindex="0" role="button" data-copy="${cmd}">${cmd}</code></dt><dd>${what}</dd>`)}</dl></div>`)}`);
$('#cheat-list').addEventListener('click', (e) => { const c = e.target.closest('[data-copy]'); if (c) copyText(c.dataset.copy); });
$('#cheat-list').addEventListener('keydown', (e) => { const c = e.target.closest('[data-copy]'); if (c && e.key === 'Enter') copyText(c.dataset.copy); });

mount($('#glossary-list'), html`${[...GLOSSARY].sort((a, b) => a.term.localeCompare(b.term)).map((g) => html`<div><dt>${g.term}</dt><dd>${g.short}${g.command ? html` <code>${g.command}</code>` : ''}</dd></div>`)}`);

renderLessons();
progressLine();
explain();
coach();
};

PAGES.classroom = () => {
// ===== classroom =====
const user = currentUser();
mount($('#who-line'), user
  ? (user.role === 'teacher' ? html`Signed in as ${user.name}. Results you check are saved to your account.` : html`Signed in as ${user.name}. Tip: set your role to Teacher on your <a href="account.html">account page</a>.`)
  : html`<a href="account.html?mode=signup&next=classroom.html">Create a free teacher account</a> to save classes. You can use the checker without one.`);

const GRADE_COLOR = { A: 'var(--line-4)', B: 'var(--line-2)', C: 'var(--line-3)', D: 'var(--line-1)', F: 'var(--del)' };
let results = [];

function readRubric() {
  return {
    minCommits: +$('#r-commits').value || 0,
    minDays: +$('#r-days').value || 0,
    teamSize: Math.max(1, +$('#r-people').value || 1),
    minMessageScore: +$('#r-msg').value || 0,
    deadline: $('#r-deadline').value || null,
    require: { readme: $('#req-readme').checked, gitignore: $('#req-gitignore').checked, tests: $('#req-tests').checked, license: $('#req-license').checked },
  };
}

function parseLines(text) {
  return text.split('\n').map((l) => l.trim()).filter(Boolean).map((line) => {
    const m = line.match(/^(.*?)[,\t]\s*(\S+)$/);
    const name = m ? m[1].trim() : '';
    const url = m ? m[2] : line;
    return { name, url, parsed: parseRepoUrl(url) };
  });
}

function renderResults() {
  if (!results.length) { mount($('#results'), ''); return; }
  mount($('#results'), html`
    <div class="panel panel-pad" style="margin-top:1rem">
      <div style="display:flex;justify-content:space-between;gap:1rem;flex-wrap:wrap;align-items:center">
        <h3 style="margin:0">Results (${results.length})</h3>
        <span><button class="btn btn-small btn-quiet" type="button" id="csv">Export CSV</button> ${user ? html`<button class="btn btn-small btn-primary" type="button" id="save-class">Save to my account</button>` : ''}</span>
      </div>
      <div style="overflow-x:auto"><table class="table" style="margin-top:0.8rem">
        <thead><tr><th>Student / team</th><th>Grade</th><th class="num">Commits</th><th class="num">Days</th><th>Contributors</th><th class="num">Messages</th><th>Flags</th></tr></thead>
        <tbody>${results.map((r) => r.error
          ? html`<tr><td>${r.name || r.url}<div class="small muted">${r.url}</div></td><td colspan="6" class="small" style="color:var(--del)">${r.error}</td></tr>`
          : html`<tr>
            <td><strong>${r.name || r.fullName}</strong><div class="small"><a href="explore.html?repo=${encodeURIComponent(r.fullName)}">${r.fullName}</a></div></td>
            <td><span class="grade" style="--c:${GRADE_COLOR[r.g.grade]}">${r.g.grade}</span> <span class="small muted">${r.g.score}</span></td>
            <td class="num">${r.g.commits}</td>
            <td class="num">${r.g.activeDays}</td>
            <td class="small">${r.g.contributors.slice(0, 4).map((p) => html`${p.name} ${Math.round(p.commitShare * 100)}%${p.lineShare !== null ? html` <span class="muted">(${Math.round(p.lineShare * 100)}% lines)</span>` : ''}<br>`)}</td>
            <td class="num">${r.g.avgMessage}</td>
            <td>${r.g.flags.length ? r.g.flags.map((f) => html`<span class="flag">${f}</span>`) : html`<span class="small muted">none</span>`}
              <details class="small"><summary>Rubric</summary><ul class="checks">${r.g.checks.map((c) => html`<li class="${c.ok ? 'ok' : ''}">${c.text}</li>`)}</ul>
              ${r.g.worst.length ? html`<p>Weakest messages: ${r.g.worst.map((w) => html`<code>${shortSha(w.sha)}</code> “${w.message}” (${w.score}) `)}</p>` : ''}</details></td>
          </tr>`)}</tbody>
      </table></div>
      <p class="small muted">Scores come only from repository data (commit history, files and message rules shown in the Rubric column). Use them to start a conversation, not as the final mark.</p>
    </div>`);
  $('#csv')?.addEventListener('click', () => {
    const rows = [['name', 'repository', 'grade', 'score', 'commits', 'active_days', 'contributors', 'avg_message_score', 'final_24h_share', 'late_commits', 'flags']];
    for (const r of results) {
      if (r.error) { rows.push([r.name, r.url, 'error', '', '', '', '', '', '', '', r.error]); continue; }
      rows.push([r.name, r.fullName, r.g.grade, r.g.score, r.g.commits, r.g.activeDays, r.g.contributors.map((p) => `${p.name} ${Math.round(p.commitShare * 100)}%`).join('; '), r.g.avgMessage, Math.round(r.g.crunch * 100), r.g.late, r.g.flags.join('; ')]);
    }
    const csv = rows.map((row) => row.map((v) => `"${String(v ?? '').replace(/"/g, '""').replace(/^([=+\-@])/, "'$1")}"`).join(',')).join('\n');
    download('gitwise-class-report.csv', csv, 'text/csv');
  });
  $('#save-class')?.addEventListener('click', () => {
    const data = userData();
    data.classes = data.classes || [];
    data.classes.unshift({ savedAt: new Date().toISOString(), rubric: readRubric(), results: results.map((r) => ({ name: r.name, repo: r.fullName || r.url, grade: r.g?.grade || 'error', score: r.g?.score ?? null, flags: r.g?.flags || [] })) });
    data.classes = data.classes.slice(0, 20);
    saveUserData(data);
    toast('Class saved to your account');
  });
}

$('#check-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const entries = parseLines($('#repos').value);
  if (!entries.length) { toast('Add at least one repository link', 'error'); $('#repos').focus(); return; }
  const rubric = readRubric();
  const btn = e.submitter || $('#check-form button[type=submit]');
  btn.disabled = true;
  results = [];
  for (let i = 0; i < entries.length; i++) {
    const { name, url, parsed } = entries[i];
    $('#check-status').textContent = ` Checking ${i + 1} of ${entries.length}…`;
    if (!parsed.valid) { results.push({ name, url, error: `Invalid link: ${parsed.reason}` }); renderResults(); continue; }
    try {
      const client = await createClient(parsed.owner, parsed.repo);
      const snap = await client.load();
      results.push({ name, url, fullName: parsed.fullName, g: gradeRepository(snap, rubric) });
    } catch (err) {
      results.push({ name, url, error: err.message });
    }
    renderResults();
  }
  $('#check-status').textContent = ` Done: ${plural(entries.length, 'repository', 'repositories')} checked.`;
  btn.disabled = false;
});

// Teaching kit
const KIT = [
  { title: 'Read a stranger’s repository', color: 'var(--line-2)', steps: ['Give every pair the same public repo in Gitwise.', 'Ten minutes on “Start here”: what does the project do, where does it start?', 'Each pair picks one merge commit and explains it to the class using the History tab.', 'Close with: which question could the repository not answer, and why?'] },
  { title: 'Commit message makeover', color: 'var(--line-1)', steps: ['Run the class’s own repos through the assignment checker.', 'Show the weakest messages (anonymised) on the projector.', 'Students rewrite them in the Commit message coach until they score 80+.', 'Agree on a class convention (e.g. feat:/fix:/docs:).'] },
  { title: 'Merge conflict lab', color: 'var(--line-4)', steps: ['Students in pairs edit the same line of README on two branches.', 'Merge and hit the conflict on purpose; resolve it together.', 'Open the result in Gitwise: find the merge ring and its two parents.', 'Read the “Merging and fixing conflicts” lesson as homework.'] },
];
mount($('#kit-list'), html`${KIT.map((k) => html`<article class="audience" style="--c:${k.color}"><h3>${k.title}</h3><ol>${k.steps.map((s) => html`<li>${s}</li>`)}</ol></article>`)}`);
};

PAGES.login = () => {
// ===== login =====
const params = new URLSearchParams(location.search);
// Only allow redirects to our own pages (prevents open-redirect tricks).
const nextRaw = params.get('next') || '';
const next = /^\/?[\w-]+\.html(\?[\w=&%.+-]*)?$/.test(nextRaw.replace(/^\//, '')) ? nextRaw.replace(/^\//, '') : 'account.html';

$('#auth').hidden = false; // logged out: show the log-in / sign-up forms

function setMode(mode) {
  const signup = mode === 'signup';
  $('#login-form').hidden = signup;
  $('#signup-form').hidden = !signup;
  $('#tab-login').setAttribute('aria-pressed', String(!signup));
  $('#tab-signup').setAttribute('aria-pressed', String(signup));
  (signup ? $('#su-name') : $('#li-email')).focus();
}
$$('[data-mode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));

mount($('#roles'), html`${Object.entries(ROLES).map(([key, r], i) => html`
  <label class="role-opt"><input type="radio" name="role" value="${key}" ${i === 0 ? { __html: 'checked' } : ''}><span><strong>${r.label}</strong><span class="small muted">${r.blurb}</span></span></label>`)}`);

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
  if (res.ok) location.href = next;
  else { $('#li-error').textContent = res.error; $('#li-pass').select(); }
});

$('#signup-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $$('#signup-form [data-for]').forEach((p) => { p.textContent = ''; });
  const btn = e.submitter || e.target.querySelector('button[type=submit]');
  btn.disabled = true;
  const res = await signUp({ name: $('#su-name').value, email: $('#su-email').value, password: $('#su-pass').value, role: new FormData(e.target).get('role') });
  btn.disabled = false;
  if (res.ok) { location.href = next === 'account.html' ? 'account.html?welcome=1' : next; return; }
  const slot = $(`#signup-form [data-for="${res.field}"]`);
  if (slot) slot.textContent = res.error;
  ({ name: $('#su-name'), email: $('#su-email'), password: $('#su-pass') })[res.field]?.focus();
});

setMode(params.get('mode') === 'signup' ? 'signup' : 'login');
};

PAGES.account = () => {
// ===== account =====
const user = currentUser();
if (!user) { PAGES.login(); return; } // one page: forms when logged out, dashboard when logged in

const NEXT_STEPS = {
  student: [
    { href: 'learn.html#lessons', title: 'Continue Git Academy', text: 'Short lessons with a quiz at the end of each.' },
    { href: 'learn.html#coach', title: 'Check your commit messages', text: 'Paste a message and get a score with tips.' },
    { href: 'explore.html?repo=JosephDoUrden%2FBook-Store-Project#guide', title: 'Read a real project', text: 'Follow the “Start here” plan for a small MERN app.' },
  ],
  developer: [
    { href: 'explore.html', title: 'Open the repo you just joined', text: 'Get a reading plan, hotspots and module owners.' },
    { href: 'explore.html?repo=upstash%2Fjstack#map', title: 'Try a monorepo', text: 'See how jstack’s packages depend on each other.' },
    { href: 'learn.html#fixes', title: 'Undo a mistake safely', text: 'Recipes for the commands you only need once a year.' },
  ],
  teacher: [
    { href: 'classroom.html#checker', title: 'Check a class’s repositories', text: 'Rubric grading, contribution balance and CSV export.' },
    { href: 'classroom.html#kit', title: 'Plan a Git lab', text: 'Three 30-minute activities that use Gitwise.' },
    { href: 'learn.html', title: 'Share Git Academy', text: 'Students can track their own progress.' },
  ],
};

function render() {
  const me = currentUser();
  const data = userData();
  const done = LESSONS.filter((l) => data.progress?.[l.id]?.done).length;
  const welcome = new URLSearchParams(location.search).has('welcome');
  mount($('#account'), html`
    <div class="page-head">
      <h1>${welcome ? `Welcome, ${me.name.split(' ')[0]}.` : `Hi, ${me.name.split(' ')[0]}.`}</h1>
      <p>${ROLES[me.role].blurb}. Here is where to go next.</p>
    </div>
    <div class="dash">
      <section class="panel panel-pad wide">
        <h2>Suggested for you</h2>
        <ol class="steps">${NEXT_STEPS[me.role].map((s) => html`<li><h3><a href="${s.href}">${s.title}</a></h3><p class="muted">${s.text}</p></li>`)}</ol>
      </section>
      <section class="panel panel-pad">
        <h2>Git Academy</h2>
        <p><span class="score">${done}</span><span class="muted">/${LESSONS.length} lessons</span></p>
        <div class="bar"><span style="width:${Math.round((done / LESSONS.length) * 100)}%"></span></div>
        <p style="margin-top:1rem"><a class="btn btn-small btn-quiet" href="learn.html">${done ? 'Continue' : 'Start'} learning</a></p>
      </section>
      <section class="panel panel-pad">
        <h2>Saved repositories</h2>
        ${data.savedRepos?.length ? html`<ul class="saved-list">${data.savedRepos.map((r) => html`<li><a href="explore.html?repo=${encodeURIComponent(r.fullName)}">${r.fullName}</a><span><span class="small muted">${fmtDate(r.savedAt)}</span> <button class="link-btn small" type="button" data-unsave="${r.fullName}">remove</button></span></li>`)}</ul>`
          : html`<p class="muted small">Nothing saved yet. Use “Save to my account” on any repository.</p>`}
        ${data.recent?.length ? html`<h3 style="margin-top:1rem">Recently opened</h3><p class="small">${data.recent.map((r) => html`<a href="explore.html?repo=${encodeURIComponent(r)}">${r}</a><br>`)}</p>` : ''}
      </section>
      <section class="panel panel-pad">
        <h2>Class reports</h2>
        ${data.classes?.length ? html`<ul class="saved-list">${data.classes.map((c) => html`<li><span>${plural(c.results.length, 'repository', 'repositories')}<br><span class="small muted">${c.results.map((r) => `${r.name || r.repo}: ${r.grade}`).join(', ')}</span></span><span class="small muted">${fmtDate(c.savedAt)}</span></li>`)}</ul>`
          : html`<p class="muted small">${me.role === 'teacher' ? 'Run the assignment checker and save the results here.' : 'Teachers can save class reports here.'}</p>`}
      </section>
      <section class="panel panel-pad">
        <h2>Profile</h2>
        <form id="profile">
          <div class="field"><label for="p-name">Name</label><input id="p-name" value="${me.name}"></div>
          <div class="field"><label for="p-role">Role</label><select id="p-role">${Object.entries(ROLES).map(([k, r]) => html`<option value="${k}" ${k === me.role ? { __html: 'selected' } : ''}>${r.label}</option>`)}</select></div>
          <p class="small muted">Email: ${me.email} · member since ${fmtDate(me.createdAt)}</p>
          <button class="btn btn-small btn-primary" type="submit">Save profile</button>
        </form>
      </section>
      <section class="panel panel-pad">
        <h2>GitHub token (optional)</h2>
        <p class="small muted">Only needed when Gitwise runs without its server: GitHub allows 60 requests an hour without a token. Create a token with no scopes at github.com/settings/tokens. It is kept in this browser only.</p>
        <form id="token-form" class="tool-row">
          <label class="sr-only" for="gh-token">GitHub token</label>
          <input id="gh-token" type="password" autocomplete="off" placeholder="${getUserToken() ? 'A token is saved' : 'ghp_…'}">
          <button class="btn btn-small btn-quiet" type="submit">Save</button>
        </form>
        ${getUserToken() ? html`<button class="link-btn small" type="button" id="clear-token">Remove saved token</button>` : ''}
      </section>
      <section class="panel panel-pad">
        <h2>Delete account</h2>
        <p class="small muted">Removes your account and everything saved in it from this browser.</p>
        <button class="btn btn-small btn-quiet" type="button" id="delete" style="border-color:var(--del);color:var(--del)">Delete my account</button>
      </section>
    </div>`);

  $('#profile').addEventListener('submit', (e) => {
    e.preventDefault();
    updateProfile({ name: $('#p-name').value, role: $('#p-role').value });
    toast('Profile saved');
    location.reload();
  });
  $('#token-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const t = $('#gh-token').value.trim();
    if (!/^(gh[pousr]_|github_pat_)[A-Za-z0-9_]{20,}$/.test(t)) { toast('That does not look like a GitHub token', 'error'); return; }
    setUserToken(t);
    toast('Token saved in this browser');
    render();
  });
  $('#clear-token')?.addEventListener('click', () => { setUserToken(''); render(); });
  $('#delete').addEventListener('click', () => {
    if (confirm('Delete your Gitwise account and all saved data from this browser?')) { deleteAccount(); location.href = 'index.html'; }
  });
}

// One delegated listener for the "remove" buttons (survives re-renders).
$('#account').addEventListener('click', (e) => {
  const name = e.target.dataset?.unsave;
  if (!name) return;
  const d = userData();
  d.savedRepos = d.savedRepos.filter((r) => r.fullName !== name);
  saveUserData(d);
  render();
});

render();
};

PAGES[document.body.dataset.page]?.();
