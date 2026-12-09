/** RepoLens — Explore page: Snapshot, Story, History, Compare, Files (Time Machine), Dependency map, Insights, Reading plan, Ask Iris. */
import { esc, raw, html, $, $$, mount, shortSha, plural, fmtNum, fmtDate, relTime, debounce, store, toast, copyText, renderRich, download, APP_NAME, SAMPLE_REPOS, LINE_COLORS, ROLES, passwordStrength, signUp, logIn, logOut, currentUser, updateProfile, userData, saveUserData, deleteAccount, parseRepoUrl, RepoLoadError, getUserToken, setUserToken, serverHealth, GitClient, GitHubApiClient, createClient, checkRepoExists, initLayout } from './core.js';
import { indexCommits, findCommit, topoSort, ancestors, branchMembership, rangeCommits, rangeDivergence, describeMerge, layoutLanes, originBranches, TYPE_INFO, subjectOf, bodyOf, classifyMessage, cleanSubject, extractReason, AREA_LABEL, isLockfile, fileArea, analyzePatch, sizeLabel, explainCommit, summarizeRange, LANG_BY_EXT, LANG_NAME, extOf, langOf, isIgnoredPath, filesToFetch, joinPath, stripCComments, parseJsonc, extractImports, packageName, createResolver, detectModules, moduleLabel, analyzeDependencies, findCycles, stem, tokenize, expandQuery, BM25, detectIntents, extractEntities, topicOf, GLOSSARY, lookupTerm, LESSONS, FIXES, CHEATSHEET, explainCommand, scoreCommitMessage, hotspots, coChange, contributors, ownership, activityByWeek, findEntryPoints, learningPath, typeMix, DEFAULT_RUBRIC, gradeRepository, createChatEngine, buildEvidence, verifyReferences, sourcesLine, buildKnowledge, repoStats, languageMix, detectStack, configFiles, docsHealth, entryPoints, purposeOf, changeSize, commitOneLiner, projectStory, pulse, findFeature, fileStory, buildFileTree, compareBranches } from './analysis.js';

// ===== ai =====
/**
 * @param {'chat'|'commit'|'range'|'module'} task
 * @returns {Promise<{text:string, invented:number, model:string}>}
 */
export async function askAI(kb, { task, question = '', evidence, history = [] }) {
  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ task, question, evidence: evidence.slice(0, 24000), history }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || 'The AI model is not available.');
  const checked = verifyReferences(data.text, kb);
  // An answer that cites a commit or file that is not in this repository is thrown away:
  // every caller then shows the built-in answer, which is computed from Git data only.
  if (checked.invented) {
    throw new Error(`The AI answer cited ${plural(checked.invented, 'reference')} that ${checked.invented === 1 ? 'is' : 'are'} not in this repository (${checked.unknown.slice(0, 3).join(', ')}), so it was discarded and the built-in answer is shown`);
  }
  return { text: checked.text, invented: 0, model: `${data.provider} · ${data.model}` };
}

/** First lines of each file's patch, so the model sees real code changes. */
export function patchExcerpt(detail, maxLines = 160) {
  const out = [];
  let used = 0;
  for (const f of detail.files || []) {
    if (used >= maxLines) { out.push('… (more files not shown)'); break; }
    out.push(`--- ${f.status} ${f.path} (+${f.additions}/-${f.deletions})`);
    const lines = (f.patch || '').split('\n').slice(0, Math.max(0, Math.min(40, maxLines - used)));
    out.push(...lines);
    used += lines.length + 1;
  }
  return out.join('\n');
}

// ===== history-view =====
const ROW_H = 46;
const LANE_W = 16;
const PAD = 14;
const laneX = (lane) => PAD + lane * LANE_W;
const color = (lane) => LINE_COLORS[lane % LINE_COLORS.length];

/** Commits that match the text/author/date/file filters. */
function matcher(f, kb) {
  const q = f.q.trim().toLowerCase();
  const from = f.from ? Date.parse(f.from) : null;
  const to = f.to ? Date.parse(f.to) + 86_400_000 : null;
  const file = f.file.trim().toLowerCase();
  if (!q && !f.author && !from && !to && !file && !f.type && !f.size) return null;
  const words = q.split(/\s+/).filter(Boolean);
  return (c) => {
    if (f.type && classifyMessage(c.message, c.parents.length).type !== f.type) return false;
    if (f.size) {
      const files = kb.commitFiles[c.sha];
      if (!files) return false;
      const lines = changeSize(files).lines;
      if (f.size === 'small' ? lines > 60 : lines <= 300) return false;
    }
    if (f.author && c.author.name !== f.author) return false;
    const t = Date.parse(c.authorDate);
    if (from && t < from) return false;
    if (to && t >= to) return false;
    if (q && !(c.sha.startsWith(q) || words.every((w) => c.message.toLowerCase().includes(w)))) return false;
    if (file && !(kb.commitFiles[c.sha] || []).some((x) => x.path.toLowerCase().includes(file) || (x.oldPath || '').toLowerCase().includes(file))) return false;
    return true;
  };
}

export function renderHistory(root, S, api) {
  const { kb } = S;
  const f = S.filters;
  const branchHead = f.branch ? kb.snap.branches.find((b) => b.name === f.branch)?.sha : null;
  let rows = branchHead ? kb.order.filter((c) => ancestors(kb.bySha, [branchHead]).has(c.sha)) : kb.order;
  const match = matcher(f, kb);
  const matches = match ? rows.filter(match) : rows;
  if (match && f.onlyMatches) rows = matches;
  const matchSet = new Set(matches.map((c) => c.sha));
  const layout = layoutLanes(rows);
  const width = laneX(layout.laneCount) + 4;

  // Labels for branch heads and tags
  const heads = new Map();
  for (const b of kb.snap.branches) { if (!heads.has(b.sha)) heads.set(b.sha, []); heads.get(b.sha).push({ name: b.name, tag: false, isDefault: b.isDefault }); }
  for (const t of kb.snap.tags) { if (!heads.has(t.sha)) heads.set(t.sha, []); heads.get(t.sha).push({ name: t.name, tag: true }); }
  const rangeSet = S.range.base && S.range.head ? new Set(rangeCommits(kb.bySha, kb.order, S.range.base, S.range.head).map((c) => c.sha)) : new Set();

  const authors = [...new Set(kb.order.map((c) => c.author.name))].sort((a, b) => a.localeCompare(b));
  const filterUi = html`
    <form class="filters" id="filters" aria-label="Filter commits">
      <div><label for="f-branch">Branch</label><select id="f-branch" name="branch"><option value="">All branches (${kb.snap.branches.length})</option>${kb.snap.branches.map((b) => html`<option value="${b.name}" ${b.name === f.branch ? raw('selected') : ''}>${b.name}${b.isDefault ? ' (default)' : ''}</option>`)}</select></div>
      <div><label for="f-author">Contributor</label><select id="f-author" name="author"><option value="">Anyone</option>${authors.map((a) => html`<option ${a === f.author ? raw('selected') : ''}>${a}</option>`)}</select></div>
      <div><label for="f-q">Search commits</label><input id="f-q" name="q" value="${f.q}" placeholder="Keywords or SHA, e.g. login"></div>
      <div><label for="f-type">Kind of change</label><select id="f-type" name="type"><option value="">All kinds</option>${['fix', 'feat', 'docs', 'style', 'refactor', 'test', 'build', 'merge', 'init', 'chore', 'revert'].map((t) => html`<option value="${t}" ${t === f.type ? raw('selected') : ''}>${TYPE_INFO[t].label}${t === 'fix' ? 'es' : t === 'feat' ? 's' : ''}</option>`)}</select></div>
      <div><label for="f-size">Change size</label><select id="f-size" name="size" ${kb.indexed ? '' : raw('disabled title="Indexing files…"')}><option value="">Any size</option><option value="small" ${f.size === 'small' ? raw('selected') : ''}>Small (60 lines or fewer)</option><option value="large" ${f.size === 'large' ? raw('selected') : ''}>Large (over 300 lines)</option></select></div>
      <div><label for="f-file">Changed file</label><input id="f-file" name="file" value="${f.file}" placeholder="e.g. Home.jsx" ${kb.indexed ? '' : raw('disabled title="Indexing files…"')}></div>
      <div><label for="f-from">From</label><input id="f-from" name="from" type="date" value="${f.from}"></div>
      <div><label for="f-to">To</label><input id="f-to" name="to" type="date" value="${f.to}"></div>
    </form>`;

  const segs = layout.segments.map((s) => {
    const x1 = laneX(s.fromLane);
    const x2 = laneX(s.toLane);
    const y1 = (s.fromRow + s.fromOff) * ROW_H;
    const y2 = (s.toRow + s.toOff) * ROW_H;
    const d = x1 === x2 ? `M${x1} ${y1}V${y2}` : `M${x1} ${y1}C${x1} ${(y1 + y2) / 2} ${x2} ${(y1 + y2) / 2} ${x2} ${y2}`;
    return `<path d="${d}" stroke="${color(s.colorLane)}" stroke-width="2.6" fill="none"${s.kind === 'dangling' ? ' stroke-dasharray="3 3"' : ''}/>`;
  }).join('');
  const nodes = rows.map((c) => {
    const n = layout.nodes.get(c.sha);
    const x = laneX(n.lane);
    const y = (n.row + 0.5) * ROW_H;
    const merge = c.parents.length > 1;
    return merge
      ? `<circle cx="${x}" cy="${y}" r="7" fill="var(--surface)" stroke="var(--ink)" stroke-width="3"/><circle cx="${x}" cy="${y}" r="2.2" fill="var(--ink)"/>`
      : `<circle cx="${x}" cy="${y}" r="5.2" fill="var(--surface)" stroke="${color(n.lane)}" stroke-width="3"/>`;
  }).join('');

  const rowHtml = rows.map((c) => {
    const cls = classifyMessage(c.message, c.parents.length);
    const labels = heads.get(c.sha) || [];
    const n = layout.nodes.get(c.sha);
    const classes = ['row', c.sha === S.selected ? 'selected' : '', rangeSet.has(c.sha) ? 'in-range' : '', match && !matchSet.has(c.sha) ? 'dim' : ''].join(' ');
    return html`<div class="${classes}" role="option" tabindex="-1" aria-selected="${c.sha === S.selected}" data-sha="${c.sha}" style="padding-left:${width}px">
      ${labels.map((l) => html`<span class="ref-pill ${l.tag ? 'tag' : ''}" style="--c:${color(n.lane)}">${l.tag ? 'tag ' : ''}${l.name}</span>`)}
      <span class="type-pill ${cls.type === 'merge' ? 'merge' : ''}">${TYPE_INFO[cls.type].label}</span>
      <span class="msg" title="${c.message}">${cleanSubject(c.message, c.parents.length)}</span>
      ${kb.commitFiles[c.sha] && changeSize(kb.commitFiles[c.sha]).lines > 300 && c.parents.length < 2 ? html`<span class="size-pill">large</span>` : ''}
      <span class="meta">${c.author.name}, ${relTime(c.authorDate)}</span>
      <span class="sha">${shortSha(c.sha)}</span>
    </div>`.__html;
  }).join('');

  mount(root, html`
    <div class="history">
      <section class="panel" aria-label="Commit graph">
        ${filterUi}
        ${S.range.base ? html`<div class="range-bar"><strong>Range:</strong> ${S.range.base ? html`from <code>${shortSha(S.range.base)}</code>` : ''} ${S.range.head ? html`to <code>${shortSha(S.range.head)}</code> (${plural(rangeSet.size, 'commit')})` : html`<span class="muted">— now choose the end commit (Shift+click or “Set as range end”)</span>`} <button class="btn btn-small btn-quiet" type="button" data-act="clear-range">Clear</button></div>` : ''}
        <div class="filter-summary">
          <span>${match ? html`${plural(matches.length, 'matching commit')} of ${rows === matches ? kb.order.length : rows.length}` : html`${plural(rows.length, 'commit')}${branchHead ? html` reachable from <code>${f.branch}</code>` : ' on all branches'}`} · ${plural(layout.laneCount, 'lane')}</span>
          <span>${match ? html`<label style="display:inline;font-weight:400"><input type="checkbox" id="only-matches" ${f.onlyMatches ? raw('checked') : ''}> Only show matches</label> · <button class="link-btn" type="button" data-act="reset-filters">Reset filters</button>` : html`Click a commit · Shift+click to select a range · ↑ ↓ to move`}</span>
        </div>
        <div class="graph-scroll" id="graph-scroll">
          <div class="graph" role="listbox" aria-label="Commits, newest first" tabindex="0" style="--row-h:${ROW_H}px;height:${rows.length * ROW_H}px">
            <svg class="lanes" width="${width}" height="${rows.length * ROW_H}" aria-hidden="true">${raw(segs)}${raw(nodes)}</svg>
            ${raw(rowHtml)}
          </div>
          ${rows.length ? '' : html`<p class="panel-pad muted">No commits match these filters.</p>`}
        </div>
        <div class="legend-row"><span>● commit</span><span>◉ merge (two or more parents)</span><span>Each colour is a lane; lines join where branches merge</span>${layout.segments.some((s) => s.kind === 'dangling') ? html`<span>dashed = parent outside this view</span>` : ''}</div>
      </section>
      <aside class="panel detail" id="detail" aria-live="polite"></aside>
    </div>`);

  // ---- events ----
  const form = $('#filters', root);
  form.addEventListener('change', (e) => { S.filters[e.target.name] = e.target.value; api.rerender(); });
  form.addEventListener('submit', (e) => e.preventDefault());
  let t;
  form.addEventListener('input', (e) => {
    if (e.target.type !== 'text' && e.target.tagName !== 'INPUT') return;
    if (e.target.type === 'date') return;
    clearTimeout(t);
    t = setTimeout(() => { S.filters[e.target.name] = e.target.value; api.rerender({ keepFocus: e.target.id }); }, 250);
  });
  $('#only-matches', root)?.addEventListener('change', (e) => { S.filters.onlyMatches = e.target.checked; api.rerender(); });
  root.querySelector('[data-act="reset-filters"]')?.addEventListener('click', () => { Object.assign(S.filters, { branch: '', author: '', q: '', file: '', from: '', to: '', type: '', size: '', onlyMatches: false }); api.rerender(); });
  root.querySelector('[data-act="clear-range"]')?.addEventListener('click', () => { S.range = { base: null, head: null }; api.rerender(); });

  const graph = $('.graph', root);
  graph.addEventListener('click', (e) => {
    const row = e.target.closest('.row');
    if (!row) return;
    if (e.shiftKey && S.selected && S.selected !== row.dataset.sha) setRange(S, api, S.selected, row.dataset.sha);
    else api.selectCommit(row.dataset.sha);
  });
  graph.addEventListener('keydown', (e) => {
    if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) return;
    e.preventDefault();
    const idx = rows.findIndex((c) => c.sha === S.selected);
    const next = e.key === 'ArrowDown' ? Math.min(rows.length - 1, idx + 1) : e.key === 'ArrowUp' ? Math.max(0, idx - 1) : Math.max(0, idx);
    if (rows[next]) api.selectCommit(rows[next].sha, { focusGraph: true });
  });

  renderDetail($('#detail', root), S, api);
  if (S.selected) $(`.row[data-sha="${S.selected}"]`, root)?.scrollIntoView({ block: 'nearest' });
}

