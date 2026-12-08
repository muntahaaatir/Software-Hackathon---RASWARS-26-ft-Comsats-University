/** Gitwise — Explore page: History, Dependency map, Ask the repo, Insights, Start here. */
import { esc, raw, html, $, $$, mount, shortSha, plural, fmtNum, fmtDate, relTime, debounce, store, toast, copyText, renderRich, download, APP_NAME, SAMPLE_REPOS, LINE_COLORS, ROLES, passwordStrength, signUp, logIn, logOut, currentUser, updateProfile, userData, saveUserData, deleteAccount, parseRepoUrl, RepoLoadError, getUserToken, setUserToken, serverHealth, GitClient, GitHubApiClient, createClient, checkRepoExists, LOGO, initLayout } from './core.js';
import { indexCommits, findCommit, topoSort, ancestors, branchMembership, rangeCommits, describeMerge, layoutLanes, originBranches, TYPE_INFO, subjectOf, bodyOf, classifyMessage, cleanSubject, extractReason, AREA_LABEL, isLockfile, fileArea, analyzePatch, sizeLabel, explainCommit, summarizeRange, LANG_BY_EXT, LANG_NAME, extOf, langOf, isIgnoredPath, filesToFetch, joinPath, stripCComments, parseJsonc, extractImports, packageName, createResolver, detectModules, moduleLabel, analyzeDependencies, findCycles, stem, tokenize, expandQuery, BM25, detectIntents, extractEntities, topicOf, GLOSSARY, lookupTerm, LESSONS, FIXES, CHEATSHEET, explainCommand, scoreCommitMessage, hotspots, coChange, contributors, ownership, activityByWeek, findEntryPoints, learningPath, typeMix, DEFAULT_RUBRIC, gradeRepository, createChatEngine, buildEvidence, verifyReferences, buildKnowledge } from './analysis.js';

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
  return { text: checked.text, invented: checked.invented, model: `${data.provider} · ${data.model}` };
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
  if (!q && !f.author && !from && !to && !file) return null;
  return (c) => {
    if (f.author && c.author.name !== f.author) return false;
    const t = Date.parse(c.authorDate);
    if (from && t < from) return false;
    if (to && t >= to) return false;
    if (q && !(c.message.toLowerCase().includes(q) || c.sha.startsWith(q))) return false;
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
      <div><label for="f-author">Author</label><select id="f-author" name="author"><option value="">Anyone</option>${authors.map((a) => html`<option ${a === f.author ? raw('selected') : ''}>${a}</option>`)}</select></div>
      <div><label for="f-q">Message or SHA</label><input id="f-q" name="q" value="${f.q}" placeholder="e.g. login"></div>
      <div><label for="f-file">File path</label><input id="f-file" name="file" value="${f.file}" placeholder="e.g. Home.jsx" ${kb.indexed ? '' : raw('disabled title="Indexing files…"')}></div>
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
      ${labels.map((l) => html`<span class="ref-pill ${l.tag ? 'tag' : ''}" style="--c:${color(n.lane)}">${l.tag ? '🏷 ' : ''}${l.name}</span>`)}
      <span class="type-pill ${cls.type === 'merge' ? 'merge' : ''}">${TYPE_INFO[cls.type].label}</span>
      <span class="msg" title="${c.message}">${cleanSubject(c.message, c.parents.length)}</span>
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
  root.querySelector('[data-act="reset-filters"]')?.addEventListener('click', () => { Object.assign(S.filters, { branch: '', author: '', q: '', file: '', from: '', to: '', onlyMatches: false }); api.rerender(); });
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
    const rs = summarizeRange({ commits, netFiles: cmp?.files || null, commitFiles: kb.commitFiles, moduleOf: kb.deps?.moduleOf });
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
      <section class="panel chat-main" aria-label="Chat with the repository">
        <div class="chat-context">
          <span class="muted">Asking about:</span>
          ${label ? html`<span class="ctx-chip">${label}<button type="button" aria-label="Clear selection" data-act="clear-ctx">×</button></span>` : html`<span class="ctx-chip" style="padding-right:0.7rem">The whole repository</span>`}
          ${S.ai ? html`<label style="display:inline-flex;gap:0.4rem;align-items:center;font-weight:400;margin:0 0 0 auto"><input type="checkbox" id="use-ai" ${S.useAI ? raw('checked') : ''}> Let AI phrase answers</label>` : html`<span class="small muted" style="margin-left:auto">Built-in engine (no AI key configured)</span>`}
        </div>
        <div class="messages" id="messages" aria-live="polite"></div>
        <form class="chat-form" id="chat-form">
          <label class="sr-only" for="chat-input">Your question</label>
          <textarea id="chat-input" rows="1" placeholder="Ask about commits, files, modules, authors… e.g. “When was the delete feature added?”"></textarea>
          <button class="btn btn-primary" type="submit">Ask</button>
        </form>
      </section>
      <aside>
        <div class="panel panel-pad">
          <h3>Try asking</h3>
          <div class="suggestions">${suggestions(S).map((q) => html`<button class="suggestion" type="button">${q}</button>`)}</div>
          <p class="small muted" style="margin-top:1rem">Every answer links to the commits and files it is based on. If the repository doesn’t contain the answer, Gitwise says so.</p>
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
          Object.assign(bot, { text: ai.text, meta: `AI answer (${ai.model}), based on repository evidence${ai.invented ? ` · ${ai.invented} unknown reference(s) flagged` : ''}`, evidence: local.text });
        } catch (err) {
          Object.assign(bot, { text: local.text, meta: `Built-in engine (${err.message})` });
        }
      } else {
        Object.assign(bot, { text: local.text, meta: 'Built-in engine · answered from Git data' });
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
  mount(root, html`<div class="loader"><h2>Preparing ${what}</h2><p class="muted">Gitwise needs the list of files each commit changed${kb.deps ? '' : ' and the dependency map'}.</p><div class="bar"><span id="prep-bar" style="width:5%"></span></div><p class="small muted" id="prep-txt"></p></div>`);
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
        <h2>Start here: a reading plan for ${kb.snap.repo.fullName}</h2>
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

// ===== explore =====
const TABS = [
  { id: 'history', label: 'History', render: renderHistory },
  { id: 'map', label: 'Dependency map', render: renderDeps },
  { id: 'ask', label: 'Ask the repo', render: renderChat },
  { id: 'insights', label: 'Insights', render: renderInsights },
  { id: 'guide', label: 'Start here', render: renderGuide },
];

/** All page state lives here. */
const S = {
  kb: null,
  health: null,
  ai: false,
  useAI: true,
  tab: 'history',
  selected: null,
  range: { base: null, head: null },
  rangeView: false,
  filters: { branch: '', author: '', q: '', file: '', from: '', to: '', onlyMatches: false },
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
    S.filters = { ...S.filters, file: path, q: '', author: '', branch: '', onlyMatches: true };
    S.chatContext = { type: 'file', path };
    S.selected = null;
    S.rangeView = false;
    setTab('history');
    toast(`Showing commits that touched ${path.split('/').pop()}`);
  },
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
  S.tab = TABS.some((t) => t.id === id) ? id : 'history';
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
        <p class="muted">Paste a public GitHub link above. Gitwise reads its full history on every branch and its source code, then gives you the graph, explanations, dependency map and a chatbot.</p>
        <p>${SAMPLE_REPOS.map((s) => html`<button class="sample" type="button" data-sample="${s.url}">${s.label} <span class="tag">${s.tag}</span></button> `)}</p>
      </div>
      <div class="panel panel-pad">
        <h3>What Gitwise can analyse</h3>
        <ul class="small">
          <li>Public GitHub repositories (private ones need GitHub sign-in, coming in Pro).</li>
          <li>Up to 3,000 commits and 30 branches with the local Git engine; 300 commits per branch in GitHub mode.</li>
          <li>Repositories up to 200 MB (the hackathon limit is 50 MB).</li>
          <li>Imports in JavaScript/TypeScript, Python and Java, plus Go, C#, C/C++, PHP, Ruby, Rust, CSS and HTML. Other files appear by folder.</li>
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
  'too-large': 'Try a smaller repository.',
  'rate-limit': 'Run Gitwise with its local server (npm start), or add a GitHub token on your account page.',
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
    <div class="tabs" role="tablist">
      ${TABS.map((t) => html`<button class="tab" role="tab" type="button" id="tab-${t.id}" aria-controls="tab-panel" aria-selected="${S.tab === t.id}" data-tab="${t.id}">${t.label}</button>`)}
    </div>
    <div id="tab-panel" role="tabpanel" aria-labelledby="tab-${S.tab}"></div>`);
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
  view.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === S.tab)));
  const tab = TABS.find((t) => t.id === S.tab);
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
  mount(validity, html`<span class="dot"></span><span>${parsed.valid ? `Valid link: ${parsed.fullName}${parsed.note ? ` — ${parsed.note}` : ''}` : `Invalid: ${parsed.reason}`}</span>`);
}

async function start(value) {
  const parsed = parseRepoUrl(value);
  input.value = parsed.valid ? parsed.url : value;
  showValidity(parsed);
  if (!parsed.valid) { renderError(new RepoLoadError('invalid', parsed.reason)); return; }
  history.replaceState(null, '', `explore.html?repo=${encodeURIComponent(parsed.fullName)}${location.hash}`);
  document.title = `${parsed.fullName} — Gitwise`;

  Object.assign(S, { kb: null, selected: null, range: { base: null, head: null }, rangeView: false, module: null, chat: [], chatContext: null });
  S.filters = { branch: '', author: '', q: '', file: '', from: '', to: '', onlyMatches: false };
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
    setTab(location.hash.slice(1) || 'history');
    validity.className = 'validity ok';
    mount(validity, html`<span class="dot"></span><span>Loaded ${parsed.fullName}: ${plural(S.kb.order.length, 'commit')} on ${plural(snap.branches.length, 'branch', 'branches')} in ${((Date.now() - t0) / 1000).toFixed(1)} s.</span>`);
    remember(parsed.fullName);
    // API mode: index changed files in the background.
    if (!S.kb.indexed) {
      S.kb.progress = (kind, done, total) => { const el = $('#bg-status'); if (el && kind === 'index') el.textContent = `Indexing which files each commit changed: ${done} of ${total}…`; };
      S.kb.ensureIndex().then(() => { $('#bg-status')?.setAttribute('hidden', ''); if (S.tab === 'history') renderTab(); }).catch(() => {});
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
  aiPill.lastElementChild.textContent = S.ai ? `AI: ${S.health.llm.provider}` : 'AI: built-in engine';
  const repo = new URLSearchParams(location.search).get('repo');
  if (repo) start(repo); else renderEmpty();
})();
