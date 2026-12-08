/** RepoLens — page scripts. Each HTML page sets <body data-page="…"> and the matching function below runs. */
import { esc, raw, html, $, $$, mount, shortSha, plural, fmtNum, fmtDate, relTime, debounce, store, toast, copyText, renderRich, download, APP_NAME, SAMPLE_REPOS, LINE_COLORS, ROLES, passwordStrength, signUp, logIn, logOut, currentUser, updateProfile, userData, saveUserData, deleteAccount, parseRepoUrl, RepoLoadError, getUserToken, setUserToken, serverHealth, GitClient, GitHubApiClient, createClient, checkRepoExists, initLayout, FEATURES, featureHref, normCode, getClass, teacherClasses, createClass, updateClass, deleteClass, classRoster, removeStudent, joinClass, saveQuiz, deleteQuiz, recordAttempt, quizAttempts } from './core.js';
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

// ---------- opening signal panel: the big word scrambles into the next Git verb ----------
const word = $('#signal-word');
const WORDS = ['COMMIT', 'TRACE', 'BRANCH', 'MERGE', 'COMPARE', 'LEARN', 'TEACH'];
const GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#/<>';
if (word && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  let i = 0;
  const scrambleTo = (target) => {
    const start = performance.now();
    const settle = (k) => 120 + k * 70; // letters lock in from left to right
    const frame = (now) => {
      const t = now - start;
      let out = '';
      for (let k = 0; k < target.length; k++) out += t >= settle(k) ? target[k] : GLYPHS[(Math.random() * GLYPHS.length) | 0];
      word.textContent = out;
      if (t < settle(target.length - 1)) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  };
  setTimeout(function next() {
    if (!document.hidden) scrambleTo(WORDS[(i = (i + 1) % WORDS.length)]);
    setTimeout(next, 2200);
  }, 1400);
}

// ---------- feature catalogue ----------
mount($('#catalogue'), html`${FEATURES.map((g) => html`<div class="cat-group"><h3>${g.group}</h3><ul>${g.items.map(([name, tab, text]) => html`<li><a href="${featureHref(tab)}"><strong translate="no">${name}</strong><span>${text}</span></a></li>`)}</ul></div>`)}`);

// ---------- sign-up (logged out) or a welcome back (logged in) ----------
const me = currentUser();
if (me) {
  mount($('#home-auth'), html`<div class="auth-card"><h3>Welcome back, ${me.name.split(' ')[0]}.</h3><p class="muted">You’re signed in as ${ROLES[me.role].label}.</p>
    <p><a class="btn btn-primary" href="account.html">Go to your dashboard</a></p>${me.role === 'teacher' ? html`<p><a href="classroom.html">Open Teacher Studio</a></p>` : ''}</div>`);
} else wireAuth($('#home-auth'), { next: 'account.html', mode: 'signup' });
};

PAGES.info = () => {
// ===== about / privacy / terms: one page, three tabs, the hash picks the tab =====
const tabs = $$('[role="tab"]');
const select = (id, focus = false) => {
  if (!tabs.some((t) => t.getAttribute('aria-controls') === id)) id = 'about';
  for (const t of tabs) {
    const on = t.getAttribute('aria-controls') === id;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    $(`#${t.getAttribute('aria-controls')}`).hidden = !on;
    if (on && focus) t.focus();
  }
  if (location.hash !== `#${id}`) history.replaceState(null, '', `#${id}`);
  dispatchEvent(new HashChangeEvent('hashchange'));
};
tabs.forEach((t, k) => {
  t.addEventListener('click', () => { select(t.getAttribute('aria-controls')); scrollTo({ top: 0 }); });
  t.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (step) select(tabs[(k + step + tabs.length) % tabs.length].getAttribute('aria-controls'), true);
  });
});
addEventListener('hashchange', () => {
  const id = location.hash.slice(1);
  if (id && tabs.some((t) => t.getAttribute('aria-controls') === id && t.getAttribute('aria-selected') !== 'true')) { select(id); scrollTo({ top: 0 }); }
});
select(location.hash.slice(1));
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
// Deep links such as learn.html#lesson-branches open that lesson.
const openLesson = () => {
  const el = location.hash.startsWith('#lesson-') && document.getElementById(location.hash.slice(1));
  if (el) { el.open = true; el.scrollIntoView({ block: 'start' }); }
};
openLesson();
addEventListener('hashchange', openLesson);
explain();
coach();
};

function initChecker() {
// ===== assignment checker + lab activities =====
const user = currentUser();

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
    download('repolens-class-report.csv', csv, 'text/csv');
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
  { title: 'Read a stranger’s repository', color: 'var(--line-2)', steps: ['Give every pair the same public repo in RepoLens.', 'Ten minutes on Snapshot and Reading plan: what does the project do, where does it start?', 'Each pair picks one merge commit and explains it to the class using the History tab.', 'Close with: which question could the repository not answer, and why?'] },
  { title: 'Commit message makeover', color: 'var(--line-1)', steps: ['Run the class’s own repos through the assignment checker.', 'Show the weakest messages (anonymised) on the projector.', 'Students rewrite them in the Commit message coach until they score 80+.', 'Agree on a class convention (e.g. feat:/fix:/docs:).'] },
  { title: 'Project archaeology', color: 'var(--line-3)', steps: ['Open the Book Store repo in RepoLens and read its Story.', 'Use the Feature Finder: when was “delete” added, and by whom?', 'Use the Time Machine to open the project as it was on day one. What was missing?', 'Each pair writes a five-line history of the project with commit links as evidence.'] },
  { title: 'Merge conflict lab', color: 'var(--line-4)', steps: ['Students in pairs edit the same line of README on two branches.', 'Merge and hit the conflict on purpose; resolve it together.', 'Open the result in RepoLens: find the merge ring and its two parents.', 'Read the “Merging and fixing conflicts” lesson as homework.'] },
];
mount($('#kit-list'), html`${KIT.map((k) => html`<article class="audience" style="--c:${k.color}"><h3>${k.title}</h3><ol>${k.steps.map((s) => html`<li>${s}</li>`)}</ol></article>`)}`);
}