/** Order two commits so base is the older (ancestor) one. */
function setRange(S, api, a, b) {
  const ca = S.kb.bySha.get(a);
  const cb = S.kb.bySha.get(b);
  const [base, head] = ancestors(S.kb.bySha, [b]).has(a) ? [a, b] : ancestors(S.kb.bySha, [a]).has(b) ? [b, a] : Date.parse(ca.committerDate) <= Date.parse(cb.committerDate) ? [a, b] : [b, a];
  S.range = { base, head };
  S.rangeView = true;
  api.rerender();
}

// ---------------------------------------------------------------------------
// Detail panel: a single commit, or a range summary
// ---------------------------------------------------------------------------

function renderDetail(el, S, api) {
  if (S.range.base && S.range.head && S.rangeView) return renderRange(el, S, api);
  const { kb } = S;
  const c = S.selected && kb.bySha.get(S.selected);
  if (!c) {
    mount(el, html`<div class="detail-body">
      <h2>Pick a commit</h2>
      <p class="muted">Click any row to see who made it, what changed and a plain-English explanation. Shift+click a second row to summarise everything in between.</p>
      <p class="muted small">Merges are drawn as rings: their lines come from every parent.</p>
    </div>`);
    return;
  }
  const merge = c.parents.length > 1 ? describeMerge(kb.bySha, kb.order, c) : null;
  const branches = kb.membership.get(c.sha) || [];
  const origin = kb.origin.get(c.sha);
  const body = c.message.split('\n').slice(1).join('\n').trim();
  mount(el, html`
    <div class="detail-head">
      <span class="type-pill ${c.parents.length > 1 ? 'merge' : ''}">${TYPE_INFO[classifyMessage(c.message, c.parents.length).type].label}</span>
      <h2>${cleanSubject(c.message, c.parents.length)}</h2>
      ${body ? html`<p class="small muted" style="white-space:pre-wrap;margin:0">${body}</p>` : ''}
    </div>
    <div class="detail-body">
      <dl class="kv">
        <dt>Commit</dt><dd><code>${c.sha}</code> <button class="link-btn small" type="button" data-copy="${c.sha}">copy</button></dd>
        <dt>Author</dt><dd>${c.author.name}${c.author.email ? html` <span class="muted">&lt;${c.author.email}&gt;</span>` : ''}</dd>
        <dt>Date</dt><dd>${fmtDate(c.authorDate, { dateStyle: 'medium', timeStyle: 'short' })} <span class="muted">(${relTime(c.authorDate)})</span></dd>
        <dt>${c.parents.length > 1 ? 'Parents' : 'Parent'}</dt><dd>${c.parents.length ? c.parents.map((p, i) => html`<button class="ref ref-commit" type="button" data-commit="${p}">${shortSha(p)}</button>${c.parents.length > 1 ? html` <span class="small muted">${i === 0 ? '(branch merged into)' : '(merged in)'}</span> ` : ''}`) : html`<span class="muted">none — this is the first commit</span>`}</dd>
        ${merge ? html`<dt>Merge</dt><dd>${merge.from ? html`Merged <code>${merge.from}</code>${merge.pr ? ` (pull request #${merge.pr})` : ''}` : 'Merged another line of work'}, bringing in ${plural(merge.brought.length, 'commit')}.</dd>` : ''}
        <dt>Branches</dt><dd>${branches.length ? branches.map((b) => html`<code>${b}</code> `) : html`<span class="muted">not on any branch head</span>`}${origin ? html`<br><span class="small muted">Made on <code>${origin.branch}</code>${origin.deleted ? ' (branch since deleted)' : ''}</span>` : ''}</dd>
        ${kb.children.get(c.sha)?.length ? html`<dt>Children</dt><dd>${kb.children.get(c.sha).map((s) => html`<button class="ref ref-commit" type="button" data-commit="${s}">${shortSha(s)}</button>`)}</dd>` : ''}
      </dl>
      <div class="actions">
        <button class="btn btn-small btn-primary" type="button" data-act="ask">Ask about this commit</button>
        ${merge ? html`<button class="btn btn-small btn-quiet" type="button" data-act="merged-range">Summarise merged branch</button>` : ''}
        <button class="btn btn-small btn-quiet" type="button" data-act="range-start">Set as range start</button>
        ${S.range.base && S.range.base !== c.sha ? html`<button class="btn btn-small btn-quiet" type="button" data-act="range-end">Set as range end</button>` : ''}
        <a class="btn btn-small btn-quiet" href="${kb.snap.repo.url}/commit/${c.sha}" target="_blank" rel="noopener">Open on GitHub</a>
      </div>
      <div id="explain-box"><div class="explain"><span class="typing"><i></i><i></i><i></i></span> Reading the changes…</div></div>
      <h3>Changed files</h3>
      <div id="files-box" class="muted small">Loading…</div>
    </div>`);

  el.querySelector('[data-copy]')?.addEventListener('click', (e) => copyText(e.target.dataset.copy));
  el.querySelector('[data-act="ask"]').addEventListener('click', () => api.askAbout({ type: 'commit', sha: c.sha }));
  el.querySelector('[data-act="range-start"]').addEventListener('click', () => { S.range = { base: c.sha, head: null }; S.rangeView = false; api.rerender(); });
  el.querySelector('[data-act="range-end"]')?.addEventListener('click', () => setRange(S, api, S.range.base, c.sha));
  el.querySelector('[data-act="merged-range"]')?.addEventListener('click', () => { S.range = { base: c.parents[0], head: c.parents[1] }; S.rangeView = true; api.rerender(); });

  const sha = c.sha;
  kb.getDetail(sha).then((detail) => {
    if (S.selected !== sha) return;
    const ex = explainCommit(c, detail, { moduleOf: kb.deps?.moduleOf, merge });
    mount($('#explain-box', el), html`
      <div class="explain">
        <h3>In plain English <span class="small muted">(${ex.size} change)</span></h3>
        ${renderRich(ex.summary)}
        <ul>${ex.bullets.map((b) => html`<li>${renderRich(b)}</li>`)}</ul>
        <p class="why">${ex.reason ? html`<strong>Why:</strong> the message says “${ex.reason}”.` : html`<strong>Why:</strong> ${ex.reasonNote}`}</p>
        ${ex.notAnalyzed.length ? html`<div class="na"><strong>Not fully analysed:</strong> ${ex.notAnalyzed.join(' ')}</div>` : ''}
        ${S.ai ? html`<div class="actions"><button class="btn btn-small btn-quiet" type="button" data-act="ai">Explain with AI</button></div><div id="ai-out"></div>` : ''}
      </div>`);
    $('[data-act="ai"]', el)?.addEventListener('click', async (e) => {
      e.target.disabled = true;
      const out = $('#ai-out', el);
      mount(out, html`<p class="small muted"><span class="typing"><i></i><i></i><i></i></span> Asking the AI model…</p>`);
      try {
        const text = `${ex.summary}\n${ex.bullets.join('\n')}\nReason in message: ${ex.reason || 'none'}`;
        const evidence = buildEvidence(kb, `[[c:${sha}]]\n${text}`, `DIFF EXCERPT:\n${patchExcerpt(detail)}`);
        const ai = await askAI(kb, { task: 'commit', evidence });
        mount(out, html`<div class="explain ai-answer">${renderRich(ai.text)}<p class="small muted">AI (${ai.model}) — written from the facts above.${ai.invented ? ` ${ai.invented} unknown reference(s) were flagged.` : ''}</p></div>`);
      } catch (err) {
        mount(out, html`<p class="small muted">${err.message}</p>`);
      }
    });
    renderFiles($('#files-box', el), detail);
  }).catch((err) => {
    mount($('#explain-box', el), html`<div class="notice">Could not load this commit’s changes: ${err.message}</div>`);
    mount($('#files-box', el), '');
  });
}

function renderFiles(el, detail) {
  const files = detail.files || [];
  if (!files.length) { mount(el, html`<p class="muted small">No file changes.</p>`); return; }
  el.classList.remove('muted', 'small');
  mount(el, html`<ul class="files">${files.map((f, i) => html`<li><details ${files.length <= 3 && i === 0 ? raw('open') : ''}>
      <summary><span class="status ${f.status}">${f.status}</span><span class="path">${f.oldPath ? `${f.oldPath} → ` : ''}${f.path}</span><span class="plusminus"><span class="p">+${f.additions}</span> <span class="m">−${f.deletions}</span></span></summary>
      ${f.patch ? html`<div class="diff">${raw(f.patch.split('\n').map((l) => `<div class="${l.startsWith('@@') ? 'h' : l.startsWith('+') ? 'a' : l.startsWith('-') ? 'd' : ''}">${esc(l) || ' '}</div>`).join(''))}${f.truncated ? html`<div class="h">… diff truncated</div>` : ''}</div>`
        : html`<p class="small muted" style="padding:0 0.7rem 0.6rem">${f.binary ? 'Binary file — no text diff.' : 'Diff too large to show.'}</p>`}
    </details></li>`)}</ul>`);
}

function renderRange(el, S, api) {
  const { kb } = S;
  const base = kb.bySha.get(S.range.base);
  const head = kb.bySha.get(S.range.head);
  const commits = rangeCommits(kb.bySha, kb.order, base.sha, head.sha);
  mount(el, html`
    <div class="detail-head">
      <span class="type-pill">Range</span>
      <h2>${plural(commits.length, 'commit')} from <code>${shortSha(base.sha)}</code> to <code>${shortSha(head.sha)}</code></h2>
      <p class="small muted" style="margin:0">Commits reachable from ${shortSha(head.sha)} but not from ${shortSha(base.sha)} (Git’s <code>${shortSha(base.sha)}..${shortSha(head.sha)}</code>).</p>
    </div>
    <div class="detail-body">
      <div class="actions">
        <button class="btn btn-small btn-primary" type="button" data-act="ask">Ask about this range</button>
        <button class="btn btn-small btn-quiet" type="button" data-act="close">Back to commit</button>
      </div>
      <div id="range-box"><div class="explain"><span class="typing"><i></i><i></i><i></i></span> Comparing…</div></div>
    </div>`);
  el.querySelector('[data-act="ask"]').addEventListener('click', () => api.askAbout({ type: 'range', base: base.sha, head: head.sha }));
  el.querySelector('[data-act="close"]').addEventListener('click', () => { S.rangeView = false; api.rerender(); });

  kb.compare(base.sha, head.sha).catch(() => null).then((cmp) => {
    const rs = summarizeRange({ commits, netFiles: cmp?.files || null, commitFiles: kb.commitFiles, moduleOf: kb.deps?.moduleOf, diverged: rangeDivergence(kb.bySha, base.sha, head.sha), netCapped: kb.snap.mode === 'api' });
    mount($('#range-box', el), html`
      <div class="explain">
        <h3>What changed across the range</h3>
        ${renderRich(rs.summary)}
        <ul>${rs.bullets.map((b) => html`<li>${renderRich(b)}</li>`)}</ul>
        <p class="why">${rs.reasons.length ? html`<strong>Reasons stated in messages:</strong> ${rs.reasons.slice(0, 4).map((r) => html`“${r.reason}” <button class="ref ref-commit" type="button" data-commit="${r.sha}">${shortSha(r.sha)}</button> `)}` : html`<strong>Why:</strong> none of these commit messages states a reason.`}</p>
        ${rs.notAnalyzed?.length ? html`<div class="na"><strong>Not fully analysed:</strong> ${rs.notAnalyzed.join(' ')}</div>` : ''}
        ${S.ai && !rs.empty ? html`<div class="actions"><button class="btn btn-small btn-quiet" type="button" data-act="ai">Summarise with AI</button></div><div id="ai-out"></div>` : ''}
      </div>
      ${rs.empty ? '' : html`<h3>Commits in this range</h3>
      <ul class="dep-list">${commits.slice(0, 40).map((c) => html`<li><button class="ref ref-commit" type="button" data-commit="${c.sha}">${shortSha(c.sha)}</button> ${cleanSubject(c.message, c.parents.length)} <span class="ev">${c.author.name}, ${fmtDate(c.authorDate)}</span></li>`)}</ul>
      <h3>Net file changes</h3>
      <ul class="files">${(rs.files || []).slice(0, 60).map((f) => html`<li><details><summary><span class="status ${f.status}">${f.status}</span><span class="path">${f.path}</span><span class="plusminus"><span class="p">+${f.additions}</span> <span class="m">−${f.deletions}</span></span></summary></details></li>`)}</ul>`}`);
    $('[data-act="ai"]', el)?.addEventListener('click', async (e) => {
      e.target.disabled = true;
      const out = $('#ai-out', el);
      mount(out, html`<p class="small muted"><span class="typing"><i></i><i></i><i></i></span> Asking the AI model…</p>`);
      try {
        const local = `${rs.summary}\n${rs.bullets.join('\n')}\n${commits.slice(0, 25).map((c) => `[[c:${c.sha}]] ${cleanSubject(c.message, c.parents.length)}`).join('\n')}`;
        const ai = await askAI(kb, { task: 'range', evidence: buildEvidence(kb, local) });
        mount(out, html`<div class="explain ai-answer">${renderRich(ai.text)}<p class="small muted">AI (${ai.model}) — written from the facts above.</p></div>`);
      } catch (err) {
        mount(out, html`<p class="small muted">${err.message}</p>`);
      }
    });
  });
}

// ===== deps-view =====
const SHORT_LANG = { js: 'JS/TS', py: 'Python', java: 'Java', kotlin: 'Kotlin', cs: 'C#', go: 'Go', rust: 'Rust', php: 'PHP', ruby: 'Ruby', c: 'C/C++', css: 'CSS', html: 'HTML' };
const NODE_W = 200;
const NODE_H = 58;
const H_GAP = 36;   // space between modules on the same level
const V_GAP = 84;   // space between levels

/** Column (level) for each module: longest path from modules nobody depends on. */
function layer(mods, edges) {
  const out = new Map(mods.map((m) => [m.id, []]));
  const indeg = new Map(mods.map((m) => [m.id, 0]));
  for (const e of edges) { if (out.has(e.from) && out.has(e.to)) { out.get(e.from).push(e.to); indeg.set(e.to, indeg.get(e.to) + 1); } }
  const level = new Map();
  const visiting = new Set();
  const visit = (id, d) => {
    if (visiting.has(id)) return; // cycle — ignore the back edge
    if ((level.get(id) ?? -1) >= d) return;
    level.set(id, d);
    visiting.add(id);
    for (const t of out.get(id)) visit(t, d + 1);
    visiting.delete(id);
  };
  const roots = mods.filter((m) => indeg.get(m.id) === 0);
  (roots.length ? roots : mods.slice(0, 1)).forEach((m) => visit(m.id, 0));
  mods.forEach((m) => { if (!level.has(m.id)) visit(m.id, 0); });
  return level;
}

function layout(mods, edges) {
  const level = layer(mods, edges);
  const rows = new Map();
  for (const m of mods) { const l = level.get(m.id); if (!rows.has(l)) rows.set(l, []); rows.get(l).push(m); }
  const pos = new Map();
  const keys = [...rows.keys()].sort((a, b) => a - b);
  // Order each level by the average position of the modules that use it (fewer crossings).
  keys.forEach((k, ri) => {
    const row = rows.get(k);
    if (ri > 0) {
      const bary = (m) => {
        const ns = edges.filter((e) => e.to === m.id && pos.has(e.from)).map((e) => pos.get(e.from).x);
        return ns.length ? ns.reduce((s, x) => s + x, 0) / ns.length : Infinity;
      };
      row.sort((a, b) => bary(a) - bary(b));
    } else row.sort((a, b) => b.files.length - a.files.length);
    const total = row.length * NODE_W + (row.length - 1) * H_GAP;
    row.forEach((m, i) => pos.set(m.id, { x: i * (NODE_W + H_GAP) - total / 2, y: ri * (NODE_H + V_GAP) }));
  });
  return pos;
}

export function renderDeps(root, S, api) {
  const { kb } = S;
  if (!kb.deps) {
    mount(root, html`<div class="loader" id="deps-loader"><h2>Building the dependency map</h2><p class="muted">Reading the source files on <code>${kb.snap.repo.defaultBranch}</code> and resolving their imports…</p><div class="bar"><span style="width:5%"></span></div><p class="small muted" id="deps-count"></p></div>`);
    kb.progress = (kind, done, total) => {
      if (kind !== 'deps') return;
      const bar = $('#deps-loader .bar span');
      if (bar) bar.style.width = `${Math.max(5, Math.round((done / Math.max(1, total)) * 100))}%`;
      const c = $('#deps-count');
      if (c) c.textContent = total ? `${done} of ${total} files` : '';
    };
    kb.ensureDeps({ detailed: S.depsDetailed }).then(() => api.rerender()).catch((err) => {
      mount(root, html`<div class="error-card"><h2>Could not build the map</h2><p>${err.message}</p><button class="btn btn-quiet" type="button" id="retry-deps">Try again</button></div>`);
      $('#retry-deps', root)?.addEventListener('click', () => api.rerender());
    });
    return;
  }

  const deps = kb.deps;
  const shown = deps.modules.filter((m) => m.codeFiles > 0 || m.dependsOn.length || m.usedBy.length);
  const ids = new Set(shown.map((m) => m.id));
  const edges = deps.moduleEdges.filter((e) => ids.has(e.from) && ids.has(e.to));
  const pos = layout(shown, edges);
  const colorOf = new Map(shown.map((m, i) => [m.id, LINE_COLORS[i % LINE_COLORS.length]]));
  const sel = S.module && ids.has(S.module) ? S.module : null;
  const related = new Set(sel ? [sel, ...edges.filter((e) => e.from === sel || e.to === sel).flatMap((e) => [e.from, e.to])] : []);

  const xs = [...pos.values()].map((p) => p.x);
  const ys = [...pos.values()].map((p) => p.y);
  const bounds = { x: Math.min(...xs) - 50, y: Math.min(...ys) - 40, w: Math.max(...xs) - Math.min(...xs) + NODE_W + 140, h: Math.max(...ys) - Math.min(...ys) + NODE_H + 80 };
  const canvasH = Math.min(680, Math.max(360, bounds.h * 1.1));
  const maxW = Math.max(1, ...edges.map((e) => e.weight));

  const edgeSvg = edges.map((e) => {
    const a = pos.get(e.from);
    const b = pos.get(e.to);
    const down = b.y > a.y;
    let d;
    if (down) {
      const x1 = a.x + NODE_W / 2;
      const y1 = a.y + NODE_H;
      const x2 = b.x + NODE_W / 2;
      const y2 = b.y - 6;
      d = `M${x1} ${y1} C${x1} ${y1 + V_GAP / 2} ${x2} ${y2 - V_GAP / 2} ${x2} ${y2}`;
    } else {
      // Same level or pointing upwards (a cycle): loop around the side.
      const x1 = a.x + NODE_W;
      const y1 = a.y + NODE_H / 2;
      const x2 = b.x + NODE_W;
      const y2 = b.y + NODE_H / 2;
      d = `M${x1} ${y1} C${x1 + 70} ${y1} ${x2 + 70} ${y2} ${x2 + 6} ${y2}`;
    }
    const cls = ['edge', e.kinds.includes('http') && !e.kinds.includes('import') ? 'http' : '', sel ? (e.from === sel || e.to === sel ? 'hi' : 'lo') : ''].join(' ');
    return `<path class="${cls}" d="${d}" stroke-width="${(1.4 + 2.6 * (e.weight / maxW)).toFixed(1)}" marker-end="url(#arrow${sel && (e.from === sel || e.to === sel) ? '-hi' : ''})"><title>${esc(moduleLabel(e.from))} → ${esc(moduleLabel(e.to))}: ${e.weight} link(s)</title></path>`;
  }).join('');

  const nodeSvg = shown.map((m) => {
    const p = pos.get(m.id);
    const label = m.id === '' ? '(root)' : m.id.split('/').slice(-2).join('/');
    const lang = Object.entries(m.langs).sort((a, b) => b[1] - a[1])[0]?.[0];
    const cls = ['node', m.id === sel ? 'selected' : '', sel && !related.has(m.id) ? 'lo' : ''].join(' ');
    return `<g class="${cls}" data-module="${esc(m.id)}" transform="translate(${p.x},${p.y})" tabindex="0" role="button" aria-label="Module ${esc(moduleLabel(m.id))}">
      <rect width="${NODE_W}" height="${NODE_H}" rx="10"/>
      <rect class="bar-c" x="0" y="0" width="8" height="${NODE_H}" rx="4" fill="${colorOf.get(m.id)}"/>
      <text x="20" y="24">${esc(label.length > 26 ? `…${label.slice(-25)}` : label)}</text>
      <text class="sub" x="20" y="42">${plural(m.files.length, 'file')}${lang ? ` · ${esc(SHORT_LANG[lang] || lang)}` : ''}</text>
    </g>`;
  }).join('');

  const st = deps.stats;
  mount(root, html`
    <div class="map-layout">
      <section class="panel" aria-label="Dependency map">
        <div class="map-toolbar">
          <span class="seg" role="group" aria-label="Detail level">
            <button type="button" data-detail="false" aria-pressed="${!S.depsDetailed}">Top-level folders</button>
            <button type="button" data-detail="true" aria-pressed="${!!S.depsDetailed}">Detailed modules</button>
          </span>
          <span class="muted">${plural(shown.length, 'module')} · ${plural(st.importEdges, 'import')} resolved${st.httpEdges ? ` · ${plural(st.httpEdges, 'HTTP call')}` : ''} · ${plural(st.parsedFiles, 'file')} read</span>
        </div>
        ${st.folderFallback ? html`<div class="notice" style="margin:0.8rem">No files in a supported language were found, so this map shows the folder structure only.</div>` : ''}
        ${st.unsupported.length ? html`<p class="small muted" style="margin:0.5rem 0.9rem 0">Not parsed for imports (shown by folder only): ${st.unsupported.slice(0, 6).map((u) => `.${u.ext} (${u.count})`).join(', ')}.</p>` : ''}
        ${deps.cycles.length ? html`<div class="notice" style="margin:0.6rem 0.9rem 0">Circular dependency: ${deps.cycles.map((c) => c.map(moduleLabel).join(' ⇄ ')).join('; ')}. Changes in one of these modules can affect the others.</div>` : ''}
        <div class="map-canvas" id="map-canvas" style="height:${canvasH}px">
          <svg id="map-svg" viewBox="${bounds.x} ${bounds.y} ${bounds.w} ${bounds.h}" role="img" aria-label="Module dependency graph">
            <defs>
              <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="var(--rule-strong)"/></marker>
              <marker id="arrow-hi" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="var(--ink)"/></marker>
            </defs>
            ${raw(edgeSvg)}${raw(nodeSvg)}
          </svg>
          <div class="zoom"><button type="button" data-zoom="in" aria-label="Zoom in">+</button><button type="button" data-zoom="out" aria-label="Zoom out">−</button><button type="button" data-zoom="fit" aria-label="Fit to screen">⤢</button></div>
          <div class="map-hint">Arrows point down to what a module imports · dashed = HTTP call · drag to move · scroll to zoom</div>
        </div>
      </section>
      <aside class="panel detail" id="module-panel"></aside>
    </div>`);

  // ---- interaction: select, pan, zoom ----
  const svg = $('#map-svg', root);
  const vb = { ...bounds };
  const setVB = () => svg.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
  const zoom = (factor, cx = vb.x + vb.w / 2, cy = vb.y + vb.h / 2) => {
    const w = Math.min(Math.max(vb.w * factor, 200), bounds.w * 4);
    const h = w * (vb.h / vb.w);
    vb.x = cx - (cx - vb.x) * (w / vb.w);
    vb.y = cy - (cy - vb.y) * (h / vb.h);
    vb.w = w; vb.h = h;
    setVB();
  };
  root.querySelector('.zoom').addEventListener('click', (e) => {
    const z = e.target.dataset.zoom;
    if (z === 'in') zoom(0.8); else if (z === 'out') zoom(1.25); else if (z === 'fit') { Object.assign(vb, bounds); setVB(); }
  });
  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = svg.getBoundingClientRect();
    const scale = Math.max(vb.w / r.width, vb.h / r.height);
    zoom(e.deltaY > 0 ? 1.12 : 0.89, vb.x + (e.clientX - r.left) * scale, vb.y + (e.clientY - r.top) * scale);
  }, { passive: false });
  let drag = null;
  svg.addEventListener('pointerdown', (e) => { if (!e.target.closest('.node')) { drag = { x: e.clientX, y: e.clientY, vx: vb.x, vy: vb.y }; svg.setPointerCapture(e.pointerId); } });
  svg.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const r = svg.getBoundingClientRect();
    const scale = Math.max(vb.w / r.width, vb.h / r.height);
    vb.x = drag.vx - (e.clientX - drag.x) * scale;
    vb.y = drag.vy - (e.clientY - drag.y) * scale;
    setVB();
  });
  svg.addEventListener('pointerup', () => { drag = null; });
  const pick = (e) => { const g = e.target.closest('.node'); if (g) api.selectModule(g.dataset.module); };
  svg.addEventListener('click', pick);
  svg.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(e); } });
  root.querySelectorAll('[data-detail]').forEach((b) => b.addEventListener('click', async () => {
    S.depsDetailed = b.dataset.detail === 'true';
    S.module = null;
    await kb.ensureDeps({ rebuild: true, detailed: S.depsDetailed });
    api.rerender();
  }));

  renderModulePanel($('#module-panel', root), S, api, sel, shown);
}

function renderModulePanel(el, S, api, id, shown) {
  const { kb } = S;
  const deps = kb.deps;
  if (id === null || id === undefined) {
    const hubs = [...shown].sort((a, b) => b.usedBy.length - a.usedBy.length).slice(0, 5);
    mount(el, html`<div class="detail-body">
      <h2>Pick a module</h2>
      <p class="muted">Click a box to see its files, what it depends on, what depends on it and what it is responsible for.</p>
      <h3>Most depended-on</h3>
      <ul class="dep-list">${hubs.map((m) => html`<li><button class="ref ref-module" type="button" data-module="${m.id}">${moduleLabel(m.id)}</button> used by ${plural(m.usedBy.length, 'module')}</li>`)}</ul>
      ${kb.skippedSources?.length ? html`<p class="small muted">${plural(kb.skippedSources.length, 'file')} were not read (binary, too large or over the limit).</p>` : ''}
    </div>`);
    return;
  }
  const m = deps.modules.find((x) => x.id === id);
  const touching = kb.order.filter((c) => c.parents.length < 2 && (kb.commitFiles[c.sha] || []).some((f) => !isLockfile(f.path) && deps.moduleOf(f.path) === id));
  const fileInfo = new Map(deps.files.map((f) => [f.path, f]));
  const ev = (e) => html`<span class="ev">e.g. <button class="ref ref-file" type="button" data-file="${e.from}">${e.from.split('/').pop()}</button> → <button class="ref ref-file" type="button" data-file="${e.to}">${e.to.split('/').pop()}</button>${e.spec ? html` via <code>${e.spec}</code>` : ''}${e.kind === 'http' ? ' (HTTP)' : ''}</span>`;
  mount(el, html`
    <div class="detail-head">
      <span class="type-pill">Module</span>
      <h2>${moduleLabel(m.id)}</h2>
    </div>
    <div class="detail-body">
      <div class="explain"><h3>Responsibility</h3>${renderRich(m.description)}<p class="small muted">Based on the module’s file names and import statements.</p>
        ${S.ai ? html`<div class="actions"><button class="btn btn-small btn-quiet" type="button" data-act="ai">Explain with AI</button></div><div id="ai-out"></div>` : ''}</div>
      <div class="actions"><button class="btn btn-small btn-primary" type="button" data-act="ask">Ask about this module</button></div>
      <h3>Depends on (${m.dependsOn.length})</h3>
      ${m.dependsOn.length ? html`<ul class="dep-list">${m.dependsOn.map((d) => html`<li><button class="ref ref-module" type="button" data-module="${d.id}">${moduleLabel(d.id)}</button> ${plural(d.weight, 'link')}${ev(d.evidence[0])}</li>`)}</ul>` : html`<p class="small muted">No other module in this repository.</p>`}
      <h3>Used by (${m.usedBy.length})</h3>
      ${m.usedBy.length ? html`<ul class="dep-list">${m.usedBy.map((d) => html`<li><button class="ref ref-module" type="button" data-module="${d.id}">${moduleLabel(d.id)}</button> ${plural(d.weight, 'link')}${ev(d.evidence[0])}</li>`)}</ul>` : html`<p class="small muted">Nothing imports this module.</p>`}
      ${m.externals.length ? html`<h3>External packages</h3><p class="small">${m.externals.slice(0, 14).map((x) => html`<code>${x.name}</code> `)}</p>` : ''}
      <h3>Files (${m.files.length})</h3>
      <ul class="dep-list">${m.files.slice(0, 40).map((p) => { const fi = fileInfo.get(p); return html`<li><button class="ref ref-file" type="button" data-file="${p}">${p.split('/').pop()}</button> <span class="ev">${p}${fi && (fi.imports.length || fi.importedBy.length) ? ` · imports ${fi.imports.length}, imported by ${fi.importedBy.length}` : ''}</span></li>`; })}</ul>
      ${touching.length ? html`<h3>Recent commits here</h3><ul class="dep-list">${touching.slice(0, 5).map((c) => html`<li><button class="ref ref-commit" type="button" data-commit="${c.sha}">${shortSha(c.sha)}</button> ${cleanSubject(c.message, 1)} <span class="ev">${c.author.name}, ${fmtDate(c.authorDate)}</span></li>`)}</ul>` : ''}
    </div>`);
  el.querySelector('[data-act="ask"]').addEventListener('click', () => api.askAbout({ type: 'module', id }));
  el.querySelector('[data-act="ai"]')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    const out = $('#ai-out', el);
    mount(out, html`<p class="small muted"><span class="typing"><i></i><i></i><i></i></span> Asking the AI model…</p>`);
    try {
      const excerpts = m.files.filter((p) => kb.contents?.[p]).slice(0, 5).map((p) => `--- ${p}\n${kb.contents[p].split('\n').slice(0, 30).join('\n')}`).join('\n');
      const local = `Module ${moduleLabel(id)}: ${m.description}\nDepends on: ${m.dependsOn.map((d) => moduleLabel(d.id)).join(', ') || 'nothing'}\nUsed by: ${m.usedBy.map((d) => moduleLabel(d.id)).join(', ') || 'nothing'}\nFiles: ${m.files.join(', ')}`;
      const ai = await askAI(kb, { task: 'module', evidence: buildEvidence(kb, local, `FILE EXCERPTS:\n${excerpts}`) });
      mount(out, html`<div class="explain ai-answer">${renderRich(ai.text)}<p class="small muted">AI (${ai.model}) — written from the module’s files.</p></div>`);
    } catch (err) {
      mount(out, html`<p class="small muted">${err.message}</p>`);
    }
  });
}

// ===== chat-view =====
function contextLabel(ctx) {
  if (!ctx) return null;
  if (ctx.type === 'commit') return `Commit ${shortSha(ctx.sha)}`;
  if (ctx.type === 'range') return `Range ${shortSha(ctx.base)}..${shortSha(ctx.head)}`;
  if (ctx.type === 'module') return `Module ${moduleLabel(ctx.id)}`;
  if (ctx.type === 'file') return `File ${ctx.path.split('/').pop()}`;
  return null;
}

function suggestions(S) {
  const { kb } = S;
  const ctx = S.chatContext;
  if (ctx?.type === 'commit') return ['What changed in this commit?', 'Who made it and when?', 'Why was this change made?', 'Which branches contain it?'];
  if (ctx?.type === 'range') return ['Summarise what changed in this range', 'Who worked on this range?', 'Why were these changes made?'];
  if (ctx?.type === 'module') return ['What does this module depend on?', 'What is this module responsible for?', 'Who changed it the most?', 'When was it last changed?'];
  const file = kb.snap.tree.find((t) => /(^|\/)(index|app|main|server)\.\w+$/i.test(t.path)) || kb.snap.tree.find((t) => /\.(jsx?|tsx?|py|java)$/.test(t.path));
  const merge = kb.order.find((c) => c.parents.length > 1);
  return [
    'What is this repository about?',
    file ? `Who changed ${file.path.split('/').pop()}?` : 'Who are the contributors?',
    merge ? `What changed in ${shortSha(merge.sha)}?` : `What changed in ${shortSha(kb.order[0].sha)}?`,
    'Which branches are not merged?',
    'When was the first commit?',
    'What is a merge commit?',
  ];
}

export function renderChat(root, S, api) {
  const label = contextLabel(S.chatContext);
  mount(root, html`
    <div class="chat">
      <section class="panel chat-main" aria-label="Chat with Iris about the repository">
        <div class="iris-head"><span class="iris-mark" aria-hidden="true"></span><div><strong>Iris</strong><span class="small muted">RepoLens assistant · answers from commits and files, with the proof linked</span></div></div>
        <div class="chat-context">
          <span class="muted">Asking about:</span>
          ${label ? html`<span class="ctx-chip">${label}<button type="button" aria-label="Clear selection" data-act="clear-ctx">×</button></span>` : html`<span class="ctx-chip" style="padding-right:0.7rem">The whole repository</span>`}
          ${S.ai ? html`<label style="display:inline-flex;gap:0.4rem;align-items:center;font-weight:400;margin:0 0 0 auto"><input type="checkbox" id="use-ai" ${S.useAI ? raw('checked') : ''}> Let AI phrase answers</label>` : html`<span class="small muted" style="margin-left:auto">Iris’s built-in engine (no AI key configured)</span>`}
        </div>
        <div class="messages" id="messages" aria-live="polite"></div>
        <form class="chat-form" id="chat-form">
          <label class="sr-only" for="chat-input">Your question</label>
          <textarea id="chat-input" rows="1" placeholder="Ask Iris about commits, files, modules, people… e.g. “When was the delete feature added?”"></textarea>
          <button class="btn btn-primary" type="submit">Ask</button>
        </form>
      </section>
      <aside>
        <div class="panel panel-pad">
          <h3>Try asking</h3>
          <div class="suggestions">${suggestions(S).map((q) => html`<button class="suggestion" type="button">${q}</button>`)}</div>
          <p class="small muted" style="margin-top:1rem">Iris links every answer to the commits and files it is based on. If the repository doesn’t contain the answer, Iris says so instead of guessing.</p>
        </div>
      </aside>
    </div>`);

  const list = $('#messages', root);
  const draw = () => {
    if (!S.chat.length) {
      mount(list, html`<div class="msg-bot">${renderRich(S.kb.chat.helpText())}</div>`);
      return;
    }
    mount(list, html`${S.chat.map((m) => (m.role === 'user'
      ? html`<div class="msg-user">${m.text}</div>`
      : html`<div class="msg-bot">${m.pending ? html`<span class="typing" aria-label="Thinking"><i></i><i></i><i></i></span>` : renderRich(m.text)}
          ${m.meta ? html`<div class="msg-meta"><span>${m.meta}</span>${m.evidence ? html`<details><summary>Show evidence</summary>${renderRich(m.evidence)}</details>` : ''}</div>` : ''}</div>`))}`);
    list.scrollTop = list.scrollHeight;
  };
  draw();

  const ask = async (question) => {
    const q = question.trim();
    if (!q || S.chatBusy) return;
    S.chatBusy = true;
    S.chat.push({ role: 'user', text: q });
    const bot = { role: 'bot', pending: true };
    S.chat.push(bot);
    draw();
    try {
      const local = await S.kb.chat.ask(q, S.chatContext);
      if (S.ai && S.useAI && local.intent !== 'greet' && local.intent !== 'help') {
        try {
          const history = S.chat.filter((m) => !m.pending).slice(-6, -1).map((m) => ({ role: m.role === 'user' ? 'user' : 'assistant', content: m.text.replace(/\[\[[cfm]:[^\]]*\]\]/g, '') }));
          const ai = await askAI(S.kb, { task: 'chat', question: q, evidence: buildEvidence(S.kb, local.text, S.chatContext ? `The user has selected: ${contextLabel(S.chatContext)}` : ''), history });
          // Every answer must carry references: if the AI cited none, attach the ones its evidence came from.
          const cited = /\[\[[cf]:/.test(ai.text);
          const sources = cited ? '' : sourcesLine(local.text);
          Object.assign(bot, { text: sources ? `${ai.text}\n\n${sources}` : ai.text, meta: `AI answer (${ai.model}), written only from the repository evidence below · every reference checked against the repository`, evidence: local.text });
        } catch (err) {
          Object.assign(bot, { text: local.text, meta: `Built-in engine (${err.message})` });
        }
      } else {
        Object.assign(bot, { text: local.text, meta: 'Iris · answered from Git data' });
      }
    } catch (err) {
      Object.assign(bot, { text: `Sorry — I couldn't answer that: ${err.message}`, meta: null });
    } finally {
      bot.pending = false;
      S.chatBusy = false;
      draw();
    }
  };

  const input = $('#chat-input', root);
  $('#chat-form', root).addEventListener('submit', (e) => { e.preventDefault(); const v = input.value; input.value = ''; ask(v); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#chat-form', root).requestSubmit(); } });
  root.querySelectorAll('.suggestion').forEach((b) => b.addEventListener('click', () => ask(b.textContent)));
  root.querySelector('[data-act="clear-ctx"]')?.addEventListener('click', () => { S.chatContext = null; api.rerender(); });
  $('#use-ai', root)?.addEventListener('change', (e) => { S.useAI = e.target.checked; });
  if (S.pendingQuestion) { const q = S.pendingQuestion; S.pendingQuestion = null; ask(q); } else input.focus({ preventScroll: true });
}

// ===== insights-view =====
function waitFor(root, S, api, what) {
  const { kb } = S;
  mount(root, html`<div class="loader"><h2>Preparing ${what}</h2><p class="muted">RepoLens needs the list of files each commit changed${kb.deps ? '' : ' and the dependency map'}.</p><div class="bar"><span id="prep-bar" style="width:5%"></span></div><p class="small muted" id="prep-txt"></p></div>`);
  kb.progress = (kind, done, total) => {
    const bar = $('#prep-bar');
    if (bar) bar.style.width = `${Math.max(5, Math.round((done / Math.max(1, total)) * 100))}%`;
    const t = $('#prep-txt');
    if (t) t.textContent = `${kind === 'index' ? 'Commits' : 'Files'}: ${done} of ${total}`;
  };
  Promise.all([kb.ensureIndex(), kb.ensureDeps({ detailed: S.depsDetailed })])
    .then(() => api.rerender())
    .catch((err) => mount(root, html`<div class="error-card"><h2>Could not prepare ${what}</h2><p>${err.message}</p></div>`));
}

function activityChart(weeks) {
  if (!weeks.length) return '';
  const W = 1200;
  const H = 150;
  const max = Math.max(...weeks.map((w) => w.count));
  const bw = Math.max(3, Math.min(40, (W - 20) / weeks.length - 4));
  const step = (W - 20) / weeks.length;
  const bars = weeks.map((w, i) => {
    const h = Math.max(2, (w.count / max) * (H - 30));
    return `<rect x="${10 + i * step}" y="${H - 18 - h}" width="${bw}" height="${h}" rx="2" fill="var(--line-2)"><title>Week of ${w.week}: ${w.count} commit(s)</title></rect>`;
  }).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Commits per week"><line x1="10" x2="${W - 10}" y1="${H - 18}" y2="${H - 18}" stroke="var(--rule)"/>${bars}<text x="10" y="${H - 4}">${weeks[0].week}</text><text x="${W - 10}" y="${H - 4}" text-anchor="end">${weeks.at(-1).week}</text><text x="${W - 10}" y="12" text-anchor="end">peak ${max}/week</text></svg>`;
}

export function renderInsights(root, S, api) {
  const { kb } = S;
  if (!kb.indexed || !kb.deps) return waitFor(root, S, api, 'insights');
  const hot = hotspots(kb.order, kb.commitFiles, { limit: 10 });
  const pairs = coChange(kb.order, kb.commitFiles, { limit: 10 });
  const own = ownership(kb.order, kb.commitFiles, kb.deps.moduleOf).slice(0, 10);
  const people = contributors(kb.order, kb.commitFiles, kb.deps.moduleOf);
  const mix = typeMix(kb.order);
  const total = kb.order.length;
  const f = (p) => html`<button class="ref ref-file" type="button" data-file="${p}">${p.split('/').pop()}</button>`;

  mount(root, html`
    <div class="insights">
      <section class="panel panel-pad wide">
        <h2>Activity over time</h2>
        <p class="small muted">${plural(total, 'commit')} by ${plural(people.length, 'person', 'people')}, from ${fmtDate([...kb.order].sort((a, b) => Date.parse(a.authorDate) - Date.parse(b.authorDate))[0].authorDate)} to ${fmtDate(kb.order[0].authorDate)}.</p>
        ${raw(activityChart(activityByWeek(kb.order)))}
        <p class="small" style="margin-top:0.6rem">${mix.map((m, i) => html`<span class="ref-pill" style="--c:${LINE_COLORS[i % LINE_COLORS.length]}">${TYPE_INFO[m.type].label} ${Math.round((m.count / total) * 100)}%</span>`)}</p>
      </section>

      <section class="panel panel-pad">
        <h2>Hotspots</h2>
        <p class="small muted">Files changed in the most commits. New work will probably touch these, and they are worth reading early.</p>
        ${hot.length ? html`<table class="table"><thead><tr><th>File</th><th class="num">Commits</th><th class="num">Lines</th><th>People</th></tr></thead><tbody>
          ${hot.map((h) => html`<tr><td>${f(h.path)}<div class="small muted">${h.path}</div></td><td class="num">${h.commits}</td><td class="num">+${h.additions}/−${h.deletions}</td><td class="small">${h.authors.slice(0, 2).join(', ')}</td></tr>`)}
        </tbody></table>` : html`<p class="muted">No file was changed more than once.</p>`}
      </section>

      <section class="panel panel-pad">
        <h2>Files that change together</h2>
        <p class="small muted">Pairs committed together again and again are coupled: when you edit one, check the other. Huge commits (25+ files) are ignored.</p>
        ${pairs.length ? html`<table class="table"><thead><tr><th>Pair</th><th class="num">Together</th><th class="num">Strength</th></tr></thead><tbody>
          ${pairs.map((p) => html`<tr><td>${f(p.a)} + ${f(p.b)}<div class="small muted">${p.shas.slice(0, 3).map((s) => html`<button class="ref ref-commit" type="button" data-commit="${s}">${shortSha(s)}</button>`)}</div></td><td class="num">${p.together}×</td><td class="num">${Math.round(p.confidence * 100)}%</td></tr>`)}
        </tbody></table>` : html`<p class="muted">No pair of files was committed together more than once.</p>`}
      </section>

      <section class="panel panel-pad">
        <h2>Who knows each module</h2>
        <p class="small muted">Share of changed lines per person. A bus factor of 1 means one person wrote most of it — ask them first.</p>
        <table class="table"><thead><tr><th>Module</th><th>Main people</th><th class="num">Bus factor</th></tr></thead><tbody>
          ${own.map((o) => html`<tr><td><button class="ref ref-module" type="button" data-module="${o.id}">${moduleLabel(o.id)}</button></td><td class="small">${o.authors.slice(0, 3).map((a) => html`${a.name} <span class="meter" style="width:${Math.max(4, Math.round(a.share * 60))}px"></span> ${Math.round(a.share * 100)}%<br>`)}</td><td class="num">${o.busFactor}</td></tr>`)}
        </tbody></table>
      </section>

      <section class="panel panel-pad">
        <h2>Contributors</h2>
        <table class="table"><thead><tr><th>Person</th><th class="num">Commits</th><th class="num">Lines</th><th>Mostly in</th></tr></thead><tbody>
          ${people.slice(0, 12).map((p) => html`<tr><td>${p.name}<div class="small muted">${fmtDate(p.first.authorDate)} – ${fmtDate(p.last.authorDate)} · ${plural(p.activeDays, 'day')}</div></td><td class="num">${p.commits}${p.merges ? html`<div class="small muted">+${p.merges} merges</div>` : ''}</td><td class="num">+${p.additions}/−${p.deletions}</td><td>${p.modules[0] ? html`<button class="ref ref-module" type="button" data-module="${p.modules[0].id}">${moduleLabel(p.modules[0].id)}</button>` : ''}</td></tr>`)}
        </tbody></table>
      </section>
    </div>`);
}

export function renderGuide(root, S, api) {
  const { kb } = S;
  if (!kb.indexed || !kb.deps) return waitFor(root, S, api, 'your reading plan');
  const steps = learningPath({ tree: kb.snap.tree, deps: kb.deps, contents: kb.contents || {}, commits: kb.order, order: kb.order, bySha: kb.bySha, commitFiles: kb.commitFiles });
  mount(root, html`
    <div class="map-layout">
      <section class="panel panel-pad">
        <h2>Reading plan for ${kb.snap.repo.fullName}</h2>
        <p class="muted">An order to explore this repository in, worked out from its files, imports and history. Click any file, module or commit to open it.</p>
        <ol class="steps">
          ${steps.map((s) => html`<li>
            <h3>${s.title}</h3>
            ${renderRich(s.text)}
            ${s.files?.length ? html`<p>${s.files.map((p) => html`<button class="ref ref-file" type="button" data-file="${p}">${p}</button> `)}</p>` : ''}
            ${s.modules?.length ? html`<p>${s.modules.map((id) => html`<button class="ref ref-module" type="button" data-module="${id}">${moduleLabel(id)}</button> `)}</p>` : ''}
          </li>`)}
        </ol>
      </section>
      <aside class="panel panel-pad">
        <h3>New to Git?</h3>
        <p class="small">A few words you will see everywhere in this app:</p>
        <dl class="kv">
          <dt>Commit</dt><dd>a saved snapshot with a message</dd>
          <dt>Branch</dt><dd>a separate line of work</dd>
          <dt>Merge</dt><dd>joins two lines; it has two parents</dd>
          <dt>Diff</dt><dd>green lines added, red removed</dd>
        </dl>
        <a class="btn btn-small btn-quiet" href="learn.html">Open Git Academy</a>
      </aside>
    </div>`);
}

// ===== snapshot-view =====
const fileChip = (p, label) => html`<button class="ref ref-file" type="button" data-file="${p}">${label || p.split('/').pop()}</button>`;
const fmtBytes = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b} B`);
const MIX_COLORS = ['#0e1a2b', '#2f6db5', '#c48a1c', '#2e8a5a', '#b4487c', '#6f58c4', '#d1553a', '#5d6b80'];

function loading(root, title, text) {
  mount(root, html`<div class="loader"><h2>${title}</h2><p class="muted">${text}</p><div class="bar"><span id="prep-bar" style="width:5%"></span></div><p class="small muted" id="prep-txt"></p></div>`);
}

/** Wait for the per-commit file lists (instant with the Git engine). */
function waitIndex(root, S, api, what) {
  loading(root, `Preparing ${what}`, 'RepoLens needs the list of files each commit changed.');
  S.kb.progress = (kind, done, total) => {
    const bar = $('#prep-bar');
    if (bar) bar.style.width = `${Math.max(5, Math.round((done / Math.max(1, total)) * 100))}%`;
    const t = $('#prep-txt');
    if (t) t.textContent = `Commits: ${done} of ${total}`;
  };
  S.kb.ensureIndex().then(() => api.rerender()).catch((err) => mount(root, html`<div class="error-card"><h2>Could not prepare ${what}</h2><p>${err.message}</p></div>`));
}

const KIND_HELP = {
  'Front-end framework': 'builds what you see and click in the browser',
  'Full-stack framework': 'builds both the pages you see and the server behind them',
  'Back-end framework': 'runs on the server: it answers requests and talks to the database',
  'Static site framework': 'turns files into a fast website',
  Database: 'stores the project’s data so it is still there next time',
  'Backend service': 'a ready-made online service for accounts, storage or data',
  Styling: 'controls colours, spacing and layout',
  'UI components': 'ready-made buttons, icons and other interface pieces',
  Runtime: 'the program that runs the code, plus its package manager',
  'HTTP client': 'lets the code send requests to other servers',
  'Back-end middleware': 'a small add-on that checks or changes every request',
  Configuration: 'loads settings and secrets from a file',
  'Code quality': 'checks the code for mistakes and keeps the style consistent',
  'Dev tool': 'helps while developing, for example by restarting the server on changes',
  Routing: 'decides which page to show for each web address',
  'Build tool': 'bundles the code so it loads fast in the browser',
  Testing: 'runs automatic checks that the code still works',
  Hardware: 'code or files for microcontrollers, circuits or 3D parts',
  'Hardware library': 'Arduino code that talks to a sensor, motor or module',
  Language: 'a programming language',
  Hosting: 'puts the project online',
  Deployment: 'packages the app so it runs the same everywhere',
  Automation: 'runs checks automatically on every change',
  'Mobile app': 'builds apps for phones',
  'Desktop app': 'builds apps for computers',
  Authentication: 'handles log in and passwords',
  State: 'keeps track of data while the app is open',
  'Data fetching': 'loads data from the server and keeps it up to date',
  Validation: 'checks that data has the right shape',
  Animation: 'adds motion to the interface',
  Charts: 'draws charts and graphs',
  'Data science': 'works with numbers and data tables',
  'Machine learning': 'trains and runs AI models',
  AI: 'connects to an AI model',
  Monorepo: 'keeps several packages in one repository',
  'Real-time': 'sends live updates between server and browser',
};
const DOC_WHY = {
  readme: 'The README is the front page of a project. It is the first thing visitors read.',
  'readme-length': 'A few sentences are not enough for a newcomer. A good README explains what, why and how.',
  install: 'Without setup steps, nobody else can run the project, including you in a year.',
  license: 'Without a licence, others are not legally allowed to reuse the code.',
  gitignore: 'Stops big or secret files, like node_modules or passwords, from being uploaded.',
  env: 'Tells others which secret settings they need, without sharing your real keys.',
  contributing: 'Explains how other people can help, which makes open-source projects grow.',
  changelog: 'Lets users see what changed between versions.',
  docs: 'Longer guides that don’t fit in the README.',
  tests: 'Automatic checks that prove the code works and keep it working after changes.',
  ci: 'Runs the tests automatically every time someone pushes code.',
};

export function renderSnapshot(root, S, api) {
  const { kb } = S;
  if (!kb.profile) {
    loading(root, 'Reading the README and settings files', 'The Snapshot reads a handful of small files: README, package lists and sketches.');
    kb.ensureProfile().then(() => api.rerender()).catch((err) => mount(root, html`<div class="error-card"><h2>Could not read the repository files</h2><p>${err.message}</p></div>`));
    return;
  }
  const p = kb.profile;
  const r = kb.snap.repo;
  const st = p.stats;
  const pl = pulse(kb.order, kb.commitFiles);
  const groups = new Map();
  for (const x of p.stack) { if (!groups.has(x.kind)) groups.set(x.kind, []); groups.get(x.kind).push(x); }
  const STATUS = { active: 'Active: changed in the last 30 days', quiet: 'Quiet: no commits for over a month', inactive: 'Inactive: no commits for over six months' };

  mount(root, html`
    <div class="snap">
      <section class="panel panel-pad snap-purpose" id="purpose-finder">
        <h2>What this project does</h2>
        ${p.purpose.description ? html`<p class="lead-line">${p.purpose.description}</p>` : ''}
        ${p.purpose.readmeIntro ? html`<blockquote class="readme-quote">${p.purpose.readmeIntro}<footer>From ${fileChip(p.docs.readmePath, p.docs.readmePath)}</footer></blockquote>` : html`<p class="muted">The repository has no README introduction to quote.</p>`}
        <p><strong>Purpose Finder:</strong> ${p.purpose.summary}</p>
        ${p.purpose.topics.length ? html`<p class="chips">${p.purpose.topics.map((t) => html`<span class="chip">${t}</span>`)}</p>` : ''}
        <div class="actions">
          <button class="btn btn-small btn-primary" type="button" data-act="ask-overview">Ask Iris to explain it</button>
          ${S.ai ? html`<button class="btn btn-small btn-quiet" type="button" data-act="ai-summary">Write an AI summary</button>` : ''}
        </div>
        <div id="ai-summary"></div>
      </section>

      <section class="panel panel-pad" id="snapshot">
        <h2>Repository snapshot</h2>
        <p class="panel-help">The project in numbers. A <strong>commit</strong> is one saved change, a <strong>branch</strong> is a separate line of work, and a <strong>merge</strong> joins two branches.</p>
        <dl class="stat-grid">
          <div><dt>Files</dt><dd>${fmtNum(st.files)}</dd></div>
          <div><dt>Folders</dt><dd>${fmtNum(st.folders)}</dd></div>
          <div><dt>Commits</dt><dd>${fmtNum(st.commits)}</dd></div>
          <div><dt>Branches</dt><dd>${st.branches}</dd></div>
          <div><dt>Contributors</dt><dd>${st.contributors}</dd></div>
          <div><dt>Merges</dt><dd>${st.merges}</dd></div>
          <div><dt>Tags</dt><dd>${st.tags}</dd></div>
          <div><dt>Size</dt><dd>${fmtBytes(st.bytes)}</dd></div>
        </dl>
        <dl class="kv small">
          <dt>Default branch</dt><dd><code>${r.defaultBranch}</code></dd>
          <dt>First commit</dt><dd>${st.first ? fmtDate(st.first) : 'unknown'}</dd>
          <dt>Last commit</dt><dd>${st.last ? html`${fmtDate(st.last)} <span class="muted">(${relTime(st.last)})</span>` : 'unknown'}</dd>
          <dt>Licence</dt><dd>${r.license || html`<span class="muted">none found</span>`}</dd>
          ${r.stars != null ? html`<dt>Stars, forks</dt><dd>${fmtNum(r.stars)}, ${fmtNum(r.forks)}</dd>` : ''}
        </dl>
      </section>

      <section class="panel panel-pad" id="languages">
        <h2>Language mix</h2>
        <p class="panel-help">Which programming languages the project is written in, by size. Click a language to list its files.</p>
        ${p.mix.languages.length ? html`
          <div class="langbar" role="img" aria-label="${p.mix.languages.map((l) => `${l.name} ${l.percent.toFixed(1)}%`).join(', ')}">${p.mix.languages.map((l, i) => html`<span style="width:${Math.max(0.6, l.percent)}%;background:${MIX_COLORS[i % MIX_COLORS.length]}" title="${l.name} ${l.percent.toFixed(1)}%"></span>`)}</div>
          <ul class="lang-list">${p.mix.languages.slice(0, 8).map((l, i) => html`<li><button type="button" data-lang="${l.name}"><i style="background:${MIX_COLORS[i % MIX_COLORS.length]}"></i><span>${l.name}</span><span class="muted">${l.percent.toFixed(1)}% · ${plural(l.files, 'file')}</span></button></li>`)}</ul>
          <div id="lang-files"></div>
          ${p.mix.data.length ? html`<p class="small muted">Also: ${p.mix.data.map((d) => `${d.name} (${d.files})`).join(', ')}.</p>` : ''}`
          : html`<p class="muted">No source code files were found.</p>`}
        <p class="small muted">Measured by file size on <code>${r.defaultBranch}</code>, ignoring dependencies and build output.</p>
      </section>

      <section class="panel panel-pad" id="stack">
        <h2>Tech stack</h2>
        <p class="panel-help">The frameworks, libraries and tools this project uses. Click any name to learn what it does and see the file that proves it.</p>
        ${p.stack.length ? html`<dl class="stack-list">${[...groups].map(([kind, items]) => html`<div><dt>${kind}</dt><dd>${items.map((x) => html`<button class="chip chip-btn" type="button" data-stack="${p.stack.indexOf(x)}">${x.name}</button>`)}</dd></div>`)}</dl>
          <div class="stack-detail" id="stack-detail" aria-live="polite"></div>`
          : html`<p class="muted">No package lists or framework files were found, so the stack is unknown.</p>`}
      </section>

      <section class="panel panel-pad" id="docs-health">
        <h2>Docs health</h2>
        <p class="panel-help">How well the project explains itself to a newcomer. Click any line to see why it matters.</p>
        <div class="health"><span class="health-score">${p.docs.score}</span><span><strong>${p.docs.grade}</strong><br><span class="small muted">out of 100, from ${p.docs.checks.length} checks</span></span></div>
        <div class="bar"><span style="width:${p.docs.score}%"></span></div>
        <div class="doc-checks">${p.docs.checks.map((c) => html`<details class="doc-check ${c.ok ? 'ok' : 'missing'}"><summary><span class="doc-state">${c.ok ? 'Yes' : 'Missing'}</span>${c.label}</summary>
          <p>${DOC_WHY[c.id]}${c.ok && c.evidence ? html` Found: <code>${c.evidence}</code>.` : html` <strong>How to fix:</strong> ${c.tip}`}</p></details>`)}</div>
      </section>

      <section class="panel panel-pad" id="entry-points">
        <h2>Entry points</h2>
        <p class="panel-help">The file where the program most likely starts running. Reading this first is the quickest way to understand how everything else is reached. Click a file to see its history.</p>
        ${p.entries.length ? html`<ul class="dep-list">${p.entries.map((e) => html`<li>${fileChip(e.path, e.path)}<span class="ev">${e.why}</span></li>`)}</ul>` : html`<p class="muted">No obvious start file was found.</p>`}
      </section>

      <section class="panel panel-pad" id="config">
        <h2>Configuration guide</h2>
        <p class="panel-help">Settings files control how the project is installed, built and run. Here is what each one is for.</p>
        ${p.config.length ? html`<table class="table"><tbody>${p.config.map((c) => html`<tr><td>${fileChip(c.path, c.path)}</td><td class="small">${c.what}</td></tr>`)}</tbody></table>` : html`<p class="muted">No configuration files were found.</p>`}
      </section>

      <section class="panel panel-pad" id="pulse">
        <h2>Recent activity</h2>
        <p class="panel-help">Whether people are still working on the project, and what they changed last.</p>
        <p><span class="status-dot ${pl.status}"></span><strong>${STATUS[pl.status]}</strong><br><span class="small muted">Last commit ${relTime(pl.lastCommitAt)}, on ${fmtDate(pl.lastCommitAt)}.</span></p>
        <p class="small">In the 30 days before that commit: ${plural(pl.commits, 'commit')} by ${pl.authors.join(', ') || 'nobody'}${pl.types.length ? html`, mostly ${pl.types.slice(0, 3).map((t) => TYPE_INFO[t.type].label.toLowerCase()).join(', ')}` : ''}.</p>
        ${pl.topFiles.length ? html`<p class="small">Most-edited files: ${pl.topFiles.map((t) => html`${fileChip(t.path)} `)}</p>` : ''}
        <ul class="dep-list">${kb.order.slice(0, 5).map((c) => html`<li><button class="ref ref-commit" type="button" data-commit="${c.sha}">${shortSha(c.sha)}</button> ${cleanSubject(c.message, c.parents.length)} <span class="ev">${c.author.name}, ${relTime(c.authorDate)}</span></li>`)}</ul>
        <button class="btn btn-small btn-quiet" type="button" data-tab-go="story">Read the full story</button>
      </section>
    </div>`);

  root.addEventListener('click', (e) => {
    const lang = e.target.closest('[data-lang]');
    if (lang) {
      const name = lang.dataset.lang;
      const open = lang.getAttribute('aria-expanded') === 'true';
      $$('[data-lang]', root).forEach((b) => b.setAttribute('aria-expanded', 'false'));
      if (open) { mount($('#lang-files', root), ''); return; }
      lang.setAttribute('aria-expanded', 'true');
      const files = kb.snap.tree.filter((f) => !isIgnoredPath(f.path) && languageMix([f]).languages[0]?.name === name).slice(0, 40);
      mount($('#lang-files', root), html`<div class="lang-files"><p class="small"><strong>${name}</strong> files${files.length === 40 ? ' (first 40)' : ''}:</p><p>${files.map((f) => html`${fileChip(f.path, f.path)} `)}</p></div>`);
      return;
    }
    const st = e.target.closest('[data-stack]');
    if (st) {
      const x = p.stack[+st.dataset.stack];
      $$('[data-stack]', root).forEach((b) => b.classList.toggle('on', b === st));
      mount($('#stack-detail', root), html`<p><strong>${x.name}</strong> is a ${x.kind.toLowerCase()}${KIND_HELP[x.kind] ? `: it ${KIND_HELP[x.kind]}` : ''}.</p><p class="small">Found in ${fileChip(x.evidence, x.evidence)}</p>`);
    }
  });
  root.querySelector('[data-act="ask-overview"]').addEventListener('click', () => { S.chatContext = null; S.pendingQuestion = 'What is this repository about?'; api.goto('ask'); });
  root.querySelector('[data-tab-go]')?.addEventListener('click', (e) => api.goto(e.target.dataset.tabGo));
  root.querySelector('[data-act="ai-summary"]')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    const out = $('#ai-summary', root);
    mount(out, html`<p class="small muted"><span class="typing"><i></i><i></i><i></i></span> Asking the AI model…</p>`);
    try {
      const facts = [`Purpose: ${p.purpose.summary}`, p.purpose.description ? `Description: ${p.purpose.description}` : '', p.purpose.readmeIntro ? `README: ${p.purpose.readmeIntro}` : '',
        `Stack: ${p.stack.map((x) => `${x.name} (${x.kind}, ${x.evidence})`).join('; ')}`, `Entry points: ${p.entries.map((x) => `[[f:${x.path}]] ${x.why}`).join('; ')}`].filter(Boolean).join('\n');
      const ai = await askAI(kb, { task: 'chat', question: 'In 4 to 6 sentences for a beginner, explain what this project does, how it is built and where to start reading.', evidence: buildEvidence(kb, facts) });
      mount(out, html`<div class="explain ai-answer">${renderRich(ai.text)}<p class="small muted">AI (${ai.model}), written from the facts above.</p></div>`);
    } catch (err) { mount(out, html`<p class="small muted">${err.message}</p>`); }
  });
}

// ===== story-view =====
function monthChart(months) {
  if (!months.length) return '';
  const W = 1200; const H = 140;
  const max = Math.max(...months.map((m) => m.commits));
  const step = (W - 20) / months.length;
  const bw = Math.max(4, Math.min(60, step - 6));
  const bars = months.map((m, i) => {
    const h = Math.max(2, (m.commits / max) * (H - 34));
    return `<rect x="${10 + i * step}" y="${H - 20 - h}" width="${bw}" height="${h}" rx="2" fill="var(--ink)"><title>${esc(m.label)}: ${m.commits} commit(s)</title></rect>${months.length <= 16 ? `<text x="${10 + i * step + bw / 2}" y="${H - 6}" text-anchor="middle">${esc(m.daily ? m.label : m.label.replace(/^(\w{3})\w* \d{2}(\d{2})$/, '$1 ’$2'))}</text>${m.commits ? `<text x="${10 + i * step + bw / 2}" y="${H - 24 - h}" text-anchor="middle">${m.commits}</text>` : ''}` : ''}`;
  }).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Commits per ${months[0].daily ? 'day' : 'month'}"><line x1="10" x2="${W - 10}" y1="${H - 20}" y2="${H - 20}" stroke="var(--rule)"/>${bars}${months.length > 16 ? `<text x="10" y="${H - 6}">${esc(months[0].label)}</text><text x="${W - 10}" y="${H - 6}" text-anchor="end">${esc(months.at(-1).label)}</text>` : ''}</svg>`;
}

const commitLine = (kb, c) => html`<li><button class="ref ref-commit" type="button" data-commit="${c.sha}">${shortSha(c.sha)}</button> <span>${commitOneLiner(c, kb.commitFiles[c.sha])}</span> <span class="ev">${c.author.name}, ${fmtDate(c.authorDate)}</span></li>`;

function renderFinderResult(el, S, q) {
  const { kb } = S;
  const r = findFeature(q, kb.order, kb.commitFiles);
  if (!r.terms.length) { mount(el, html`<p class="small muted">Type what the feature is called, for example “delete”, “login” or “cart”.</p>`); return; }
  if (!r.earliest) { mount(el, html`<p class="small">No commit message or file name mentions ${r.terms.map((t) => html`“${t}” `)}. Try another word, or <button class="link-btn" type="button" data-ask-iris="When was ${q} added?">ask Iris</button>, who also searches the code.</p>`); return; }
  const e = r.earliest;
  mount(el, html`
    <div class="finder-hit">
      <p class="small muted">Earliest relevant commit</p>
      <p><button class="ref ref-commit" type="button" data-commit="${e.commit.sha}">${shortSha(e.commit.sha)}</button> <strong>${cleanSubject(e.commit.message, e.commit.parents.length)}</strong></p>
      <p class="small">${e.commit.author.name}, ${fmtDate(e.commit.authorDate, { dateStyle: 'medium', timeStyle: 'short' })}. Why it matched: ${e.why.join('; ')}.</p>
    </div>
    ${r.matches.length > 1 ? html`<details class="small"><summary>${plural(r.matches.length - 1, 'later related commit')}</summary><ul class="dep-list">${r.matches.slice(1, 15).map((m) => commitLine(kb, m.commit))}</ul></details>` : ''}`);
}

export function renderStory(root, S, api) {
  const { kb } = S;
  if (!kb.indexed) return waitIndex(root, S, api, 'the project story');
  const st = projectStory(kb.order, kb.commitFiles);
  const o = st.origins;
  const days = Math.max(1, Math.round((Date.parse(st.last.authorDate) - Date.parse(st.first.authorDate)) / 86_400_000));
  mount(root, html`
    <div class="story-layout">
      <div>
        <section class="panel panel-pad">
          <h2>The story of ${kb.snap.repo.name}</h2>
          <p class="lead-line">Started on ${fmtDate(st.first.authorDate)} by ${o.authors.join(' and ')}. ${plural(kb.order.length, 'commit')} over ${plural(days, 'day')}, told here in ${plural(st.chapters.length, 'chapter')}.</p>
          ${raw(monthChart(st.months))}
        </section>

        <section class="panel panel-pad" id="origins">
          <h3>How it began</h3>
          <p>The first commit, ${html`<button class="ref ref-commit" type="button" data-commit="${o.commit.sha}">${shortSha(o.commit.sha)}</button>`} “${cleanSubject(o.commit.message, 0)}”, was made by ${o.commit.author.name} on ${fmtDate(o.commit.authorDate, { dateStyle: 'medium', timeStyle: 'short' })}.
          ${o.firstDay.length > 1 ? ` ${plural(o.firstDay.length - 1, 'more commit')} followed on the first day.` : ''}</p>
          ${o.files.length ? html`<p class="small">The first files were: ${o.files.slice(0, 12).map((p) => html`${fileChip(p, p)} `)}${o.files.length > 12 ? `and ${o.files.length - 12} more.` : ''}</p>` : ''}
        </section>

        <ol class="chapters">
          ${st.chapters.map((ch, i) => html`<li class="chapter">
            <div class="chapter-head">
              <span class="chapter-num">Chapter ${i + 1}</span>
              <h3>${ch.title}</h3>
              <p class="small muted">${fmtDate(ch.from)}${ch.from.slice(0, 10) !== ch.to.slice(0, 10) ? ` – ${fmtDate(ch.to)}` : ''} · ${plural(ch.commits.length, 'commit')} · ${ch.authors.join(', ')}</p>
              <p class="small">${[ch.features ? plural(ch.features, 'feature') : '', ch.fixes ? plural(ch.fixes, 'bug fix', 'bug fixes') : '', ch.merges ? plural(ch.merges, 'merge') : '', `${fmtNum(ch.lines)} lines changed`].filter(Boolean).join(' · ')}</p>
            </div>
            <ul class="dep-list commit-lines">${ch.commits.slice(0, 8).map((c) => commitLine(kb, c))}</ul>
            ${ch.commits.length > 8 ? html`<details><summary class="small">Show ${plural(ch.commits.length - 8, 'more commit')}</summary><ul class="dep-list commit-lines">${ch.commits.slice(8).map((c) => commitLine(kb, c))}</ul></details>` : ''}
          </li>`)}
        </ol>
      </div>

      <aside>
        <section class="panel panel-pad" id="feature-finder">
          <h3>Feature Finder</h3>
          <p class="small muted">When was something added? Name it and RepoLens finds the earliest commit.</p>
          <form class="tool-row" id="finder-form"><label class="sr-only" for="finder-q">Feature name</label><input id="finder-q" placeholder="e.g. delete, login, CORS" value="${S.finder || ''}"><button class="btn btn-small btn-primary" type="submit">Find</button></form>
          <div id="finder-out"></div>
        </section>
        <section class="panel panel-pad" id="latest">
          <h3>Latest changes</h3>
          <ul class="dep-list">${st.latest.map((c) => commitLine(kb, c))}</ul>
        </section>
        <section class="panel panel-pad" id="biggest">
          <h3>Biggest changes</h3>
          <p class="small muted">By lines added and removed (merges excluded).</p>
          <ul class="dep-list">${st.biggest.map((b) => html`<li><button class="ref ref-commit" type="button" data-commit="${b.commit.sha}">${shortSha(b.commit.sha)}</button> ${cleanSubject(b.commit.message, 1)} <span class="ev">${b.size.label}: ${fmtNum(b.size.lines)} lines in ${plural(b.size.files, 'file')}</span></li>`)}</ul>
          <button class="btn btn-small btn-quiet" type="button" data-filter-size="large">Show all large changes</button>
        </section>
        <section class="panel panel-pad">
          <h3>Bug fixes</h3>
          ${(() => { const fixes = kb.order.filter((c) => classifyMessage(c.message, c.parents.length).type === 'fix'); return fixes.length
            ? html`<p class="small">${plural(fixes.length, 'commit')} look like bug fixes.</p><ul class="dep-list">${fixes.slice(0, 5).map((c) => commitLine(kb, c))}</ul><button class="btn btn-small btn-quiet" type="button" data-filter-type="fix">Show all bug fixes</button>`
            : html`<p class="small muted">No commit message describes a bug fix.</p>`; })()}
        </section>
      </aside>
    </div>`);

  const out = $('#finder-out', root);
  const run = (q) => { S.finder = q; renderFinderResult(out, S, q); };
  $('#finder-form', root).addEventListener('submit', (e) => { e.preventDefault(); run($('#finder-q', root).value); });
  if (S.finder) run(S.finder);
  root.addEventListener('click', (e) => {
    const t = e.target.closest('[data-filter-type], [data-filter-size], [data-ask-iris]');
    if (!t) return;
    if (t.dataset.askIris) { S.chatContext = null; S.pendingQuestion = t.dataset.askIris; api.goto('ask'); return; }
    Object.assign(S.filters, { branch: '', author: '', q: '', file: '', from: '', to: '', type: t.dataset.filterType || '', size: t.dataset.filterSize || '', onlyMatches: true });
    api.goto('history');
  });
}

// ===== compare-view =====
export function renderCompare(root, S, api) {
  const { kb } = S;
  const c = S.cmp || (S.cmp = { mode: 'branches', a: kb.snap.branches.find((b) => b.isDefault)?.name || '', b: kb.snap.branches.find((b) => !b.isDefault)?.name || '', ca: kb.order.at(-1).sha, cb: kb.order[0].sha });
  const commitOpts = (sel) => kb.order.slice(0, 400).map((x) => html`<option value="${x.sha}" ${x.sha === sel ? raw('selected') : ''}>${shortSha(x.sha)} · ${cleanSubject(x.message, x.parents.length).slice(0, 60)} (${fmtDate(x.authorDate)})</option>`);
  const branchOpts = (sel) => kb.snap.branches.map((b) => html`<option value="${b.name}" ${b.name === sel ? raw('selected') : ''}>${b.name}${b.isDefault ? ' (default)' : ''}</option>`);
  mount(root, html`
    <div class="compare">
      <section class="panel panel-pad">
        <h2>Compare</h2>
        <p class="muted">See exactly what differs between two branches, or between any two points in history.</p>
        <div class="seg" role="group" aria-label="What to compare">
          <button type="button" data-mode="branches" aria-pressed="${c.mode === 'branches'}">Two branches</button>
          <button type="button" data-mode="commits" aria-pressed="${c.mode === 'commits'}">Two commits</button>
        </div>
        <form id="cmp-form" class="cmp-form">
          ${c.mode === 'branches'
            ? html`<div><label for="cmp-a">Base branch</label><select id="cmp-a" name="a">${branchOpts(c.a)}</select></div><div><label for="cmp-b">Compare with</label><select id="cmp-b" name="b">${branchOpts(c.b)}</select></div>`
            : html`<div><label for="cmp-ca">Older commit</label><select id="cmp-ca" name="ca">${commitOpts(c.ca)}</select></div><div><label for="cmp-cb">Newer commit</label><select id="cmp-cb" name="cb">${commitOpts(c.cb)}</select></div>`}
          <button class="btn btn-primary" type="submit">Compare</button>
        </form>
        ${kb.snap.branches.length < 2 && c.mode === 'branches' ? html`<p class="small muted">This repository has only one branch, so compare two commits instead.</p>` : ''}
      </section>
      <div id="cmp-out"></div>
    </div>`);
  root.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => { c.mode = b.dataset.mode; c.ran = false; api.rerender(); }));
  $('#cmp-form', root).addEventListener('submit', (e) => {
    e.preventDefault();
    for (const el of e.target.elements) if (el.name) c[el.name] = el.value;
    c.ran = true;
    runCompare($('#cmp-out', root), S, api);
  });
  if (c.ran) runCompare($('#cmp-out', root), S, api);
}

async function runCompare(out, S, api) {
  const { kb } = S;
  const c = S.cmp;
  let base; let head; let title; let intro = null;
  if (c.mode === 'branches') {
    const A = kb.snap.branches.find((b) => b.name === c.a);
    const B = kb.snap.branches.find((b) => b.name === c.b);
    if (!A || !B || A.name === B.name) { mount(out, html`<div class="notice">Choose two different branches.</div>`); return; }
    const cb = compareBranches(kb.bySha, kb.order, A.sha, B.sha);
    title = html`<code>${A.name}</code> vs <code>${B.name}</code>`;
    intro = html`
      <p>${cb.same ? html`Both branches point to the same history.` : cb.bContainsA ? html`<code>${B.name}</code> is ${plural(cb.onlyB.length, 'commit')} ahead of <code>${A.name}</code> and contains all of it, so it can be merged without conflicts from history.`
        : cb.aContainsB ? html`<code>${B.name}</code> is already fully merged into <code>${A.name}</code>; <code>${A.name}</code> has ${plural(cb.onlyA.length, 'commit')} more.`
        : html`The branches have split: <code>${B.name}</code> has ${plural(cb.onlyB.length, 'commit')} that <code>${A.name}</code> doesn’t, and <code>${A.name}</code> has ${plural(cb.onlyA.length, 'commit')} that <code>${B.name}</code> doesn’t.`}</p>
      ${cb.base ? html`<p class="small muted">They last shared commit <button class="ref ref-commit" type="button" data-commit="${cb.base.sha}">${shortSha(cb.base.sha)}</button> “${cleanSubject(cb.base.message, cb.base.parents.length)}” (${fmtDate(cb.base.authorDate)}).</p>` : ''}
      <div class="cols-2">
        <div><h3>Only on ${A.name} (${cb.onlyA.length})</h3>${cb.onlyA.length ? html`<ul class="dep-list">${cb.onlyA.slice(0, 30).map((x) => commitLine(kb, x))}</ul>` : html`<p class="small muted">Nothing.</p>`}</div>
        <div><h3>Only on ${B.name} (${cb.onlyB.length})</h3>${cb.onlyB.length ? html`<ul class="dep-list">${cb.onlyB.slice(0, 30).map((x) => commitLine(kb, x))}</ul>` : html`<p class="small muted">Nothing.</p>`}</div>
      </div>`;
    base = A.sha; head = B.sha;
  } else {
    const x = kb.bySha.get(c.ca); const y = kb.bySha.get(c.cb);
    if (!x || !y || x.sha === y.sha) { mount(out, html`<div class="notice">Choose two different commits.</div>`); return; }
    // Older commit first: by ancestry when one contains the other, otherwise by date.
    [base, head] = ancestors(kb.bySha, [y.sha]).has(x.sha) ? [x.sha, y.sha] : ancestors(kb.bySha, [x.sha]).has(y.sha) ? [y.sha, x.sha]
      : Date.parse(x.committerDate) <= Date.parse(y.committerDate) ? [x.sha, y.sha] : [y.sha, x.sha];
    title = html`<code>${shortSha(base)}</code> → <code>${shortSha(head)}</code>`;
  }
  mount(out, html`<section class="panel panel-pad"><h2>${title}</h2>${intro || ''}<div id="cmp-net"><p class="small muted"><span class="typing"><i></i><i></i><i></i></span> Comparing files…</p></div></section>`);
  const commits = rangeCommits(kb.bySha, kb.order, base, head);
  const cmp = await kb.compare(base, head).catch(() => null);
  const rs = summarizeRange({ commits, netFiles: cmp?.files || null, commitFiles: kb.commitFiles, moduleOf: kb.deps?.moduleOf, diverged: c.mode === 'branches' ? null : rangeDivergence(kb.bySha, base, head), netCapped: kb.snap.mode === 'api' });
  mount($('#cmp-net', out), html`
    <div class="explain">
      <h3>What ${c.mode === 'branches' ? `${c.b} adds` : 'changed'}</h3>
      ${renderRich(rs.summary)}
      <ul>${rs.bullets.map((b) => html`<li>${renderRich(b)}</li>`)}</ul>
      <p class="why">${rs.reasons?.length ? html`<strong>Reasons stated in messages:</strong> ${rs.reasons.slice(0, 4).map((r) => html`“${r.reason}” <button class="ref ref-commit" type="button" data-commit="${r.sha}">${shortSha(r.sha)}</button> `)}` : html`<strong>Why:</strong> none of these commit messages states a reason.`}</p>
      ${rs.notAnalyzed?.length ? html`<div class="na"><strong>Not fully analysed:</strong> ${rs.notAnalyzed.join(' ')}</div>` : ''}
    </div>
    ${rs.files?.length ? html`<h3>Net file changes (${rs.files.length})</h3><ul class="files">${rs.files.slice(0, 80).map((f) => html`<li><details><summary><span class="status ${f.status}">${f.status}</span><span class="path">${f.path}</span><span class="plusminus"><span class="p">+${f.additions}</span> <span class="m">−${f.deletions}</span></span></summary></details></li>`)}</ul>` : ''}
    <div class="actions"><button class="btn btn-small btn-quiet" type="button" id="cmp-graph">Show in the commit graph</button><button class="btn btn-small btn-quiet" type="button" id="cmp-ask">Ask Iris about this</button>
    <a class="btn btn-small btn-quiet" href="${kb.snap.repo.url}/compare/${base}...${head}" target="_blank" rel="noopener">Open on GitHub</a></div>`);
  $('#cmp-graph', out).addEventListener('click', () => { S.range = { base, head }; S.rangeView = true; S.selected = head; api.goto('history'); });
  $('#cmp-ask', out).addEventListener('click', () => api.askAbout({ type: 'range', base, head }));
}