// ===== shared: roadmap, question bank, quiz runner =====
/** Six-week Git course used by Teacher Studio and shown to students of a class. */
const ROADMAP = [
  { week: 1, title: 'What Git is, and your first commits', goals: ['Explain Git vs GitHub', 'Make and describe commits'], lessons: ['what-is-git', 'first-commit'], activity: 'Everyone creates a repo, makes three commits and opens it in RepoLens History.', task: 'A personal repo with 5+ commits and a README.' },
  { week: 2, title: 'Commit messages people can read', goals: ['Write clear subject lines', 'Use feat:/fix:/docs: prefixes'], lessons: ['messages'], activity: 'Commit message makeover (Lab activities).', task: 'Rewrite five weak messages until each scores 80+ in the coach.' },
  { week: 3, title: 'Branches and merging', goals: ['Work on a branch', 'Merge and resolve a conflict'], lessons: ['branches', 'merging'], activity: 'Merge conflict lab (Lab activities).', task: 'A feature branch merged with a pull request.' },
  { week: 4, title: 'GitHub as a team', goals: ['Clone, push and pull', 'Keep secrets out of Git'], lessons: ['remotes', 'secrets'], activity: 'Pairs push to one shared repo; check Insights for who did what.', task: 'Team repo with a .gitignore and .env.example.' },
  { week: 5, title: 'Undoing mistakes safely', goals: ['Choose revert vs reset', 'Recover lost work'], lessons: ['undo'], activity: 'Break something on purpose, then fix it with a revert.', task: 'Explain in writing one undo you used and why it was safe.' },
  { week: 6, title: 'Reading someone else’s repository', goals: ['Find where a project starts', 'Trace when a feature was added'], lessons: ['read-history'], activity: 'Project archaeology (Lab activities) on the Book Store repo.', task: 'A one-page guide to an open-source repo, using RepoLens evidence.' },
];

/** Extra questions for the quiz maker, on top of each lesson’s own check. */
const EXTRA_QUESTIONS = [
  { q: 'Which command shows what changed since your last commit?', options: ['git log', 'git status', 'git push', 'git init'], answer: 1, why: 'git status lists changed, staged and untracked files.' },
  { q: 'What is a pull request?', options: ['Downloading a repo', 'A request to merge a branch, with review', 'Deleting a branch', 'A Git error'], answer: 1, why: 'A pull request proposes merging your branch so others can review it first.' },
  { q: 'What does git clone do?', options: ['Copies a remote repository to your computer', 'Creates a branch', 'Deletes history', 'Uploads changes'], answer: 0, why: 'Clone downloads the whole repository, history included.' },
  { q: 'Which file stops node_modules from being committed?', options: ['README.md', 'package.json', '.gitignore', 'LICENSE'], answer: 2, why: '.gitignore lists files and folders Git should not track.' },
  { q: 'A merge conflict happens when…', options: ['Two branches change the same lines', 'You have no internet', 'A file is too big', 'You forget a commit message'], answer: 0, why: 'Git can’t decide which version of those lines to keep, so it asks you.' },
  { q: 'What does HEAD usually point to?', options: ['The first commit', 'The commit you have checked out', 'The remote server', 'The largest file'], answer: 1, why: 'HEAD is where you are now, usually the tip of your current branch.' },
  { q: 'Why write small commits?', options: ['They upload faster', 'They are easier to understand and undo', 'GitHub charges per line', 'They hide changes'], answer: 1, why: 'Each small commit does one thing, so it is easy to review or revert.' },
  { q: 'Where should an API key go?', options: ['In the README', 'In a committed config file', 'In a .env file listed in .gitignore', 'In the commit message'], answer: 2, why: 'Secrets stay in an ignored .env file; share only a .env.example without values.' },
];

function questionBank() {
  return [
    ...LESSONS.flatMap((l) => l.quiz.map((q) => ({ ...q, from: l.title }))),
    ...EXTRA_QUESTIONS.map((q) => ({ ...q, from: 'General Git' })),
  ];
}

/** Render a quiz a student can take; calls onDone(score, total, answers). */
function quizRunner(el, quiz, onDone) {
  mount(el, html`
    <form class="quiz quiz-run">
      <h3>${quiz.title}</h3>
      ${quiz.questions.map((q, qi) => html`<fieldset>
        <legend>${qi + 1}. ${q.q}</legend>
        ${q.options.map((o, oi) => html`<label><input type="radio" name="q${qi}" value="${oi}" required> ${o}</label>`)}
      </fieldset>`)}
      <button class="btn btn-small btn-primary" type="submit">Submit answers</button>
      <div class="result" aria-live="polite"></div>
    </form>`);
  $('form', el).addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const answers = quiz.questions.map((q, qi) => +fd.get(`q${qi}`));
    const score = answers.filter((a, i) => a === quiz.questions[i].answer).length;
    mount($('.result', e.target), html`<p><strong>${score} of ${quiz.questions.length} correct.</strong></p>
      <ol class="small">${quiz.questions.map((q, i) => html`<li class="${answers[i] === q.answer ? 'ok-line' : 'bad-line'}">${answers[i] === q.answer ? 'Correct.' : `The answer is “${q.options[q.answer]}”.`} ${q.why || ''}</li>`)}</ol>`);
    e.target.querySelector('button[type=submit]').disabled = true;
    onDone(score, quiz.questions.length, answers);
  });
}