// ===== files-view =====
function treeHtml(node, S, depth = 0) {
  const dirs = [...node.dirs.values()].sort((a, b) => a.name.localeCompare(b.name));
  const files = [...node.files].sort((a, b) => a.name.localeCompare(b.name));
  const isOpen = (d) => S.files.open.has(d.path) || !!S.files.q || (depth === 0 && d.count <= 40);
  return html`${dirs.map((d) => html`<li><details data-dir="${d.path}" ${isOpen(d) ? raw('open') : ''}><summary><span class="folder">${d.name}</span><span class="count">${d.count}</span></summary><ul>${treeHtml(d, S, depth + 1)}</ul></details></li>`)}
    ${files.map((f) => html`<li><button type="button" class="tree-file ${S.files.path === f.path ? 'on' : ''} ${S.files.added?.has(f.path) ? 'is-new' : ''}" data-pick="${f.path}">${f.name}<span class="count">${fmtBytes(f.size)}</span></button></li>`)}`;
}

export function renderFilesTab(root, S, api) {
  const { kb } = S;
  const F = S.files || (S.files = { path: null, at: '', q: '', open: new Set() });
  const atCommit = F.at ? kb.bySha.get(F.at) : null;
  if (F.at && !F.tree) {
    loading(root, `Opening the project at ${shortSha(F.at)}`, 'Time Machine: reading every file as it was at that commit.');
    kb.treeAt(F.at).then((res) => {
      F.tree = res.tree;
      const then = new Set(res.tree.map((x) => x.path));
      const now = new Set(kb.snap.tree.map((x) => x.path));
      F.addedLater = kb.snap.tree.filter((x) => !then.has(x.path)).length;
      F.removedLater = res.tree.filter((x) => !now.has(x.path)).map((x) => x.path);
      F.added = null;
      api.rerender();
    }).catch((err) => { F.at = ''; toast(`Time Machine: ${err.message}`, 'error'); api.rerender(); });
    return;
  }
  const tree = F.at ? F.tree : kb.snap.tree;
  const q = F.q.trim().toLowerCase();
  const shown = q ? tree.filter((x) => x.path.toLowerCase().includes(q)) : tree;
  const root2 = buildFileTree(shown);
  mount(root, html`
    <div class="files-layout">
      <section class="panel">
        <div class="panel-pad tm-bar" id="time-machine">
          <label for="tm-at">Time Machine: browse the project as it was at</label>
          <select id="tm-at"><option value="">Today (latest on ${kb.snap.repo.defaultBranch})</option>${kb.order.slice(0, 500).map((c) => html`<option value="${c.sha}" ${c.sha === F.at ? raw('selected') : ''}>${fmtDate(c.authorDate)} · ${shortSha(c.sha)} · ${cleanSubject(c.message, c.parents.length).slice(0, 50)}</option>`)}</select>
          ${atCommit ? html`<p class="small tm-note">Showing ${plural(tree.length, 'file')} as of ${fmtDate(atCommit.authorDate)}. Since then ${plural(F.addedLater, 'file')} ${F.addedLater === 1 ? 'was' : 'were'} added${F.removedLater.length ? ` and ${F.removedLater.length} removed` : ''}. <button class="link-btn" type="button" data-act="tm-now">Back to today</button></p>` : ''}
          <label class="sr-only" for="tree-q">Filter files</label>
          <input id="tree-q" placeholder="Filter files, e.g. route or .jsx" value="${F.q}">
        </div>
        <ul class="tree" id="file-tree" aria-label="Folders and files">${shown.length ? treeHtml(root2, S) : html`<li class="muted small panel-pad">No file matches “${F.q}”.</li>`}</ul>
      </section>
      <aside class="panel detail" id="file-story"></aside>
    </div>`);

  $('#tm-at', root).addEventListener('change', (e) => { F.at = e.target.value; F.tree = null; api.rerender(); });
  root.querySelector('[data-act="tm-now"]')?.addEventListener('click', () => { F.at = ''; F.tree = null; api.rerender(); });
  let t;
  $('#tree-q', root).addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => { F.q = e.target.value; api.rerender({ keepFocus: 'tree-q' }); }, 200); });
  $('#file-tree', root).addEventListener('toggle', (e) => { const d = e.target.dataset?.dir; if (d) (e.target.open ? F.open.add(d) : F.open.delete(d)); }, true);
  $('#file-tree', root).addEventListener('click', (e) => { const b = e.target.closest('[data-pick]'); if (b) { F.path = b.dataset.pick; api.rerender(); } });
  renderFileStory($('#file-story', root), S, api);
}

function renderFileStory(el, S, api) {
  const { kb } = S;
  const path = S.files.path;
  if (!path) {
    mount(el, html`<div class="detail-body"><h2>File Story</h2><p class="muted">Pick a file to see when it was created, every commit that changed it and who worked on it.</p>
      ${kb.profile?.entries.length ? html`<p class="small">Good first files: ${kb.profile.entries.slice(0, 3).map((e) => html`<button class="ref ref-file" type="button" data-pick-story="${e.path}">${e.path}</button> `)}</p>` : ''}</div>`);
    el.querySelectorAll('[data-pick-story]').forEach((b) => b.addEventListener('click', () => { S.files.path = b.dataset.pickStory; api.rerender(); }));
    return;
  }
  const ref = S.files.at || kb.snap.repo.defaultBranch;
  if (!kb.indexed) {
    mount(el, html`<div class="detail-body"><h2>${path.split('/').pop()}</h2><p class="small muted">${path}</p><p class="muted"><span class="typing"><i></i><i></i><i></i></span> Indexing commits to build this file’s story…</p></div>`);
    kb.ensureIndex().then(() => api.rerender()).catch(() => {});
    return;
  }
  const fs = fileStory(path, kb.order, kb.commitFiles);
  mount(el, html`
    <div class="detail-head"><span class="type-pill">File Story</span><h2>${path.split('/').pop()}</h2><p class="small muted" style="margin:0">${path}</p></div>
    <div class="detail-body">
      <p>${fs.summary}</p>
      ${fs.authors.length ? html`<p class="small"><strong>Who worked on it:</strong> ${fs.authors.map((a) => `${a.name} (${a.n})`).join(', ')}</p>` : ''}
      <div class="actions">
        <button class="btn btn-small btn-primary" type="button" data-act="ask">Ask Iris about this file</button>
        <button class="btn btn-small btn-quiet" type="button" data-act="graph">Show in the commit graph</button>
        <a class="btn btn-small btn-quiet" href="${kb.snap.repo.url}/blob/${encodeURIComponent(ref)}/${path.split('/').map(encodeURIComponent).join('/')}" target="_blank" rel="noopener">View the code${S.files.at ? ' at this point' : ''}</a>
      </div>
      <h3>Every change, oldest first</h3>
      <ol class="file-timeline">${fs.touched.map((t) => html`<li>
        <span class="status ${t.change.status}">${t.change.status}</span>
        <button class="ref ref-commit" type="button" data-commit="${t.commit.sha}">${shortSha(t.commit.sha)}</button>
        ${cleanSubject(t.commit.message, t.commit.parents.length)}
        <span class="ev">${t.commit.author.name}, ${fmtDate(t.commit.authorDate)} · +${t.change.additions || 0} −${t.change.deletions || 0}${t.change.oldPath ? ` · renamed from ${t.change.oldPath}` : ''}</span>
      </li>`)}</ol>
    </div>`);
  el.querySelector('[data-act="ask"]').addEventListener('click', () => api.askAbout({ type: 'file', path }));
  el.querySelector('[data-act="graph"]').addEventListener('click', () => {
    Object.assign(S.filters, { branch: '', author: '', q: '', file: path, from: '', to: '', type: '', size: '', onlyMatches: true });
    api.goto('history');
  });
}