// ===== auth card (landing page and account page) =====
const ROLE_FEATURES = {
  student: ['Join your class with a code', 'Your teacher’s weekly roadmap and quizzes', 'Git Academy progress and the commit message coach'],
  maker: ['A workspace of your repositories', 'Snapshot, Story, Compare and Time Machine for each', 'GitHub profile checklist'],
  teacher: ['Classes with join codes and a student roster', 'Six-week roadmap, quiz maker and quiz tracker', 'Assignment checker for student repositories'],
};

function authCard() {
  return html`
    <div class="auth-card">
      <div class="auth-tabs seg" role="group" aria-label="Log in or create an account">
        <button type="button" id="tab-signup" data-mode="signup" aria-pressed="true">Create account</button>
        <button type="button" id="tab-login" data-mode="login" aria-pressed="false">Log in</button>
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

function wireAuth(host, { next = 'account.html', mode = 'signup', role = '' } = {}) {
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
    if (res.ok) location.href = next;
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
    if (res.ok) { location.href = next === 'account.html' ? 'account.html?welcome=1' : next; return; }
    const slot = $(`#signup-form [data-for="${res.field}"]`);
    if (slot) slot.textContent = res.error;
    ({ name: $('#su-name'), email: $('#su-email'), password: $('#su-pass'), classCode: $('#su-code') })[res.field]?.focus();
  });
  setMode(mode, false);
}