// ===== explore =====
const TABS = [
  { id: 'overview', group: 'Understand it', label: 'Snapshot', hint: 'What the project is and what it’s built with', render: renderSnapshot,
    intro: 'Start here. The Snapshot reads the project’s README and settings files and sums the project up: what it is for, which languages and tools it uses, which file the program starts from, and whether it explains how to set it up. Click any file name to see its history, or any tool name to learn what it is.' },
  { id: 'guide', group: 'Understand it', label: 'Reading plan', hint: 'The order to read the files in', render: renderGuide,
    intro: 'A step-by-step route through the project for a newcomer: which files to open first, which parts matter most and which commits are worth reading. Follow it from top to bottom.' },
  { id: 'story', group: 'See how it grew', label: 'Story', hint: 'The history as short chapters', render: renderStory,
    intro: 'The project’s history told as a story. It starts with the very first commit, then groups the work into chapters. Every commit is explained in one plain sentence. Use the Feature Finder on the right to find when something was first added.' },
  { id: 'history', group: 'See how it grew', label: 'History', hint: 'Every commit, drawn as a map', render: renderHistory,
    intro: 'Every commit drawn as a map. Each coloured line is a branch (a separate line of work), and lines join where work was merged. Click a commit to see who made it, when, which files changed and what it did. Use the filters to search by word, person, date, file or kind of change.' },
  { id: 'compare', group: 'See how it grew', label: 'Compare', hint: 'Two branches or two versions side by side', render: renderCompare,
    intro: 'Pick two branches, or two points in history, and see exactly what is different between them: which commits are only on one side and which files changed. Useful before you merge a branch.' },
  { id: 'files', group: 'See how it grew', label: 'Files and Time Machine', hint: 'Browse folders, today or on any day', render: renderFilesTab,
    intro: 'Browse the project’s folders and files. Pick a file to read its story: when it was created and every commit that changed it. Use the Time Machine at the top to see the project exactly as it was on any earlier day.' },
  { id: 'map', group: 'See how it fits together', label: 'Dependency map', hint: 'Which part uses which', render: renderDeps,
    intro: 'Big projects are split into parts (modules) that use each other. An arrow from A to B means A depends on B, so changing B could affect A. Click a module to see its files and what it is responsible for.' },
  { id: 'insights', group: 'See how it fits together', label: 'Insights', hint: 'Busy files and who knows what', render: renderInsights,
    intro: 'Patterns hidden in the history: the files that change most often (hotspots), files that are always changed together, and the people who know each part best.' },
  { id: 'ask', group: 'Ask', label: 'Ask Iris', hint: 'Ask a question in your own words', render: renderChat,
    intro: 'Iris is RepoLens’s assistant. Ask a question in your own words, such as “when was the login page added?” or “what does this folder do?”. Every answer links to the commits and files it is based on, and Iris tells you when the repository doesn’t contain the answer.' },
];

/** All page state lives here. */
const S = {
  kb: null,
  health: null,
  ai: false,
  useAI: true,
  tab: 'overview',
  selected: null,
  files: null,
  cmp: null,
  finder: '',
  range: { base: null, head: null },
  rangeView: false,
  filters: { branch: '', author: '', q: '', file: '', from: '', to: '', type: '', size: '', onlyMatches: false },
  module: null,
  depsDetailed: true,
  chat: [],
  chatContext: null,
  pendingQuestion: null,
};

const view = $('#view');
const input = $('#repo-url');
const validity = $('#repo-validity');

// ---------------------------------------------------------------------------
// Navigation helpers shared with the tab views
// ---------------------------------------------------------------------------
const api = {
  rerender(opts = {}) {
    renderTab();
    if (opts.keepFocus) {
      const el = document.getElementById(opts.keepFocus);
      if (el) { el.focus(); const v = el.value; el.value = ''; el.value = v; }
    }
  },
  selectCommit(sha, opts = {}) {
    S.selected = sha;
    S.rangeView = false;
    S.chatContext = { type: 'commit', sha };
    if (S.tab !== 'history') { setTab('history'); return; }
    renderTab();
    if (opts.focusGraph) $('.graph')?.focus();
  },
  selectModule(id) {
    S.module = id;
    S.chatContext = { type: 'module', id };
    if (S.tab !== 'map') setTab('map'); else renderTab();
  },
  openFile(path) {
    S.files = S.files || { path: null, at: '', q: '', open: new Set() };
    S.files.path = path;
    S.chatContext = { type: 'file', path };
    // Open the folders that lead to the file.
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i++) S.files.open.add(parts.slice(0, i).join('/'));
    setTab('files');
  },
  goto(id) { setTab(id); scrollTo({ top: $('#view').offsetTop - 70, behavior: 'smooth' }); },
  askAbout(ctx) {
    S.chatContext = ctx;
    setTab('ask');
  },
};