PAGES.login = () => {
  const params = new URLSearchParams(location.search);
  // Only allow redirects to our own pages (prevents open-redirect tricks).
  const nextRaw = params.get('next') || '';
  const next = /^\/?[\w-]+\.html(\?[\w=&%.+-]*)?(#[\w-]*)?$/.test(nextRaw.replace(/^\//, '')) ? nextRaw.replace(/^\//, '') : 'account.html';
  $('#auth').hidden = false;
  wireAuth($('#auth-card'), { next, mode: params.get('mode') === 'login' ? 'login' : 'signup', role: params.get('role') || '' });
};

// ===== account dashboards =====
const PROFILE_CHECKLIST = [
  ['avatar', 'Add a profile photo and a one-line bio'],
  ['readme', 'Create a profile README (a repo named exactly like your username)'],
  ['pinned', 'Pin your 4–6 best repositories'],
  ['descr', 'Give every pinned repo a description and topics'],
  ['project-readme', 'Write a README with screenshots for each project'],
  ['license', 'Add a licence to projects you want others to use'],
  ['pages', 'Publish a portfolio or demo with GitHub Pages'],
  ['streak', 'Commit small changes often, with clear messages'],
];

function sharedPanels(me) {
  return html`
    <section class="panel panel-pad">
      <h2>Profile</h2>
      <form id="profile">
        <div class="field"><label for="p-name">Name</label><input id="p-name" value="${me.name}"></div>
        <div class="field"><label for="p-role">Role</label><select id="p-role">${Object.entries(ROLES).map(([k, r]) => html`<option value="${k}" ${k === me.role ? raw('selected') : ''}>${r.label}</option>`)}</select></div>
        <p class="small muted">Email: ${me.email} · member since ${fmtDate(me.createdAt)}</p>
        <button class="btn btn-small btn-primary" type="submit">Save profile</button>
      </form>
    </section>
    <section class="panel panel-pad">
      <h2>GitHub token (optional)</h2>
      <p class="small muted">Only needed when RepoLens runs without its server: GitHub allows 60 requests an hour without a token. Create a token with no scopes at github.com/settings/tokens. It is kept in this browser only.</p>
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
      <button class="btn btn-small btn-danger" type="button" id="delete">Delete my account</button>
    </section>`;
}

function savedReposPanel(data, title = 'Saved repositories') {
  return html`<section class="panel panel-pad">
    <h2>${title}</h2>
    <form class="tool-row" id="open-repo"><label class="sr-only" for="open-url">Repository link</label><input id="open-url" placeholder="https://github.com/owner/repository"><button class="btn btn-small btn-primary" type="submit">Open</button></form>
    ${data.savedRepos?.length ? html`<ul class="saved-list">${data.savedRepos.map((r) => html`<li><span><a href="explore.html?repo=${encodeURIComponent(r.fullName)}">${r.fullName}</a><br>
        <span class="small quick-links">${[['overview', 'Snapshot'], ['story', 'Story'], ['compare', 'Compare'], ['files', 'Time Machine'], ['ask', 'Ask Iris']].map(([t, l]) => html`<a href="explore.html?repo=${encodeURIComponent(r.fullName)}#${t}">${l}</a> `)}</span></span>
        <button class="link-btn small" type="button" data-unsave="${r.fullName}">remove</button></li>`)}</ul>`
      : html`<p class="muted small">Nothing saved yet. Use “Save to my account” on any repository.</p>`}
    ${data.recent?.length ? html`<h3>Recently opened</h3><p class="small">${data.recent.map((r) => html`<a href="explore.html?repo=${encodeURIComponent(r)}">${r}</a><br>`)}</p>` : ''}
  </section>`;
}

function studentDash(me, data) {
  const cls = me.classCode ? getClass(me.classCode) : null;
  const done = LESSONS.filter((l) => data.progress?.[l.id]?.done).length;
  const week = cls ? ROADMAP.find((w) => w.week === cls.week) || ROADMAP[0] : null;
  const mine = cls ? quizAttempts({ code: cls.code, email: me.email }) : [];
  return html`
    <section class="panel panel-pad wide" id="my-class">
      <h2>My class</h2>
      ${cls ? html`
        <p><strong>${cls.name}</strong>${cls.subject ? ` · ${cls.subject}` : ''}<br><span class="small muted">Teacher: ${cls.teacherName} · code <code>${cls.code}</code> · joined ${fmtDate(me.joinedAt)}</span></p>
        <div class="this-week"><span class="small muted">This week: week ${week.week} of ${ROADMAP.length}</span><h3>${week.title}</h3>
          <p class="small">${week.goals.join(' · ')}</p>
          <p class="small">Lessons: ${week.lessons.map((id) => { const l = LESSONS.find((x) => x.id === id); return html`<a href="learn.html#lesson-${id}">${l.title}</a>${data.progress?.[id]?.done ? ' ✓' : ''} `; })}</p>
          <p class="small"><strong>Practice:</strong> ${week.task}</p></div>
        <button class="link-btn small" type="button" id="leave-class">Leave this class</button>`
      : html`<p class="muted">You haven’t joined a class yet. Ask your teacher for the class code.</p>
        <form class="tool-row" id="join-form"><label class="sr-only" for="join-code">Class code</label><input id="join-code" class="mono" maxlength="8" placeholder="Class code, e.g. K7M2QX"><button class="btn btn-small btn-primary" type="submit">Join class</button></form>
        <p class="field-error" id="join-error"></p>`}
    </section>
    ${cls ? html`<section class="panel panel-pad wide" id="my-quizzes">
      <h2>Quizzes from your teacher</h2>
      ${cls.quizzes.length ? html`<table class="table"><thead><tr><th>Quiz</th><th class="num">Questions</th><th>Due</th><th>Your best</th><th></th></tr></thead><tbody>${cls.quizzes.map((q) => {
        const tries = mine.filter((a) => a.quizId === q.id);
        const best = tries.length ? Math.max(...tries.map((a) => a.score)) : null;
        return html`<tr><td>${q.title}</td><td class="num">${q.questions.length}</td><td class="small">${q.due ? fmtDate(q.due) : '—'}</td><td>${best === null ? html`<span class="muted small">not taken</span>` : html`${best}/${q.questions.length} <span class="small muted">(${plural(tries.length, 'try', 'tries')})</span>`}</td><td><button class="btn btn-small ${best === null ? 'btn-primary' : 'btn-quiet'}" type="button" data-take="${q.id}">${best === null ? 'Take quiz' : 'Try again'}</button></td></tr>`;
      })}</tbody></table>` : html`<p class="muted small">Your teacher hasn’t set a quiz yet.</p>`}
      <div id="quiz-run"></div>
    </section>` : ''}
    <section class="panel panel-pad">
      <h2>Git Academy</h2>
      <p><span class="score">${done}</span><span class="muted">/${LESSONS.length} lessons</span></p>
      <div class="bar"><span style="width:${Math.round((done / LESSONS.length) * 100)}%"></span></div>
      <ul class="roadmap-mini">${LESSONS.map((l) => html`<li class="${data.progress?.[l.id]?.done ? 'done' : ''}"><a href="learn.html#lesson-${l.id}">${l.title}</a></li>`)}</ul>
      <p><a class="btn btn-small btn-quiet" href="learn.html#coach">Commit message coach</a></p>
    </section>
    ${savedReposPanel(data)}`;
}

function makerDash(me, data) {
  const check = data.checklist || {};
  const n = PROFILE_CHECKLIST.filter(([id]) => check[id]).length;
  return html`
    ${savedReposPanel(data, 'Your workspace')}
    <section class="panel panel-pad">
      <h2>Project tools</h2>
      <ul class="tool-links">
        <li><a href="explore.html#overview"><strong>Repo Snapshot</strong></a><span class="small muted">Purpose, stack, entry points and docs health for any repo.</span></li>
        <li><a href="explore.html#compare"><strong>Compare branches</strong></a><span class="small muted">What a branch adds before you merge it.</span></li>
        <li><a href="explore.html#story"><strong>Feature Finder</strong></a><span class="small muted">The commit where something was first added.</span></li>
        <li><a href="explore.html#files"><strong>Time Machine</strong></a><span class="small muted">Browse your project as it was at any commit.</span></li>
        <li><a href="learn.html#fixes"><strong>Undo a mistake</strong></a><span class="small muted">Safe recipes for the scary Git moments.</span></li>
        <li><a href="learn.html#cheatsheet"><strong>Cheat sheet</strong></a><span class="small muted">The commands you use every week.</span></li>
      </ul>
    </section>
    <section class="panel panel-pad">
      <h2>GitHub profile checklist</h2>
      <p class="small muted">${n} of ${PROFILE_CHECKLIST.length} done. A tidy profile works like a portfolio for internships, universities and competitions.</p>
      <div class="bar"><span style="width:${Math.round((n / PROFILE_CHECKLIST.length) * 100)}%"></span></div>
      <ul class="checklist" id="checklist">${PROFILE_CHECKLIST.map(([id, text]) => html`<li><label><input type="checkbox" data-check="${id}" ${check[id] ? raw('checked') : ''}> ${text}</label></li>`)}</ul>
    </section>`;
}

function teacherDash(me) {
  const list = teacherClasses();
  return html`
    <section class="panel panel-pad wide">
      <h2>Your classes</h2>
      ${list.length ? html`<table class="table"><thead><tr><th>Class</th><th>Code</th><th class="num">Students</th><th class="num">Quizzes</th><th>Week</th></tr></thead><tbody>
        ${list.map((c) => html`<tr><td><a href="classroom.html?class=${c.code}#classes">${c.name}</a></td><td><code>${c.code}</code></td><td class="num">${classRoster(c.code).length}</td><td class="num">${c.quizzes.length}</td><td>${c.week} of ${ROADMAP.length}</td></tr>`)}
      </tbody></table>` : html`<p class="muted">No classes yet. Create one in Teacher Studio and share its code with your students.</p>`}
      <p><a class="btn btn-small btn-primary" href="classroom.html">Open Teacher Studio</a></p>
    </section>
    <section class="panel panel-pad">
      <h2>Teaching shortcuts</h2>
      <ul class="tool-links">
        <li><a href="classroom.html#roadmap"><strong>Course roadmap</strong></a><span class="small muted">Six weeks, from first commit to reading real projects.</span></li>
        <li><a href="classroom.html#quizzes"><strong>Quiz maker</strong></a><span class="small muted">Write questions or pick from the bank.</span></li>
        <li><a href="classroom.html#tracker"><strong>Quiz tracker</strong></a><span class="small muted">Scores, completion and the hardest questions.</span></li>
        <li><a href="classroom.html#checker"><strong>Assignment checker</strong></a><span class="small muted">Grade student repositories against a rubric.</span></li>
      </ul>
    </section>`;
}

PAGES.account = () => {
  const user = currentUser();
  if (!user) { PAGES.login(); return; }

  function render() {
    const me = currentUser();
    const data = userData();
    const welcome = new URLSearchParams(location.search).has('welcome');
    const dash = me.role === 'teacher' ? teacherDash(me) : me.role === 'student' ? studentDash(me, data) : makerDash(me, data);
    mount($('#account'), html`
      <div class="page-head">
        <h1>${welcome ? `Welcome, ${me.name.split(' ')[0]}.` : `Hi, ${me.name.split(' ')[0]}.`}</h1>
        <p><span class="role-badge">${ROLES[me.role].label}</span> ${ROLES[me.role].blurb}.</p>
      </div>
      <div class="dash">${dash}${sharedPanels(me)}</div>`);
    wire(me, data);
  }

  function wire(me, data) {
    $('#profile').addEventListener('submit', (e) => { e.preventDefault(); updateProfile({ name: $('#p-name').value, role: $('#p-role').value }); toast('Profile saved'); render(); });
    $('#token-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const t = $('#gh-token').value.trim();
      if (!/^(gh[pousr]_|github_pat_)[A-Za-z0-9_]{20,}$/.test(t)) { toast('That does not look like a GitHub token', 'error'); return; }
      setUserToken(t); toast('Token saved in this browser'); render();
    });
    $('#clear-token')?.addEventListener('click', () => { setUserToken(''); render(); });
    $('#delete').addEventListener('click', () => { if (confirm('Delete your RepoLens account and all saved data from this browser?')) { deleteAccount(); location.href = 'index.html'; } });
    $('#open-repo')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const p = parseRepoUrl($('#open-url').value);
      if (!p.valid) { toast(p.reason, 'error'); return; }
      location.href = `explore.html?repo=${encodeURIComponent(p.fullName)}`;
    });
    $('#join-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const r = joinClass($('#join-code').value);
      if (!r.ok) { $('#join-error').textContent = r.error; return; }
      toast(`Joined ${r.cls.name}`); render();
    });
    $('#join-code')?.addEventListener('input', (e) => { e.target.value = normCode(e.target.value); });
    $('#leave-class')?.addEventListener('click', () => { if (confirm('Leave this class? Your quiz results stay with your teacher.')) { updateProfile({ classCode: '' }); render(); } });
    $$('[data-take]').forEach((b) => b.addEventListener('click', () => {
      const cls = getClass(me.classCode);
      const quiz = cls.quizzes.find((q) => q.id === b.dataset.take);
      const box = $('#quiz-run');
      quizRunner(box, quiz, (score, total, answers) => { recordAttempt({ code: cls.code, quizId: quiz.id, score, total, answers }); toast(`Saved: ${score}/${total}`); });
      box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }));
    $('#checklist')?.addEventListener('change', (e) => {
      const id = e.target.dataset.check;
      if (!id) return;
      const d = userData();
      d.checklist = { ...(d.checklist || {}), [id]: e.target.checked };
      saveUserData(d);
      render();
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

// ===== Teacher Studio =====
PAGES.classroom = () => {
  initChecker();
  const me = currentUser();
  const isTeacher = me?.role === 'teacher';
  const params = new URLSearchParams(location.search);
  let code = params.get('class') || store.get('repolens_studio_class') || '';
  let draft = null; // quiz being edited

  // Tabs (the hash picks the tab, so footer and dashboard links work)
  const tabs = $$('.studio-tabs [role="tab"]');
  const select = (id) => {
    if (!tabs.some((t) => t.getAttribute('aria-controls') === id)) id = 'classes';
    for (const t of tabs) {
      const on = t.getAttribute('aria-controls') === id;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      $(`#${t.getAttribute('aria-controls')}`).hidden = !on;
    }
    if (location.hash !== `#${id}`) history.replaceState(null, '', `${location.pathname}${location.search}#${id}`);
  };
  tabs.forEach((t, k) => {
    t.addEventListener('click', () => select(t.getAttribute('aria-controls')));
    t.addEventListener('keydown', (e) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (step) { const n = tabs[(k + step + tabs.length) % tabs.length]; select(n.getAttribute('aria-controls')); n.focus(); }
    });
  });
  addEventListener('hashchange', () => select(location.hash.slice(1)));

  const mine = () => (isTeacher ? teacherClasses() : []);
  const current = () => mine().find((c) => c.code === code) || mine()[0] || null;

  function bar() {
    const list = mine();
    const cls = current();
    mount($('#studio-bar'), !me ? html`<p class="notice">You can use the assignment checker and lab activities now. <a href="account.html?mode=signup&role=teacher&next=classroom.html">Create a free teacher account</a> to run classes, roadmaps and quizzes.</p>`
      : !isTeacher ? html`<p class="notice">Signed in as ${me.name} (${ROLES[me.role].label}). Classes and quizzes need a teacher account. You can change your role on <a href="account.html">your account page</a>.</p>`
      : list.length ? html`<div class="class-pick"><label for="class-pick">Working with</label><select id="class-pick">${list.map((c) => html`<option value="${c.code}" ${c.code === cls.code ? raw('selected') : ''}>${c.name} (${c.code})</option>`)}</select></div>`
      : html`<p class="small muted">Start by creating your first class below.</p>`);
    $('#class-pick')?.addEventListener('change', (e) => { code = e.target.value; store.set('repolens_studio_class', code); renderAll(); });
  }

  const locked = (what) => html`<div class="panel panel-pad locked"><h2>${what}</h2><p class="muted">This needs a teacher account.</p><a class="btn btn-small btn-primary" href="account.html?mode=signup&role=teacher&next=classroom.html">Create a teacher account</a></div>`;

  function renderClasses() {
    if (!isTeacher) { mount($('#classes'), locked('Classes and students')); return; }
    const cls = current();
    const roster = cls ? classRoster(cls.code) : [];
    const attempts = cls ? quizAttempts({ code: cls.code }) : [];
    mount($('#classes'), html`
      <div class="studio-grid">
        <section class="panel panel-pad">
          <h2>Create a class</h2>
          <form id="new-class">
            <div class="field"><label for="nc-name">Class name</label><input id="nc-name" placeholder="e.g. BSCS 3A – Git lab" required></div>
            <div class="field"><label for="nc-subject">Course or subject <span class="muted">(optional)</span></label><input id="nc-subject" placeholder="e.g. Software Engineering"></div>
            <button class="btn btn-primary btn-small" type="submit">Create class and get a code</button>
          </form>
        </section>
        ${cls ? html`<section class="panel panel-pad class-card">
          <h2>${cls.name}</h2>
          ${cls.subject ? html`<p class="muted">${cls.subject}</p>` : ''}
          <p class="small muted">Students enter this code when they create their account, or later on their dashboard:</p>
          <p class="class-code"><code>${cls.code}</code> <button class="btn btn-small btn-quiet" type="button" data-copy-code="${cls.code}">Copy code</button></p>
          <p class="small">${plural(roster.length, 'student')} · ${plural(cls.quizzes.length, 'quiz', 'quizzes')} · week ${cls.week} of ${ROADMAP.length}</p>
          <button class="link-btn small danger-link" type="button" id="del-class">Delete this class</button>
        </section>` : ''}
      </div>
      ${cls ? html`<section class="panel panel-pad">
        <h2>Students</h2>
        ${roster.length ? html`<div class="table-scroll"><table class="table"><thead><tr><th>Student</th><th>Joined</th><th>Lessons</th><th class="num">Quizzes taken</th><th class="num">Average</th><th></th></tr></thead><tbody>
          ${roster.map((s) => {
            const done = LESSONS.filter((l) => s.progress[l.id]?.done).length;
            const theirs = attempts.filter((a) => a.email === s.email);
            const best = cls.quizzes.map((q) => theirs.filter((a) => a.quizId === q.id)).filter((x) => x.length).map((x) => Math.max(...x.map((a) => a.score / a.total)));
            const avg = best.length ? Math.round((best.reduce((a, b) => a + b, 0) / best.length) * 100) : null;
            return html`<tr><td><strong>${s.name}</strong><div class="small muted">${s.email}</div></td><td class="small">${fmtDate(s.joinedAt)}</td>
              <td><span class="meter-row"><span class="meter-bar"><span style="width:${Math.round((done / LESSONS.length) * 100)}%"></span></span> ${done}/${LESSONS.length}</span></td>
              <td class="num">${best.length}/${cls.quizzes.length}</td><td class="num">${avg === null ? '—' : `${avg}%`}</td>
              <td><button class="link-btn small" type="button" data-remove="${s.email}">remove</button></td></tr>`;
          })}</tbody></table></div>`
          : html`<p class="muted">No students yet. Share the code <code>${cls.code}</code>; students who sign up with it appear here with their lesson progress and quiz scores.</p>`}
      </section>` : ''}`);
    $('#new-class').addEventListener('submit', (e) => {
      e.preventDefault();
      const r = createClass({ name: $('#nc-name').value, subject: $('#nc-subject').value });
      if (!r.ok) { toast(r.error, 'error'); return; }
      code = r.cls.code; store.set('repolens_studio_class', code);
      toast(`Class created. Code: ${r.cls.code}`);
      renderAll();
    });
    $('[data-copy-code]')?.addEventListener('click', (e) => copyText(e.target.dataset.copyCode));
    $('#del-class')?.addEventListener('click', () => { if (confirm(`Delete ${cls.name}? Its quizzes and results are removed too.`)) { deleteClass(cls.code); code = ''; renderAll(); } });
    $$('[data-remove]').forEach((b) => b.addEventListener('click', () => { if (confirm('Remove this student from the class?')) { removeStudent(cls.code, b.dataset.remove); renderAll(); } }));
  }

  function renderRoadmap() {
    const cls = isTeacher ? current() : null;
    mount($('#roadmap'), html`
      <h2>Course roadmap</h2>
      <p class="muted">A six-week plan to teach Git with real repositories. ${cls ? html`Set the current week and your students see it on their dashboard.` : 'Sign in as a teacher to share it with a class.'}</p>
      <ol class="roadmap">${ROADMAP.map((w) => html`<li class="week ${cls && cls.week === w.week ? 'current' : ''}">
        <div class="week-num">Week ${w.week}${cls && cls.week === w.week ? html`<span class="now">current</span>` : ''}</div>
        <div class="week-body">
          <h3>${w.title}</h3>
          <p class="small"><strong>Students will:</strong> ${w.goals.join('; ')}.</p>
          <p class="small"><strong>Lesson content:</strong> ${w.lessons.map((id) => { const l = LESSONS.find((x) => x.id === id); return html`<a href="learn.html#lesson-${id}">${l.title}</a> <span class="muted">(${l.minutes} min)</span> `; })}</p>
          <p class="small"><strong>In class:</strong> ${w.activity}</p>
          <p class="small"><strong>Practice task:</strong> ${w.task}</p>
          ${cls ? html`<div class="actions">${cls.week !== w.week ? html`<button class="btn btn-small btn-quiet" type="button" data-week="${w.week}">Set as current week</button>` : ''}<button class="btn btn-small btn-quiet" type="button" data-quiz-week="${w.week}">Make a quiz for this week</button></div>` : ''}
        </div></li>`)}</ol>`);
    $$('[data-week]').forEach((b) => b.addEventListener('click', () => { updateClass(cls.code, { week: +b.dataset.week }); toast(`Week ${b.dataset.week} is now current`); renderAll(); }));
    $$('[data-quiz-week]').forEach((b) => b.addEventListener('click', () => {
      const w = ROADMAP.find((x) => x.week === +b.dataset.quizWeek);
      const qs = w.lessons.flatMap((id) => LESSONS.find((l) => l.id === id).quiz).concat(EXTRA_QUESTIONS.slice((w.week - 1) % 4 * 2, (w.week - 1) % 4 * 2 + 2));
      draft = { title: `Week ${w.week}: ${w.title}`, questions: qs.map((q) => ({ q: q.q, options: [...q.options], answer: q.answer, why: q.why })) };
      renderQuizzes();
      select('quizzes');
    }));
  }

  function blankQuestion() { return { q: '', options: ['', '', '', ''], answer: 0, why: '' }; }

  function renderQuizzes() {
    if (!isTeacher) { mount($('#quizzes'), locked('Quiz maker')); return; }
    const cls = current();
    if (!cls) { mount($('#quizzes'), html`<div class="panel panel-pad"><h2>Quiz maker</h2><p class="muted">Create a class first, then write quizzes for it.</p></div>`); return; }
    draft = draft || { title: '', questions: [blankQuestion()] };
    const bank = questionBank();
    mount($('#quizzes'), html`
      <div class="studio-grid wide-left">
        <section class="panel panel-pad">
          <h2>${draft.id ? 'Edit quiz' : 'New quiz'} for ${cls.name}</h2>
          <form id="quiz-form">
            <div class="form-grid"><div><label for="qz-title">Quiz title</label><input id="qz-title" value="${draft.title}" placeholder="e.g. Week 3: branches" required></div>
            <div><label for="qz-due">Due date <span class="muted">(optional)</span></label><input id="qz-due" type="date" value="${draft.due || ''}"></div></div>
            <ol class="q-editor">${draft.questions.map((q, i) => html`<li data-qi="${i}">
              <div class="q-head"><label for="qq-${i}">Question ${i + 1}</label><button class="link-btn small" type="button" data-del-q="${i}">remove</button></div>
              <input id="qq-${i}" data-f="q" value="${q.q}" placeholder="Type the question">
              <div class="q-options">${q.options.map((o, oi) => html`<label class="q-opt"><input type="radio" name="ans-${i}" value="${oi}" ${q.answer === oi ? raw('checked') : ''} aria-label="Correct answer"><input data-opt="${oi}" value="${o}" placeholder="Option ${oi + 1}"></label>`)}</div>
              <input data-f="why" value="${q.why || ''}" placeholder="Why this is the answer (shown after submitting)">
            </li>`)}</ol>
            <p class="small muted">Tick the circle next to the correct option.</p>
            <div class="actions">
              <button class="btn btn-small btn-quiet" type="button" id="add-q">Add a question</button>
              <button class="btn btn-small btn-primary" type="submit">${draft.id ? 'Save changes' : 'Save and assign to class'}</button>
              ${draft.id || draft.title ? html`<button class="btn btn-small btn-quiet" type="button" id="new-q">Start a new quiz</button>` : ''}
            </div>
          </form>
        </section>
        <aside>
          <section class="panel panel-pad">
            <h3>Question bank</h3>
            <p class="small muted">${bank.length} ready-made questions. Click one to add it.</p>
            <ul class="bank">${bank.map((q, i) => html`<li><button type="button" data-bank="${i}"><span>${q.q}</span><span class="small muted">${q.from}</span></button></li>`)}</ul>
          </section>
          <section class="panel panel-pad">
            <h3>Quizzes in ${cls.name}</h3>
            ${cls.quizzes.length ? html`<ul class="saved-list">${cls.quizzes.map((q) => html`<li><span>${q.title}<br><span class="small muted">${plural(q.questions.length, 'question')} · ${plural(new Set(quizAttempts({ quizId: q.id }).map((a) => a.email)).size, 'student')} took it</span></span>
              <span><button class="link-btn small" type="button" data-edit="${q.id}">edit</button> <button class="link-btn small" type="button" data-del-quiz="${q.id}">delete</button></span></li>`)}</ul>` : html`<p class="small muted">None yet.</p>`}
          </section>
        </aside>
      </div>`);

    const form = $('#quiz-form');
    const readForm = () => {
      draft.title = $('#qz-title').value;
      draft.due = $('#qz-due').value || null;
      $$('.q-editor > li', form).forEach((li) => {
        const q = draft.questions[+li.dataset.qi];
        q.q = $('[data-f="q"]', li).value;
        q.why = $('[data-f="why"]', li).value;
        q.options = $$('[data-opt]', li).map((x) => x.value);
        const a = $(`input[name="ans-${li.dataset.qi}"]:checked`, li);
        q.answer = a ? +a.value : 0;
      });
    };
    $('#add-q').addEventListener('click', () => { readForm(); draft.questions.push(blankQuestion()); renderQuizzes(); });
    $('#new-q')?.addEventListener('click', () => { draft = null; renderQuizzes(); });
    $$('[data-del-q]').forEach((b) => b.addEventListener('click', () => { readForm(); draft.questions.splice(+b.dataset.delQ, 1); if (!draft.questions.length) draft.questions.push(blankQuestion()); renderQuizzes(); }));
    $$('[data-bank]').forEach((b) => b.addEventListener('click', () => {
      readForm();
      const q = bank[+b.dataset.bank];
      const item = { q: q.q, options: [...q.options], answer: q.answer, why: q.why };
      const empty = draft.questions.findIndex((x) => !x.q.trim() && x.options.every((o) => !o.trim()));
      if (empty >= 0) draft.questions[empty] = item; else draft.questions.push(item);
      renderQuizzes();
      toast('Question added');
    }));
    $$('[data-edit]').forEach((b) => b.addEventListener('click', () => { const q = cls.quizzes.find((x) => x.id === b.dataset.edit); draft = JSON.parse(JSON.stringify(q)); renderQuizzes(); }));
    $$('[data-del-quiz]').forEach((b) => b.addEventListener('click', () => { if (confirm('Delete this quiz and its results?')) { deleteQuiz(cls.code, b.dataset.delQuiz); renderAll(); } }));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      readForm();
      const qs = draft.questions.filter((q) => q.q.trim());
      if (!draft.title.trim()) { toast('Give the quiz a title', 'error'); return; }
      if (!qs.length) { toast('Add at least one question', 'error'); return; }
      const bad = qs.findIndex((q) => q.options.filter((o) => o.trim()).length < 2 || !q.options[q.answer]?.trim());
      if (bad >= 0) { toast(`Question ${bad + 1}: add at least two options and tick a correct one that isn’t empty`, 'error'); return; }
      const clean = qs.map((q) => {
        const opts = q.options.map((o, i) => ({ o: o.trim(), i })).filter((x) => x.o);
        return { q: q.q.trim(), options: opts.map((x) => x.o), answer: opts.findIndex((x) => x.i === q.answer), why: q.why.trim() };
      });
      saveQuiz(cls.code, { ...draft, title: draft.title.trim(), questions: clean });
      toast(draft.id ? 'Quiz updated' : 'Quiz saved and assigned to the class');
      draft = null;
      renderAll();
    });
  }

  function renderTracker() {
    if (!isTeacher) { mount($('#tracker'), locked('Quiz tracker')); return; }
    const cls = current();
    if (!cls || !cls.quizzes.length) { mount($('#tracker'), html`<div class="panel panel-pad"><h2>Quiz tracker</h2><p class="muted">${cls ? 'Make a quiz first; results appear here as students take it.' : 'Create a class first.'}</p></div>`); return; }
    const roster = classRoster(cls.code);
    const quizId = $('#trk-quiz')?.value || cls.quizzes[0].id;
    const quiz = cls.quizzes.find((q) => q.id === quizId) || cls.quizzes[0];
    const att = quizAttempts({ code: cls.code, quizId: quiz.id });
    const byStudent = roster.map((s) => {
      const t = att.filter((a) => a.email === s.email).sort((a, b) => a.at.localeCompare(b.at));
      return { ...s, tries: t, best: t.length ? Math.max(...t.map((a) => a.score)) : null, latest: t.at(-1) || null };
    });
    const took = byStudent.filter((s) => s.tries.length);
    const avg = took.length ? Math.round((took.reduce((n, s) => n + s.best, 0) / took.length / quiz.questions.length) * 100) : null;
    const firstTries = took.map((s) => s.tries[0]);
    const perQ = quiz.questions.map((q, i) => ({ q, right: firstTries.filter((a) => a.answers[i] === q.answer).length }));
    mount($('#tracker'), html`
      <section class="panel panel-pad">
        <div class="tracker-head"><h2>Quiz tracker</h2>
          <div><label for="trk-quiz" class="sr-only">Quiz</label><select id="trk-quiz">${cls.quizzes.map((q) => html`<option value="${q.id}" ${q.id === quiz.id ? raw('selected') : ''}>${q.title}</option>`)}</select></div>
          <button class="btn btn-small btn-quiet" type="button" id="trk-csv">Export CSV</button></div>
        <dl class="stat-grid stat-3">
          <div><dt>Completed</dt><dd>${took.length}/${roster.length}</dd></div>
          <div><dt>Class average (best try)</dt><dd>${avg === null ? '—' : `${avg}%`}</dd></div>
          <div><dt>Total attempts</dt><dd>${att.length}</dd></div>
        </dl>
        <div class="cols-2">
          <div>
            <h3>Students</h3>
            ${byStudent.length ? html`<table class="table"><thead><tr><th>Student</th><th class="num">Best</th><th class="num">Tries</th><th>Last try</th></tr></thead><tbody>
              ${byStudent.map((s) => html`<tr><td>${s.name}</td><td class="num">${s.best === null ? html`<span class="muted">not taken</span>` : `${s.best}/${quiz.questions.length}`}</td><td class="num">${s.tries.length}</td><td class="small">${s.latest ? fmtDate(s.latest.at) : '—'}</td></tr>`)}
            </tbody></table>` : html`<p class="muted small">No students in this class yet.</p>`}
          </div>
          <div>
            <h3>Question by question</h3>
            <p class="small muted">Share of students who got it right on their first try. Low bars show what to re-teach.</p>
            <ol class="q-stats">${perQ.map((x) => { const pct = firstTries.length ? Math.round((x.right / firstTries.length) * 100) : 0; return html`<li><span>${x.q.q}</span><span class="meter-row"><span class="meter-bar ${pct < 50 && firstTries.length ? 'low' : ''}"><span style="width:${pct}%"></span></span>${firstTries.length ? `${pct}%` : '—'}</span></li>`; })}</ol>
          </div>
        </div>
      </section>`);
    $('#trk-quiz').addEventListener('change', renderTracker);
    $('#trk-csv').addEventListener('click', () => {
      const rows = [['student', 'email', 'best_score', 'out_of', 'attempts', 'last_attempt'], ...byStudent.map((s) => [s.name, s.email, s.best ?? '', quiz.questions.length, s.tries.length, s.latest?.at || ''])];
      const csv = rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""').replace(/^([=+\-@])/, "'$1")}"`).join(',')).join('\n');
      download(`${quiz.title.replace(/[^\w-]+/g, '-')}-results.csv`, csv, 'text/csv');
    });
  }

  function renderAll() { bar(); renderClasses(); renderRoadmap(); renderQuizzes(); renderTracker(); }
  renderAll();
  select(location.hash.slice(1) || 'classes');
};

PAGES[document.body.dataset.page]?.();