// Clicking any reference chip anywhere in the app navigates to it.
document.addEventListener('click', (e) => {
  const ref = e.target.closest('[data-commit], [data-file], [data-module]');
  if (!ref || !S.kb || ref.closest('.map-canvas')) return;
  if (ref.dataset.commit) {
    if (S.kb.bySha.has(ref.dataset.commit)) { S.filters.onlyMatches = false; api.selectCommit(ref.dataset.commit); }
    else toast('That commit is not part of the loaded history', 'error');
  } else if (ref.dataset.file) api.openFile(ref.dataset.file);
  else if (ref.dataset.module !== undefined) api.selectModule(ref.dataset.module);
});

function setTab(id) {
  S.tab = TABS.some((t) => t.id === id) ? id : 'overview';
  if (location.hash.slice(1) !== S.tab) history.replaceState(null, '', `${location.pathname}${location.search}#${S.tab}`);
  renderShell();
}
window.addEventListener('hashchange', () => { if (S.kb) setTab(location.hash.slice(1)); });

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function renderEmpty() {
  mount(view, html`
    <div class="empty-state">
      <div>
        <h1>Which repository are you trying to understand?</h1>
        <p class="muted">Paste a public GitHub link above. RepoLens reads its full history on every branch and its files, then shows what the project does, how it was built, how its parts connect and how it changed over time.</p>
        <p>${SAMPLE_REPOS.map((s) => html`<button class="sample" type="button" data-sample="${s.url}">${s.label}</button> `)}</p>
      </div>
      <div class="panel panel-pad">
        <h3>What you get</h3>
        <ul class="small feature-mini">
          <li><strong>Snapshot:</strong> purpose, tech stack, language mix, entry points, config files and docs health</li>
          <li><strong>Story:</strong> how the project began, its chapters, latest and biggest changes, and the Feature Finder</li>
          <li><strong>History:</strong> commit graph with every commit explained, search and filters</li>
          <li><strong>Compare</strong> two branches or commits, <strong>Files</strong> with File Story and the Time Machine</li>
          <li><strong>Dependency map, Insights, Reading plan</strong> and <strong>Ask Iris</strong>, our repository assistant</li>
        </ul>
        <h3>What RepoLens can analyse</h3>
        <ul class="small">
          <li>Public GitHub repositories (private repositories are not supported yet).</li>
          <li>Every branch and its full history: up to 30 branches, 3,000 commits in total (300 per branch in GitHub mode) and 200 MB including history. If a repository goes over a limit, RepoLens says so on screen.</li>
          <li>Empty, private, missing and oversized repositories get a clear message instead of a blank page.</li>
          <li>Imports in JavaScript/TypeScript, Python and Java, plus Go, C#, C/C++ (including Arduino .ino), PHP, Ruby, Rust, CSS and HTML. Other files appear by folder.</li>
        </ul>
      </div>
    </div>`);
  view.querySelectorAll('[data-sample]').forEach((b) => b.addEventListener('click', () => start(b.dataset.sample)));
}

const STEPS = ['Checking the link', 'Downloading the history', 'Reading branches and commits', 'Reading the file tree', 'Building the commit graph'];

function renderLoader(name, mode, active, extra = '') {
  mount(view, html`
    <div class="loader" role="status">
      <h2>Opening ${name}</h2>
      <p class="muted small">${mode === 'git' ? 'Using the Git engine: a real git clone, so the history is exact.' : 'Using the GitHub API.'} ${extra}</p>
      <ol>${STEPS.map((s, i) => html`<li class="${i < active ? 'done' : i === active ? 'active' : ''}"><i></i>${s}</li>`)}</ol>
      <p class="small muted" id="loader-detail"></p>
    </div>`);
}

const ERROR_HELP = {
  invalid: 'Check the link format: https://github.com/owner/repository',
  'not-found': 'Make sure the repository is public and the spelling is right. Private repositories cannot be read.',
  empty: 'There is nothing to explore until someone pushes a commit.',
  'too-large': 'RepoLens opens repositories up to 200 MB including history, with up to 30 branches and 3,000 commits. Try a smaller repository.',
  'rate-limit': 'Run RepoLens with its local server (npm start), or add a GitHub token on your account page.',
  network: 'Check your internet connection and try again.',
};

function renderError(err, name) {
  const code = err.code || 'error';
  mount(view, html`
    <div class="error-card" role="alert">
      <h2>Can’t open ${name || 'this repository'}</h2>
      <p>${err.message}</p>
      ${ERROR_HELP[code] ? html`<p class="muted">${ERROR_HELP[code]}</p>` : ''}
      <button class="btn btn-quiet" type="button" id="retry">Try again</button>
    </div>`);
  $('#retry')?.addEventListener('click', () => start(input.value));
}

function renderShell() {
  const { kb } = S;
  const r = kb.snap.repo;
  const merges = kb.order.filter((c) => c.parents.length > 1).length;
  const people = new Set(kb.order.map((c) => c.author.name.toLowerCase())).size;
  const user = currentUser();
  const saved = user && userData().savedRepos.some((x) => x.fullName === r.fullName);
  const notes = kb.snap.limits?.notes || [];
  mount(view, html`
    <div class="repo-head">
      <div>
        <h1><a href="${r.url}" target="_blank" rel="noopener">${r.fullName}</a></h1>
        ${r.description ? html`<p class="desc">${r.description}</p>` : ''}
      </div>
      <ul class="facts">
        <li><strong>${fmtNum(kb.order.length)}</strong>commits</li>
        <li><strong>${kb.snap.branches.length}</strong>branches</li>
        <li><strong>${merges}</strong>merges</li>
        <li><strong>${people}</strong>${people === 1 ? 'person' : 'people'}</li>
        <li><strong>${fmtNum(kb.snap.tree.length)}</strong>files on <code>${r.defaultBranch}</code></li>
        <li><button class="btn btn-small ${saved ? 'btn-quiet' : 'btn-primary'}" type="button" id="save-repo">${saved ? 'Saved' : 'Save to my account'}</button></li>
      </ul>
    </div>
    ${notes.length ? html`<div class="notice">${notes.join(' ')}</div>` : ''}
    <p class="small muted" id="bg-status" ${kb.indexed ? raw('hidden') : ''}>Indexing which files each commit changed… search by file and insights unlock when this finishes.</p>
    <div class="explore-layout">
      <nav class="explore-nav" aria-label="RepoLens tools">
        ${[...new Set(TABS.map((t) => t.group))].map((g) => html`<div class="nav-group"><p class="nav-group-title">${g}</p>
          ${TABS.filter((t) => t.group === g).map((t) => html`<button class="nav-item" type="button" id="tab-${t.id}" aria-controls="tab-panel" aria-current="${S.tab === t.id ? 'page' : 'false'}" data-tab="${t.id}"><strong>${t.label}</strong><span>${t.hint}</span></button>`)}</div>`)}
      </nav>
      <div class="explore-main">
        <div class="tab-intro" id="tab-intro"></div>
        <div id="tab-panel" role="region" aria-labelledby="tab-${S.tab}"></div>
      </div>
    </div>`);
  view.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  $('#save-repo').addEventListener('click', () => {
    if (!currentUser()) { location.href = `account.html?next=${encodeURIComponent(location.pathname + location.search)}`; return; }
    const data = userData();
    if (!data.savedRepos.some((x) => x.fullName === r.fullName)) {
      data.savedRepos.unshift({ fullName: r.fullName, url: r.url, savedAt: new Date().toISOString(), commits: kb.order.length });
      saveUserData(data);
      toast(`Saved ${r.fullName} to your account`);
    }
    renderShell();
  });
  renderTab();
}

function renderTab() {
  const panel = $('#tab-panel');
  if (!panel) return;
  view.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-current', b.dataset.tab === S.tab ? 'page' : 'false'));
  const tab = TABS.find((t) => t.id === S.tab);
  const intro = $('#tab-intro');
  if (intro) mount(intro, html`<h2>${tab.label}</h2><p>${tab.intro}</p>`);
  try {
    tab.render(panel, S, api);
  } catch (err) {
    console.error(err);
    mount(panel, html`<div class="error-card"><h2>Something went wrong in this tab</h2><p>${err.message}</p></div>`);
  }
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

function showValidity(parsed) {
  validity.className = `validity ${parsed.valid ? 'ok' : 'bad'}`;
  mount(validity, html`<span>${parsed.valid ? `Valid link: ${parsed.fullName}${parsed.note ? ` — ${parsed.note}` : ''}` : `Invalid: ${parsed.reason}`}</span>`);
}

async function start(value) {
  const parsed = parseRepoUrl(value);
  input.value = parsed.valid ? parsed.url : value;
  showValidity(parsed);
  if (!parsed.valid) { renderError(new RepoLoadError('invalid', parsed.reason)); return; }
  history.replaceState(null, '', `explore.html?repo=${encodeURIComponent(parsed.fullName)}${location.hash}`);
  document.title = `${parsed.fullName} — RepoLens`;

  Object.assign(S, { kb: null, selected: null, range: { base: null, head: null }, rangeView: false, module: null, chat: [], chatContext: null, files: null, cmp: null, finder: '' });
  S.filters = { branch: '', author: '', q: '', file: '', from: '', to: '', type: '', size: '', onlyMatches: false };
  const client = await createClient(parsed.owner, parsed.repo);
  let step = 0;
  renderLoader(parsed.fullName, client.mode, step);
  const t0 = Date.now();
  const ticker = setInterval(() => {
    const d = $('#loader-detail');
    if (d) d.textContent = `${Math.round((Date.now() - t0) / 1000)} s`;
    // The git engine works in one request; advance the visual steps while it runs.
    if (client.mode === 'git' && step < 3 && Date.now() - t0 > (step + 1) * 1500) renderLoader(parsed.fullName, client.mode, ++step);
  }, 500);
  try {
    const snap = await client.load((msg) => {
      const i = STEPS.findIndex((s) => msg.toLowerCase().includes(s.split(' ')[1]));
      step = i >= 0 ? i : Math.min(step + 1, 3);
      renderLoader(parsed.fullName, client.mode, step, msg);
    });
    if (!snap.commits.length) throw new RepoLoadError('empty', 'This repository has no commits.');
    renderLoader(parsed.fullName, client.mode, 4);
    S.kb = buildKnowledge(snap, client);
    S.selected = S.kb.order[0]?.sha || null;
    clearInterval(ticker);
    setTab(location.hash.slice(1) || 'overview');
    validity.className = 'validity ok';
    mount(validity, html`<span>Loaded ${parsed.fullName}: ${plural(S.kb.order.length, 'commit')} on ${plural(snap.branches.length, 'branch', 'branches')} in ${((Date.now() - t0) / 1000).toFixed(1)} s.</span>`);
    remember(parsed.fullName);
    // API mode: index changed files in the background.
    if (!S.kb.indexed) {
      S.kb.progress = (kind, done, total) => { const el = $('#bg-status'); if (el && kind === 'index') el.textContent = `Indexing which files each commit changed: ${done} of ${total}…`; };
      S.kb.ensureIndex().then(() => { $('#bg-status')?.setAttribute('hidden', ''); if (['history', 'overview'].includes(S.tab)) renderTab(); }).catch(() => {});
    }
  } catch (err) {
    clearInterval(ticker);
    console.error(err);
    renderError(err, parsed.fullName);
  }
}

function remember(fullName) {
  const user = currentUser();
  if (!user) return;
  const data = userData();
  data.recent = [fullName, ...(data.recent || []).filter((x) => x !== fullName)].slice(0, 8);
  saveUserData(data);
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

$('#repo-form').addEventListener('submit', (e) => { e.preventDefault(); start(input.value); });
input.addEventListener('input', () => { if (input.value.trim()) showValidity(parseRepoUrl(input.value)); else validity.textContent = ''; });

(async () => {
  S.health = await serverHealth();
  const modePill = $('#mode-pill');
  const aiPill = $('#ai-pill');
  modePill.classList.toggle('off', !S.health?.git);
  modePill.lastElementChild.textContent = S.health?.git ? 'Git engine' : S.health ? 'GitHub API (server)' : 'GitHub API (browser)';
  S.ai = !!S.health?.llm?.enabled;
  aiPill.classList.toggle('off', !S.ai);
  aiPill.lastElementChild.textContent = S.ai ? `Iris + AI (${S.health.llm.provider})` : 'Iris: built-in engine';
  const repo = new URLSearchParams(location.search).get('repo');
  if (repo) start(repo); else renderEmpty();
})();
