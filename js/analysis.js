/** RepoLens — analysis: commit graph, explanations, dependency map, NLP chatbot, insights, Git lessons, grading. No screen code, so it is unit-tested. */

// ===== graph =====
/** Build lookup structures for a list of commits. */
export function indexCommits(commits) {
  const bySha = new Map();
  const children = new Map();
  for (const c of commits) {
    bySha.set(c.sha, c);
    children.set(c.sha, []);
  }
  for (const c of commits) {
    for (const p of c.parents) if (children.has(p)) children.get(p).push(c.sha);
  }
  return { bySha, children };
}

/** Find a commit by full or abbreviated SHA (min 4 chars). */
export function findCommit(bySha, shaLike) {
  const s = String(shaLike || '').toLowerCase();
  if (s.length < 4) return null;
  if (bySha.has(s)) return bySha.get(s);
  const hits = [];
  for (const sha of bySha.keys()) if (sha.startsWith(s)) hits.push(sha);
  return hits.length === 1 ? bySha.get(hits[0]) : null;
}

const time = (c) => Date.parse(c.committerDate || c.authorDate) || 0;

/**
 * Topological order (Kahn's algorithm): a commit is emitted only after all of
 * its children, ties broken by newest committer date — like `git log --date-order`.
 */
export function topoSort(commits) {
  const { bySha, children } = indexCommits(commits);
  const pending = new Map();
  for (const c of commits) pending.set(c.sha, children.get(c.sha).length);
  // Simple binary-heap priority queue keyed by commit time (newest first).
  const heap = [];
  const push = (c) => {
    heap.push(c);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (time(heap[p]) >= time(heap[i])) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < heap.length && time(heap[l]) > time(heap[m])) m = l;
        if (r < heap.length && time(heap[r]) > time(heap[m])) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top;
  };
  for (const c of commits) if (pending.get(c.sha) === 0) push(c);
  const out = [];
  while (heap.length) {
    const c = pop();
    out.push(c);
    for (const p of c.parents) {
      if (!pending.has(p)) continue;
      const n = pending.get(p) - 1;
      pending.set(p, n);
      if (n === 0) push(bySha.get(p));
    }
  }
  // Any commits left (only possible with corrupt data) are appended by date.
  if (out.length < commits.length) {
    const seen = new Set(out.map((c) => c.sha));
    out.push(...commits.filter((c) => !seen.has(c.sha)).sort((a, b) => time(b) - time(a)));
  }
  return out;
}

/** All commits reachable from the given start SHAs (inclusive). */
export function ancestors(bySha, starts, stop = null) {
  const seen = new Set();
  const stack = [...starts].filter((s) => bySha.has(s));
  while (stack.length) {
    const s = stack.pop();
    if (seen.has(s) || (stop && stop.has(s))) continue;
    seen.add(s);
    const c = bySha.get(s);
    if (c) for (const p of c.parents) if (bySha.has(p) && !seen.has(p)) stack.push(p);
  }
  return seen;
}

/**
 * For every commit, the list of branches that contain it.
 * Returns Map<sha, string[]>, default branch first.
 */
export function branchMembership(bySha, branches) {
  const member = new Map();
  for (const b of branches) {
    for (const sha of ancestors(bySha, [b.sha])) {
      if (!member.has(sha)) member.set(sha, []);
      member.get(sha).push(b.name);
    }
  }
  return member;
}

/** Commits in the range base..head (git semantics), in display order. */
export function rangeCommits(bySha, order, base, head) {
  const exclude = ancestors(bySha, [base]);
  const include = ancestors(bySha, [head], exclude);
  return order.filter((c) => include.has(c.sha));
}

/**
 * When `base` is not an ancestor of `head` the two commits sit on different lines of
 * history. Returns how many commits exist only on the base side and where the lines
 * split (their newest common ancestor), or null when the range is a straight line.
 */
export function rangeDivergence(bySha, base, head) {
  const ofHead = ancestors(bySha, [head]);
  if (ofHead.has(base)) return null;
  const ofBase = ancestors(bySha, [base]);
  let mergeBase = null;
  let onlyInBase = 0;
  for (const sha of ofBase) {
    if (!ofHead.has(sha)) { onlyInBase++; continue; }
    if (!mergeBase || time(bySha.get(sha)) > time(bySha.get(mergeBase))) mergeBase = sha;
  }
  return { onlyInBase, mergeBase };
}

/**
 * Describe a merge commit: which branch was merged and which commits it brought in.
 * The first parent is the branch merged INTO, the other parents are merged FROM.
 */
export function describeMerge(bySha, order, commit) {
  if (commit.parents.length < 2) return null;
  const msg = commit.message.split('\n')[0];
  let from = null;
  let into = null;
  let pr = null;
  let m;
  if ((m = msg.match(/Merge pull request #(\d+) from ([^\s]+)/i))) {
    pr = +m[1];
    from = m[2].includes('/') ? m[2].split('/').slice(1).join('/') : m[2];
  } else if ((m = msg.match(/Merge (?:remote-tracking )?branch '([^']+)'(?: of [^\s]+)?(?: into ([^\s]+))?/i))) {
    from = m[1].replace(/^origin\//, '');
    into = m[2] || null;
  }
  const brought = rangeCommits(bySha, order, commit.parents[0], commit.parents[1]);
  return { pr, from, into, firstParent: commit.parents[0], mergedParents: commit.parents.slice(1), brought };
}

/**
 * Assign lanes and produce drawable segments.
 *
 * Coordinates are abstract: `row` (0..n-1) and `lane` (0..k). Each segment
 * goes from (laneA, rowA + offA) to (laneB, rowB + offB) where offsets are
 * 0 = top of row, 0.5 = node centre, 1 = bottom of row. The renderer turns
 * these into pixels.
 *
 * @param {Array<{sha:string,parents:string[]}>} rows commits in display order
 * @returns {{nodes: Map<string,{row:number,lane:number}>, segments: Array, laneCount: number}}
 */
export function layoutLanes(rows) {
  const rowOf = new Map(rows.map((c, i) => [c.sha, i]));
  const nodes = new Map();
  const segments = [];
  let lanes = []; // lanes[i] = sha that lane i is "waiting for" (next expected commit)
  let laneCount = 0;

  const freeLane = (arr) => {
    const i = arr.indexOf(null);
    return i >= 0 ? i : arr.length;
  };

  rows.forEach((c, row) => {
    const before = lanes.slice();
    // Lanes that were waiting for this commit converge into its node.
    const incoming = [];
    before.forEach((s, i) => { if (s === c.sha) incoming.push(i); });
    const lane = incoming.length ? incoming[0] : freeLane(before);
    nodes.set(c.sha, { row, lane });

    const after = before.slice();
    while (after.length <= lane) after.push(null);
    for (const i of incoming) after[i] = null;

    // Parents: first parent continues in this lane when possible.
    const parentLanes = [];
    c.parents.forEach((p, idx) => {
      const existing = after.indexOf(p);
      if (existing >= 0) {
        parentLanes.push({ sha: p, lane: existing, known: rowOf.has(p) });
        return;
      }
      let target;
      if (idx === 0 && after[lane] === null) target = lane;
      else target = freeLane(after);
      while (after.length <= target) after.push(null);
      after[target] = p;
      parentLanes.push({ sha: p, lane: target, known: rowOf.has(p) });
    });

    // --- segments for this row ---
    // 1) pass-through lines for lanes not involved with this commit
    // (a lane that is just passing by keeps its column, so it is a straight line)
    before.forEach((s, i) => {
      if (s && s !== c.sha) {
        segments.push({ fromLane: i, fromRow: row, fromOff: 0, toLane: i, toRow: row, toOff: 1, kind: 'pass', colorLane: i });
      }
    });
    // 2) incoming edges (children above) into the node
    for (const i of incoming) {
      segments.push({ fromLane: i, fromRow: row, fromOff: 0, toLane: lane, toRow: row, toOff: 0.5, kind: 'in', colorLane: i });
    }
    // 3) node to each parent's lane (bottom of row)
    parentLanes.forEach((pl, idx) => {
      const kind = !pl.known ? 'dangling' : idx === 0 ? 'parent' : 'merge';
      segments.push({ fromLane: lane, fromRow: row, fromOff: 0.5, toLane: pl.lane, toRow: row, toOff: 1, kind, colorLane: idx === 0 ? lane : pl.lane });
    });

    // A parent outside the loaded rows (filtered out / beyond the limit) ends
    // here as a short "dangling" stub instead of an endless line.
    lanes = after.map((s) => (s && !rowOf.has(s) ? null : s));
    while (lanes.length && lanes[lanes.length - 1] === null) lanes.pop();
    laneCount = Math.max(laneCount, after.length, lane + 1);
  });

  return { nodes, segments, laneCount: Math.max(1, laneCount) };
}

/**
 * Which branch each commit was most likely *made on*.
 * Walks first-parent chains: the default branch claims its own line first,
 * then every other branch claims the commits on its line that are left.
 * Commits from deleted branches are named from their merge message
 * ("Merge pull request #5 from user/card" → "card").
 * Returns Map<sha, {branch:string, deleted:boolean}>.
 */
export function originBranches(bySha, branches, order) {
  const owner = new Map();
  const sorted = [...branches].sort((a, b) => (b.isDefault - a.isDefault));
  for (const b of sorted) {
    let sha = b.sha;
    while (sha && bySha.has(sha) && !owner.has(sha)) {
      owner.set(sha, { branch: b.name, deleted: false });
      sha = bySha.get(sha).parents[0];
    }
  }
  for (const c of order) {
    if (c.parents.length < 2) continue;
    const info = describeMerge(bySha, order, c);
    if (!info || !info.from) continue;
    const live = branches.some((b) => b.name === info.from);
    for (const bc of info.brought) if (!owner.has(bc.sha)) owner.set(bc.sha, { branch: info.from, deleted: !live });
  }
  return owner;
}

// ===== explain =====
// ---------------------------------------------------------------------------
// Commit message classification
// ---------------------------------------------------------------------------

export const TYPE_INFO = {
  feat: { label: 'Feature', verb: 'Adds' },
  fix: { label: 'Bug fix', verb: 'Fixes' },
  docs: { label: 'Docs', verb: 'Updates documentation' },
  style: { label: 'Style', verb: 'Restyles' },
  refactor: { label: 'Refactor', verb: 'Restructures' },
  perf: { label: 'Performance', verb: 'Speeds up' },
  test: { label: 'Tests', verb: 'Tests' },
  build: { label: 'Build / deps', verb: 'Updates build or dependencies' },
  ci: { label: 'CI', verb: 'Updates automation' },
  chore: { label: 'Chore', verb: 'Maintains' },
  revert: { label: 'Revert', verb: 'Reverts' },
  merge: { label: 'Merge', verb: 'Merges' },
  init: { label: 'Setup', verb: 'Sets up' },
  other: { label: 'Change', verb: 'Changes' },
};

const CONVENTIONAL = /^(feat|feature|fix|bugfix|hotfix|docs?|style|refactor|perf|tests?|build|ci|chore|revert|deps)(\(([^)]*)\))?(!)?\s*:\s*(.+)$/i;
const PREFIX_MAP = {
  feat: 'feat', feature: 'feat', added: 'feat', add: 'feat', new: 'feat',
  fix: 'fix', fixed: 'fix', bugfix: 'fix', hotfix: 'fix', bug: 'fix',
  doc: 'docs', docs: 'docs', readme: 'docs',
  style: 'style', ui: 'style',
  refactor: 'refactor', cleanup: 'refactor',
  perf: 'perf',
  test: 'test', tests: 'test',
  build: 'build', deps: 'build', dep: 'build',
  ci: 'ci',
  chore: 'chore', update: 'other', updated: 'other', wip: 'other',
  revert: 'revert',
};
const VERB_RULES = [
  [/^(revert)\b/i, 'revert'],
  [/^(initial|first) commit|^init(ial)?\b|^(project )?setup\b|^scaffold/i, 'init'],
  [/^(fix|fixe[sd]|fixing|resolve[sd]?|patch(ed)?|correct(ed|s)?|repair)\b/i, 'fix'],
  [/^(add|adds|added|adding|create[sd]?|implement(s|ed)?|introduce[sd]?|support|enable[sd]?|new)\b/i, 'feat'],
  [/^(refactor|restructure|rename[sd]?|move[sd]?|clean ?up|simplif|extract|reorganiz|split)/i, 'refactor'],
  [/^(doc|readme|update readme|comment)/i, 'docs'],
  [/^(test|tests|testing|add tests?)/i, 'test'],
  [/^(bump|upgrade[sd]?|install(ed)?|dependenc|deps|package)/i, 'build'],
  [/^(style|format(ted)?|lint|prettier|css)/i, 'style'],
  [/^(optimi[sz]e|speed|perf|faster|cache)/i, 'perf'],
  [/^(remove[sd]?|delete[sd]?|drop(ped)?)\s+(unused|old|dead|deprecated|legacy|duplicate)/i, 'refactor'],
  [/^(improve[sd]?|enhance[sd]?|update[sd]?|change[sd]?|tweak)/i, 'other'],
];

/** First line of a commit message. */
export const subjectOf = (message) => String(message || '').split('\n')[0].trim();

/** Body of a commit message (everything after the first line). */
export const bodyOf = (message) => String(message || '').split('\n').slice(1).join('\n').trim();

/**
 * Classify a commit message.
 * @returns {{type:string, scope:string|null, breaking:boolean, subject:string, conventional:boolean}}
 */
export function classifyMessage(message, parentCount = 1) {
  const subject = subjectOf(message);
  if (parentCount > 1 || /^Merge (pull request|branch|remote-tracking|tag)\b/i.test(subject)) {
    return { type: 'merge', scope: null, breaking: false, subject, conventional: false };
  }
  const cm = subject.match(CONVENTIONAL);
  if (cm) {
    const key = cm[1].toLowerCase();
    return { type: PREFIX_MAP[key] || PREFIX_MAP[key.replace(/s$/, '')] || 'other', scope: cm[3] || null, breaking: !!cm[4], subject: cm[5].trim(), conventional: true };
  }
  // "ADDED: Edit Book", "FEATURE: Add modal", "UPDATE: README.md"
  const pm = subject.match(/^\[?([A-Za-z]+)\]?\s*[:\-]\s*(.+)$/);
  if (pm && PREFIX_MAP[pm[1].toLowerCase()] !== undefined) {
    let type = PREFIX_MAP[pm[1].toLowerCase()];
    if (type === 'other') type = classifyByVerb(pm[2]) || (/readme/i.test(pm[2]) ? 'docs' : 'other');
    return { type, scope: null, breaking: false, subject: pm[2].trim(), conventional: false };
  }
  return { type: classifyByVerb(subject) || 'other', scope: null, breaking: false, subject, conventional: false };
}

function classifyByVerb(text) {
  const t = text.trim();
  if (/readme|documentation|\bdocs?\b/i.test(t) && /^(update|add|improve|edit|fix typo)/i.test(t)) return 'docs';
  for (const [re, type] of VERB_RULES) if (re.test(t)) return type;
  return null;
}

/** Commit subject without prefixes / issue numbers, ready to display as a headline. */
export function cleanSubject(message, parentCount = 1) {
  const { subject, type } = classifyMessage(message, parentCount);
  if (type === 'merge') return subject;
  const s = subject.replace(/\s*\(#\d+\)\s*$/, '').replace(/^[a-z]/, (ch) => ch.toUpperCase());
  return s || '(no message)';
}

/**
 * Return the reason stated in a commit message, or null.
 * We only accept explicit wording ("because", "so that", "to fix …", "fixes #12").
 */
export function extractReason(message) {
  const text = String(message || '').replace(/\r/g, '');
  if (/^Merge (pull request|branch)/i.test(text)) {
    // A PR merge's body is usually the PR title — check that only.
    const body = bodyOf(text);
    return body ? extractReason(body) : null;
  }
  const sentences = text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
  const RE = /\b(because|since (?:the|it|we|this|there)|so that|so (?:it|we|users?|the)|in order to|to (?:fix|prevent|avoid|allow|support|enable|make sure|ensure|improve|handle|reduce|keep|stop|solve|address|work around)|due to|caused by|(?:fixes|fixed|closes|closed|resolves|resolved) #\d+|this (?:fixes|prevents|allows|ensures|avoids))\b/i;
  for (const s of sentences) {
    const m = s.match(RE);
    if (m) {
      // Quote the whole sentence (minus a "fix(scope):" prefix) so the reason keeps its context.
      const whole = s.replace(/^[a-z]+(\([^)]*\))?!?:\s*/i, '');
      return whole.length > 240 ? `${whole.slice(0, 237)}…` : whole;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// File classification
// ---------------------------------------------------------------------------

export const AREA_LABEL = {
  docs: 'documentation', test: 'tests', config: 'configuration', deps: 'dependencies', style: 'styling',
  ui: 'user interface', api: 'server / API', data: 'data models', ci: 'CI automation', asset: 'images & assets',
  source: 'source code',
};

/** Files generated by package managers — real changes, but noise when explaining code. */
export const isLockfile = (p) => /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|poetry\.lock|Pipfile\.lock|Cargo\.lock|Gemfile\.lock|composer\.lock|go\.sum|gradle\.lockfile)$/.test(p);

const DEP_FILES = /(^|\/)(package(-lock)?\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|requirements[\w.-]*\.txt|Pipfile(\.lock)?|pyproject\.toml|poetry\.lock|setup\.py|setup\.cfg|pom\.xml|build\.gradle(\.kts)?|settings\.gradle(\.kts)?|go\.(mod|sum)|Cargo\.(toml|lock)|Gemfile(\.lock)?|composer\.(json|lock))$/i;

/** Which part of a project a file belongs to (docs, tests, UI, API …). */
export function fileArea(path) {
  const p = path.toLowerCase();
  const base = p.split('/').pop();
  if (/(^|\/)\.github\/workflows\/|\.gitlab-ci|\.circleci\/|jenkinsfile|azure-pipelines/.test(p)) return 'ci';
  if (DEP_FILES.test(path)) return 'deps';
  if (/(^|\/)(__tests__|tests?|spec|specs|e2e|cypress)\//.test(p) || /\.(test|spec)\.[a-z]+$/.test(p) || /(^test_.*|_test)\.py$/.test(base) || /test\.java$|tests?\.cs$/.test(base)) return 'test';
  if (/\.(png|jpe?g|gif|svg|ico|webp|avif|bmp|mp4|webm|mp3|wav|woff2?|ttf|otf|eot|pdf)$/.test(p)) return 'asset';
  if (/\.(md|mdx|rst|adoc)$/.test(p) || /(^|\/)(docs?|documentation)\//.test(p) || /^(license|licence|changelog|contributing|authors|notice)(\.|$)/.test(base)) return 'docs';
  if (/\.(css|scss|sass|less|styl)$/.test(p)) return 'style';
  if (/^\.|\.config\.[cm]?[jt]s$|^tsconfig.*\.json$|^jsconfig\.json$|\.(ya?ml|toml|ini|cfg|conf|properties|env)$|^dockerfile|^docker-compose|^makefile$|^vite\.config|^webpack|^babel|^eslint|^prettier/.test(base)) return 'config';
  if (/(^|\/)(models?|schemas?|entities|entity|migrations?|db|database|prisma|repositor(y|ies)|dao)\//.test(p) || /\.(sql|prisma)$/.test(p) || /(model|schema|entity|repository)\.[a-z]+$/.test(base)) return 'data';
  if (/(^|\/)(routes?|controllers?|api|handlers?|middlewares?|endpoints?|resolvers?|services?|server)\//.test(p) || /^(server|app|index|main)\.(js|ts|mjs|cjs|py)$/.test(base) && /(^|\/)(backend|server|api)\//.test(p) || /(controller|route|router|handler|middleware|service)s?\.[a-z]+$/.test(base)) return 'api';
  if (/\.(jsx|tsx|vue|svelte|astro|html?|ejs|hbs|erb|blade\.php)$/.test(p) || /(^|\/)(components?|pages|views?|screens|layouts?|templates|ui|app\/\(?)/.test(p)) return 'ui';
  return 'source';
}

// ---------------------------------------------------------------------------
// Diff analysis — what code was added or removed
// ---------------------------------------------------------------------------

const SYMBOL_PATTERNS = [
  /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/,
  /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*(?::\s*[^=]+)?=>|[A-Za-z_$][\w$]*\s*=>)/,
  /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/,
  /^\s*(?:export\s+)?(?:interface|type|enum)\s+([A-Za-z_$][\w$]*)\s*[={<]/,
  /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/,
  /^\s*(?:public|private|protected|internal)?\s*(?:static\s+|final\s+|abstract\s+|sealed\s+)*(?:class|interface|enum|record)\s+([A-Za-z_]\w*)/,
  /^\s*(?:@\w+\s+)*(?:public|private|protected)\s+(?:static\s+)?(?:final\s+)?(?:synchronized\s+)?(?:<[^>]+>\s+)?[\w<>[\],.?\s]+?\s+([a-z_]\w*)\s*\([^;]*$/,
];
const NOT_SYMBOLS = new Set(['if', 'for', 'while', 'switch', 'return', 'catch', 'new', 'else', 'constructor', 'super', 'this']);
const ROUTE_PATTERNS = [
  /\b(?:app|router|server|api|route)\.(get|post|put|patch|delete|all)\(\s*['"`]([^'"`]+)['"`]/i,
  /@(?:\w+)\.(?:route|get|post|put|patch|delete)\(\s*['"]([^'"]+)['"]/,
  /@(Get|Post|Put|Delete|Patch|Request)Mapping\(\s*(?:value\s*=\s*|path\s*=\s*)?\{?\s*"([^"]*)"/,
];

/** Look at +/- lines of one file's patch and pull out meaningful facts. */
export function analyzePatch(file) {
  const out = { added: new Set(), removed: new Set(), routesAdded: new Set(), routesRemoved: new Set(), depsAdded: new Set(), depsRemoved: new Set() };
  if (!file.patch) return out;
  const isDepFile = /(^|\/)package\.json$/.test(file.path);
  const isReq = /requirements[\w.-]*\.txt$/.test(file.path);
  const isPom = /pom\.xml$/.test(file.path);
  for (const raw of file.patch.split('\n')) {
    const sign = raw[0];
    if (sign !== '+' && sign !== '-') continue;
    const line = raw.slice(1);
    const symbols = sign === '+' ? out.added : out.removed;
    for (const re of SYMBOL_PATTERNS) {
      const m = line.match(re);
      if (m && !NOT_SYMBOLS.has(m[1])) { symbols.add(m[1]); break; }
    }
    for (const re of ROUTE_PATTERNS) {
      const m = line.match(re);
      if (m) {
        const route = m.length > 2 ? `${m[1].toUpperCase().replace('REQUEST', 'ANY')} ${m[2]}` : `ROUTE ${m[1]}`;
        (sign === '+' ? out.routesAdded : out.routesRemoved).add(route);
        break;
      }
    }
    if (isDepFile) {
      const m = line.match(/^\s*"(@?[\w./-]+)"\s*:\s*"([\^~>=<]*\d[^"]*|latest|workspace:[^"]*|file:[^"]*|github:[^"]*|git\+[^"]*|npm:[^"]*)"/);
      if (m && !['version', 'node', 'npm'].includes(m[1])) (sign === '+' ? out.depsAdded : out.depsRemoved).add(m[1]);
    } else if (isReq) {
      const m = line.match(/^\s*([A-Za-z0-9_.-]+)\s*(?:[=<>~!]=|$|\[)/);
      if (m && !line.trim().startsWith('#')) (sign === '+' ? out.depsAdded : out.depsRemoved).add(m[1]);
    } else if (isPom) {
      const m = line.match(/<artifactId>([^<]+)<\/artifactId>/);
      if (m) (sign === '+' ? out.depsAdded : out.depsRemoved).add(m[1]);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Explanations
// ---------------------------------------------------------------------------

const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
const base = (p) => p.split('/').pop();
const listNames = (arr, max = 4, fmt = (x) => `\`${x}\``) => {
  const shown = arr.slice(0, max).map(fmt);
  const more = arr.length - shown.length;
  return more > 0 ? `${shown.join(', ')} and ${more} more` : shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}` : shown.join('');
};

export function sizeLabel(lines) {
  if (lines <= 10) return 'tiny';
  if (lines <= 60) return 'small';
  if (lines <= 300) return 'medium';
  if (lines <= 1000) return 'large';
  return 'very large';
}

/** Group files by area and by module; returns sorted arrays with line counts. */
function groupFiles(files, moduleOf) {
  const areas = new Map();
  const modules = new Map();
  for (const f of files) {
    if (isLockfile(f.path) && files.length > 1) continue; // generated; would skew the shares
    const lines = (f.additions || 0) + (f.deletions || 0);
    const a = fileArea(f.path);
    areas.set(a, (areas.get(a) || 0) + Math.max(lines, 1));
    const m = (moduleOf ? moduleOf(f.path) : (f.path.includes('/') ? f.path.split('/')[0] : '')) || '(root)';
    modules.set(m, (modules.get(m) || 0) + Math.max(lines, 1));
  }
  const sort = (map) => [...map.entries()].sort((x, y) => y[1] - x[1]).map(([key, lines]) => ({ key, lines }));
  return { areas: sort(areas), modules: sort(modules) };
}

/**
 * Explain one commit.
 * @param {object} commit  {sha, parents, author, authorDate, message}
 * @param {object} detail  {files:[{path, oldPath?, status, additions, deletions, binary, patch?, truncated?}], truncated?}
 * @param {object} ctx     {moduleOf?, merge? (from describeMerge), totalFilesHint?}
 */
export function explainCommit(commit, detail, ctx = {}) {
  const cls = classifyMessage(commit.message, commit.parents.length);
  const files = detail?.files || [];
  const counted = files.filter((f) => !isLockfile(f.path));
  const adds = counted.reduce((s, f) => s + (f.additions || 0), 0);
  const dels = counted.reduce((s, f) => s + (f.deletions || 0), 0);
  const lockNote = counted.length < files.length ? ', not counting lockfiles' : '';
  const byStatus = (st) => files.filter((f) => f.status === st);
  const added = byStatus('added');
  const removed = byStatus('removed');
  const renamed = files.filter((f) => f.status === 'renamed' || f.status === 'copied');
  const modified = byStatus('modified');
  const { areas, modules } = groupFiles(files, ctx.moduleOf);
  const totalLines = adds + dels;

  // Facts from the actual diff.
  const facts = { added: new Set(), removed: new Set(), routesAdded: new Set(), routesRemoved: new Set(), depsAdded: new Set(), depsRemoved: new Set() };
  for (const f of files) {
    const a = analyzePatch(f);
    for (const k of Object.keys(facts)) a[k].forEach((x) => facts[k].add(x));
  }
  const changedSymbols = [...facts.added].filter((s) => facts.removed.has(s));
  const newSymbols = [...facts.added].filter((s) => !facts.removed.has(s));
  const goneSymbols = [...facts.removed].filter((s) => !facts.added.has(s));

  // ---- summary (1–2 sentences) ----
  const parts = [];
  if (added.length) parts.push(`adds ${plural(added.length, 'new file')}`);
  if (modified.length) parts.push(`changes ${plural(modified.length, 'file')}`);
  if (removed.length) parts.push(`deletes ${plural(removed.length, 'file')}`);
  if (renamed.length) parts.push(`renames or moves ${plural(renamed.length, 'file')}`);
  let where = '';
  if (modules.length && totalLines > 0) {
    const top = modules[0];
    const share = Math.round((top.lines / Math.max(1, modules.reduce((s, m) => s + m.lines, 0))) * 100);
    where = share >= 80 ? ` — almost all of it in \`${top.key}\`` : ` — mostly in \`${top.key}\` (${share}%)`;
  }
  let summary;
  if (cls.type === 'merge' && ctx.merge) {
    const m = ctx.merge;
    const fromTxt = m.from ? `the \`${m.from}\` branch${m.pr ? ` (pull request #${m.pr})` : ''}` : 'another branch';
    summary = `This merge brings ${fromTxt} into the main line, adding ${plural(m.brought.length, 'commit')}. Compared with the first parent, it ${parts.join(', ') || 'changes no files'} (+${adds} / −${dels} lines${lockNote})${where}.`;
  } else if (!files.length) {
    summary = commit.parents.length === 0
      ? 'This is the first commit of the repository, but it contains no files.'
      : 'This commit does not change any file contents (it may only record a message or a merge).';
  } else {
    summary = `This ${commit.parents.length === 0 ? 'first commit' : 'commit'} ${parts.join(', ')} (+${adds} / −${dels} lines${lockNote})${where}.`;
  }

  // ---- bullet points ----
  const bullets = [];
  if (added.length) bullets.push(`New files: ${listNames(added.map((f) => f.path), 5)}.`);
  if (removed.length) bullets.push(`Deleted files: ${listNames(removed.map((f) => f.path), 5)}.`);
  if (renamed.length) bullets.push(`Moved/renamed: ${listNames(renamed.map((f) => `${f.oldPath} → ${f.path}`), 3, (x) => `\`${x}\``)}.`);
  const locks = modified.filter((f) => isLockfile(f.path));
  const bigMods = modified.filter((f) => !isLockfile(f.path)).sort((a, b) => (b.additions + b.deletions) - (a.additions + a.deletions));
  if (bigMods.length) bullets.push(`Edited: ${listNames(bigMods.map((f) => `${f.path}`), 4)}${bigMods.length > 1 ? ` (largest: \`${base(bigMods[0].path)}\`, +${bigMods[0].additions}/−${bigMods[0].deletions})` : ''}.`);
  if (locks.length) bullets.push(`Also updates ${listNames(locks.map((f) => f.path), 2)} (generated automatically by the package manager).`);
  if (newSymbols.length) bullets.push(`Introduces ${listNames(newSymbols, 6)} (new functions, classes or components found in the added lines).`);
  if (changedSymbols.length) bullets.push(`Rewrites ${listNames(changedSymbols, 5)}.`);
  if (goneSymbols.length) bullets.push(`Removes ${listNames(goneSymbols, 5)}.`);
  if (facts.routesAdded.size) bullets.push(`Adds route${facts.routesAdded.size > 1 ? 's' : ''} ${listNames([...facts.routesAdded], 5)}.`);
  if (facts.routesRemoved.size) bullets.push(`Removes route${facts.routesRemoved.size > 1 ? 's' : ''} ${listNames([...facts.routesRemoved], 5)}.`);
  if (facts.depsAdded.size) bullets.push(`Adds dependenc${facts.depsAdded.size > 1 ? 'ies' : 'y'} ${listNames([...facts.depsAdded], 6)}.`);
  if (facts.depsRemoved.size) bullets.push(`Removes dependenc${facts.depsRemoved.size > 1 ? 'ies' : 'y'} ${listNames([...facts.depsRemoved], 6)}.`);
  if (areas.length) bullets.push(`Kind of work: ${areas.slice(0, 3).map((a) => AREA_LABEL[a.key]).join(', ')}.`);

  // ---- what we could not analyse ----
  const notAnalyzed = [];
  const binaries = files.filter((f) => f.binary);
  if (binaries.length) notAnalyzed.push(`${plural(binaries.length, 'binary file')} (${listNames(binaries.map((f) => base(f.path)), 3)}) — contents can't be read as text.`);
  const trunc = files.filter((f) => f.truncated || (!f.patch && !f.binary && (f.additions + f.deletions) > 0 && detail?.patchesIncluded));
  if (trunc.length) notAnalyzed.push(`The diff of ${listNames(trunc.map((f) => base(f.path)), 3)} was too large to read in full; only part of it was analysed.`);
  if (detail?.truncated && !trunc.length) notAnalyzed.push('Part of this diff was too large to show; the explanation uses the visible part and the line counts.');
  if (ctx.totalFilesHint && ctx.totalFilesHint > files.length) notAnalyzed.push(`Only ${files.length} of ${ctx.totalFilesHint} changed files were returned by GitHub.`);
  if (cls.type === 'merge') notAnalyzed.push('Merge changes are measured against the first parent (the branch before the merge).');

  const reason = extractReason(commit.message);
  return {
    type: cls.type,
    typeLabel: TYPE_INFO[cls.type]?.label || 'Change',
    headline: cleanSubject(commit.message, commit.parents.length),
    summary,
    bullets,
    reason,
    reasonNote: reason ? null : "The commit message doesn't say why this change was made.",
    notAnalyzed,
    size: sizeLabel(totalLines),
    stats: { files: files.length, additions: adds, deletions: dels, added: added.length, removed: removed.length, modified: modified.length, renamed: renamed.length },
    areas, modules,
    symbols: { added: newSymbols, changed: changedSymbols, removed: goneSymbols },
    deps: { added: [...facts.depsAdded], removed: [...facts.depsRemoved] },
    routes: { added: [...facts.routesAdded], removed: [...facts.routesRemoved] },
  };
}

/**
 * Summarise a range of commits (e.g. A..B or a merged branch).
 * @param {object} args
 * @param {Array} args.commits         commits in the range (display order)
 * @param {Array} [args.netFiles]      net file changes base...head (from compare)
 * @param {object} [args.commitFiles]  sha -> files (to fall back on / count churn)
 * @param {Function} [args.moduleOf]
 * @param {{onlyInBase:number, mergeBase:string|null}} [args.diverged]  set when the start is not an ancestor of the end
 * @param {boolean} [args.netCapped]   true when the comparison came from an API that caps the file list
 */
export function summarizeRange({ commits, netFiles, commitFiles, moduleOf, diverged = null, netCapped = false }) {
  const n = commits.length;
  if (!n) {
    return { empty: true, summary: 'There are no commits in this range. Make sure the start commit is older than the end commit (an ancestor of it).', bullets: [], notAnalyzed: [], reasons: [] };
  }
  const authors = new Map();
  const types = new Map();
  let merges = 0;
  for (const c of commits) {
    authors.set(c.author.name, (authors.get(c.author.name) || 0) + 1);
    const t = classifyMessage(c.message, c.parents.length).type;
    types.set(t, (types.get(t) || 0) + 1);
    if (c.parents.length > 1) merges++;
  }
  const dates = commits.map((c) => Date.parse(c.authorDate)).filter(Boolean).sort((a, b) => a - b);

  // Net file changes: prefer the real diff between endpoints.
  let files = netFiles;
  const missingFiles = [];
  if (!files) {
    // No endpoint diff available: replay the per-commit file lists, oldest first.
    // A merge's own list repeats the commits it brought in, so it is skipped when those are in the range.
    const inRange = new Set(commits.map((c) => c.sha));
    const agg = new Map();
    for (const c of [...commits].reverse()) {
      if (c.parents.length > 1 && c.parents.slice(1).some((p) => inRange.has(p))) continue;
      const fl = commitFiles?.[c.sha];
      if (!fl) { missingFiles.push(c.sha); continue; }
      for (const f of fl) {
        // A rename continues the history of the old path under the new name.
        const before = f.oldPath && agg.has(f.oldPath) ? agg.get(f.oldPath) : null;
        if (before) agg.delete(f.oldPath);
        const prev = before || agg.get(f.path);
        if (!prev) { agg.set(f.path, { ...f, existedBefore: f.status !== 'added' }); continue; }
        prev.additions += f.additions;
        prev.deletions += f.deletions;
        prev.binary = prev.binary || f.binary;
        if (before) { prev.oldPath = prev.oldPath || f.oldPath; prev.path = f.path; }
        // Net status: what happened to the file between the start and the end of the range.
        if (f.status === 'removed') prev.status = prev.existedBefore ? 'removed' : 'temporary';
        else if (prev.status === 'removed' || prev.status === 'temporary') prev.status = prev.existedBefore ? 'modified' : 'added';
        else if (before && prev.existedBefore) prev.status = 'renamed';
        agg.set(prev.path, prev);
      }
    }
    files = [...agg.values()].filter((f) => f.status !== 'temporary').map(({ existedBefore, ...f }) => f);
  }
  const counted = files.filter((f) => !isLockfile(f.path));
  const adds = counted.reduce((s, f) => s + (f.additions || 0), 0);
  const dels = counted.reduce((s, f) => s + (f.deletions || 0), 0);
  const lockNote = counted.length < files.length ? ', not counting lockfiles' : '';
  const { areas, modules } = groupFiles(files, moduleOf);
  const added = files.filter((f) => f.status === 'added');
  const removed = files.filter((f) => f.status === 'removed');
  const changed = files.filter((f) => f.status !== 'added' && f.status !== 'removed');
  const topTypes = [...types.entries()].sort((a, b) => b[1] - a[1]);
  const authorList = [...authors.entries()].sort((a, b) => b[1] - a[1]);

  const fmtDate = (t) => new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  const span = dates.length ? (fmtDate(dates[0]) === fmtDate(dates.at(-1)) ? `on ${fmtDate(dates[0])}` : `between ${fmtDate(dates[0])} and ${fmtDate(dates.at(-1))}`) : '';
  const who = authorList.length === 1 ? authorList[0][0] : `${authorList.length} people (mostly ${authorList[0][0]})`;
  const mix = topTypes.slice(0, 3).map(([t, k]) => `${k} ${TYPE_INFO[t].label.toLowerCase()}`).join(', ');
  const where = modules.length ? ` Most changed lines are in \`${modules[0].key}\`.` : '';
  const summary = `${plural(n, 'commit')} by ${who} ${span} (${mix}). Together they add ${plural(added.length, 'file')}, change ${plural(changed.length, 'file')} and delete ${plural(removed.length, 'file')} (+${adds} / −${dels} lines${lockNote}).${where}`;

  const bullets = [];
  const nonMerge = commits.filter((c) => c.parents.length < 2);
  const highlights = nonMerge.slice(0, 10).map((c) => ({ sha: c.sha, text: cleanSubject(c.message, 1), type: classifyMessage(c.message).type }));
  if (added.length) bullets.push(`New files: ${listNames(added.map((f) => f.path), 6)}.`);
  if (removed.length) bullets.push(`Deleted files: ${listNames(removed.map((f) => f.path), 5)}.`);
  const top = changed.filter((f) => !isLockfile(f.path)).sort((a, b) => (b.additions + b.deletions) - (a.additions + a.deletions));
  if (top.length) bullets.push(`Most edited: ${listNames(top.map((f) => f.path), 4)}.`);
  if (modules.length > 1) bullets.push(`Modules touched: ${modules.slice(0, 5).map((m) => `\`${m.key}\``).join(', ')}.`);
  if (merges) bullets.push(`Includes ${plural(merges, 'merge commit')}.`);

  const reasons = commits.map((c) => ({ sha: c.sha, reason: extractReason(c.message) })).filter((r) => r.reason);
  const notAnalyzed = [];
  if (missingFiles.length) notAnalyzed.push(`File details were not loaded for ${plural(missingFiles.length, 'commit')}, so the file list may be incomplete.`);
  if (diverged) notAnalyzed.unshift(`The two commits are on different lines of history${diverged.mergeBase ? ` (they split at ${diverged.mergeBase.slice(0, 7)})` : ''}. This covers only the commits on the end commit's side; ${plural(diverged.onlyInBase, 'commit')} on the start commit's side ${diverged.onlyInBase === 1 ? 'is' : 'are'} not included, and file changes are measured from the point where the two lines split.`);
  if (netCapped && netFiles && netFiles.length >= 300) notAnalyzed.push('GitHub returns at most 300 files for a comparison; additional files were not analysed.');
  const lockfiles = files.filter((f) => isLockfile(f.path));
  if (lockfiles.length) notAnalyzed.push(`${plural(lockfiles.length, 'lockfile')} (${listNames(lockfiles.map((f) => f.path), 3)}) ${lockfiles.length === 1 ? 'is' : 'are'} listed but left out of the line counts.`);
  const binaries = files.filter((f) => f.binary);
  if (binaries.length) notAnalyzed.push(`${plural(binaries.length, 'binary file')} could not be read as text.`);

  return {
    summary, bullets, highlights, reasons, notAnalyzed,
    stats: { commits: n, merges, authors: authorList, additions: adds, deletions: dels, files: files.length },
    areas, modules, files,
  };
}

// ===== deps =====
// ---------------------------------------------------------------------------
// Which files we analyse
// ---------------------------------------------------------------------------

export const LANG_BY_EXT = {
  js: 'js', jsx: 'js', mjs: 'js', cjs: 'js', ts: 'js', tsx: 'js', mts: 'js', cts: 'js', vue: 'js', svelte: 'js', astro: 'js',
  py: 'py', pyi: 'py',
  java: 'java', kt: 'kotlin', kts: 'kotlin', scala: 'kotlin', groovy: 'kotlin',
  cs: 'cs', go: 'go', rs: 'rust', php: 'php', rb: 'ruby',
  c: 'c', h: 'c', ino: 'c', cc: 'c', cpp: 'c', cxx: 'c', hpp: 'c', hh: 'c', hxx: 'c', m: 'c', mm: 'c',
  css: 'css', scss: 'css', sass: 'css', less: 'css',
  html: 'html', htm: 'html',
};
export const LANG_NAME = { js: 'JavaScript/TypeScript', py: 'Python', java: 'Java', kotlin: 'Kotlin/Scala', cs: 'C#', go: 'Go', rust: 'Rust', php: 'PHP', ruby: 'Ruby', c: 'C/C++', css: 'CSS', html: 'HTML' };
const CODE_LANGS = new Set(['js', 'py', 'java', 'kotlin', 'cs', 'go', 'rust', 'php', 'ruby', 'c']);

const IGNORE_DIR = /(^|\/)(node_modules|bower_components|jspm_packages|vendor|third_party|dist|build|out|target|bin|obj|\.next|\.nuxt|\.svelte-kit|\.output|\.vercel|coverage|__pycache__|\.venv|venv|\.tox|\.git|\.idea|\.vscode|\.turbo|\.cache|\.parcel-cache|\.gradle|\.mvn)\//i;
const IGNORE_FILE = /(\.min\.(js|css)|\.bundle\.js|\.map|\.d\.ts|\.lock|-lock\.json|\.lockb)$/i;
const CONFIG_FILES = /(^|\/)(package\.json|tsconfig[\w.-]*\.json|jsconfig\.json|go\.mod)$/;

export const extOf = (p) => (p.match(/\.([A-Za-z0-9]+)$/) || [])[1]?.toLowerCase() || '';
export const langOf = (p) => LANG_BY_EXT[extOf(p)] || null;
export const isIgnoredPath = (p) => IGNORE_DIR.test(`${p}`) || IGNORE_FILE.test(p);
const dirname = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const basename = (p) => p.slice(p.lastIndexOf('/') + 1);
const fileStem = (p) => basename(p).replace(/\.[^.]+$/, '');

/** Paths whose contents we need to fetch to build the map. */
export function filesToFetch(tree, max = 2500) {
  const wanted = tree.filter((f) => !isIgnoredPath(f.path) && (f.size || 0) <= 300_000 && (langOf(f.path) || CONFIG_FILES.test(f.path)));
  // Code first, small files first, so a cap keeps the most useful ones.
  wanted.sort((a, b) => (CODE_LANGS.has(langOf(b.path)) - CODE_LANGS.has(langOf(a.path))) || (a.size || 0) - (b.size || 0));
  return wanted.slice(0, max).map((f) => f.path);
}

// ---------------------------------------------------------------------------
// Path helpers
// ---------------------------------------------------------------------------

export function joinPath(...parts) {
  const out = [];
  for (const part of parts.join('/').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

/** Remove // and /* *\/ comments while respecting string literals (JS/Java/C-like). */
export function stripCComments(src) {
  const out = [];
  let i = 0;
  let start = 0;
  const n = src.length;
  let quote = null;
  while (i < n) {
    const ch = src[i];
    if (quote) {
      if (ch === '\\') { i += 2; continue; }
      if (ch === quote || (ch === '\n' && quote !== '`')) quote = null;
      i++;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      out.push(src.slice(start, i));
      const e = src.indexOf('*/', i + 2);
      i = e < 0 ? n : e + 2;
      start = i;
      out.push(' ');
      continue;
    }
    if (ch === '/' && src[i + 1] === '/' && src[i - 1] !== ':') {
      out.push(src.slice(start, i));
      const e = src.indexOf('\n', i);
      i = e < 0 ? n : e;
      start = i;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    i++;
  }
  out.push(src.slice(start));
  return out.join('');
}

/** Parse JSON that may contain comments and trailing commas (tsconfig.json). */
export function parseJsonc(text) {
  try {
    const noComments = stripCComments(text).replace(/,\s*([}\]])/g, '$1');
    return JSON.parse(noComments);
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Import extraction per language
// ---------------------------------------------------------------------------

const RE = {
  jsImport: /(?:^|[;\s}])import\s+(?:type\s+)?(?:[\w$*{}\s,]+?\s+from\s+)?['"]([^'"\n]+)['"]/g,
  jsExportFrom: /export\s+(?:type\s+)?(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s*from\s*['"]([^'"\n]+)['"]/g,
  jsRequire: /\brequire\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g,
  jsDynamic: /\bimport\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g,
  pyFrom: /^[ \t]*from[ \t]+(\.*[\w.]*)[ \t]+import[ \t]+(\([^)]*\)|[^\n]+)/gm,
  pyImport: /^[ \t]*import[ \t]+([^\n]+)/gm,
  javaPackage: /^\s*package\s+([\w.]+)\s*;?/m,
  javaImport: /^\s*import\s+(static\s+)?([\w.]+?)(\.\*)?\s*(?:as\s+\w+)?\s*;?\s*$/gm,
  csUsing: /^\s*(?:global\s+)?using\s+(?:static\s+)?([\w.]+)\s*;/gm,
  csNamespace: /^\s*namespace\s+([\w.]+)/m,
  goImportBlock: /\bimport\s*\(([\s\S]*?)\)/g,
  goImportOne: /\bimport\s+(?:[\w.]+\s+)?"([^"]+)"/g,
  rustMod: /^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*;/gm,
  rustUse: /\buse\s+(crate|super|self)::([\w:]+)/g,
  phpRequire: /\b(?:require|include)(?:_once)?\s*\(?\s*(?:__DIR__\s*\.\s*)?['"]([^'"]+)['"]/g,
  phpUse: /^\s*use\s+([\w\\]+)(?:\s+as\s+\w+)?\s*;/gm,
  rbRequire: /\brequire(_relative)?\s*\(?\s*['"]([^'"]+)['"]/g,
  cInclude: /^\s*#\s*(?:include|import)\s*([<"])([^>"]+)[>"]/gm,
  cssImport: /@(?:import|use|forward)\s+(?:url\()?\s*['"]([^'"]+)['"]/g,
  htmlScript: /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi,
  htmlLink: /<link\b[^>]*\bhref\s*=\s*["']([^"']+\.css)["']/gi,
};

const all = (re, text, group = 1) => {
  const out = [];
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(text))) out.push(group === 0 ? m : m[group]);
  return out;
};

/** @returns {Array<{spec:string, kind?:string, names?:string[]}>} */
export function extractImports(lang, content) {
  switch (lang) {
    case 'js': {
      const src = stripCComments(content);
      return [...all(RE.jsImport, src), ...all(RE.jsExportFrom, src), ...all(RE.jsRequire, src), ...all(RE.jsDynamic, src)].map((spec) => ({ spec }));
    }
    case 'py': {
      const src = content.replace(/#[^\n]*/g, '');
      const specs = [];
      for (const m of all(RE.pyFrom, src, 0)) {
        const names = m[2].replace(/[()\\\n]/g, ' ').split(',').map((s) => s.trim().split(/\s+as\s+/)[0].trim()).filter((s) => /^[\w*]+$/.test(s));
        specs.push({ spec: m[1], names });
      }
      for (const line of all(RE.pyImport, src)) {
        for (const part of line.split(',')) {
          const name = part.trim().split(/\s+as\s+/)[0].trim();
          if (/^[\w.]+$/.test(name)) specs.push({ spec: name, names: [] });
        }
      }
      return specs;
    }
    case 'java':
    case 'kotlin': {
      const src = stripCComments(content);
      return all(RE.javaImport, src, 0).map((m) => ({ spec: m[2], kind: m[3] ? 'wildcard' : m[1] ? 'static' : 'class' }));
    }
    case 'cs':
      return all(RE.csUsing, stripCComments(content)).map((spec) => ({ spec, kind: 'namespace' }));
    case 'go': {
      const src = stripCComments(content);
      const specs = all(RE.goImportOne, src);
      for (const block of all(RE.goImportBlock, src)) for (const m of block.matchAll(/"([^"]+)"/g)) specs.push(m[1]);
      return specs.map((spec) => ({ spec }));
    }
    case 'rust': {
      const src = stripCComments(content);
      return [...all(RE.rustMod, src).map((spec) => ({ spec, kind: 'mod' })), ...all(RE.rustUse, src, 0).map((m) => ({ spec: `${m[1]}::${m[2]}`, kind: 'use' }))];
    }
    case 'php': {
      const src = stripCComments(content);
      return [...all(RE.phpRequire, src).map((spec) => ({ spec, kind: 'path' })), ...all(RE.phpUse, src).map((spec) => ({ spec, kind: 'ns' }))];
    }
    case 'ruby':
      return all(RE.rbRequire, content.replace(/#[^\n]*/g, ''), 0).map((m) => ({ spec: m[2], kind: m[1] ? 'relative' : 'lib' }));
    case 'c':
      return all(RE.cInclude, stripCComments(content), 0).map((m) => ({ spec: m[2], kind: m[1] === '"' ? 'local' : 'system' }));
    case 'css':
      return all(RE.cssImport, content).map((spec) => ({ spec }));
    case 'html':
      return [...all(RE.htmlScript, content), ...all(RE.htmlLink, content)].filter((s) => !/^(https?:)?\/\//i.test(s) && !s.startsWith('data:')).map((spec) => ({ spec }));
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------

const NODE_BUILTINS = new Set('assert async_hooks buffer child_process cluster console constants crypto dgram diagnostics_channel dns domain events fs http http2 https inspector module net os path perf_hooks process punycode querystring readline repl stream string_decoder sys timers tls trace_events tty url util v8 vm wasi worker_threads zlib'.split(' '));
const PY_STDLIB = new Set('__future__ abc argparse array ast asyncio base64 bisect builtins calendar collections concurrent configparser contextlib copy csv ctypes dataclasses datetime decimal difflib email enum errno functools gc getpass glob gzip hashlib heapq hmac html http importlib inspect io ipaddress itertools json logging math mimetypes multiprocessing operator os pathlib pickle platform pprint queue random re secrets select shlex shutil signal socket sqlite3 ssl stat statistics string struct subprocess sys tempfile textwrap threading time timeit tkinter traceback types typing unittest urllib uuid warnings weakref xml zipfile zoneinfo'.split(' '));
const JS_EXTS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.vue', '.svelte', '.astro', '.json', '.css', '.scss'];

/** The npm package name of a bare import ("@scope/pkg/sub" → "@scope/pkg"). */
export function packageName(spec) {
  if (spec.startsWith('node:')) return null;
  const parts = spec.split('/');
  const name = spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
  return NODE_BUILTINS.has(name) ? null : name;
}

/**
 * Build a resolver bound to one repository.
 * @param {Set<string>} paths   every file path in the tree
 * @param {Object<string,string>} contents  path -> text for fetched files
 */
export function createResolver(paths, contents) {
  const has = (p) => paths.has(p);
  const lowerIndex = new Map();
  const byBase = new Map();
  for (const p of paths) {
    lowerIndex.set(p.toLowerCase(), p);
    const b = basename(p);
    if (!byBase.has(b)) byBase.set(b, []);
    byBase.get(b).push(p);
  }

  // --- JS/TS: tsconfig/jsconfig path aliases and workspace packages ---
  const tsconfigs = [];
  const packages = new Map(); // npm name -> {dir, entry}
  for (const [p, text] of Object.entries(contents)) {
    if (/(^|\/)(tsconfig[\w.-]*|jsconfig)\.json$/.test(p)) {
      const json = parseJsonc(text);
      const co = json?.compilerOptions;
      if (co && (co.paths || co.baseUrl)) tsconfigs.push({ dir: dirname(p), baseUrl: co.baseUrl || '.', paths: co.paths || {} });
    }
    if (/(^|\/)package\.json$/.test(p)) {
      const json = parseJsonc(text);
      if (json?.name) {
        const dir = dirname(p);
        const main = typeof json.exports === 'string' ? json.exports : json.exports?.['.']?.import || json.exports?.['.']?.default || (typeof json.exports?.['.'] === 'string' ? json.exports['.'] : null) || json.module || json.main;
        packages.set(json.name, { dir, main });
      }
    }
  }
  tsconfigs.sort((a, b) => b.dir.length - a.dir.length);

  function tryJs(base) {
    if (!base && base !== '') return null;
    const candidates = [base];
    const noExt = base.replace(/\.(m|c)?js$/, '');
    if (noExt !== base) candidates.push(noExt); // TS ESM: import "./x.js" → x.ts
    for (const c of candidates) {
      if (has(c)) return c;
      for (const e of JS_EXTS) if (has(c + e)) return c + e;
      for (const e of JS_EXTS) if (has(`${c}/index${e}`)) return `${c}/index${e}`;
    }
    return null;
  }

  function resolveJs(spec, from) {
    const clean = spec.split('?')[0].split('#')[0];
    if (clean.startsWith('.') || clean.startsWith('/')) {
      const target = clean.startsWith('/') ? joinPath(clean) : joinPath(dirname(from), clean);
      return { path: tryJs(target) };
    }
    // tsconfig "paths" aliases (nearest config that covers this file)
    for (const tc of tsconfigs) {
      if (tc.dir && !from.startsWith(`${tc.dir}/`)) continue;
      for (const [alias, targets] of Object.entries(tc.paths)) {
        const prefix = alias.replace(/\*$/, '');
        if (alias.endsWith('*') ? clean.startsWith(prefix) : clean === alias) {
          const rest = alias.endsWith('*') ? clean.slice(prefix.length) : '';
          for (const t of targets) {
            const hit = tryJs(joinPath(tc.dir, tc.baseUrl, t.replace(/\*$/, '') + rest));
            if (hit) return { path: hit };
          }
        }
      }
      const viaBase = tryJs(joinPath(tc.dir, tc.baseUrl, clean));
      if (viaBase) return { path: viaBase };
    }
    // Common aliases even without tsconfig: "@/x" and "~/x" → src/x
    if (/^[@~]\//.test(clean)) {
      const rest = clean.slice(2);
      const scope = from.split('/');
      for (let i = scope.length - 1; i >= 0; i--) {
        const root = scope.slice(0, i).join('/');
        const hit = tryJs(joinPath(root, 'src', rest)) || tryJs(joinPath(root, rest));
        if (hit) return { path: hit };
      }
    }
    // Workspace (monorepo) packages
    const pkg = packageName(clean);
    if (pkg && packages.has(pkg)) {
      const { dir, main } = packages.get(pkg);
      const sub = clean.slice(pkg.length).replace(/^\//, '');
      const hit = (sub && tryJs(joinPath(dir, sub))) || (sub && tryJs(joinPath(dir, 'src', sub)))
        || (main && tryJs(joinPath(dir, main))) || tryJs(joinPath(dir, 'src/index')) || tryJs(joinPath(dir, 'index'))
        || `${dir ? `${dir}/` : ''}package.json`;
      return { path: has(hit) ? hit : null, workspace: pkg };
    }
    return pkg ? { external: pkg } : { builtin: true };
  }

  // --- Python ---
  const pyRoots = new Set(['', 'src']);
  for (const p of paths) {
    if (p.endsWith('__init__.py')) {
      let d = dirname(p);
      while (d && has(`${dirname(d) ? `${dirname(d)}/` : ''}__init__.py`) && dirname(d) !== d) d = dirname(d);
      pyRoots.add(dirname(d));
    }
  }
  const tryPy = (base) => (has(`${base}.py`) ? `${base}.py` : has(`${base}/__init__.py`) ? `${base}/__init__.py` : null);

  function resolvePy(spec, names, from) {
    const results = [];
    const dots = spec.match(/^\.*/)[0].length;
    const mod = spec.slice(dots);
    const bases = [];
    if (dots) {
      let d = dirname(from);
      for (let i = 1; i < dots; i++) d = dirname(d);
      bases.push(d);
    } else {
      bases.push(...pyRoots, dirname(from));
    }
    for (const b of bases) {
      const modPath = joinPath(b, mod.replace(/\./g, '/'));
      // "from pkg import submodule" → prefer the submodule files
      const subs = (names || []).map((n) => tryPy(joinPath(modPath, n))).filter(Boolean);
      if (subs.length) { results.push(...subs); }
      const direct = mod ? tryPy(modPath) : (has(joinPath(b, '__init__.py')) ? joinPath(b, '__init__.py') : null);
      if (direct && !subs.length) results.push(direct);
      if (results.length) return { paths: [...new Set(results)] };
      // "import pkg.module.Name" where Name is a class → trim
      const parts = mod.split('.');
      for (let k = parts.length - 1; k >= 1; k--) {
        const hit = tryPy(joinPath(b, parts.slice(0, k).join('/')));
        if (hit) return { paths: [hit] };
      }
    }
    const top = mod.split('.')[0];
    if (!top || PY_STDLIB.has(top)) return { builtin: true };
    return { external: top };
  }

  // --- Java / Kotlin: fully-qualified class names from `package` + file name ---
  const fqn = new Map();
  const byPackage = new Map();
  for (const [p, text] of Object.entries(contents)) {
    const lang = langOf(p);
    if (lang !== 'java' && lang !== 'kotlin') continue;
    const pkg = (text.match(RE.javaPackage) || [])[1] || '';
    const cls = fileStem(p);
    fqn.set(pkg ? `${pkg}.${cls}` : cls, p);
    if (!byPackage.has(pkg)) byPackage.set(pkg, []);
    byPackage.get(pkg).push(p);
  }
  function resolveJava(spec, kind) {
    if (kind === 'wildcard') {
      const files = byPackage.get(spec);
      if (files) return { paths: files.slice(0, 40) };
      if (fqn.has(spec)) return { paths: [fqn.get(spec)] }; // static import of class members
    } else {
      const parts = spec.split('.');
      for (let k = parts.length; k >= 2; k--) {
        const hit = fqn.get(parts.slice(0, k).join('.'));
        if (hit) return { paths: [hit] };
      }
    }
    if (/^(java|kotlin|scala)\./.test(spec)) return { builtin: true };
    return { external: spec.split('.').slice(0, spec.startsWith('com.') || spec.startsWith('org.') || spec.startsWith('io.') ? 3 : 2).join('.') };
  }
  const javaPackageOf = (p) => (contents[p]?.match(RE.javaPackage) || [])[1] || '';

  // --- C# namespaces ---
  const csNs = new Map();
  for (const [p, text] of Object.entries(contents)) {
    if (langOf(p) !== 'cs') continue;
    const ns = (text.match(RE.csNamespace) || [])[1];
    if (ns) { if (!csNs.has(ns)) csNs.set(ns, []); csNs.get(ns).push(p); }
  }

  // --- Go module path ---
  let goModule = null;
  let goModDir = '';
  for (const [p, text] of Object.entries(contents)) {
    if (p.endsWith('go.mod')) { goModule = (text.match(/^module\s+(\S+)/m) || [])[1]; goModDir = dirname(p); break; }
  }
  const goFilesIn = (dir) => [...paths].filter((p) => dirname(p) === dir && p.endsWith('.go') && !p.endsWith('_test.go'));

  function resolve(lang, imp, from) {
    const { spec, kind, names } = imp;
    switch (lang) {
      case 'js': return resolveJs(spec, from);
      case 'py': return resolvePy(spec, names, from);
      case 'java':
      case 'kotlin': return resolveJava(spec, kind);
      case 'cs': return csNs.has(spec) ? { paths: csNs.get(spec).slice(0, 30) } : /^(System|Microsoft)\b/.test(spec) ? { builtin: true } : { external: spec.split('.').slice(0, 2).join('.') };
      case 'go': {
        if (goModule && (spec === goModule || spec.startsWith(`${goModule}/`))) {
          const files = goFilesIn(joinPath(goModDir, spec.slice(goModule.length)));
          return files.length ? { paths: files.slice(0, 30) } : { path: null };
        }
        return spec.includes('.') ? { external: spec.split('/').slice(0, 3).join('/') } : { builtin: true };
      }
      case 'rust': {
        if (kind === 'mod') {
          const d = dirname(from);
          const own = /(^|\/)(mod|lib|main)\.rs$/.test(from) ? d : joinPath(d, fileStem(from));
          const hit = [joinPath(own, `${spec}.rs`), joinPath(own, spec, 'mod.rs')].find(has);
          return { path: hit || null };
        }
        const [root, rest] = spec.split('::', 2).length === 2 ? [spec.split('::')[0], spec.split('::').slice(1)] : [spec, []];
        const srcDir = from.includes('src/') ? from.slice(0, from.indexOf('src/') + 3) : dirname(from);
        const baseDir = root === 'crate' ? srcDir : root === 'super' ? dirname(dirname(from)) : dirname(from);
        for (let k = rest.length; k >= 1; k--) {
          const p = joinPath(baseDir, rest.slice(0, k).join('/'));
          const hit = [`${p}.rs`, `${p}/mod.rs`].find(has);
          if (hit) return { path: hit };
        }
        return { path: null };
      }
      case 'php': {
        if (kind === 'path') return { path: [joinPath(dirname(from), spec), joinPath(spec)].find(has) || null };
        const parts = spec.split('\\');
        for (let k = parts.length; k >= 1; k--) {
          const suffix = `${parts.slice(-k).join('/')}.php`.toLowerCase();
          for (const [lp, real] of lowerIndex) if (lp.endsWith(`/${suffix}`) || lp === suffix) return { path: real };
        }
        return { external: parts.slice(0, 2).join('\\') };
      }
      case 'ruby': {
        const cand = kind === 'relative' ? [joinPath(dirname(from), spec)] : [joinPath('lib', spec), joinPath(spec), joinPath(dirname(from), spec)];
        for (const c of cand) { const hit = has(`${c}.rb`) ? `${c}.rb` : has(c) ? c : null; if (hit) return { path: hit }; }
        return kind === 'relative' ? { path: null } : { external: spec.split('/')[0] };
      }
      case 'c': {
        const cand = [joinPath(dirname(from), spec), joinPath(spec), joinPath('include', spec), joinPath('src', spec)];
        const hit = cand.find(has) || ((byBase.get(basename(spec)) || []).length === 1 ? byBase.get(basename(spec))[0] : null);
        return hit ? { path: hit } : kind === 'system' ? { builtin: true } : { path: null };
      }
      case 'css': {
        if (/^(https?:)?\/\//.test(spec)) return { builtin: true };
        const t = joinPath(dirname(from), spec);
        const d = dirname(t);
        const b = basename(t);
        const hit = [t, `${t}.css`, `${t}.scss`, `${t}.sass`, `${t}.less`, joinPath(d, `_${b}.scss`), joinPath(d, `_${b}`)].find(has);
        return hit ? { path: hit } : spec.startsWith('.') ? { path: null } : { external: spec.split('/')[0] };
      }
      case 'html': {
        // Root-relative paths ("/src/main.jsx") are relative to the site root, which is
        // usually the folder that holds the HTML file (Vite) or a public/ folder.
        const t = spec.startsWith('/') ? joinPath(spec) : joinPath(dirname(from), spec);
        const hit = [t, joinPath(dirname(from), spec), joinPath(dirname(from), 'public', spec), joinPath('public', spec)].find(has);
        return { path: hit || null };
      }
      default: return { path: null };
    }
  }

  return { resolve, javaPackageOf, byPackage };
}

// ---------------------------------------------------------------------------
// Modules (folder / package groups)
// ---------------------------------------------------------------------------

/**
 * Choose modules as a "cut" through the folder tree:
 *  - start with top-level folders,
 *  - collapse single-child chains (src/main/java/com/acme → acme),
 *  - split any module that holds a big share of the code into its sub-folders.
 * @param {string[]} codePaths  files that count as code
 * @param {{detailed?: boolean}} opts  detailed=false keeps just top-level folders
 */
export function detectModules(codePaths, opts = {}) {
  const detailed = opts.detailed !== false;
  const total = Math.max(1, codePaths.length);
  const countUnder = new Map(); // dir -> number of code files below it
  const childDirs = new Map();  // dir -> Set(child dir)
  const directFiles = new Map();
  for (const p of codePaths) {
    const parts = p.split('/');
    const dir = parts.slice(0, -1).join('/');
    directFiles.set(dir, (directFiles.get(dir) || 0) + 1);
    for (let i = 0; i < parts.length - 1; i++) {
      const d = parts.slice(0, i + 1).join('/');
      const parent = parts.slice(0, i).join('/');
      countUnder.set(d, (countUnder.get(d) || 0) + 1);
      if (!childDirs.has(parent)) childDirs.set(parent, new Set());
      childDirs.get(parent).add(d);
    }
  }
  const kids = (d) => [...(childDirs.get(d) || [])].filter((c) => countUnder.get(c));

  // Collapse chains like src → src/main → src/main/java ... when nothing else is there.
  const compress = (d) => {
    let cur = d;
    for (let guard = 0; guard < 12; guard++) {
      const k = kids(cur);
      if (k.length === 1 && !directFiles.get(cur)) cur = k[0];
      else break;
    }
    return cur;
  };

  let modules = new Set(kids('').map(compress));
  const rootHasFiles = (directFiles.get('') || 0) > 0;

  if (detailed) {
    const SHARE = 0.4;
    for (let round = 0; round < 6; round++) {
      let changed = false;
      for (const m of [...modules]) {
        const k = kids(m);
        const share = (countUnder.get(m) || 0) / total;
        const splittable = k.length >= 2 || (k.length === 1 && directFiles.get(m));
        // Big modules are split; with very few modules we split smaller ones too so the map is useful.
        const big = share > SHARE || (modules.size <= 3 && share > 0.15 && k.length >= 1);
        if (big && splittable && modules.size + k.length <= 24) {
          modules.delete(m);
          for (const c of k) modules.add(compress(c));
          if (directFiles.get(m)) modules.add(m); // the folder itself keeps its own direct files
          changed = true;
        }
      }
      if (!changed) break;
    }
  }
  if (rootHasFiles || modules.size === 0) modules.add('');

  const sorted = [...modules].sort((a, b) => b.length - a.length); // deepest first
  const cache = new Map();
  /** Map any path (code or not) to its module id. */
  const moduleOf = (path) => {
    const dir = dirname(path);
    if (cache.has(dir)) return cache.get(dir);
    let hit = null;
    for (const m of sorted) {
      if (m === '' ? true : dir === m || dir.startsWith(`${m}/`)) { hit = m; break; }
    }
    if (hit === null) hit = dir.split('/')[0] || ''; // a folder with no code → its top-level folder
    cache.set(dir, hit);
    return hit;
  };
  return { modules: [...modules].sort(), moduleOf };
}

export const moduleLabel = (id) => (id === '' ? '(root)' : id);

// ---------------------------------------------------------------------------
// Module descriptions (grounded heuristics; the LLM can refine on request)
// ---------------------------------------------------------------------------

const FRAMEWORKS = {
  react: 'React UI components', 'react-dom': 'React rendering', 'react-router-dom': 'page routing', 'react-router': 'page routing', next: 'a Next.js app',
  vue: 'Vue components', svelte: 'Svelte components', '@angular/core': 'Angular', axios: 'HTTP requests to an API', express: 'an Express web server / API',
  koa: 'a Koa web server', fastify: 'a Fastify web server', hono: 'a Hono web server / API', mongoose: 'MongoDB data models (Mongoose)', mongodb: 'MongoDB access',
  'drizzle-orm': 'database access (Drizzle ORM)', '@prisma/client': 'database access (Prisma)', sequelize: 'SQL database models', pg: 'PostgreSQL access', mysql2: 'MySQL access',
  cors: 'cross-origin (CORS) settings', dotenv: 'environment configuration', jsonwebtoken: 'auth tokens (JWT)', bcrypt: 'password hashing', bcryptjs: 'password hashing',
  zod: 'input validation', '@tanstack/react-query': 'server-state fetching', redux: 'app state (Redux)', '@reduxjs/toolkit': 'app state (Redux)', zustand: 'app state',
  'socket.io': 'real-time sockets', tailwindcss: 'Tailwind styling', jest: 'tests (Jest)', vitest: 'tests (Vitest)', mocha: 'tests (Mocha)',
  'notistack': 'pop-up notifications', 'react-icons': 'icons', commander: 'a command-line interface', yargs: 'a command-line interface', inquirer: 'interactive CLI prompts',
  flask: 'a Flask web app / API', django: 'a Django app', fastapi: 'a FastAPI web API', sqlalchemy: 'database models (SQLAlchemy)', pydantic: 'data validation (Pydantic)',
  requests: 'HTTP requests', pandas: 'data analysis (pandas)', numpy: 'numerical computing', torch: 'machine learning (PyTorch)', tensorflow: 'machine learning (TensorFlow)',
  sklearn: 'machine learning (scikit-learn)', pytest: 'tests (pytest)', click: 'a command-line interface', typer: 'a command-line interface',
  'org.springframework.boot': 'a Spring Boot app', 'org.springframework.web': 'web controllers (Spring MVC)', 'org.springframework.data': 'data repositories (Spring Data)',
  'jakarta.persistence': 'database entities (JPA)', 'javax.persistence': 'database entities (JPA)', 'org.junit.jupiter': 'tests (JUnit)', 'org.junit': 'tests (JUnit)', lombok: 'boilerplate generation (Lombok)',
};
const FOLDER_ROLES = [
  [/^(components?|widgets|ui)$/i, 'reusable UI components'], [/^(pages|views|screens)$/i, 'app pages / screens'], [/^(routes?|routers?|urls)$/i, 'route handlers (URL endpoints)'],
  [/^(controllers?|handlers?|endpoints?|resources?)$/i, 'request handlers (controllers)'], [/^(models?|entities|entity|schemas?|domain)$/i, 'data models'],
  [/^(services?|usecases?|business)$/i, 'business logic (services)'], [/^(repositor(y|ies)|dao|db|database|persistence)$/i, 'database access'],
  [/^(utils?|helpers?|lib|common|shared|core)$/i, 'shared helper code'], [/^(config|configs|settings|conf)$/i, 'configuration'], [/^(middlewares?)$/i, 'request middleware'],
  [/^(hooks?)$/i, 'React hooks'], [/^(store|state|redux|slices)$/i, 'app state management'], [/^(api|client|sdk)$/i, 'API client / interface code'],
  [/^(tests?|__tests__|spec|e2e)$/i, 'tests'], [/^(docs?|documentation)$/i, 'documentation'], [/^(scripts?|tools|bin|cli)$/i, 'scripts / command-line tools'],
  [/^(public|static|assets|images|img|media)$/i, 'static assets'], [/^(styles?|css|scss|theme)$/i, 'styling'], [/^(backend|server)$/i, 'the back-end server'],
  [/^(frontend|client|web|www|app)$/i, 'the front-end / web app'], [/^(packages|apps|modules)$/i, 'sub-packages'], [/^(migrations?)$/i, 'database migrations'],
];

function describeModule(mod, model) {
  const name = mod.id === '' ? '(root)' : mod.id.split('/').pop();
  const role = mod.id === '' ? 'top-level files (entry points, config, docs)' : (FOLDER_ROLES.find(([re]) => re.test(name)) || [])[1];
  const langs = Object.entries(mod.langs).sort((a, b) => b[1] - a[1]).map(([l]) => LANG_NAME[l] || l);
  const uses = mod.externals.map((e) => FRAMEWORKS[e.name] || Object.entries(FRAMEWORKS).find(([k]) => e.name.startsWith(`${k}.`) || e.name === k)?.[1]).filter(Boolean);
  const uniqUses = [...new Set(uses)].slice(0, 4);
  const areas = {};
  for (const f of mod.files) { const a = fileArea(f); areas[a] = (areas[a] || 0) + 1; }
  const sample = mod.files.filter((f) => langOf(f) && CODE_LANGS.has(langOf(f))).slice(0, 4).map(basename);
  const parts = [];
  parts.push(`\`${moduleLabel(mod.id)}\` has ${mod.files.length} file${mod.files.length === 1 ? '' : 's'}${langs.length ? ` (${langs.slice(0, 2).join(', ')})` : ''}${sample.length ? `, e.g. ${sample.map((s) => `\`${s}\``).join(', ')}` : ''}.`);
  if (role) parts.push(`Its folder name suggests ${role}.`);
  if (uniqUses.length) parts.push(`Its imports show it uses ${uniqUses.join(', ')}.`);
  const dep = mod.dependsOn.slice(0, 3).map((d) => `\`${moduleLabel(d.id)}\``);
  const usedBy = mod.usedBy.slice(0, 3).map((d) => `\`${moduleLabel(d.id)}\``);
  if (dep.length) parts.push(`It relies on ${dep.join(', ')}.`);
  if (usedBy.length) parts.push(`${usedBy.join(', ')} ${usedBy.length === 1 ? 'depends' : 'depend'} on it.`);
  if (!dep.length && !usedBy.length && mod.codeFiles) parts.push('No other module imports it and it imports no other module.');
  // A short one-line version for lists.
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  mod.summary = cap([role, uniqUses.length ? `uses ${uniqUses.slice(0, 3).join(', ')}` : null].filter(Boolean).join('; ') || `${mod.files.length} files${langs.length ? ` (${langs[0]})` : ''}`);
  return parts.join(' ');
}

// ---------------------------------------------------------------------------
// HTTP links: front-end requests that match back-end routes
// ---------------------------------------------------------------------------

const normRoute = (p) => p.split('?')[0].replace(/^https?:\/\/[^/]+/i, '').replace(/\/+$/, '').split('/').filter(Boolean)
  .map((s) => (/^(:|\{|<|\$\{|\*)/.test(s) || /^\d+$/.test(s) ? '*' : s.toLowerCase()));

function detectHttpLinks(entries, importMap) {
  const routes = []; // {file, segs, method}
  const calls = [];  // {file, segs, method}
  for (const [file, text] of entries) {
    const lang = langOf(file);
    if (!lang || !['js', 'py', 'java', 'kotlin'].includes(lang)) continue;
    const src = lang === 'py' ? text : stripCComments(text);
    // express: app.use('/books', booksRoute) → prefix for routes in that file
    for (const m of src.matchAll(/\b\w+\.use\(\s*['"`]([^'"`]+)['"`]\s*,\s*([\w$]+)\s*\)/g)) {
      const target = importMap.get(file)?.get(m[2]);
      if (target) routes.push({ prefixFor: target, prefix: m[1] });
    }
    for (const m of src.matchAll(/\b(app|router|server|api|route|routes|r|bp|blueprint)\.(get|post|put|patch|delete|all)\(\s*['"`]([^'"`]*)['"`]/gi)) routes.push({ file, method: m[2].toUpperCase(), path: m[3] });
    for (const m of src.matchAll(/@\w+\.(route|get|post|put|patch|delete)\(\s*['"]([^'"]*)['"]/g)) routes.push({ file, method: m[1] === 'route' ? 'ANY' : m[1].toUpperCase(), path: m[2] });
    const classPrefix = (src.match(/@RequestMapping\(\s*(?:value\s*=\s*|path\s*=\s*)?"([^"]*)"\s*\)\s*(?:@\w+(?:\([^)]*\))?\s*)*(?:public\s+)?(?:abstract\s+)?class/) || [])[1] || '';
    for (const m of src.matchAll(/@(Get|Post|Put|Delete|Patch)Mapping\(\s*(?:value\s*=\s*|path\s*=\s*)?\{?\s*"([^"]*)"/g)) routes.push({ file, method: m[1].toUpperCase(), path: classPrefix + m[2] });
    for (const m of src.matchAll(/@(Get|Post|Put|Delete|Patch)Mapping\s*(?:\(\s*\))?\s*\n/g)) routes.push({ file, method: m[1].toUpperCase(), path: classPrefix });
    // calls: axios.get(`...`), fetch('...'), requests.get('...')
    for (const m of src.matchAll(/\b(?:axios|http|api|client|request|ky|superagent|requests|httpx|\$http)\s*\.\s*(get|post|put|patch|delete)\s*\(\s*f?([`'"])(.+?)\2/gi)) calls.push({ file, method: m[1].toUpperCase(), url: m[3] });
    for (const m of src.matchAll(/\bfetch\s*\(\s*([`'"])(.+?)\1/g)) calls.push({ file, method: 'ANY', url: m[2] });
  }
  const prefixes = new Map();
  for (const r of routes) if (r.prefixFor) prefixes.set(r.prefixFor, r.prefix);
  const defs = routes.filter((r) => r.file).map((r) => ({ ...r, segs: normRoute(`${prefixes.get(r.file) || ''}/${r.path}`) }));
  const links = [];
  for (const c of calls) {
    let url = c.url.replace(/^\$\{[^}]+\}/, '').replace(/^\{[^}]+\}/, ''); // `${API_BASE}/books`, f"{BASE}/books"
    if (!/^(https?:\/\/|\/)/.test(url) && !url.startsWith('localhost')) continue;
    url = url.replace(/^localhost(:\d+)?/, '');
    const segs = normRoute(url.replace(/\$\{[^}]+\}/g, ':p').replace(/\{[^}]+\}/g, ':p'));
    if (!segs.length || segs.every((s) => s === '*')) continue;
    const match = defs.find((d) => d.file !== c.file && d.segs.length === segs.length && d.segs.every((s, i) => s === segs[i] || s === '*' || segs[i] === '*')
      && (c.method === 'ANY' || d.method === 'ANY' || d.method === 'ALL' || d.method === c.method));
    if (match) links.push({ from: c.file, to: match.file, spec: `${c.method === 'ANY' ? '' : `${c.method} `}/${segs.join('/')}` });
  }
  return links;
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

/**
 * Build the dependency model.
 * @param {Array<{path:string,size:number}>} tree   all files on the default branch
 * @param {Object<string,string>} contents          fetched file contents
 * @param {{detailed?:boolean}} opts
 */
export function analyzeDependencies(tree, contents, opts = {}) {
  const allPaths = tree.map((f) => f.path);
  const paths = new Set(allPaths);
  const relevant = allPaths.filter((p) => !isIgnoredPath(p));
  const codePaths = relevant.filter((p) => CODE_LANGS.has(langOf(p)));
  const modulePaths = codePaths.length >= 2 ? codePaths : relevant;
  const { modules: moduleIds, moduleOf } = detectModules(modulePaths, opts);
  const resolver = createResolver(paths, contents);

  const fileInfo = new Map();
  const ensureFile = (p) => {
    if (!fileInfo.has(p)) fileInfo.set(p, { path: p, lang: langOf(p), module: moduleOf(p), imports: new Set(), importedBy: new Set(), externals: new Set(), unresolved: [] });
    return fileInfo.get(p);
  };
  relevant.forEach(ensureFile);

  const edges = new Map(); // "a\0b" -> {from,to,kind,specs}
  const addEdge = (from, to, spec, kind = 'import') => {
    if (!to || from === to || !paths.has(to)) return;
    const k = `${from}\0${to}`;
    if (!edges.has(k)) edges.set(k, { from, to, kind, specs: [] });
    const e = edges.get(k);
    if (e.specs.length < 3 && !e.specs.includes(spec)) e.specs.push(spec);
    ensureFile(from).imports.add(to);
    ensureFile(to).importedBy.add(from);
  };

  const importMap = new Map(); // file -> Map(identifier -> resolved file)  (used for HTTP prefixes)
  const unsupportedExts = new Map();
  let parsedFiles = 0;
  for (const [p, text] of Object.entries(contents)) {
    const lang = langOf(p);
    if (!lang || isIgnoredPath(p)) continue;
    parsedFiles++;
    const info = ensureFile(p);
    const imports = extractImports(lang, text);
    for (const imp of imports) {
      const r = resolver.resolve(lang, imp, p);
      if (r.path) addEdge(p, r.path, imp.spec);
      else if (r.paths) r.paths.forEach((t) => addEdge(p, t, imp.spec));
      else if (r.external) info.externals.add(r.external);
      else if (!r.builtin) info.unresolved.push(imp.spec);
    }
    // Java/Kotlin: classes in the same package are visible without imports.
    if (lang === 'java' || lang === 'kotlin') {
      const pkg = resolver.javaPackageOf(p);
      const body = stripCComments(text).replace(/"(?:\\.|[^"\\])*"/g, '""');
      for (const other of resolver.byPackage.get(pkg) || []) {
        if (other !== p && new RegExp(`\\b${fileStem(other)}\\b`).test(body)) addEdge(p, other, `${fileStem(other)} (same package)`);
      }
    }
    if (lang === 'js') {
      const idMap = new Map();
      const src = stripCComments(text);
      for (const m of src.matchAll(/import\s+([\w$]+)\s*(?:,\s*\{[^}]*\})?\s+from\s+['"]([^'"]+)['"]/g)) {
        const r = resolver.resolve('js', { spec: m[2] }, p);
        if (r.path) idMap.set(m[1], r.path);
      }
      for (const m of src.matchAll(/(?:const|let|var)\s+([\w$]+)\s*=\s*require\(\s*['"]([^'"]+)['"]\s*\)/g)) {
        const r = resolver.resolve('js', { spec: m[2] }, p);
        if (r.path) idMap.set(m[1], r.path);
      }
      importMap.set(p, idMap);
    }
  }
  for (const p of relevant) {
    if (!langOf(p) && !/\.(json|md|txt|ya?ml|toml|lock|png|jpe?g|gif|svg|ico|webp)$/i.test(p) && /\.[a-z0-9]+$/i.test(p)) {
      const e = extOf(p);
      unsupportedExts.set(e, (unsupportedExts.get(e) || 0) + 1);
    }
  }

  // HTTP links between front-end and back-end code
  const httpLinks = detectHttpLinks(Object.entries(contents), importMap);
  for (const l of httpLinks) {
    const k = `${l.from}\0${l.to}`;
    if (!edges.has(k)) edges.set(k, { from: l.from, to: l.to, kind: 'http', specs: [] });
    const e = edges.get(k);
    if (e.specs.length < 3 && !e.specs.includes(l.spec)) e.specs.push(l.spec);
  }

  // ---- aggregate to modules ----
  const mods = new Map();
  for (const id of new Set([...moduleIds, ...[...fileInfo.values()].map((f) => f.module)])) {
    mods.set(id, { id, label: moduleLabel(id), files: [], codeFiles: 0, langs: {}, deps: new Map(), users: new Map(), externals: new Map(), internalEdges: 0 });
  }
  for (const f of fileInfo.values()) {
    const m = mods.get(f.module);
    m.files.push(f.path);
    if (f.lang && CODE_LANGS.has(f.lang)) m.codeFiles++;
    if (f.lang) m.langs[f.lang] = (m.langs[f.lang] || 0) + 1;
    for (const e of f.externals) m.externals.set(e, (m.externals.get(e) || 0) + 1);
  }
  const moduleEdges = new Map();
  for (const e of edges.values()) {
    const a = moduleOf(e.from);
    const b = moduleOf(e.to);
    if (a === b) { mods.get(a).internalEdges++; continue; }
    const k = `${a}\0${b}`;
    if (!moduleEdges.has(k)) moduleEdges.set(k, { from: a, to: b, weight: 0, kinds: new Set(), evidence: [] });
    const me = moduleEdges.get(k);
    me.weight++;
    me.kinds.add(e.kind);
    if (me.evidence.length < 6) me.evidence.push({ from: e.from, to: e.to, spec: e.specs[0], kind: e.kind });
  }
  for (const me of moduleEdges.values()) {
    mods.get(me.from).deps.set(me.to, me);
    mods.get(me.to).users.set(me.from, me);
  }

  const modules = [...mods.values()].filter((m) => m.files.length).map((m) => ({
    id: m.id,
    label: m.label,
    files: m.files.sort(),
    codeFiles: m.codeFiles,
    langs: m.langs,
    internalEdges: m.internalEdges,
    externals: [...m.externals.entries()].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
    dependsOn: [...m.deps.values()].sort((a, b) => b.weight - a.weight).map((e) => ({ id: e.to, weight: e.weight, kinds: [...e.kinds], evidence: e.evidence })),
    usedBy: [...m.users.values()].sort((a, b) => b.weight - a.weight).map((e) => ({ id: e.from, weight: e.weight, kinds: [...e.kinds], evidence: e.evidence })),
  }));
  const byId = new Map(modules.map((m) => [m.id, m]));
  for (const m of modules) m.description = describeModule(m, { byId });

  const files = [...fileInfo.values()].map((f) => ({ ...f, imports: [...f.imports], importedBy: [...f.importedBy], externals: [...f.externals] }));
  return {
    modules,
    moduleEdges: [...moduleEdges.values()].map((e) => ({ ...e, kinds: [...e.kinds] })),
    files,
    fileEdges: [...edges.values()],
    cycles: findCycles(modules.map((m) => m.id), [...moduleEdges.values()]),
    moduleOf,
    stats: {
      parsedFiles,
      codeFiles: codePaths.length,
      importEdges: [...edges.values()].filter((e) => e.kind === 'import').length,
      httpEdges: httpLinks.length,
      unsupported: [...unsupportedExts.entries()].sort((a, b) => b[1] - a[1]).map(([ext, count]) => ({ ext, count })),
      folderFallback: parsedFiles === 0,
    },
  };
}

/** Tarjan's strongly connected components → groups of modules that import each other. */
export function findCycles(ids, edges) {
  const adj = new Map(ids.map((id) => [id, []]));
  for (const e of edges) if (adj.has(e.from)) adj.get(e.from).push(e.to);
  let index = 0;
  const idx = new Map();
  const low = new Map();
  const onStack = new Set();
  const stack = [];
  const out = [];
  const visit = (v) => {
    idx.set(v, index); low.set(v, index); index++;
    stack.push(v); onStack.add(v);
    for (const w of adj.get(v) || []) {
      if (!idx.has(w)) { visit(w); low.set(v, Math.min(low.get(v), low.get(w))); }
      else if (onStack.has(w)) low.set(v, Math.min(low.get(v), idx.get(w)));
    }
    if (low.get(v) === idx.get(v)) {
      const comp = [];
      let w;
      do { w = stack.pop(); onStack.delete(w); comp.push(w); } while (w !== v);
      if (comp.length > 1) out.push(comp);
    }
  };
  for (const id of ids) if (!idx.has(id)) visit(id);
  return out;
}

// ===== nlp =====
const STOP = new Set('a an and are as at be been but by can could did do does done for from had has have how i if in into is it its me my of on or our please should so tell than that the their them then there these they this those to us was we were what when where which while who whom why will with would you your about any all also give show find list just one some much many make made made get got'.split(' '));

const SYNONYMS = {
  login: ['auth', 'signin', 'authentication', 'session'], auth: ['login', 'authentication', 'jwt', 'token', 'passport'],
  signup: ['register', 'registration'], register: ['signup'], user: ['account', 'profile'],
  delete: ['remove', 'destroy', 'drop'], remove: ['delete'], create: ['add', 'new', 'insert', 'save'], add: ['create', 'new', 'introduce'],
  update: ['edit', 'modify', 'change'], edit: ['update', 'modify'], show: ['view', 'display', 'detail'], list: ['index', 'all'],
  retry: ['retries', 'backoff', 'attempt', 'reconnect'], error: ['exception', 'catch', 'fail', 'failure'], bug: ['fix', 'issue'],
  test: ['spec', 'jest', 'pytest', 'junit'], style: ['css', 'tailwind', 'theme', 'design'], ui: ['component', 'page', 'view', 'frontend'],
  db: ['database', 'mongo', 'mongodb', 'mongoose', 'sql', 'schema', 'model'], database: ['db', 'mongo', 'sql', 'model', 'schema'],
  api: ['route', 'endpoint', 'router', 'controller'], route: ['router', 'routing', 'endpoint'], router: ['route', 'routing'],
  config: ['setting', 'env', 'configuration'], cors: ['middleware', 'origin'], modal: ['dialog', 'popup'], alert: ['notification', 'snackbar', 'toast', 'notistack'],
  card: ['cards'], table: ['grid'], search: ['filter', 'query'], cache: ['caching', 'memo'], deploy: ['deployment', 'vercel', 'docker', 'ci'],
  readme: ['docs', 'documentation'], docs: ['readme', 'documentation'], package: ['dependency', 'install', 'npm'], dependency: ['package', 'install'],
};

/** Very small Porter-style stemmer — good enough to match "added"/"adding"/"adds". */
export function stem(w) {
  if (w.length <= 3) return w;
  const rules = [['ational', 'ate'], ['ization', 'ize'], ['ations', 'ate'], ['ation', 'ate'], ['iveness', 'ive'], ['fulness', 'ful'], ['ousness', 'ous'],
    ['ments', ''], ['ment', ''], ['ness', ''], ['ings', ''], ['ing', ''], ['ied', 'y'], ['ies', 'y'], ['edly', ''], ['ed', ''], ['es', ''], ['s', '']];
  for (const [suf, rep] of rules) {
    if (w.endsWith(suf) && w.length - suf.length >= 3) {
      if (suf === 's' && (w.endsWith('ss') || w.endsWith('us') || w.endsWith('is'))) continue;
      w = w.slice(0, -suf.length) + rep;
      break;
    }
  }
  if (w.length > 4 && w.endsWith('e')) w = w.slice(0, -1);
  if (w.length > 4 && /([b-df-hj-np-tv-z])\1$/.test(w) && !/(ll|ss|zz)$/.test(w)) w = w.slice(0, -1);
  return w;
}

/** Split text into normalised tokens (camelCase, snake_case, kebab-case and paths aware). */
export function tokenize(text, { keepStop = false } = {}) {
  const spaced = String(text || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ');
  return spaced.split(' ').filter((t) => t && (keepStop || !STOP.has(t)) && t.length > 1 && !/^\d+$/.test(t)).map(stem);
}

/** Tokens plus synonyms (synonyms get a lower weight in BM25). */
export function expandQuery(text) {
  const raw = String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter(Boolean);
  const base = tokenize(text);
  const extra = [];
  for (const w of raw) for (const s of SYNONYMS[w] || SYNONYMS[stem(w)] || []) extra.push(stem(s));
  return { base: [...new Set(base)], extra: [...new Set(extra.filter((e) => !base.includes(e)))] };
}

/** Okapi BM25 index. Documents are arrays of tokens. */
export class BM25 {
  constructor({ k1 = 1.4, b = 0.7 } = {}) {
    this.k1 = k1; this.b = b;
    this.docs = []; // {id, tf: Map, len}
    this.df = new Map();
    this.totalLen = 0;
  }

  add(id, tokens) {
    const tf = new Map();
    for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
    for (const t of tf.keys()) this.df.set(t, (this.df.get(t) || 0) + 1);
    this.docs.push({ id, tf, len: tokens.length });
    this.totalLen += tokens.length;
  }

  idf(t) {
    const n = this.docs.length;
    const df = this.df.get(t) || 0;
    return Math.log(1 + (n - df + 0.5) / (df + 0.5));
  }

  /** @returns {Array<{id:any, score:number, matched:string[]}>} best first */
  search(query, { limit = 10, extraWeight = 0.35 } = {}) {
    const { base, extra } = typeof query === 'string' ? expandQuery(query) : query;
    const avg = this.totalLen / Math.max(1, this.docs.length);
    const terms = [...base.map((t) => [t, 1]), ...extra.map((t) => [t, extraWeight])];
    const out = [];
    for (const d of this.docs) {
      let score = 0;
      const matched = [];
      for (const [t, w] of terms) {
        const f = d.tf.get(t);
        if (!f) continue;
        score += w * this.idf(t) * ((f * (this.k1 + 1)) / (f + this.k1 * (1 - this.b + this.b * (d.len / avg))));
        if (w === 1) matched.push(t);
      }
      if (score > 0) out.push({ id: d.id, score, matched });
    }
    return out.sort((a, b) => b.score - a.score).slice(0, limit);
  }
}

// ---------------------------------------------------------------------------
// Intent detection — weighted patterns (a tiny hand-tuned linear model)
// ---------------------------------------------------------------------------

const INTENTS = [
  ['greet', [[/^(hi|hello|hey|salam|assalam|yo)\b/i, 3], [/^(thanks|thank you|thx)\b/i, 3]]],
  ['help', [[/what can you do|how (do|can) (i|you) use|help me|^help$/i, 3]]],
  ['git_help', [[/^(what|explain)\b.*\b(is|are|does)\b.*\b(git|commit|branch|merge|rebase|pull request|pr|fork|clone|stash|head|origin|remote|push|pull|fetch|checkout|cherry.?pick|squash|conflict|tag|diff|staging|reset|revert)\b/i, 2],
    [/^how (do|can|to|should) (i|we|you)\b.*\b(git|commit|branch|merge|rebase|push|pull|undo|revert|stash|resolve|clone|fork)\b/i, 3], [/\bdifference between\b.*\b(merge|rebase|fetch|pull|reset|revert)\b/i, 3]]],
  ['why', [[/^why\b/i, 3], [/\b(reason|motivation|rationale|purpose of the change)\b/i, 2], [/\bwhy (was|were|did|is|are)\b/i, 2]]],
  ['when_added', [[/\bwhen\b.*\b(add|added|introduce|introduced|create|created|implement|implemented|start|started|first|begin|began)\b/i, 3], [/\b(which|what) commit\b.*\b(add|added|introduc|creat|implement)/i, 3], [/\bfirst (appear|added|introduced|commit that)/i, 2]]],
  ['when_removed', [[/\bwhen\b.*\b(remove|removed|delete|deleted|drop|dropped)\b/i, 3]]],
  ['last_changed', [[/\b(last|latest|recent(ly)?|most recent)\b.*\b(change|changed|modif|updat|touch|edit)/i, 3], [/\bwhen\b.*\b(changed|modified|updated|edited|touched)\b/i, 2]]],
  ['who', [[/^who\b/i, 3], [/\b(author|authors|contributor|contributors|owner|owns|maintain|wrote|written by)\b/i, 2]]],
  ['depends', [[/\bdepend(s|ed|encies|ency|ent)?\b/i, 3], [/\b(import|imports|imported|uses|used by|relies|rely|requires|calls)\b/i, 2], [/\bwhat (breaks|would break|is affected)\b/i, 2]]],
  ['purpose', [[/\b(what (does|is) (the )?(module|folder|directory|package|file)\b)|\b(responsib|purpose|role|what is .* for|what does .* do)\b/i, 2]]],
  ['what_changed', [[/\bwhat (changed|happened|did .* (do|change))|\bchanges? (in|between|across|from)\b|\b(summar|explain|describe|walk me through|tell me about)\b/i, 2], [/\bdiff\b/i, 1]]],
  ['branches', [[/\bbranch(es)?\b/i, 2], [/\b(unmerged|not merged|merged into|is .* merged)\b/i, 2]]],
  ['stats', [[/\bhow many\b/i, 3], [/\b(first|initial|oldest|latest|newest|last) commit\b/i, 3], [/\b(most active|busiest|top contributor|statistics|stats)\b/i, 2]]],
  ['overview', [[/\b(what is (this|the) (repo|repository|project|codebase))|\b(overview|tech stack|stack|languages|structure of (the|this))\b/i, 3], [/\b(summari[sz]e|explain|describe) (the|this) (repo|repository|project|codebase)\b/i, 4]]],
  ['find', [[/\bwhere\b.*\b(is|are|does|do|defined|implemented|handled|located|live)\b/i, 2], [/\b(which|what) files?\b/i, 2], [/\bfind\b/i, 1]]],
];

/** Return intents sorted by score, e.g. [{intent:'when_added', score:3}, …]. */
export function detectIntents(question) {
  const q = String(question || '').trim();
  const scores = [];
  for (const [intent, patterns] of INTENTS) {
    let s = 0;
    for (const [re, w] of patterns) if (re.test(q)) s += w;
    if (s) scores.push({ intent, score: s });
  }
  return scores.sort((a, b) => b.score - a.score);
}

// ---------------------------------------------------------------------------
// Entity extraction
// ---------------------------------------------------------------------------

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * Find things the question names: commit SHAs, files, modules, authors, branches, dates.
 * @param {string} q
 * @param {{commitShas:Iterable<string>, paths:string[], modules:string[], authors:string[], branches:string[]}} known
 */
export function extractEntities(q, known) {
  const text = String(q || '');
  const lower = text.toLowerCase();
  const ent = { shas: [], files: [], modules: [], authors: [], branches: [], dateFrom: null, dateTo: null, quoted: [] };

  for (const m of text.matchAll(/\b[0-9a-f]{7,40}\b/gi)) {
    const s = m[0].toLowerCase();
    for (const sha of known.commitShas) if (sha.startsWith(s)) { ent.shas.push(sha); break; }
  }
  for (const m of text.matchAll(/["“'`]([^"”'`]{2,80})["”'`]/g)) ent.quoted.push(m[1]);

  // Files: full paths first, then unique base names ("Home.jsx", "booksRoute")
  const words = text.match(/[\w./@-]+/g) || [];
  for (const w of words) {
    const clean = w.replace(/[.,;:!?]+$/, '');
    if (clean.length < 3) continue;
    const lw = clean.toLowerCase();
    const exact = known.paths.find((p) => p.toLowerCase() === lw);
    if (exact) { ent.files.push(exact); continue; }
    if (/\.\w{1,5}$/.test(clean) || /[A-Z]/.test(clean.slice(1))) {
      const hits = known.paths.filter((p) => {
        const b = p.slice(p.lastIndexOf('/') + 1).toLowerCase();
        return b === lw || b.replace(/\.[^.]+$/, '') === lw || p.toLowerCase().endsWith(`/${lw}`);
      });
      if (hits.length && hits.length <= 3) ent.files.push(...hits);
    }
  }

  // Modules: match by full id or last segment, as a whole word.
  for (const id of known.modules) {
    if (!id) { if (/\broot\b/.test(lower)) ent.modules.push(id); continue; }
    const last = id.split('/').pop().toLowerCase();
    const re = (s) => new RegExp(`(^|[^\\w/])${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\w])`, 'i');
    if (re(id.toLowerCase()).test(lower) || (last.length > 2 && re(last).test(lower))) ent.modules.push(id);
  }
  // Prefer the most specific module names (e.g. "routes" → backend/routes, not backend)
  ent.modules = [...new Set(ent.modules)];

  for (const a of known.authors) {
    const parts = a.toLowerCase().split(/\s+/).filter((p) => p.length > 2);
    if (lower.includes(a.toLowerCase()) || parts.some((p) => new RegExp(`\\b${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(lower))) ent.authors.push(a);
  }
  for (const b of known.branches) {
    const re = new RegExp(`(^|[\\s'"\`(])${b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[\\s'"\`).,?])`, 'i');
    if (re.test(text) && (/\bbranch/i.test(text) || b.length > 3)) ent.branches.push(b);
  }

  // Dates: "in 2023", "in March 2024", "2024-03-01"
  const iso = text.match(/\b(20\d\d)-(\d\d)(?:-(\d\d))?\b/);
  const monthYear = lower.match(new RegExp(`\\b(${MONTHS.join('|')})[a-z]*\\.?\\s+(20\\d\\d)\\b`));
  const year = lower.match(/\b(?:in|during|since)\s+(20\d\d)\b/);
  if (iso) {
    ent.dateFrom = new Date(Date.UTC(+iso[1], +iso[2] - 1, iso[3] ? +iso[3] : 1));
    ent.dateTo = iso[3] ? new Date(+ent.dateFrom + 86400000) : new Date(Date.UTC(+iso[1], +iso[2], 1));
  } else if (monthYear) {
    const mi = MONTHS.indexOf(monthYear[1]);
    ent.dateFrom = new Date(Date.UTC(+monthYear[2], mi, 1));
    ent.dateTo = new Date(Date.UTC(+monthYear[2], mi + 1, 1));
  } else if (year) {
    ent.dateFrom = new Date(Date.UTC(+year[1], 0, 1));
    ent.dateTo = new Date(Date.UTC(+year[1] + 1, 0, 1));
  }
  for (const k of ['shas', 'files', 'authors', 'branches']) ent[k] = [...new Set(ent[k])];
  return ent;
}

/**
 * The "topic" of a question once question words and known entities are removed,
 * e.g. "When was the retry feature added?" → "retry".
 */
export function topicOf(question, entities = {}) {
  let q = String(question || '');
  for (const f of entities.files || []) q = q.replace(new RegExp(f.split('/').pop().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig'), ' ');
  q = q.replace(/\b[0-9a-f]{7,40}\b/gi, ' ');
  const filler = /\b(when|was|were|is|are|the|a|an|feature|functionality|function|added|add|introduced|introduce|created|create|implemented|implement|first|which|what|commit|commits|who|why|did|does|do|in|this|that|repo|repository|project|code|codebase|changed|change|changes|modified|updated|last|latest|removed|deleted|support|for|of|to|it|its|by|made|make|done|ever|there|any|how|where|file|files|module|please|tell|me|about|show|find|logic|part|parts|section|defined|define|located|implemented|handled|handle|lives?|stored|written|kept|happen|happens|used|they|we|choose|chose|use|using|decide|decided|here|selected|selection|these|those|them|chosen|picked|wrote|written|write|built|authored|purpose|responsibility|responsible|role|contain|contains|and|or|on|with|as|at|from|into|be|been|has|have|had|also|again|back|brought|bring|happened|later|then|still|exist|exists)\b/gi;
  return q.replace(filler, ' ').replace(/[^\w\s./-]/g, ' ').replace(/\s+/g, ' ').trim();
}

// ===== git-knowledge =====
export const GLOSSARY = [
  { term: 'Repository (repo)', aliases: ['repo', 'repository'], short: 'A project folder that Git tracks, including the full history of every change.', analogy: 'Like a notebook that remembers every page you ever wrote, even the ones you tore out.' },
  { term: 'Commit', aliases: ['commit', 'commits'], short: 'A saved snapshot of your project with a message describing what changed. Every commit has a unique ID (the SHA).', analogy: 'A save point in a video game.', command: 'git commit -m "Add login form"' },
  { term: 'SHA / commit hash', aliases: ['sha', 'hash', 'commit id'], short: 'The 40-character ID of a commit, e.g. 3ca2f5b… Usually the first 7 characters are enough.' },
  { term: 'Branch', aliases: ['branch', 'branches'], short: 'A separate line of work. You can experiment on a branch without breaking the main code, then merge it back.', analogy: 'A parallel draft of an essay.', command: 'git switch -c feature/login' },
  { term: 'Main / default branch', aliases: ['main', 'master', 'default branch'], short: 'The branch that holds the official version of the project (often called main or master).' },
  { term: 'Merge', aliases: ['merge', 'merging', 'merge commit'], short: 'Combines the work of one branch into another. A merge commit has two parents: the branch you were on and the branch you merged in.', command: 'git merge feature/login' },
  { term: 'Parent commit', aliases: ['parent', 'parents'], short: 'The commit that came directly before. Normal commits have one parent, merge commits have two or more, the first commit has none.' },
  { term: 'Merge conflict', aliases: ['conflict', 'conflicts', 'merge conflict'], short: 'Happens when two branches changed the same lines. Git marks the spot with <<<<<<< and >>>>>>> and you choose what to keep.' },
  { term: 'Rebase', aliases: ['rebase', 'rebasing'], short: 'Moves your commits so they start from a newer commit, giving a straight history. It rewrites commit IDs — never rebase commits others already pulled.', command: 'git rebase main' },
  { term: 'Pull request (PR)', aliases: ['pull request', 'pr', 'prs', 'merge request'], short: 'A GitHub request to merge your branch, where teammates can review and discuss the changes first.' },
  { term: 'Fork', aliases: ['fork', 'forking'], short: 'Your own copy of someone else’s repository on GitHub, so you can change it and propose changes back.' },
  { term: 'Clone', aliases: ['clone', 'cloning'], short: 'Downloads a repository and its full history to your computer.', command: 'git clone https://github.com/owner/repo.git' },
  { term: 'Remote / origin', aliases: ['remote', 'origin', 'upstream'], short: 'A copy of the repository on a server such as GitHub. "origin" is the default name for the one you cloned from.' },
  { term: 'Push', aliases: ['push', 'pushing'], short: 'Uploads your local commits to the remote (GitHub).', command: 'git push' },
  { term: 'Pull', aliases: ['pull', 'pulling'], short: 'Downloads new commits from the remote and merges them into your branch (fetch + merge).', command: 'git pull' },
  { term: 'Fetch', aliases: ['fetch', 'fetching'], short: 'Downloads new commits from the remote without changing your files — safe to run any time.', command: 'git fetch' },
  { term: 'Staging area (index)', aliases: ['staging', 'stage', 'staged', 'index', 'git add'], short: 'The "ready to commit" list. git add puts changes there; git commit saves exactly what is staged.', command: 'git add file.js' },
  { term: 'Working tree', aliases: ['working tree', 'working directory', 'workspace'], short: 'The actual files you see and edit on disk.' },
  { term: 'HEAD', aliases: ['head'], short: 'A pointer to the commit you currently have checked out — "where you are" in the history.' },
  { term: 'Tag', aliases: ['tag', 'tags', 'release'], short: 'A permanent name for a specific commit, usually a version like v1.0.0.', command: 'git tag v1.0.0' },
  { term: 'Diff', aliases: ['diff', 'diffs'], short: 'The line-by-line difference between two versions. Green (+) lines were added, red (−) lines removed.', command: 'git diff' },
  { term: 'Stash', aliases: ['stash', 'stashing'], short: 'Temporarily shelves uncommitted changes so you can switch branches, then bring them back later.', command: 'git stash  …  git stash pop' },
  { term: 'Revert', aliases: ['revert', 'reverting'], short: 'Creates a new commit that undoes an earlier commit. Safe for shared history.', command: 'git revert <sha>' },
  { term: 'Reset', aliases: ['reset'], short: 'Moves your branch to another commit. --soft keeps changes staged, --hard throws them away (dangerous).', command: 'git reset --soft HEAD~1' },
  { term: 'Cherry-pick', aliases: ['cherry-pick', 'cherry pick', 'cherrypick'], short: 'Copies one specific commit from another branch onto yours.', command: 'git cherry-pick <sha>' },
  { term: 'Squash', aliases: ['squash', 'squashing'], short: 'Combines several commits into one, often when merging a pull request.' },
  { term: '.gitignore', aliases: ['gitignore', '.gitignore', 'ignore'], short: 'A file listing paths Git should never track, like node_modules/ or .env (which holds secrets).' },
  { term: 'Fast-forward', aliases: ['fast-forward', 'fast forward'], short: 'A merge where the branch simply moves ahead because there were no other changes — no merge commit is needed.' },
];

/** Find a glossary entry mentioned in a question. */
export function lookupTerm(question) {
  const q = ` ${String(question || '').toLowerCase().replace(/[?!.,]/g, ' ')} `;
  let best = null;
  for (const g of GLOSSARY) {
    for (const a of g.aliases) {
      if (q.includes(` ${a} `) && (!best || a.length > best.len)) best = { entry: g, len: a.length };
    }
  }
  return best?.entry || null;
}

export const LESSONS = [
  {
    id: 'what-is-git', title: 'What Git and GitHub actually are', level: 'Beginner', minutes: 4,
    intro: 'Git is a program on your computer that records the history of a folder. GitHub is a website that stores Git repositories online so teams can share them.',
    points: ['Git works offline; GitHub is the online home for your repository.', 'Every change you save becomes a commit with an author, a date and a message.', 'History is never lost: you can always look back or undo.'],
    commands: [{ cmd: 'git --version', what: 'Check that Git is installed.' }, { cmd: 'git init', what: 'Start tracking the current folder.' }, { cmd: 'git status', what: 'See what changed since the last commit. Run it often!' }],
    quiz: [{ q: 'Which one needs the internet?', options: ['Git', 'GitHub', 'Both', 'Neither'], answer: 1, why: 'Git runs on your computer; GitHub is a website.' }],
  },
  {
    id: 'first-commit', title: 'Your first commit', level: 'Beginner', minutes: 5,
    intro: 'Saving work in Git takes two steps: stage the changes you want (git add), then record them (git commit).',
    points: ['Staging lets you choose exactly what goes into a commit.', 'Small commits are easier to understand and to undo.', 'Write the message as an instruction: "Add search bar", not "added stuff".'],
    commands: [{ cmd: 'git add index.html', what: 'Stage one file.' }, { cmd: 'git add .', what: 'Stage every change in this folder.' }, { cmd: 'git commit -m "Add home page"', what: 'Save the staged changes with a message.' }, { cmd: 'git log --oneline', what: 'List commits, one per line.' }],
    quiz: [{ q: 'What does `git add` do?', options: ['Uploads to GitHub', 'Stages changes for the next commit', 'Creates a branch', 'Deletes a file'], answer: 1, why: 'It moves changes into the staging area; commit then saves them.' }],
  },
  {
    id: 'messages', title: 'Writing commit messages people understand', level: 'Beginner', minutes: 4,
    intro: 'Your future self and your teammates read commit messages to understand why code looks the way it does. "update files" helps nobody.',
    points: ['Subject line: imperative, ≤ 72 characters, e.g. "Fix crash when cart is empty".', 'Optional prefix: feat:, fix:, docs:, refactor:, test: (Conventional Commits).', 'Explain why in the body when it is not obvious: "because…", "so that…".'],
    commands: [{ cmd: 'git commit -m "fix: show error when login fails" -m "Users saw a blank page because the API error was not handled."', what: 'Subject plus a body explaining why.' }],
    quiz: [{ q: 'Which is the best message?', options: ['changes', 'fixed it', 'Fix crash when book list is empty', 'asdf'], answer: 2, why: 'It says what changed and where, so anyone can understand it.' }],
  },
  {
    id: 'branches', title: 'Branches: work without breaking main', level: 'Beginner', minutes: 5,
    intro: 'A branch is a separate line of commits. Teams build each feature on its own branch and merge it when it is ready.',
    points: ['main holds the working version of the project.', 'Create one branch per feature or fix.', 'Switching branches changes the files in your folder to match that branch.'],
    commands: [{ cmd: 'git switch -c feature/search', what: 'Create a branch and switch to it.' }, { cmd: 'git branch', what: 'List local branches.' }, { cmd: 'git switch main', what: 'Go back to main.' }],
    quiz: [{ q: 'Why use a branch for a new feature?', options: ['It is faster', 'So unfinished work does not break main', 'GitHub requires it', 'To delete history'], answer: 1, why: 'Branches isolate work until it is ready to merge.' }],
  },
  {
    id: 'merging', title: 'Merging and fixing conflicts', level: 'Intermediate', minutes: 6,
    intro: 'Merging brings a branch’s commits into another branch. If both changed the same lines, Git asks you to resolve a conflict.',
    points: ['A merge commit has two parents — that is why the graph shows two lines joining.', 'Conflict markers: <<<<<<< yours, ======= , >>>>>>> theirs. Edit the file to the final version and delete the markers.', 'After fixing: git add the file, then git commit.'],
    commands: [{ cmd: 'git merge feature/search', what: 'Merge that branch into the current one.' }, { cmd: 'git merge --abort', what: 'Give up and go back to before the merge.' }],
    quiz: [{ q: 'How many parents does a merge commit have?', options: ['0', '1', '2 or more', 'It depends on the size'], answer: 2, why: 'It joins two (or more) lines of history.' }],
  },
  {
    id: 'remotes', title: 'GitHub: clone, push, pull', level: 'Beginner', minutes: 5,
    intro: 'Your laptop and GitHub each have a copy of the repository. Push sends your commits up; pull brings teammates’ commits down.',
    points: ['Pull before you start working to avoid conflicts.', 'Push often so your work is backed up.', 'A rejected push usually means someone pushed first — pull, then push again.'],
    commands: [{ cmd: 'git clone <url>', what: 'Download a repository.' }, { cmd: 'git pull', what: 'Get the latest commits.' }, { cmd: 'git push -u origin main', what: 'First push of a branch (afterwards just git push).' }],
    quiz: [{ q: 'Your push is rejected. What do you try first?', options: ['git push --force', 'git pull, then push', 'Delete the repo', 'git reset --hard'], answer: 1, why: 'Someone pushed first; pull their commits, then push. Force-push can destroy their work.' }],
  },
  {
    id: 'secrets', title: '.gitignore and keeping secrets safe', level: 'Beginner', minutes: 4,
    intro: 'Anything you commit can be seen by everyone who can see the repository — forever, even after you delete it in a later commit.',
    points: ['Put API keys in a .env file and add .env to .gitignore.', 'Never commit node_modules/, build output or passwords.', 'If you leaked a key, revoke it immediately — deleting the file is not enough.'],
    commands: [{ cmd: 'echo ".env" >> .gitignore', what: 'Ignore your secrets file.' }, { cmd: 'git rm --cached .env', what: 'Stop tracking a file you committed by mistake (keeps it on disk).' }],
    quiz: [{ q: 'You pushed an API key. What must you do?', options: ['Delete the file in a new commit', 'Revoke/rotate the key', 'Rename the repo', 'Nothing'], answer: 1, why: 'The old commit still contains it; only revoking the key makes it harmless.' }],
  },
  {
    id: 'undo', title: 'Undoing things safely', level: 'Intermediate', minutes: 6,
    intro: 'Almost every mistake in Git can be undone. The safe tools create new commits; the dangerous ones rewrite history.',
    points: ['git restore throws away uncommitted edits in a file.', 'git revert undoes a pushed commit safely by adding a new commit.', 'git reset --hard deletes work — avoid it unless you are sure.'],
    commands: [{ cmd: 'git restore file.js', what: 'Discard your uncommitted changes to file.js.' }, { cmd: 'git commit --amend', what: 'Fix the message of the last (unpushed) commit.' }, { cmd: 'git revert <sha>', what: 'Undo a commit that is already pushed.' }],
    quiz: [{ q: 'Which is safe for a commit already pushed and shared?', options: ['git reset --hard', 'git revert', 'git push --force', 'git rebase -i'], answer: 1, why: 'Revert adds a new commit instead of rewriting shared history.' }],
  },
  {
    id: 'read-history', title: 'Reading someone else’s repository', level: 'Intermediate', minutes: 5,
    intro: 'When you join a project, the history tells you how it was built. Start broad, then zoom in.',
    points: ['Read the README, then find where the program starts.', 'Look at merges: each one usually is a finished feature.', 'Use blame/log on a file to see who changed it and why.'],
    commands: [{ cmd: 'git log --oneline --graph --all', what: 'Draw the branch graph in the terminal.' }, { cmd: 'git log --follow -- path/to/file', what: 'History of one file, even across renames.' }, { cmd: 'git blame path/to/file', what: 'Who last changed each line.' }],
    quiz: [{ q: 'Which command shows the history of a single file?', options: ['git status', 'git log -- file', 'git add file', 'git push file'], answer: 1, why: 'git log with a path lists only commits that touched it.' }],
  },
];

export const FIXES = [
  { problem: 'I made changes but want to throw them away', steps: [{ cmd: 'git restore <file>', what: 'Discard changes in one file' }, { cmd: 'git restore .', what: 'Discard all uncommitted changes (careful!)' }] },
  { problem: 'I typed the wrong commit message (not pushed yet)', steps: [{ cmd: 'git commit --amend -m "Better message"', what: 'Replace the last commit’s message' }] },
  { problem: 'I forgot to add a file to my last commit (not pushed yet)', steps: [{ cmd: 'git add forgotten.js', what: 'Stage the file' }, { cmd: 'git commit --amend --no-edit', what: 'Add it to the last commit' }] },
  { problem: 'I want to undo my last commit but keep the changes', steps: [{ cmd: 'git reset --soft HEAD~1', what: 'Un-commit; your changes stay staged' }], warning: 'Only for commits you have not pushed.' },
  { problem: 'I need to undo a commit that is already on GitHub', steps: [{ cmd: 'git revert <sha>', what: 'Create a new commit that reverses it' }, { cmd: 'git push', what: 'Share the fix' }] },
  { problem: 'I committed on main instead of a new branch', steps: [{ cmd: 'git switch -c my-feature', what: 'Create a branch that keeps your commit' }, { cmd: 'git switch main', what: 'Go back to main' }, { cmd: 'git reset --hard origin/main', what: 'Put main back to match GitHub' }], warning: 'Run the first command first, or you will lose the commit.' },
  { problem: 'git push was rejected', steps: [{ cmd: 'git pull --rebase', what: 'Get teammates’ commits and put yours on top' }, { cmd: 'git push', what: 'Try again' }] },
  { problem: 'I have a merge conflict', steps: [{ cmd: 'git status', what: 'See which files conflict' }, { cmd: '(edit the files, remove <<<<<<< ======= >>>>>>>)', what: 'Choose the final version' }, { cmd: 'git add <file> && git commit', what: 'Finish the merge' }, { cmd: 'git merge --abort', what: 'Or cancel the merge entirely' }] },
  { problem: 'I committed a password or API key', steps: [{ cmd: '(revoke the key on the provider’s website)', what: 'Do this first — the key is already exposed' }, { cmd: 'git rm --cached .env', what: 'Stop tracking the file' }, { cmd: 'echo ".env" >> .gitignore', what: 'Prevent it happening again' }], warning: 'Deleting the file does not remove it from old commits.' },
];

export const CHEATSHEET = [
  { group: 'Start', items: [['git init', 'Start a repository here'], ['git clone <url>', 'Download a repository'], ['git status', 'What changed?']] },
  { group: 'Save work', items: [['git add <file>', 'Stage a file'], ['git add .', 'Stage everything'], ['git commit -m "msg"', 'Save a snapshot'], ['git commit --amend', 'Edit the last commit']] },
  { group: 'Branches', items: [['git branch', 'List branches'], ['git switch -c <name>', 'New branch'], ['git switch <name>', 'Change branch'], ['git merge <name>', 'Merge into current'], ['git branch -d <name>', 'Delete a merged branch']] },
  { group: 'Share', items: [['git push', 'Upload commits'], ['git pull', 'Download + merge'], ['git fetch', 'Download only'], ['git remote -v', 'Show remotes']] },
  { group: 'Inspect', items: [['git log --oneline --graph --all', 'History as a graph'], ['git show <sha>', 'One commit in detail'], ['git diff', 'Unstaged changes'], ['git blame <file>', 'Who changed each line']] },
  { group: 'Undo', items: [['git restore <file>', 'Discard edits'], ['git revert <sha>', 'Undo a pushed commit'], ['git reset --soft HEAD~1', 'Un-commit, keep changes'], ['git stash', 'Shelve changes']] },
];

// ---------------------------------------------------------------------------
// Command explainer
// ---------------------------------------------------------------------------

const SUBCOMMANDS = {
  init: 'Creates a new, empty Git repository in the current folder.', clone: 'Downloads a repository and its full history.', status: 'Shows which files changed, which are staged, and which branch you are on.',
  add: 'Stages changes so they are included in the next commit.', commit: 'Saves the staged changes as a new snapshot with a message.', push: 'Uploads your local commits to the remote repository.',
  pull: 'Downloads commits from the remote and merges them into your current branch.', fetch: 'Downloads commits from the remote without changing your files.', branch: 'Lists, creates or deletes branches.',
  switch: 'Moves you to another branch.', checkout: 'Switches branches or restores files (older, multi-purpose command).', merge: 'Joins another branch’s history into the current branch.',
  rebase: 'Replays your commits on top of another commit, rewriting their IDs.', log: 'Shows the commit history.', diff: 'Shows line-by-line differences.', show: 'Shows one commit (message + changes).',
  reset: 'Moves the current branch to another commit.', revert: 'Creates a new commit that undoes an earlier one.', restore: 'Restores files to a previous state.', stash: 'Temporarily shelves uncommitted changes.',
  tag: 'Creates or lists tags (named versions).', remote: 'Manages connections to remote repositories.', 'cherry-pick': 'Copies a commit from another branch onto this one.', blame: 'Shows who last changed each line of a file.',
  rm: 'Removes files from Git (and from disk unless --cached).', mv: 'Moves or renames a tracked file.', clean: 'Deletes untracked files.', config: 'Reads or sets Git settings.', reflog: 'Lists where HEAD has been — your safety net for recovering “lost” commits.',
};
const FLAGS = {
  '-m': 'use the following text as the commit message', '-a': 'automatically stage modified tracked files', '--amend': 'replace the last commit instead of adding a new one',
  '-u': 'remember this remote branch as the default upstream', '--set-upstream': 'remember this remote branch as the default upstream', '-b': 'create a new branch first', '-c': 'create a new branch first',
  '-d': 'delete (only if merged)', '-D': 'force delete, even if not merged', '--force': 'overwrite the remote history (dangerous for shared branches)', '-f': 'force the operation',
  '--force-with-lease': 'force-push, but only if nobody else pushed meanwhile (safer than --force)', '--hard': 'discard all uncommitted changes (cannot be undone)', '--soft': 'keep your changes staged',
  '--mixed': 'keep your changes, but unstaged', '--oneline': 'one line per commit', '--graph': 'draw the branch graph', '--all': 'include all branches', '--rebase': 'rebase instead of merging',
  '--no-ff': 'always create a merge commit', '--abort': 'cancel and go back to how things were', '--continue': 'continue after resolving conflicts', '-i': 'interactive mode', '--cached': 'only affect the staging area, not your files',
  '-p': 'show the patch / interactive by hunk', '--staged': 'compare/restore the staging area', '-v': 'verbose output', '--global': 'apply to every repository for this user', '--follow': 'keep following a file across renames',
  '--no-edit': 'keep the existing message', '-x': 'also remove ignored files', '-n': 'dry run — show what would happen',
};

/** Explain a git command token by token, with warnings for destructive ones. */
export function explainCommand(input) {
  const tokens = String(input || '').trim().match(/"[^"]*"|'[^']*'|\S+/g) || [];
  if (!tokens.length) return { ok: false, message: 'Type a git command, e.g. git commit -m "Add login"' };
  if (tokens[0] !== 'git') tokens.unshift('git');
  const sub = tokens[1];
  if (!sub) return { ok: false, message: 'Add a sub-command after git, e.g. git status' };
  const parts = [{ token: 'git', meaning: 'Run the Git program.' }];
  parts.push({ token: sub, meaning: SUBCOMMANDS[sub] || 'A Git sub-command that is not in our beginner list — check `git help ' + sub + '`.' });
  for (const t of tokens.slice(2)) {
    let meaning;
    if (FLAGS[t]) meaning = FLAGS[t];
    else if (/^-[a-zA-Z]{2,}$/.test(t)) meaning = `combined short options: ${t.slice(1).split('').map((ch) => FLAGS[`-${ch}`] || `-${ch}`).join('; ')}`;
    else if (/^["']/.test(t)) meaning = 'text (a message or pattern)';
    else if (/^HEAD(~\d+|\^+)?$/.test(t)) meaning = t === 'HEAD' ? 'the commit you are on' : `${t.match(/\d+/)?.[0] || t.split('^').length - 1} commit(s) before the current one`;
    else if (/^[0-9a-f]{7,40}$/.test(t)) meaning = 'a commit ID (SHA)';
    else if (t === 'origin') meaning = 'the default remote (usually GitHub)';
    else if (t === '.') meaning = 'everything in the current folder';
    else if (/^https?:\/\/|^git@/.test(t)) meaning = 'the repository address';
    else meaning = sub === 'push' || sub === 'pull' || sub === 'merge' || sub === 'switch' || sub === 'checkout' || sub === 'rebase' ? 'a branch or remote name' : 'a file, branch or argument';
    parts.push({ token: t, meaning });
  }
  const s = tokens.join(' ');
  let warning = null;
  if (/reset\b.*--hard/.test(s)) warning = 'Danger: --hard permanently deletes uncommitted work.';
  else if (/push\b.*(--force\b|-f\b)/.test(s)) warning = 'Danger: force-push can erase teammates’ commits on the remote. Prefer --force-with-lease.';
  else if (/clean\b.*-[a-z]*f/.test(s)) warning = 'Danger: deletes untracked files for good.';
  else if (/branch\b.*-D\b/.test(s)) warning = 'Careful: -D deletes the branch even if its work was never merged.';
  else if (/rebase\b/.test(s)) warning = 'Careful: rebase rewrites commit IDs. Don’t rebase commits others already pulled.';
  else if (/checkout\b\s+\.|restore\b\s+\./.test(s)) warning = 'Careful: this discards all uncommitted changes in the folder.';
  return { ok: true, parts, warning, summary: SUBCOMMANDS[sub] || null };
}

// ---------------------------------------------------------------------------
// Commit message coach (also used to grade repositories in the Classroom)
// ---------------------------------------------------------------------------

const VAGUE = /^(update|updates|updated|fix|fixes|fixed|change|changes|changed|stuff|misc|wip|work|test|testing|commit|done|final|asdf|temp|tmp|minor|edit|edits|more|code|new|files?|add|added|upload|uploaded|\.|[a-z]{1,3})\.?$/i;

/** Score a commit message 0–100 with concrete tips. */
export function scoreCommitMessage(message) {
  const msg = String(message || '').replace(/\r/g, '');
  const [subject = '', ...rest] = msg.split('\n');
  const body = rest.join('\n').trim();
  const s = subject.trim();
  const checks = [];
  let score = 100;
  const add = (ok, text, penalty) => { checks.push({ ok, text }); if (!ok) score -= penalty; };
  if (!s) return { score: 0, grade: 'F', checks: [{ ok: false, text: 'The message is empty.' }], tip: 'Describe what the commit does, e.g. "Add search to the book list".' };
  if (/^Merge (pull request|branch)/.test(s)) return { score: 80, grade: 'B', checks: [{ ok: true, text: 'Automatic merge message — fine.' }], tip: null, merge: true };
  const words = s.replace(/^\w+(\([^)]*\))?!?:\s*/, '').split(/\s+/).filter(Boolean);
  add(!VAGUE.test(s.replace(/^\w+(\([^)]*\))?:\s*/, '')) && words.length >= 2, 'Says something specific (not just "update" or "fix")', 40);
  add(words.length >= 3, 'Has enough detail (3+ words)', 15);
  add(s.length <= 72, 'Subject is 72 characters or less', 10);
  add(!/\.$/.test(s), 'Subject does not end with a period', 5);
  const first = words[0] || '';
  add(!/^(added|adding|adds|fixed|fixing|fixes|updated|updating|changed|removed|created|made)$/i.test(first), 'Uses the imperative mood ("Add", not "Added")', 10);
  add(!/^[a-z]/.test(words[0] || 'A') || /^\w+(\([^)]*\))?:/.test(s), 'Starts with a capital letter (or a type prefix like "fix:")', 5);
  if (body) add(/^\s*$/.test(rest[0] || ''), 'Blank line between subject and body', 5);
  score = Math.max(0, Math.min(100, score));
  const grade = score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 60 ? 'C' : score >= 40 ? 'D' : 'F';
  let tip = null;
  const failed = checks.filter((c) => !c.ok);
  if (failed.length) {
    tip = failed[0].text.startsWith('Says something specific')
      ? 'Name the thing you changed and how: e.g. "Fix crash when the book list is empty" or "feat: add delete button to book cards".'
      : `Improve: ${failed.map((c) => c.text.charAt(0).toLowerCase() + c.text.slice(1)).join('; ')}.`;
  }
  return { score, grade, checks, tip };
}

// ===== insights =====
const nonMerge = (commits) => commits.filter((c) => c.parents.length < 2);

/** Files changed most often (merges skipped so work is not double counted). */
export function hotspots(commits, commitFiles, { limit = 12 } = {}) {
  const stats = new Map();
  for (const c of nonMerge(commits)) {
    for (const f of commitFiles[c.sha] || []) {
      if (isLockfile(f.path)) continue;
      if (!stats.has(f.path)) stats.set(f.path, { path: f.path, commits: 0, additions: 0, deletions: 0, authors: new Set(), last: null, shas: [] });
      const s = stats.get(f.path);
      s.commits++;
      s.additions += f.additions;
      s.deletions += f.deletions;
      s.authors.add(c.author.name);
      if (s.shas.length < 20) s.shas.push(c.sha);
      if (!s.last || Date.parse(c.authorDate) > Date.parse(s.last.authorDate)) s.last = c;
    }
  }
  return [...stats.values()]
    .filter((s) => s.commits > 1)
    .sort((a, b) => b.commits - a.commits || (b.additions + b.deletions) - (a.additions + a.deletions))
    .slice(0, limit)
    .map((s) => ({ ...s, authors: [...s.authors] }));
}

/**
 * Pairs of files that are committed together. confidence = together / min(changes of each).
 * Very large commits (bulk renames, initial imports) are ignored because they say little.
 */
export function coChange(commits, commitFiles, { minTogether = 2, maxFilesPerCommit = 25, limit = 12 } = {}) {
  const counts = new Map();
  const pairs = new Map();
  for (const c of nonMerge(commits)) {
    const files = (commitFiles[c.sha] || []).map((f) => f.path).filter((p) => !isLockfile(p));
    if (files.length < 2 || files.length > maxFilesPerCommit) {
      files.forEach((p) => counts.set(p, (counts.get(p) || 0) + 1));
      continue;
    }
    files.forEach((p) => counts.set(p, (counts.get(p) || 0) + 1));
    files.sort();
    for (let i = 0; i < files.length; i++) {
      for (let j = i + 1; j < files.length; j++) {
        const k = `${files[i]}\0${files[j]}`;
        if (!pairs.has(k)) pairs.set(k, { a: files[i], b: files[j], together: 0, shas: [] });
        const p = pairs.get(k);
        p.together++;
        if (p.shas.length < 8) p.shas.push(c.sha);
      }
    }
  }
  return [...pairs.values()]
    .filter((p) => p.together >= minTogether)
    .map((p) => ({ ...p, confidence: p.together / Math.min(counts.get(p.a), counts.get(p.b)) }))
    .sort((x, y) => y.together - x.together || y.confidence - x.confidence)
    .slice(0, limit);
}

/** Per-person activity. Authors are merged by name (case-insensitive). */
export function contributors(commits, commitFiles, moduleOf) {
  const people = new Map();
  for (const c of commits) {
    const key = c.author.name.trim().toLowerCase();
    if (!people.has(key)) people.set(key, { name: c.author.name, emails: new Set(), commits: 0, merges: 0, additions: 0, deletions: 0, first: c, last: c, days: new Set(), modules: new Map() });
    const p = people.get(key);
    p.emails.add(c.author.email);
    if (c.parents.length > 1) p.merges++; else p.commits++;
    if (Date.parse(c.authorDate) < Date.parse(p.first.authorDate)) p.first = c;
    if (Date.parse(c.authorDate) > Date.parse(p.last.authorDate)) p.last = c;
    p.days.add(String(c.authorDate).slice(0, 10));
    if (c.parents.length > 1) continue;
    for (const f of commitFiles[c.sha] || []) {
      if (isLockfile(f.path)) continue;
      p.additions += f.additions;
      p.deletions += f.deletions;
      const m = moduleOf ? moduleOf(f.path) : f.path.split('/')[0];
      p.modules.set(m, (p.modules.get(m) || 0) + f.additions + f.deletions);
    }
  }
  return [...people.values()].map((p) => ({
    ...p,
    emails: [...p.emails],
    activeDays: p.days.size,
    modules: [...p.modules.entries()].sort((a, b) => b[1] - a[1]).map(([id, lines]) => ({ id, lines })),
  })).sort((a, b) => (b.commits + b.merges) - (a.commits + a.merges));
}

/**
 * Who changed each module the most. busFactor = how many people together
 * wrote at least 75% of the module's changed lines.
 */
export function ownership(commits, commitFiles, moduleOf) {
  const mods = new Map();
  for (const c of nonMerge(commits)) {
    for (const f of commitFiles[c.sha] || []) {
      if (isLockfile(f.path)) continue;
      const m = moduleOf(f.path);
      if (!mods.has(m)) mods.set(m, { id: m, lines: 0, commits: new Set(), authors: new Map(), lastSha: null, lastDate: 0 });
      const mod = mods.get(m);
      const lines = f.additions + f.deletions || 1;
      mod.lines += lines;
      mod.commits.add(c.sha);
      const key = c.author.name.trim().toLowerCase(); // "Josh" and "josh" are one person
      const prev = mod.authors.get(key) || { name: c.author.name, lines: 0 };
      prev.lines += lines;
      mod.authors.set(key, prev);
      const t = Date.parse(c.authorDate);
      if (t > mod.lastDate) { mod.lastDate = t; mod.lastSha = c.sha; }
    }
  }
  return [...mods.values()].map((m) => {
    const authors = [...m.authors.values()].sort((a, b) => b.lines - a.lines).map(({ name, lines }) => ({ name, lines, share: lines / m.lines }));
    let acc = 0;
    let busFactor = 0;
    for (const a of authors) { acc += a.share; busFactor++; if (acc >= 0.75) break; }
    return { id: m.id, lines: m.lines, commits: m.commits.size, authors, busFactor, lastSha: m.lastSha };
  }).sort((a, b) => b.lines - a.lines);
}

/** Commits per ISO week, for the activity chart. */
export function activityByWeek(commits) {
  const weeks = new Map();
  for (const c of commits) {
    const d = new Date(c.authorDate);
    if (Number.isNaN(+d)) continue;
    const day = (d.getUTCDay() + 6) % 7; // Monday = 0
    const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day));
    const k = monday.toISOString().slice(0, 10);
    weeks.set(k, (weeks.get(k) || 0) + 1);
  }
  return [...weeks.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([week, count]) => ({ week, count }));
}

/** Detect entry points from file contents (main functions, servers, app roots). */
export function findEntryPoints(deps, contents) {
  const out = [];
  for (const f of deps.files) {
    const text = contents[f.path];
    if (!text) continue;
    let why = null;
    if (/public\s+static\s+void\s+main\s*\(/.test(text)) why = 'has a Java `main` method — the program starts here';
    else if (/@SpringBootApplication/.test(text)) why = 'is the Spring Boot application class';
    else if (/if\s+__name__\s*==\s*['"]__main__['"]/.test(text)) why = 'runs when the Python script is started directly';
    else if (/\.listen\(\s*[\w.]+/.test(text) && /express|http|fastify|koa|hono/.test(text)) why = 'starts the web server (`.listen(...)`)';
    else if (/(Flask|FastAPI)\(\s*__name__|=\s*FastAPI\(/.test(text)) why = 'creates the web application object';
    else if (/createRoot\(|ReactDOM\.render\(/.test(text)) why = 'mounts the React app into the page';
    else if (/^(src\/)?(main|index|app|server)\.[jt]sx?$/.test(f.path.split('/').slice(-2).join('/')) && f.importedBy.length === 0 && f.imports.length) why = 'is a top-level file that nothing else imports';
    if (why) out.push({ path: f.path, why });
  }
  return out.slice(0, 6);
}

/**
 * Reading plan for a newcomer. Every step points at real files or commits.
 * @returns {Array<{title:string, text:string, files?:string[], commits?:string[]}>}
 */
export function learningPath({ tree, deps, contents, commits, order, bySha, commitFiles }) {
  const steps = [];
  const paths = tree.map((t) => t.path);
  const readme = paths.find((p) => /^readme(\.md|\.rst|\.txt)?$/i.test(p)) || paths.find((p) => /(^|\/)readme\.md$/i.test(p));
  if (readme) steps.push({ title: 'Read the README', text: 'Start with what the authors wrote about the project: its purpose and how to run it.', files: [readme] });

  const setup = paths.filter((p) => /(^|\/)(package\.json|requirements\.txt|pyproject\.toml|pom\.xml|build\.gradle(\.kts)?|go\.mod|Cargo\.toml|Dockerfile|docker-compose\.ya?ml|\.env\.example)$/.test(p) && p.split('/').length <= 3);
  if (setup.length) {
    let scripts = '';
    const pkg = setup.find((p) => p.endsWith('package.json'));
    if (pkg && contents[pkg]) {
      try {
        const s = JSON.parse(contents[pkg]).scripts || {};
        const keys = Object.keys(s).slice(0, 4);
        if (keys.length) scripts = ` Its scripts include ${keys.map((k) => `\`npm run ${k}\``).join(', ')}.`;
      } catch { /* invalid json */ }
    }
    steps.push({ title: 'See how it is installed and run', text: `These files list the dependencies and commands.${scripts}`, files: setup.slice(0, 5) });
  }

  if (deps) {
    const entries = findEntryPoints(deps, contents);
    if (entries.length) steps.push({ title: 'Find where the program starts', text: entries.map((e) => `\`${e.path}\` ${e.why}.`).join(' '), files: entries.map((e) => e.path) });

    // Modules in dependency order: things others rely on come first.
    const mods = deps.modules.filter((m) => m.codeFiles > 0);
    const core = [...mods].sort((a, b) => b.usedBy.reduce((s, u) => s + u.weight, 0) - a.usedBy.reduce((s, u) => s + u.weight, 0)).filter((m) => m.usedBy.length);
    if (core.length) {
      const top = core.slice(0, 3);
      steps.push({
        title: 'Learn the core modules first',
        text: `Other parts of the code depend on these, so understanding them makes the rest easier: ${top.map((m) => `\`${m.label}\` (used by ${m.usedBy.length} module${m.usedBy.length > 1 ? 's' : ''})`).join(', ')}.`,
        modules: top.map((m) => m.id),
        files: top.flatMap((m) => {
          const imported = deps.files.filter((f) => f.module === m.id).sort((a, b) => b.importedBy.length - a.importedBy.length);
          return imported.slice(0, 2).map((f) => f.path);
        }),
      });
    }
    const leaves = mods.filter((m) => !m.usedBy.length && m.dependsOn.length).slice(0, 4);
    if (leaves.length) steps.push({ title: 'Then the features built on top', text: `These modules use the core but nothing depends on them — they are the features users see: ${leaves.map((m) => `\`${m.label}\``).join(', ')}.`, modules: leaves.map((m) => m.id) });
  }

  if (commitFiles) {
    const hot = hotspots(commits, commitFiles, { limit: 4 });
    if (hot.length) steps.push({ title: 'Know where change happens', text: `These files change most often, so new work will probably touch them: ${hot.map((h) => `\`${h.path}\` (${h.commits} commits)`).join(', ')}.`, files: hot.map((h) => h.path) });
  }

  // History tour: the first commit, then the merges that brought in the most work (shown oldest first).
  const when = (c) => Date.parse(c.authorDate) || 0;
  const first = order.filter((c) => !c.parents.length).sort((a, b) => when(a) - when(b))[0] || order[order.length - 1];
  const merges = order.filter((c) => c.parents.length > 1)
    .map((c) => ({ commit: c, info: describeMerge(bySha, order, c) }))
    .sort((a, b) => (b.info?.brought.length || 0) - (a.info?.brought.length || 0))
    .slice(0, 4)
    .sort((a, b) => when(a.commit) - when(b.commit));
  if (first) {
    const tour = merges.map(({ commit: m, info }) => `${info?.from ? `\`${info.from}\`` : 'a branch'}${info?.pr ? ` (PR #${info.pr})` : ''}, ${plural(info?.brought.length || 0, 'commit')}: [[c:${m.sha}]]`);
    steps.push({
      title: 'Take a short tour of the history',
      text: `It began with [[c:${first.sha}]] “${cleanSubject(first.message, first.parents.length)}”.${tour.length ? ` The biggest merges, oldest first: ${tour.join('; ')}.` : ''} Open them in the History tab to see how the project grew.`,
      commits: [first.sha, ...merges.map((m) => m.commit.sha)],
    });
  }
  return steps;
}

/** Share of commit types (feature / fix / docs …). */
export function typeMix(commits) {
  const mix = new Map();
  for (const c of commits) {
    const t = classifyMessage(c.message, c.parents.length).type;
    mix.set(t, (mix.get(t) || 0) + 1);
  }
  return [...mix.entries()].sort((a, b) => b[1] - a[1]).map(([type, count]) => ({ type, count }));
}

// ===== grading =====
export const DEFAULT_RUBRIC = { minCommits: 10, minDays: 3, teamSize: 1, minMessageScore: 60, deadline: null, require: { readme: true, gitignore: true, tests: false, license: false } };

/**
 * @param {{commits:Array, tree:Array, commitFiles?:object, branches:Array}} snap
 * @param {typeof DEFAULT_RUBRIC} rubric
 */
export function gradeRepository(snap, rubric = DEFAULT_RUBRIC) {
  const own = snap.commits.filter((c) => c.parents.length < 2);
  const merges = snap.commits.length - own.length;
  const paths = snap.tree.map((t) => t.path);
  const days = new Set(own.map((c) => String(c.authorDate).slice(0, 10)));

  // Contribution per person (commits, and lines when file stats are available)
  const people = new Map();
  for (const c of own) {
    const key = c.author.name.trim().toLowerCase();
    if (!people.has(key)) people.set(key, { name: c.author.name, commits: 0, lines: 0 });
    const p = people.get(key);
    p.commits++;
    for (const f of snap.commitFiles?.[c.sha] || []) if (!isLockfile(f.path)) p.lines += f.additions + f.deletions;
  }
  const contributors = [...people.values()].sort((a, b) => b.commits - a.commits);
  const totalLines = contributors.reduce((s, p) => s + p.lines, 0);
  contributors.forEach((p) => { p.commitShare = p.commits / Math.max(1, own.length); p.lineShare = totalLines ? p.lines / totalLines : null; });

  // Timing: how much work landed in the final 24 hours, and after the deadline
  const times = own.map((c) => Date.parse(c.authorDate)).filter(Boolean).sort((a, b) => a - b);
  const end = rubric.deadline ? Date.parse(rubric.deadline) : times.at(-1);
  const lastDay = times.filter((t) => t > end - 86_400_000 && t <= end).length;
  const late = rubric.deadline ? times.filter((t) => t > end).length : 0;
  const crunch = own.length ? lastDay / own.length : 0;

  // Commit messages
  const scored = own.map((c) => ({ sha: c.sha, message: c.message.split('\n')[0], ...scoreCommitMessage(c.message) }));
  const avgMessage = scored.length ? Math.round(scored.reduce((s, m) => s + m.score, 0) / scored.length) : 0;
  const worst = [...scored].sort((a, b) => a.score - b.score).slice(0, 3);

  const has = {
    readme: paths.some((p) => /^readme(\.\w+)?$/i.test(p)),
    gitignore: paths.some((p) => /(^|\/)\.gitignore$/.test(p)),
    tests: paths.some((p) => /(^|\/)(tests?|__tests__|spec)\//i.test(p) || /\.(test|spec)\.\w+$/.test(p) || /(^|\/)test_\w+\.py$/.test(p) || /Test\.java$/.test(p)),
    license: paths.some((p) => /^licen[cs]e(\.\w+)?$/i.test(p)),
  };

  // Checklist → score
  const checks = [];
  const add = (ok, weight, text) => checks.push({ ok, weight, text });
  add(own.length >= rubric.minCommits, 20, `At least ${rubric.minCommits} commits (has ${own.length})`);
  add(days.size >= rubric.minDays, 15, `Work spread over ${rubric.minDays}+ days (has ${days.size})`);
  if (rubric.teamSize > 1) {
    const active = contributors.filter((p) => p.commitShare >= 0.1).length;
    add(active >= rubric.teamSize, 20, `All ${rubric.teamSize} members contributed at least 10% of commits (${active} did)`);
  }
  add(crunch <= 0.5, 10, `Less than half the work in the final 24 hours (${Math.round(crunch * 100)}%)`);
  if (rubric.deadline) add(late === 0, 10, `No commits after the deadline (${late})`);
  add(avgMessage >= rubric.minMessageScore, 15, `Clear commit messages: average ${avgMessage}/100 (needs ${rubric.minMessageScore})`);
  for (const [k, label] of [['readme', 'README'], ['gitignore', '.gitignore'], ['tests', 'tests'], ['license', 'LICENSE']]) {
    if (rubric.require[k]) add(has[k], 5, `Has ${label}`);
  }
  const max = checks.reduce((s, c) => s + c.weight, 0);
  const score = Math.round((checks.filter((c) => c.ok).reduce((s, c) => s + c.weight, 0) / Math.max(1, max)) * 100);
  const grade = score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 55 ? 'C' : score >= 40 ? 'D' : 'F';

  const flags = [];
  if (crunch > 0.5) flags.push('Last-minute work');
  if (late) flags.push(`${late} late commit${late > 1 ? 's' : ''}`);
  if (rubric.teamSize > 1 && contributors[0]?.commitShare > 0.75) flags.push(`${contributors[0].name} made ${Math.round(contributors[0].commitShare * 100)}% of commits`);
  if (own.length && own.length <= 2) flags.push('Uploaded in one or two commits');
  if (worst[0] && worst[0].score < 40) flags.push('Vague commit messages');

  return { score, grade, checks, flags, commits: own.length, merges, branches: snap.branches.length, activeDays: days.size, contributors, crunch, late, avgMessage, worst, has };
}

// ===== chat-engine =====
const c = (sha) => `[[c:${sha}]]`;
const f = (path) => `[[f:${path}]]`;
const m = (id) => `[[m:${id}]]`;
const date = (iso) => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
const subj = (commit) => cleanSubject(commit.message, commit.parents.length);
const line = (commit) => `${c(commit.sha)} “${subj(commit)}” — ${commit.author.name}, ${date(commit.authorDate)}`;

/**
 * @param {object} kb  knowledge base built by the explore page:
 *   { snap, order, bySha, membership, origin, commitFiles, deps, ensureDeps(), ensureIndex(), getDetail(sha), compare(a,b), contents }
 */
export function createChatEngine(kb) {
  let commitIndex = null;
  let commitIndexSize = -1;
  let fileIndex = null;
  let fileIndexKey = '';

  const known = () => ({
    commitShas: kb.order.map((x) => x.sha),
    paths: kb.snap.tree.map((t) => t.path),
    modules: kb.deps ? kb.deps.modules.map((x) => x.id) : [...new Set(kb.snap.tree.map((t) => (t.path.includes('/') ? t.path.split('/')[0] : '')))],
    authors: [...new Set(kb.order.map((x) => x.author.name))],
    branches: kb.snap.branches.map((b) => b.name),
  });

  /** BM25 over commit messages (double weight) + changed file paths. */
  function commitSearch(query, limit = 12) {
    const size = Object.keys(kb.commitFiles || {}).length;
    if (!commitIndex || size !== commitIndexSize) {
      commitIndex = new BM25();
      for (const cm of kb.order) {
        const msg = tokenize(cm.message);
        const files = (kb.commitFiles?.[cm.sha] || []).filter((x) => !isLockfile(x.path)).flatMap((x) => tokenize(x.path));
        commitIndex.add(cm.sha, [...msg, ...msg, ...files]);
      }
      commitIndexSize = size;
    }
    return commitIndex.search(query, { limit });
  }

  /** BM25 over file paths and (when loaded) the first part of each file's code. */
  function fileSearch(query, limit = 8) {
    const key = `${kb.snap.tree.length}:${Object.keys(kb.contents || {}).length}`;
    if (!fileIndex || key !== fileIndexKey) {
      fileIndex = new BM25();
      for (const t of kb.snap.tree) {
        const pathTokens = tokenize(t.path);
        const body = kb.contents?.[t.path] ? tokenize(kb.contents[t.path].slice(0, 20000)) : [];
        fileIndex.add(t.path, [...pathTokens, ...pathTokens, ...pathTokens, ...body]);
      }
      fileIndexKey = key;
    }
    return fileIndex.search(query, { limit });
  }

  /** Commits (non-merge first) whose file lists touch a path. */
  const commitsTouching = (pred) => kb.order.filter((cm) => (kb.commitFiles?.[cm.sha] || []).some((x) => pred(x)));
  const byDateAsc = (a, b) => Date.parse(a.authorDate) - Date.parse(b.authorDate);

  function moduleById(id) {
    return kb.deps?.modules.find((x) => x.id === id) || null;
  }

  /** Pick the most specific module mentioned (e.g. "routes" → backend/routes over backend). */
  function pickModule(ids) {
    if (!ids.length) return null;
    return [...ids].sort((a, b) => b.length - a.length)[0];
  }

  // -------------------------------------------------------------------------
  // Answer builders
  // -------------------------------------------------------------------------

  async function answerCommit(commit, intent) {
    const detail = await kb.getDetail(commit.sha);
    const merge = commit.parents.length > 1 ? describeMerge(kb.bySha, kb.order, commit) : null;
    const ex = explainCommit(commit, detail, { moduleOf: kb.deps?.moduleOf, merge });
    const branches = kb.membership.get(commit.sha) || [];
    const origin = kb.origin.get(commit.sha);
    const out = [];
    if (intent === 'who') {
      out.push(`${c(commit.sha)} was written by **${commit.author.name}** on ${date(commit.authorDate)}${commit.committer?.name && commit.committer.name !== commit.author.name ? ` and committed by ${commit.committer.name}` : ''}.`);
    } else if (intent === 'branches') {
      const def = kb.snap.branches.find((b) => b.isDefault);
      out.push(branches.length
        ? `${c(commit.sha)} “${subj(commit)}” is contained in ${plural(branches.length, 'branch', 'branches')}: ${branches.map((b) => `\`${b}\``).join(', ')}.${def ? (branches.includes(def.name) ? ` It is part of the default branch \`${def.name}\`.` : ` It has **not** been merged into the default branch \`${def.name}\`.`) : ''}`
        : `${c(commit.sha)} is not reachable from any current branch (only from a tag or a deleted branch).`);
      if (origin) out.push(`It was made on \`${origin.branch}\`${origin.deleted ? ', a branch that has since been merged and deleted' : ''}.`);
      const parentsText = commit.parents.map((p) => c(p)).join(' and ');
      if (commit.parents.length) out.push(`${commit.parents.length > 1 ? 'Parents' : 'Parent'}: ${parentsText}.`);
      return out.join('\n\n');
    } else if (intent === 'when_added' || intent === 'last_changed') {
      out.push(`${c(commit.sha)} was made on **${date(commit.authorDate)}** by ${commit.author.name}.`);
    } else if (intent === 'why') {
      out.push(ex.reason ? `The commit message gives this reason: “${ex.reason}” (${c(commit.sha)}).` : `The message of ${c(commit.sha)} (“${subj(commit)}”) **does not say why** the change was made, so I can't tell you the reason without guessing. Here is what it changed:`);
      if (!ex.reason) out.push(ex.summary);
      return out.join('\n\n');
    } else {
      out.push(`**${ex.headline}** — ${c(commit.sha)} by ${commit.author.name}, ${date(commit.authorDate)} (${ex.typeLabel.toLowerCase()}, ${ex.size}).`);
      out.push(ex.summary);
      if (ex.bullets.length) out.push(ex.bullets.map((b) => `- ${b}`).join('\n'));
      out.push(ex.reason ? `**Why:** the message says “${ex.reason}”.` : `**Why:** ${ex.reasonNote}`);
    }
    const parents = commit.parents.map((p) => c(p)).join(' and ');
    if (merge) out.push(`It is a **merge** with ${plural(commit.parents.length, 'parent')}: ${parents}. ${merge.from ? `It merged \`${merge.from}\`${merge.pr ? ` (PR #${merge.pr})` : ''}` : 'It merged another line of work'}, bringing in ${plural(merge.brought.length, 'commit')}.`);
    else if (commit.parents.length) out.push(`Parent: ${parents}.`);
    if (branches.length) out.push(`Contained in branch${branches.length > 1 ? 'es' : ''}: ${branches.map((b) => `\`${b}\``).join(', ')}${origin ? ` (made on \`${origin.branch}\`${origin.deleted ? ', a branch that no longer exists' : ''})` : ''}.`);
    if (ex.notAnalyzed.length && intent !== 'who') out.push(`_Not fully analysed:_ ${ex.notAnalyzed.join(' ')}`);
    return out.join('\n\n');
  }

  async function answerRange(base, head, intent) {
    const commits = rangeCommits(kb.bySha, kb.order, base.sha, head.sha);
    let net = null;
    try { net = (await kb.compare(base.sha, head.sha))?.files || null; } catch { /* fall back to per-commit files */ }
    const rs = summarizeRange({ commits, netFiles: net, commitFiles: kb.commitFiles, moduleOf: kb.deps?.moduleOf, diverged: rangeDivergence(kb.bySha, base.sha, head.sha), netCapped: kb.snap.mode === 'api' });
    if (rs.empty) return `There are no commits between ${c(base.sha)} and ${c(head.sha)}. ${rs.summary}`;
    if (intent === 'who') {
      return `Between ${c(base.sha)} and ${c(head.sha)} (${plural(commits.length, 'commit')}), the authors were: ${rs.stats.authors.map(([n, k]) => `**${n}** (${k})`).join(', ')}.\n\n${commits.slice(0, 8).map((x) => `- ${line(x)}`).join('\n')}`;
    }
    if (intent === 'why') {
      if (!rs.reasons.length) return `None of the ${plural(commits.length, 'commit message')} in this range explains **why** the changes were made, so I can't give a reason. What they did: ${rs.summary}`;
      return `Reasons stated in the commit messages:\n${rs.reasons.slice(0, 6).map((r) => `- “${r.reason}” — ${c(r.sha)}`).join('\n')}`;
    }
    const out = [`**Range ${c(base.sha)} → ${c(head.sha)}**`, rs.summary];
    if (rs.bullets.length) out.push(rs.bullets.map((b) => `- ${b}`).join('\n'));
    out.push(`Commits:\n${rs.highlights.map((h) => `- ${c(h.sha)} ${h.text} _(${TYPE_INFO[h.type].label.toLowerCase()})_`).join('\n')}${commits.length > rs.highlights.length ? `\n- …and ${commits.length - rs.highlights.length} more` : ''}`);
    out.push(rs.reasons.length ? `**Why (from messages):** ${rs.reasons.slice(0, 3).map((r) => `“${r.reason}” (${c(r.sha)})`).join('; ')}` : '**Why:** none of these commit messages states a reason.');
    if (rs.notAnalyzed.length) out.push(`_Not fully analysed:_ ${rs.notAnalyzed.join(' ')}`);
    return out.join('\n\n');
  }

  async function answerModule(id, intent) {
    const deps = await kb.ensureDeps();
    const mod = deps.modules.find((x) => x.id === id);
    if (!mod) return `I couldn't find a module called \`${moduleLabel(id)}\`.`;
    const touching = commitsTouching((x) => deps.moduleOf(x.path) === id && !isLockfile(x.path)).filter((x) => x.parents.length < 2);
    const out = [];
    if (intent === 'depends') {
      out.push(`**${m(id)} depends on:** ${mod.dependsOn.length ? '' : 'no other module (it only uses external packages or nothing at all).'}`);
      for (const d of mod.dependsOn) out.push(`- ${m(d.id)} — ${plural(d.weight, 'link')}${d.kinds.includes('http') ? ' (HTTP calls)' : ''}, e.g. ${f(d.evidence[0].from)} → ${f(d.evidence[0].to)}${d.evidence[0].spec ? ` via \`${d.evidence[0].spec}\`` : ''}`);
      out.push(`**Depends on ${m(id)}:** ${mod.usedBy.length ? '' : 'nothing — no other module imports it.'}`);
      for (const d of mod.usedBy) out.push(`- ${m(d.id)} — ${plural(d.weight, 'link')}, e.g. ${f(d.evidence[0].from)} → ${f(d.evidence[0].to)}`);
      if (mod.externals.length) out.push(`External packages: ${mod.externals.slice(0, 8).map((e) => `\`${e.name}\``).join(', ')}.`);
      return out.join('\n');
    }
    if (intent === 'who') {
      const own = ownership(kb.order, kb.commitFiles, deps.moduleOf).find((o) => o.id === id);
      if (!own) return `No commits in the loaded history changed ${m(id)}.`;
      return `People who changed ${m(id)} (by lines changed): ${own.authors.slice(0, 5).map((a) => `**${a.name}** ${Math.round(a.share * 100)}%`).join(', ')}. Bus factor: ${own.busFactor}.\n\nMost recent: ${line(kb.bySha.get(own.lastSha))}`;
    }
    if (intent === 'when_added') {
      const first = [...touching].sort(byDateAsc)[0];
      return first ? `${m(id)} first appears in ${line(first)}.` : `I found no commit in the loaded history that adds files to ${m(id)}.`;
    }
    if (intent === 'last_changed') {
      const last = [...touching].sort(byDateAsc).at(-1);
      return last ? `${m(id)} was last changed in ${line(last)}.` : `No commit in the loaded history changed ${m(id)}.`;
    }
    if (intent === 'why') {
      const reasons = touching.map((x) => ({ sha: x.sha, reason: extractReason(x.message) })).filter((r) => r.reason);
      return reasons.length
        ? `Reasons stated in commits that changed ${m(id)}:\n${reasons.slice(0, 5).map((r) => `- “${r.reason}” — ${c(r.sha)}`).join('\n')}`
        : `None of the ${plural(touching.length, 'commit')} that changed ${m(id)} explains **why** in its message, so the repository doesn't answer that.`;
    }
    if (intent === 'what_changed') {
      // "What changed in this module (over time)?" → its history, oldest first, and the files changed most.
      if (!touching.length) return `No commit in the loaded history changed ${m(id)}.`;
      const sorted = [...touching].sort(byDateAsc);
      const people = new Map();
      const perFile = new Map();
      for (const x of touching) {
        people.set(x.author.name, (people.get(x.author.name) || 0) + 1);
        for (const y of kb.commitFiles?.[x.sha] || []) if (deps.moduleOf(y.path) === id && !isLockfile(y.path)) perFile.set(y.path, (perFile.get(y.path) || 0) + 1);
      }
      const busiest = [...perFile.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
      out.push(`**How ${m(id)} changed** — ${plural(touching.length, 'commit')} by ${[...people.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([n, k]) => `**${n}** (${k})`).join(', ')}, from ${date(sorted[0].authorDate)} to ${date(sorted.at(-1).authorDate)}.`);
      out.push(`${sorted.length > 12 ? 'First 12 commits' : 'Commits'}, oldest first:\n${sorted.slice(0, 12).map((x) => `- ${line(x)}`).join('\n')}${sorted.length > 12 ? `\n- …and ${sorted.length - 12} more, the latest being ${line(sorted.at(-1))}` : ''}`);
      if (busiest.length) out.push(`Files changed most often: ${busiest.map(([p, k]) => `${f(p)} (${k})`).join(', ')}.`);
      return out.join('\n\n');
    }
    out.push(`**Module ${m(id)}** — ${mod.description}`);
    out.push(`Files (${mod.files.length}): ${mod.files.slice(0, 8).map(f).join(', ')}${mod.files.length > 8 ? ', …' : ''}`);
    if (touching.length) {
      const sorted = [...touching].sort(byDateAsc);
      out.push(`History: ${plural(touching.length, 'commit')} changed it, from ${c(sorted[0].sha)} (${date(sorted[0].authorDate)}) to ${c(sorted.at(-1).sha)} (${date(sorted.at(-1).authorDate)}). Recent:\n${sorted.slice(-4).reverse().map((x) => `- ${line(x)}`).join('\n')}`);
    }
    return out.join('\n\n');
  }

  function answerFile(path, intent) {
    const hist = kb.order.filter((cm) => (kb.commitFiles?.[cm.sha] || []).some((x) => x.path === path || x.oldPath === path));
    const nonMergeHist = hist.filter((x) => x.parents.length < 2);
    const added = [...hist].sort(byDateAsc).find((cm) => (kb.commitFiles[cm.sha] || []).some((x) => x.path === path && x.status === 'added'));
    const removed = [...hist].sort(byDateAsc).reverse().find((cm) => (kb.commitFiles[cm.sha] || []).some((x) => x.path === path && x.status === 'removed'));
    const exists = kb.snap.tree.some((t) => t.path === path);
    if (!hist.length) return `I found no commit in the loaded history that touches ${f(path)}.`;
    if (intent === 'when_added') {
      if (added) return `${f(path)} was added in ${line(added)}.${nonMergeHist.length > 1 ? ` It has been changed in ${plural(nonMergeHist.length - 1, 'later commit')} since.` : ''}`;
      // Not added under this name: follow renames back to the file it used to be.
      let name = path;
      const moves = [];
      for (let hop = 0; hop < 12; hop++) {
        const move = kb.order.filter((cm) => cm.parents.length < 2 && (kb.commitFiles[cm.sha] || []).some((x) => x.path === name && x.oldPath && x.oldPath !== name)).sort(byDateAsc)[0];
        if (!move) break;
        const from = kb.commitFiles[move.sha].find((x) => x.path === name).oldPath;
        moves.push({ commit: move, from, to: name });
        name = from;
      }
      const born = moves.length ? kb.order.filter((cm) => cm.parents.length < 2 && (kb.commitFiles[cm.sha] || []).some((x) => x.path === name && x.status === 'added')).sort(byDateAsc)[0] : null;
      if (moves.length) {
        const last = moves[0];
        return `${f(path)} got its current name in ${line(last.commit)}, which moved it from \`${last.from}\`.${born ? ` The file was first created as \`${name}\` in ${line(born)}.` : ' The loaded history does not include the commit that first created it.'}`;
      }
      return `The loaded history does not include the commit that created ${f(path)}. The oldest commit touching it is ${line([...hist].sort(byDateAsc)[0])}.`;
    }
    if (intent === 'when_removed') return removed ? `${f(path)} was deleted in ${line(removed)}.` : exists ? `${f(path)} has not been deleted — it still exists on the default branch.` : `I could not find the commit that deleted ${f(path)}.`;
    if (intent === 'last_changed') return `${f(path)} was last changed in ${line(nonMergeHist[0] || hist[0])}.`;
    if (intent === 'who') {
      const counts = new Map();
      for (const x of nonMergeHist) counts.set(x.author.name, (counts.get(x.author.name) || 0) + 1);
      return `${f(path)} was changed by ${[...counts.entries()].sort((a, b) => b[1] - a[1]).map(([n, k]) => `**${n}** (${plural(k, 'commit')})`).join(', ')}.\n\n${nonMergeHist.slice(0, 5).map((x) => `- ${line(x)}`).join('\n')}`;
    }
    if (intent === 'depends' && kb.deps) {
      const info = kb.deps.files.find((x) => x.path === path);
      if (info) return `${f(path)} **imports:** ${info.imports.length ? info.imports.map(f).join(', ') : 'no other file in the repo'}${info.externals.length ? ` (packages: ${info.externals.map((e) => `\`${e}\``).join(', ')})` : ''}.\n\n**Imported by:** ${info.importedBy.length ? info.importedBy.map(f).join(', ') : 'no other file'}.`;
    }
    if (intent === 'why') {
      const reasons = nonMergeHist.map((x) => ({ sha: x.sha, reason: extractReason(x.message) })).filter((r) => r.reason);
      return reasons.length ? `Reasons stated in commits that changed ${f(path)}:\n${reasons.slice(0, 5).map((r) => `- “${r.reason}” — ${c(r.sha)}`).join('\n')}` : `None of the commits that changed ${f(path)} explains why in its message, so the repository doesn't say.`;
    }
    return `**History of ${f(path)}** — ${plural(nonMergeHist.length, 'commit')}${added ? `, created in ${c(added.sha)} (${date(added.authorDate)})` : ''}${!exists ? '; it no longer exists on the default branch' : ''}:\n${nonMergeHist.slice(0, 8).map((x) => `- ${line(x)}`).join('\n')}`;
  }

  /** Find relevant commits/files for a free-text topic ("retry", "book modal"). */
  function searchTopic(topic) {
    const query = expandQuery(topic);
    if (!query.base.length) return { commits: [], files: [] };
    const hits = commitSearch(query, 15);
    const best = hits[0]?.score || 0;
    const strong = hits.filter((h) => h.score >= best * 0.45 && h.matched.length);
    const fhits = fileSearch(query, 8);
    const fbest = fhits[0]?.score || 0;
    const files = fhits.filter((h) => h.score >= fbest * 0.5 && h.matched.length).map((h) => h.id);
    return { commits: strong.map((h) => kb.bySha.get(h.id)), files, matched: [...new Set(strong.flatMap((h) => h.matched))] };
  }

  /**
   * How well a commit message / path covers the topic words.
   * Short topics need every word; longer ones need about two thirds.
   */
  function topicCoverage(topic) {
    const words = expandQuery(topic).base;
    const need = words.length >= 3 ? Math.ceil(words.length * 0.67) : words.length;
    const covers = (tokens) => words.length > 0 && words.filter((w) => tokens.includes(w)).length >= need;
    return { words, covers };
  }

  /** The kind of action a question or a commit subject is about. */
  function actionOf(text) {
    const t = String(text).toLowerCase();
    if (/\b(remov|delet|drop)\w*/.test(t)) return 'remove';
    if (/\b(renam|mov)(e|ed|es|ing)\b/.test(t)) return 'move';
    if (/\b(chose|chosen|choose|picked|selected|prefer\w*|instead of|switch\w*|migrat\w*|adopt\w*|replac\w*|use|used|using)\b/.test(t)) return 'choose';
    if (/\b(add|adds|added|adding|introduc\w*|creat\w*|implement\w*|support\w*|new)\b/.test(t)) return 'add';
    if (/\b(fix\w*|bug)\b/.test(t)) return 'fix';
    if (/\b(chang|updat|modif|refactor)\w*/.test(t)) return 'change';
    return null;
  }

  /** The most distinctive word of a topic as the user typed it (for searching code text). */
  function searchTerm(topic) {
    const raw = String(topic).match(/[A-Za-z_][A-Za-z0-9_]{3,}/g) || [];
    return raw.sort((a, b) => b.length - a.length)[0] || null;
  }

  async function answerTopic(topic, intent, opts = {}) {
    const { commits, files } = searchTopic(topic);
    const nothing = `I searched every commit message, changed file name${kb.contents ? ' and the source code' : ''} for “${topic}” and **found nothing**. The repository doesn't seem to contain it, so I can't answer without guessing.`;
    if (!commits.length && !files.length) {
      // Last resort (Git engine only): look for the text inside the changes themselves.
      const term = intent === 'when_added' && kb.searchCode ? searchTerm(topic) : null;
      const hits = term ? await kb.searchCode(term).catch(() => []) : [];
      const first = hits.map((sha) => kb.bySha.get(sha)).filter(Boolean).sort(byDateAsc)[0];
      if (first) return `No commit message or file name mentions “${topic}”, but the text \`${term}\` first appears in the code changed by ${line(first)}.`;
      return nothing;
    }
    const sorted = [...commits].sort(byDateAsc);
    const { words, covers } = topicCoverage(topic);
    if (intent === 'when_added') {
      // Evidence, strongest first:
      //  a) commit messages that mention ALL the topic words (or most, for long topics)
      //  b) the commit that created a file whose PATH matches the topic
      //  c) (Git engine) the first commit whose changes contain the word
      //  d) otherwise: say that nothing clearly introduces it, and list the closest matches
      const byMessage = kb.order.filter((x) => x.parents.length < 2 && covers(tokenize(x.message))).sort(byDateAsc);
      const pathFiles = [...new Set([...kb.snap.tree.map((t) => t.path), ...Object.values(kb.commitFiles || {}).flatMap((fl) => fl.map((x) => x.path))])].filter((p) => covers(tokenize(p)));
      const byPath = pathFiles.map((p) => kb.order.filter((cm) => cm.parents.length < 2 && (kb.commitFiles?.[cm.sha] || []).some((x) => x.path === p && x.status === 'added')).sort(byDateAsc)[0]).filter(Boolean).sort(byDateAsc);
      let first = [byMessage[0], byPath[0]].filter(Boolean).sort(byDateAsc)[0] || null;
      let how = first && first === byMessage[0] ? 'its message mentions it' : 'it created a file whose name matches';
      if (first && byMessage[0] && byPath[0] && byMessage[0] !== byPath[0] && first === byPath[0]) how = 'it created a file whose name matches (the first message that mentions it comes later)';
      if (!first && kb.searchCode) {
        const term = searchTerm(topic);
        const hits = term ? await kb.searchCode(term).catch(() => []) : [];
        first = hits.map((sha) => kb.bySha.get(sha)).filter(Boolean).sort(byDateAsc)[0] || null;
        how = `the text \`${term}\` first appears in the code it changed`;
      }
      if (!first) {
        const close = sorted.filter((x) => x.parents.length < 2).slice(0, 4);
        return `I could not find a commit that clearly introduces “${topic}” — no commit message or file name matches all of it, so I won't name one. The closest matches are:\n${close.map((x) => `- ${line(x)}`).join('\n')}${files.length ? `\n\nFiles that match today: ${files.slice(0, 5).map(f).join(', ')}.` : ''}`;
      }
      const out = [opts.lead === 'who'
        ? `**${first.author.name}** introduced “${topic}” in ${line(first)} — ${how}.`
        : `The earliest commit about “${topic}” is ${line(first)} — ${how}.`];
      const addedHere = (kb.commitFiles?.[first.sha] || []).filter((x) => x.status === 'added' && !isLockfile(x.path));
      if (addedHere.length) out.push(`It added ${addedHere.slice(0, 5).map((x) => f(x.path)).join(', ')}${addedHere.length > 5 ? ', …' : ''}.`);
      const origin = kb.origin.get(first.sha);
      if (origin && !kb.snap.branches.find((b) => b.isDefault && b.name === origin.branch)) out.push(`It was made on the \`${origin.branch}\` branch${origin.deleted ? ' (since deleted)' : ''}.`);
      // Related = other commits whose message mentions at least one topic word.
      const mentions = (x) => tokenize(x.message).some((t) => words.includes(t));
      const later = [...new Set([...byMessage, ...sorted.filter(mentions)])].filter((x) => x.sha !== first.sha && x.parents.length < 2).sort(byDateAsc).slice(0, 4);
      if (later.length) out.push(`Related later commits:\n${later.map((x) => `- ${line(x)}`).join('\n')}`);
      if (files.length) out.push(`Files that match today: ${files.slice(0, 5).map(f).join(', ')}.`);
      return out.join('\n\n');
    }
    if (intent === 'last_changed') {
      const last = sorted.at(-1);
      return last ? `The most recent commit about “${topic}” is ${line(last)}.` : `No commit mentions “${topic}”, but these files match: ${files.slice(0, 5).map(f).join(', ')}.`;
    }
    if (intent === 'when_removed') {
      // Strongest evidence: a commit that really deleted a file whose path matches the topic.
      const pathHit = (pth) => tokenize(pth).some((t) => words.includes(t));
      const deletions = [];
      for (const cm of kb.order) {
        if (cm.parents.length > 1) continue;
        for (const x of kb.commitFiles?.[cm.sha] || []) if (x.status === 'removed' && pathHit(x.path)) deletions.push({ cm, path: x.path });
      }
      deletions.sort((a, b) => byDateAsc(a.cm, b.cm));
      if (deletions.length) {
        const out = deletions.slice(0, 4).map(({ cm, path }) => {
          const back = kb.order.filter((y) => y.parents.length < 2 && Date.parse(y.authorDate) > Date.parse(cm.authorDate) && (kb.commitFiles?.[y.sha] || []).some((x) => x.path === path && x.status === 'added')).sort(byDateAsc)[0];
          return `- ${f(path)} was deleted in ${line(cm)}.${back ? ` It was added again in ${line(back)}.` : kb.snap.tree.some((t) => t.path === path) ? '' : ' It has not come back.'}`;
        });
        return `Deletions that match “${topic}”:\n${out.join('\n')}`;
      }
      const rem = sorted.filter((x) => /\b(remove|delete|drop)/i.test(x.message) && covers(tokenize(x.message))).at(-1);
      return rem ? `No file with that name was deleted, but this commit message says it removed “${topic}”: ${line(rem)}.` : `I found commits about “${topic}” but none that removes it:\n${sorted.slice(-4).map((x) => `- ${line(x)}`).join('\n')}`;
    }
    if (intent === 'who') {
      const counts = new Map();
      for (const x of commits) counts.set(x.author.name, (counts.get(x.author.name) || 0) + 1);
      return `Commits about “${topic}” were made by ${[...counts.entries()].sort((a, b) => b[1] - a[1]).map(([n, k]) => `**${n}** (${k})`).join(', ')}:\n${sorted.slice(0, 6).map((x) => `- ${line(x)}`).join('\n')}`;
    }
    if (intent === 'why') {
      // A reason counts only when it comes from a commit that is really about the topic:
      // its message (or the files it touched) must cover the topic words. A loosely
      // related commit's reason would be an invented answer.
      const about = commits.filter((x) => x.parents.length < 2 && (covers(tokenize(x.message)) || covers((kb.commitFiles?.[x.sha] || []).flatMap((y) => tokenize(y.path)))));
      const reasons = about.map((x) => ({ commit: x, reason: extractReason(x.message) })).filter((r) => r.reason);
      // A stated reason answers the question only when that commit did the thing asked about:
      // its subject line names the topic and its verb fits the question's ("added", "removed", "chosen"…).
      const want = actionOf(opts.question || '');
      const direct = reasons.filter((r) => {
        const subject = subj(r.commit);
        if (!covers(tokenize(subject))) return false;
        const did = actionOf(subject);
        return !want || did === want || (want === 'choose' && did === 'add');
      });
      const quote = (r) => `- ${c(r.commit.sha)} “${subj(r.commit)}” says: “${r.reason}”`;
      if (direct.length) return `Reason stated in the commit message${direct.length > 1 ? 's' : ''} about “${topic}”:\n${direct.slice(0, 4).map(quote).join('\n')}`;
      if (reasons.length) return `**No commit message directly explains that**, so I won't give a reason for “${topic}”. The closest commits state a reason only for their own change (quoted exactly):\n${reasons.slice(0, 4).map(quote).join('\n')}`;
      if (about.length) return `I found ${plural(about.length, 'commit')} about “${topic}”, but **none of their messages explains why**, so the repository doesn't answer this and I won't guess. The messages only say:\n${[...about].sort(byDateAsc).slice(0, 4).map((x) => `- ${line(x)}`).join('\n')}`;
      return `**The repository does not contain enough information to answer that.** No commit message is clearly about “${topic}”, so there is no stated reason to quote and I won't guess.${sorted.length ? ` The closest commits I found only say:\n${sorted.slice(0, 3).map((x) => `- ${line(x)}`).join('\n')}` : ''}`;
    }
    const out = [];
    if (commits.length) out.push(`Commits about “${topic}” (oldest first):\n${sorted.slice(0, 8).map((x) => `- ${line(x)}`).join('\n')}`);
    if (files.length) out.push(`Files that match: ${files.slice(0, 6).map(f).join(', ')}.`);
    return out.join('\n\n');
  }

  function answerStats(question, ent) {
    const q = question.toLowerCase();
    const order = kb.order;
    const people = contributors(order, kb.commitFiles || {}, kb.deps?.moduleOf);
    if (/first|initial|oldest/.test(q) && /commit/.test(q)) {
      const first = [...order].sort(byDateAsc)[0];
      return `The first commit is ${line(first)}.`;
    }
    if (/(latest|newest|last|most recent) commit/.test(q)) {
      const last = [...order].sort(byDateAsc).at(-1);
      return `The most recent commit is ${line(last)}.`;
    }
    if (ent.authors.length && /how many/.test(q)) {
      const p = people.find((x) => x.name === ent.authors[0]);
      return p ? `**${p.name}** made ${plural(p.commits, 'commit')}${p.merges ? ` and ${plural(p.merges, 'merge')}` : ''}, between ${c(p.first.sha)} (${date(p.first.authorDate)}) and ${c(p.last.sha)} (${date(p.last.authorDate)}).` : `I found no commits by ${ent.authors[0]}.`;
    }
    const merges = order.filter((x) => x.parents.length > 1).length;
    const days = new Map();
    for (const x of order) { const d = String(x.authorDate).slice(0, 10); days.set(d, (days.get(d) || 0) + 1); }
    const busiest = [...days.entries()].sort((a, b) => b[1] - a[1])[0];
    const byAge = [...order].sort(byDateAsc);
    return [
      `**${kb.snap.repo.fullName}** in numbers:`,
      `- ${plural(order.length, 'commit')} loaded (${plural(merges, 'merge')}) across ${plural(kb.snap.branches.length, 'branch', 'branches')}${kb.snap.tags.length ? ` and ${plural(kb.snap.tags.length, 'tag')}` : ''}`,
      `- ${plural(kb.snap.tree.length, 'file')} on \`${kb.snap.repo.defaultBranch}\``,
      `- First commit: ${line(byAge[0])}`,
      `- Latest commit: ${line(byAge.at(-1))}`,
      `- ${plural(people.length, 'contributor')}: ${people.slice(0, 5).map((p) => `${p.name} (${p.commits + p.merges}, latest ${c(p.last.sha)})`).join(', ')}`,
      busiest ? `- Busiest day: ${date(busiest[0])} with ${plural(busiest[1], 'commit')}, e.g. ${c(order.find((x) => String(x.authorDate).slice(0, 10) === busiest[0]).sha)}` : '',
    ].filter(Boolean).join('\n');
  }

  function answerContributors() {
    const people = contributors(kb.order, kb.commitFiles || {}, kb.deps?.moduleOf);
    return `${plural(people.length, 'person', 'people')} contributed:\n${people.map((p) => `- **${p.name}** — ${plural(p.commits, 'commit')}${p.merges ? `, ${plural(p.merges, 'merge')}` : ''}, +${p.additions}/−${p.deletions} lines, active on ${plural(p.activeDays, 'day')}${p.modules[0] ? `, mostly in ${m(p.modules[0].id)}` : ''} (latest: ${c(p.last.sha)})`).join('\n')}`;
  }

  /** Every merge commit with the branch name its message gives (also for branches that were deleted). */
  function mergeList() {
    return kb.order.filter((x) => x.parents.length > 1).map((x) => ({ commit: x, info: describeMerge(kb.bySha, kb.order, x) })).filter((x) => x.info);
  }

  /** Names of branches that were merged and no longer exist, mentioned in a question. */
  function goneBranchesIn(question) {
    const live = new Set(kb.snap.branches.map((b) => b.name));
    const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return [...new Set(mergeList().map((x) => x.info.from).filter((n) => n && !live.has(n)))]
      .filter((n) => new RegExp(`(^|[^\\w/-])${esc(n)}($|[^\\w/-])`, 'i').test(question));
  }

  function answerBranches(ent, question = '') {
    const def = kb.snap.branches.find((b) => b.isDefault) || kb.snap.branches[0];
    const inDefault = ancestors(kb.bySha, [def.sha]);
    const merges = mergeList();
    const mergeOf = (name) => merges.filter((x) => x.info.from === name).sort((a, b) => byDateAsc(a.commit, b.commit)).at(-1);
    const mergeText = (x) => `merged in ${line(x.commit)}${x.info.pr ? ` (pull request #${x.info.pr})` : ''}, bringing in ${plural(x.info.brought.length, 'commit')}`;
    const describe = (b) => {
      const own = rangeCommits(kb.bySha, kb.order, def.sha, b.sha);
      const merged = inDefault.has(b.sha);
      const via = merged && !b.isDefault ? mergeOf(b.name) : null;
      return `- \`${b.name}\`${b.isDefault ? ' (default)' : ''} → ${c(b.sha)}${b.isDefault ? '' : merged ? ` — fully merged into the default branch${via ? ` (${mergeText(via)})` : ''}` : ` — **not merged**: ${plural(own.length, 'commit')} only on this branch`}`;
    };
    // Branches that were merged and then deleted are known only from merge messages.
    const live = new Set(kb.snap.branches.map((b) => b.name));
    const gone = [...new Set(merges.map((x) => x.info.from).filter((n) => n && !live.has(n)))];
    const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const named = gone.filter((n) => new RegExp(`(^|[^\\w/-])${esc(n)}($|[^\\w/-])`, 'i').test(question));
    if (named.length) {
      return named.map((n) => {
        const x = mergeOf(n);
        return `The branch \`${n}\` no longer exists. It was ${mergeText(x)}:\n${x.info.brought.slice(0, 8).map((y) => `  - ${line(y)}`).join('\n')}`;
      }).join('\n\n');
    }
    if (ent.branches.length) {
      return ent.branches.map((name) => {
        const b = kb.snap.branches.find((x) => x.name === name);
        const own = rangeCommits(kb.bySha, kb.order, def.sha, b.sha);
        const via = inDefault.has(b.sha) && !b.isDefault ? mergeOf(name) : null;
        const brought = via ? via.info.brought : own;
        return `${describe(b)}${brought.length ? `\n${brought.slice(0, 6).map((x) => `  - ${line(x)}`).join('\n')}` : ''}`;
      }).join('\n\n');
    }
    if (/\bmerged?\b/i.test(question) && !/\b(not|un)\s*-?merged\b/i.test(question) && merges.length && !/\bwhich branches\b/i.test(question)) {
      return `${plural(merges.length, 'merge')} in the loaded history (newest first):\n${merges.slice(0, 10).map((x) => `- ${c(x.commit.sha)} merged ${x.info.from ? `\`${x.info.from}\`` : 'another line of work'} — ${x.commit.author.name}, ${date(x.commit.authorDate)}, ${plural(x.info.brought.length, 'commit')} brought in`).join('\n')}`;
    }
    return `The repository has ${plural(kb.snap.branches.length, 'branch', 'branches')}:\n${kb.snap.branches.map(describe).join('\n')}${gone.length ? `\n\nMerged earlier and since deleted: ${gone.slice(0, 8).map((n) => `\`${n}\` (${c(mergeOf(n).commit.sha)})`).join(', ')}.` : ''}`;
  }

  async function answerOverview() {
    const deps = kb.deps || (await kb.ensureDeps().catch(() => null));
    const prof = kb.profile || (kb.ensureProfile ? await kb.ensureProfile().catch(() => null) : null);
    const sorted = [...kb.order].sort(byDateAsc);
    const people = contributors(kb.order, kb.commitFiles || {});
    const out = [`**${kb.snap.repo.fullName}**${kb.snap.repo.description ? ` — ${kb.snap.repo.description}` : ''}`];
    if (prof?.purpose.readmeIntro) out.push(`The README says: “${prof.purpose.readmeIntro.slice(0, 260)}${prof.purpose.readmeIntro.length > 260 ? '…' : ''}” (${f(prof.docs.readmePath)})`);
    if (prof) out.push(prof.purpose.summary);
    if (prof?.stack.length) out.push(`**Tech stack:** ${prof.stack.filter((x) => x.kind !== 'Runtime').slice(0, 8).map((x) => x.name).join(', ')}.`);
    if (prof?.mix.languages.length) out.push(`**Languages:** ${prof.mix.languages.slice(0, 4).map((l) => `${l.name} ${l.percent.toFixed(0)}%`).join(', ')}.`);
    if (prof?.entries.length) out.push(`**Where it starts:** ${prof.entries.slice(0, 3).map((e) => `${f(e.path)} (${e.why.toLowerCase()})`).join('; ')}.`);
    out.push(`**History:** ${plural(kb.order.length, 'commit')} by ${plural(people.length, 'person', 'people')} from ${date(sorted[0].authorDate)} to ${date(sorted.at(-1).authorDate)}.`);
    if (deps) out.push(`**Modules:**\n${deps.modules.filter((x) => x.codeFiles).slice(0, 8).map((x) => `- ${m(x.id)} — ${x.summary}`).join('\n')}`);
    return out.join('\n\n');
  }

  function answerGitHelp(question) {
    // "How do I undo a commit?" → the matching step-by-step fix from the Git Academy list.
    if (/^how\b|\bundo\b|\bfix\b/i.test(question)) {
      const want = tokenize(question);
      const scored = FIXES.map((x) => ({ x, n: tokenize(x.problem).filter((t) => want.includes(t)).length })).sort((a, b) => b.n - a.n);
      if (scored[0]?.n >= 2) {
        const pick = scored.filter((s) => s.n === scored[0].n).slice(0, 2);
        return `${pick.map(({ x }) => `**${x.problem}**\n${x.steps.map((st) => `- \`${st.cmd}\` — ${st.what}`).join('\n')}${x.warning ? `\n_${x.warning}_` : ''}`).join('\n\n')}\n\nWant more? The **Git Academy** page has short lessons and quizzes.`;
      }
    }
    const term = lookupTerm(question);
    if (!term) return null;
    const out = [`**${term.term}** — ${term.short}`];
    if (term.analogy) out.push(`_Think of it like:_ ${term.analogy}`);
    if (term.command) out.push(`Example: \`${term.command}\``);
    // Show it in this repository when we can.
    if (/merge/i.test(term.term)) {
      const mc = kb.order.find((x) => x.parents.length > 1);
      if (mc) out.push(`In this repo, ${c(mc.sha)} is a merge commit — open it and you'll see it has ${plural(mc.parents.length, 'parent')}.`);
    } else if (/branch/i.test(term.term)) {
      out.push(`This repo has ${plural(kb.snap.branches.length, 'branch', 'branches')}: ${kb.snap.branches.slice(0, 6).map((b) => `\`${b.name}\``).join(', ')}.`);
    } else if (/^commit$/i.test(term.term.split(' ')[0])) {
      out.push(`For example, ${line(kb.order[0])}.`);
    }
    out.push('Want more? The **Git Academy** page has short lessons and quizzes.');
    return out.join('\n\n');
  }

  function helpText() {
    const mod = kb.deps?.modules.find((x) => x.codeFiles && x.id) || null;
    const file = kb.snap.tree.find((t) => /\.(js|jsx|ts|tsx|py|java)$/.test(t.path));
    return [
      'Hi, I’m **Iris**, the RepoLens assistant. I answer from this repository’s real history and code, and I link the commits and files behind every answer. Try:',
      `- “What changed in ${kb.order[0].sha.slice(0, 7)}?”`,
      file ? `- “Who changed ${file.path.split('/').pop()}?” or “When was ${file.path.split('/').pop()} added?”` : '',
      mod ? `- “What does ${mod.label} depend on?”` : '',
      '- “When was the search feature added?” (I find the commits myself)',
      '- “Which branches are not merged?”',
      '- “What is a merge commit?” (Git basics for beginners)',
      'Select a commit, a range or a module first and I’ll focus on it.',
    ].filter(Boolean).join('\n');
  }

  // -------------------------------------------------------------------------
  // Router
  // -------------------------------------------------------------------------

  /**
   * @param {string} question
   * @param {{type:'commit',sha:string}|{type:'range',base:string,head:string}|{type:'module',id:string}|{type:'file',path:string}|null} selection
   * @returns {Promise<{text:string, intent:string}>}
   */
  async function ask(question, selection = null) {
    const q = String(question || '').trim();
    if (!q) return { text: helpText(), intent: 'help' };
    await kb.ensureIndex?.();
    // Module and "what depends on what" questions need the dependency model and the source text,
    // even when the user opens the chat before the Dependency map tab.
    if (!kb.deps && kb.ensureDeps) await kb.ensureDeps().catch(() => null);
    const intents = detectIntents(q);
    let intent = intents[0]?.intent || 'search';
    const ent = extractEntities(q, known());
    const topic = topicOf(q, ent);

    if (intent === 'greet') return { text: `Hi! ${helpText()}`, intent };
    if (intent === 'help') return { text: helpText(), intent };
    // Git concept questions ("what is a rebase?") unless they clearly point at this repo.
    // "What does this commit do?" or "What is this repository about?" are about THIS repository, not Git in general.
    const pointsHere = /\b(this|that|these|those|selected|here|its)\b/i.test(q) || /\bthe (repo|repository|project|codebase|app)\b/i.test(q)
      || ent.shas.length > 0 || ent.files.length > 0 || ent.branches.length > 0 || ent.authors.length > 0
      || (/\bbranch/i.test(q) && goneBranchesIn(q).length > 0);
    if (!pointsHere && (intent === 'git_help' || (/^(what|explain)\b/i.test(q) && lookupTerm(q) && !selection && tokenize(topic).length <= 2))) {
      const g = answerGitHelp(q);
      if (g) return { text: g, intent: 'git_help' };
    }
    if (intent === 'git_help') intent = intents.find((x) => x.intent !== 'git_help')?.intent || (/\b(repo|repository|project|codebase)\b/i.test(q) && !selection ? 'overview' : 'what_changed');
    // Secondary intent: "who added X" → who; "when ... added" → when_added
    if (intent === 'what_changed' && intents.some((x) => x.intent === 'depends' && x.score >= 3)) intent = 'depends';
    // "Who added the retry helper?" is really "which commit introduced it" — the answer names the author.
    // ("Who wrote most of the frontend?" is about ownership instead, so "most" and module names are left alone.)
    const whoAdded = intent === 'who' && !/\bmost\b/i.test(q)
      && (/\b(add(ed|s)?|introduc\w*|creat\w*|implement\w*|start(ed)?)\b/i.test(q) || (/\b(wrote|written|built)\b/i.test(q) && !ent.modules.length));
    // A deleted branch is still a branch question ("what did the orders branch bring in?").
    if (/\bbranch/i.test(q) && intent !== 'git_help' && !ent.shas.length && ['what_changed', 'search', 'who', 'find', 'purpose'].includes(intent)) intent = 'branches';

    // "Which module is used the most?" — rank modules by how many others import them.
    if (kb.deps && /\b(most|more)\b.*\b(depended|used|imported|relied|central|important)\b|\bcore modules?\b/i.test(q) && /\bmodules?|folders?|parts?|packages?\b/i.test(q)) {
      const ranked = kb.deps.modules.filter((x) => x.usedBy.length).sort((a, b) => b.usedBy.length - a.usedBy.length || b.usedBy.reduce((s, u) => s + u.weight, 0) - a.usedBy.reduce((s, u) => s + u.weight, 0)).slice(0, 6);
      if (ranked.length) return { text: `Modules that the most other modules depend on:\n${ranked.map((x) => `- ${m(x.id)} — used by ${x.usedBy.map((u) => m(u.id)).join(', ')} (e.g. ${f(x.usedBy[0].evidence[0].from)} → ${f(x.usedBy[0].evidence[0].to)})`).join('\n')}`, intent: 'depends' };
      return { text: 'No module in this repository is imported by another module.', intent: 'depends' };
    }

    // 1) Explicit commit IDs in the question
    if (ent.shas.length >= 2 && intent !== 'who') {
      const [a, b] = ent.shas.map((s) => kb.bySha.get(s)).sort((x, y) => Date.parse(x.committerDate) - Date.parse(y.committerDate));
      return { text: await answerRange(a, b, intent), intent: 'range' };
    }
    if (ent.shas.length === 1) return { text: await answerCommit(kb.bySha.get(ent.shas[0]), intent), intent };

    // A selected commit and a question about its branches ("Which branches contain it?")
    if (selection?.type === 'commit' && intent === 'branches' && !ent.branches.length && /\b(this|it|that|selected)\b/i.test(q) && kb.bySha.has(selection.sha)) {
      return { text: await answerCommit(kb.bySha.get(selection.sha), 'branches'), intent };
    }
    // 2) Named things: files, modules, branches, authors
    if (intent === 'branches' && (/\bbranch/i.test(q) || ent.branches.length)) return { text: answerBranches(ent, q), intent: 'branches' };
    if (/\b(top|main|most active|all) contributors?\b|\bcontributors\b|\bwho (contributed|worked on (this|the) (repo|project))/i.test(q)) return { text: answerContributors(), intent: 'contributors' };
    if (intent === 'stats') return { text: answerStats(q, ent), intent };
    if (intent === 'overview') return { text: await answerOverview(), intent };
    if (whoAdded && !selection && tokenize(topic).length && !ent.files.length) return { text: await answerTopic(topic, 'when_added', { lead: 'who' }), intent: 'who' };
    if (ent.files.length) return { text: answerFile(ent.files[0], whoAdded ? 'when_added' : intent === 'search' ? 'history' : intent), intent };
    // A file named loosely ("what does the mailer depend on?" → src/services/mailer.ts)
    if (!ent.modules.length && ['depends', 'who', 'last_changed'].includes(intent)) {
      const want = tokenize(topic);
      const loose = want.length ? kb.snap.tree.map((t) => t.path).filter((p) => { const b = tokenize(p.slice(p.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '')); return b.length && b.every((t) => want.includes(t)); }) : [];
      if (loose.length === 1) return { text: answerFile(loose[0], intent), intent };
    }
    if (ent.modules.length && kb.deps) {
      const id = pickModule(ent.modules);
      // A "why" about something inside a module ("why was the vet cache added?") needs commits
      // about that thing, not every reason ever given for the module.
      const nameTokens = new Set(tokenize(id));
      const extra = tokenize(topic).filter((t) => !nameTokens.has(t));
      if (intent === 'why' && extra.length) return { text: await answerTopic(topic, 'why', { question: q }), intent };
      return { text: await answerModule(id, intent), intent };
    }
    if (ent.authors.length && (intent === 'who' || /\b(by|did|work|made|commits? of)\b/i.test(q))) {
      const name = ent.authors[0];
      const theirs = kb.order.filter((x) => x.author.name === name);
      return { text: `**${name}** made ${plural(theirs.length, 'commit')}. Most recent first:\n${theirs.slice(0, 10).map((x) => `- ${line(x)}`).join('\n')}`, intent: 'author' };
    }
    if (ent.dateFrom) {
      const inRange = kb.order.filter((x) => { const t = Date.parse(x.authorDate); return t >= +ent.dateFrom && t < +ent.dateTo; });
      if (!inRange.length) return { text: `No commits were made in that period (${date(ent.dateFrom)} – ${date(new Date(+ent.dateTo - 1))}).`, intent: 'date' };
      return { text: `${plural(inRange.length, 'commit')} in that period:\n${inRange.slice(0, 12).map((x) => `- ${line(x)}`).join('\n')}`, intent: 'date' };
    }

    // 3) Questions about the current selection ("what changed?", "who made it?")
    const usesSelection = selection && (tokenize(topic).length === 0 || /\b(this|it|selected|selection|these|those|them|that|here)\b/i.test(q));
    if (usesSelection) {
      if (selection.type === 'commit') return { text: await answerCommit(kb.bySha.get(selection.sha), intent), intent };
      if (selection.type === 'range') return { text: await answerRange(kb.bySha.get(selection.base), kb.bySha.get(selection.head), intent), intent };
      if (selection.type === 'module') return { text: await answerModule(selection.id, intent), intent };
      if (selection.type === 'file') return { text: answerFile(selection.path, intent), intent };
    }

    // 4) Free-text topic → the tool finds the evidence itself
    if (tokenize(topic).length) {
      // With something selected and nothing found for the words, describe the selection instead —
      // but say so, and never for a "why": a reason from the selection would not be about the thing asked.
      if (selection && intent !== 'why') {
        const found = searchTopic(topic);
        if (!found.commits.length && !found.files.length) {
          const lead = `I found nothing in the repository about “${topic}”, so here is what you have selected:\n\n`;
          if (selection.type === 'commit') return { text: lead + await answerCommit(kb.bySha.get(selection.sha), intent), intent };
          if (selection.type === 'range') return { text: lead + await answerRange(kb.bySha.get(selection.base), kb.bySha.get(selection.head), intent), intent };
          if (selection.type === 'module') return { text: lead + await answerModule(selection.id, intent), intent };
          if (selection.type === 'file') return { text: lead + answerFile(selection.path, intent), intent };
        }
      }
      return { text: await answerTopic(topic, intent, { question: q }), intent: intent === 'search' ? 'search' : intent };
    }

    if (/\b(repo|repository|project|codebase|app)\b/i.test(q) && ['purpose', 'search', 'find', 'what_changed'].includes(intent)) return { text: await answerOverview(), intent: 'overview' };
    if (intent === 'who') return { text: answerStats('contributors', ent), intent };
    if (intent === 'what_changed') {
      const recent = kb.order.slice(0, 8);
      return { text: `Most recent changes:\n${recent.map((x) => `- ${line(x)}`).join('\n')}`, intent };
    }
    if (intent === 'depends' && kb.deps) {
      const edges = [...kb.deps.moduleEdges].sort((a, b) => b.weight - a.weight).slice(0, 10);
      return { text: edges.length ? `Module dependencies:\n${edges.map((e) => `- ${m(e.from)} → ${m(e.to)} (${plural(e.weight, 'link')})`).join('\n')}` : 'I found no dependencies between modules.', intent };
    }
    return { text: helpText(), intent: 'help' };
  }

  return { ask, searchTopic, commitSearch, fileSearch, helpText };
}

// ---------------------------------------------------------------------------
// LLM support: evidence packs and reference validation
// ---------------------------------------------------------------------------

/** Turn a local answer + context into a compact evidence block for the LLM. */
export function buildEvidence(kb, localText, extra = '') {
  const shas = [...new Set([...localText.matchAll(/\[\[c:([0-9a-f]{7,40})\]\]/g)].map((x) => x[1]))].slice(0, 25);
  const lines = [`Repository: ${kb.snap.repo.fullName} (default branch ${kb.snap.repo.defaultBranch}; ${kb.order.length} commits, ${kb.snap.branches.length} branches)`];
  for (const sha of shas) {
    const cm = kb.bySha.get(sha);
    if (!cm) continue;
    const files = (kb.commitFiles?.[sha] || []).slice(0, 15).map((x) => `${x.status[0].toUpperCase()} ${x.path} (+${x.additions}/-${x.deletions})`).join('; ');
    lines.push(`COMMIT ${sha.slice(0, 7)} | ${cm.authorDate.slice(0, 10)} | ${cm.author.name} | parents: ${cm.parents.map((p) => p.slice(0, 7)).join(',') || 'none'}\n  message: ${cm.message.slice(0, 500).replace(/\n+/g, ' / ')}\n  files: ${files || '(not loaded)'}`);
  }
  const plain = localText.replace(/\[\[c:([0-9a-f]+)\]\]/g, (_, s) => `[${s.slice(0, 7)}]`).replace(/\[\[f:([^\]]+)\]\]/g, '`$1`').replace(/\[\[m:([^\]]*)\]\]/g, (_, id) => `\`${moduleLabel(id)}\``);
  return `${lines.join('\n')}\n\nFINDINGS FROM THE REPOSITORY (computed from Git data):\n${plain}${extra ? `\n\nEXTRA CONTEXT:\n${extra}` : ''}`;
}

/**
 * Convert LLM output into our reference format and flag anything invented:
 * [abc1234] that matches a real commit → [[c:full]]; otherwise marked unverified.
 */
export function verifyReferences(text, kb) {
  const paths = new Set(kb.snap.tree.map((t) => t.path));
  // Files that existed at any point in the loaded history are real references too.
  const pastPaths = new Set();
  for (const list of Object.values(kb.commitFiles || {})) for (const x of list) { pastPaths.add(x.path); if (x.oldPath) pastPaths.add(x.oldPath); }
  const baseNames = new Set([...paths, ...pastPaths].map((p) => p.slice(p.lastIndexOf('/') + 1)));
  const folders = new Set();
  for (const p of [...paths, ...pastPaths]) { const parts = p.split('/'); for (let i = 1; i < parts.length; i++) folders.add(parts.slice(0, i).join('/')); }
  const modules = new Set(kb.deps?.modules.map((x) => x.id) || []);
  const names = new Set([...kb.snap.branches.map((b) => b.name), ...(kb.snap.tags || []).map((t) => t.name)]);
  const unknown = [];
  let out = String(text || '').replace(/(\[)?\b([0-9a-f]{7,40})\b(\])?/g, (match, open, s, close) => {
    const hit = findCommit(kb.bySha, s);
    if (hit) return `[[c:${hit.sha}]]`;
    // Looks like a commit id only when it mixes digits and letters, or was written as [abc1234].
    const idLike = (/\d/.test(s) && /[a-f]/.test(s)) || (open && close);
    if (!idLike) return match;
    unknown.push(s);
    return `${s} ⚠️(not found in this repository)`;
  });
  out = out.replace(/`([^`\n]+)`/g, (match, raw) => {
    const p = raw.replace(/^\.\//, '').replace(/\/$/, '');
    if (paths.has(p)) return `[[f:${p}]]`;
    if (modules.has(p)) return `[[m:${p}]]`;
    if (pastPaths.has(p) || folders.has(p) || baseNames.has(p) || names.has(p)) return match;
    // Written like a file path (has a folder and an extension) but no such file ever existed here.
    if (/^[\w.@+-]+(\/[\w.@+\[\]()-]+)+\.[A-Za-z][\w]{0,7}$/.test(p)) { unknown.push(p); return `${match} ⚠️(not found in this repository)`; }
    return match;
  });
  return { text: out, invented: unknown.length, unknown };
}

/** The commit and file references of an answer, as a short "Sources" line (used when an AI answer cites nothing). */
export function sourcesLine(text, max = 5) {
  const refs = [...new Set([...String(text || '').matchAll(/\[\[[cf]:[^\]]+\]\]/g)].map((x) => x[0]))].slice(0, max);
  return refs.length ? `Sources: ${refs.join(', ')}` : '';
}

// ===== knowledge =====
/**
 * @param {object} snap    snapshot from a repo client (git or GitHub API mode)
 * @param {object} client  { commitDetail(sha), compare(a,b), sources(paths, onProgress), indexCommits?(order, onProgress) }
 */
export function buildKnowledge(snap, client) {
  const order = topoSort(snap.commits);
  const { bySha, children } = indexCommits(order);
  const kb = {
    snap,
    order,
    bySha,
    children,
    membership: branchMembership(bySha, snap.branches),
    origin: originBranches(bySha, snap.branches, order),
    commitFiles: snap.commitFiles || {},
    indexed: !!snap.commitFiles,
    deps: null,
    contents: null,
    detailCache: new Map(),
    progress: () => {},
  };

  let depsJob = null;
  let indexJob = null;

  /** Full diff of one commit (cached). */
  kb.getDetail = async (sha) => {
    if (!kb.detailCache.has(sha)) {
      const p = client.commitDetail(sha).then((d) => {
        // Keep the per-commit file list in sync (API mode learns it here).
        if (!kb.commitFiles[sha]) kb.commitFiles[sha] = d.files.map(({ patch, ...rest }) => rest);
        return d;
      });
      kb.detailCache.set(sha, p);
      p.catch(() => kb.detailCache.delete(sha));
    }
    return kb.detailCache.get(sha);
  };

  kb.compare = (base, head) => client.compare(base, head);

  /** Git engine only: commits whose changes add or remove a piece of text (cached). Null in GitHub-API mode. */
  const codeSearches = new Map();
  kb.searchCode = client.searchCode ? (term) => {
    const key = String(term).toLowerCase();
    if (!codeSearches.has(key)) {
      const p = client.searchCode(term);
      codeSearches.set(key, p);
      p.catch(() => codeSearches.delete(key));
    }
    return codeSearches.get(key);
  } : null;

  /** Make sure we know which files every commit touched (instant in git mode). */
  kb.ensureIndex = async () => {
    if (kb.indexed) return;
    if (!indexJob) {
      indexJob = (client.indexCommits ? client.indexCommits(order, kb.commitFiles, (done, total) => kb.progress('index', done, total)) : Promise.resolve())
        .then(() => { kb.indexed = true; })
        .catch((e) => { indexJob = null; throw e; });
    }
    return indexJob;
  };

  /** Build the dependency model once (fetches source files on first use). */
  kb.ensureDeps = async (opts = {}) => {
    if (kb.deps && !opts.rebuild) return kb.deps;
    if (!depsJob || opts.rebuild) {
      depsJob = (async () => {
        if (!kb.contents) {
          const wanted = filesToFetch(snap.tree, client.maxSourceFiles || 2500);
          kb.progress('deps', 0, wanted.length);
          const res = await client.sources(wanted, (done, total) => kb.progress('deps', done, total));
          kb.contents = res.files;
          kb.skippedSources = res.skipped || [];
        }
        kb.deps = analyzeDependencies(snap.tree, kb.contents, opts);
        return kb.deps;
      })().catch((e) => { depsJob = null; throw e; });
    }
    return depsJob;
  };

  /** README and manifest files for the Snapshot tab (a handful of small files). */
  let profileJob = null;
  kb.ensureProfile = async () => {
    if (!profileJob) {
      profileJob = (async () => {
        const wanted = snapshotFiles(snap.tree).filter((p) => !(kb.contents && p in kb.contents));
        const got = wanted.length ? (await client.sources(wanted)).files : {};
        const contents = { ...got };
        for (const p of snapshotFiles(snap.tree)) if (kb.contents?.[p] != null) contents[p] = kb.contents[p];
        const stack = detectStack(snap.tree, contents);
        kb.profile = {
          contents,
          stack,
          stats: repoStats(snap, order),
          mix: languageMix(snap.tree),
          config: configFiles(snap.tree),
          docs: docsHealth(snap.tree, contents),
          entries: entryPoints(snap.tree, contents),
          purpose: purposeOf({ repo: snap.repo, tree: snap.tree, contents, stack }),
        };
        return kb.profile;
      })().catch((e) => { profileJob = null; throw e; });
    }
    return profileJob;
  };

  /** Time Machine: the file tree at any commit (cached). */
  const treeCache = new Map();
  kb.treeAt = (sha) => {
    if (!client.treeAt) return Promise.reject(new Error('Not available in this mode.'));
    if (!treeCache.has(sha)) {
      const p = client.treeAt(sha);
      treeCache.set(sha, p);
      p.catch(() => treeCache.delete(sha));
    }
    return treeCache.get(sha);
  };

  kb.chat = createChatEngine(kb);
  return kb;
}

// ===== repo-profile =====
// Snapshot, Purpose Finder, Stack Detector, Language Mix, Entry Points, Config Guide,
// Docs Health, Project Story, Feature Finder, File Story and Change Size.
// Pure functions: they only read the snapshot, so they are unit-tested in test.js.

const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const baseOf = (p) => p.slice(p.lastIndexOf('/') + 1);

/** Display language for the Language Mix (wider than the import parsers). */
const MIX_LANG = {
  js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', ts: 'TypeScript', tsx: 'TypeScript',
  vue: 'Vue', svelte: 'Svelte', astro: 'Astro', py: 'Python', ipynb: 'Jupyter Notebook', java: 'Java', kt: 'Kotlin',
  scala: 'Scala', cs: 'C#', go: 'Go', rs: 'Rust', php: 'PHP', rb: 'Ruby', swift: 'Swift', dart: 'Dart',
  c: 'C', h: 'C/C++ header', cpp: 'C++', cc: 'C++', cxx: 'C++', hpp: 'C/C++ header', ino: 'Arduino',
  css: 'CSS', scss: 'SCSS', sass: 'Sass', less: 'Less', html: 'HTML', htm: 'HTML', sh: 'Shell', bash: 'Shell',
  ps1: 'PowerShell', bat: 'Batch', sql: 'SQL', r: 'R', m: 'MATLAB/Objective-C', lua: 'Lua', ejs: 'EJS', hbs: 'Handlebars',
  pug: 'Pug', json: 'JSON', yml: 'YAML', yaml: 'YAML', toml: 'TOML', xml: 'XML', md: 'Markdown', mdx: 'MDX',
};
const DATA_LANGS = new Set(['JSON', 'YAML', 'TOML', 'XML', 'Markdown', 'MDX']);

/** Repository Snapshot numbers. */
export function repoStats(snap, order) {
  const tree = snap.tree || [];
  const folders = new Set();
  for (const f of tree) { let d = dirOf(f.path); while (d) { folders.add(d); d = dirOf(d); } }
  const people = new Map();
  for (const c of order) {
    const key = (c.author.email || c.author.name).toLowerCase();
    if (!people.has(key)) people.set(key, c.author.name);
  }
  const times = order.map((c) => Date.parse(c.authorDate)).filter(Number.isFinite);
  return {
    files: tree.length,
    folders: folders.size,
    bytes: tree.reduce((s, f) => s + (f.size || 0), 0),
    commits: order.length,
    merges: order.filter((c) => c.parents.length > 1).length,
    branches: snap.branches.length,
    tags: (snap.tags || []).length,
    contributors: new Set(people.values()).size,
    first: times.length ? new Date(Math.min(...times)).toISOString() : null,
    last: times.length ? new Date(Math.max(...times)).toISOString() : null,
  };
}

/** Language Mix: share of bytes per language (code and markup; data files listed separately). */
export function languageMix(tree) {
  const by = new Map();
  for (const f of tree) {
    if (isIgnoredPath(f.path)) continue;
    const lang = MIX_LANG[extOf(f.path)];
    if (!lang) continue;
    const e = by.get(lang) || { name: lang, bytes: 0, files: 0, data: DATA_LANGS.has(lang) };
    e.bytes += f.size || 1;
    e.files++;
    by.set(lang, e);
  }
  const all = [...by.values()];
  const code = all.filter((x) => !x.data);
  const total = code.reduce((s, x) => s + x.bytes, 0) || 1;
  const languages = code.map((x) => ({ ...x, percent: (x.bytes / total) * 100 })).sort((a, b) => b.bytes - a.bytes);
  return { languages, data: all.filter((x) => x.data).sort((a, b) => b.files - a.files) };
}

/** Small files worth reading for the Snapshot (README, manifests, a few Arduino sketches). */
export function snapshotFiles(tree) {
  const want = [];
  const docs = tree.filter((f) => /^readme(\.[a-z]+)?$/i.test(baseOf(f.path)) && !isIgnoredPath(f.path))
    .sort((a, b) => a.path.split('/').length - b.path.split('/').length).slice(0, 3);
  want.push(...docs.map((f) => f.path));
  const MANIFEST = /(^|\/)(package\.json|requirements\.txt|pyproject\.toml|Pipfile|setup\.py|pom\.xml|build\.gradle(\.kts)?|go\.mod|Cargo\.toml|composer\.json|Gemfile|platformio\.ini|pubspec\.yaml|library\.properties)$/;
  want.push(...tree.filter((f) => MANIFEST.test(f.path) && !isIgnoredPath(f.path) && (f.size || 0) < 200_000).slice(0, 12).map((f) => f.path));
  want.push(...tree.filter((f) => /\.(ino|cpp|c)$/i.test(f.path) && !isIgnoredPath(f.path) && (f.size || 0) < 100_000).slice(0, 6).map((f) => f.path));
  return [...new Set(want)];
}

// name: [label, kind]
const KNOWN_LIBS = {
  react: ['React', 'Front-end framework'], 'react-dom': null, next: ['Next.js', 'Full-stack framework'], vue: ['Vue', 'Front-end framework'],
  nuxt: ['Nuxt', 'Full-stack framework'], svelte: ['Svelte', 'Front-end framework'], '@sveltejs/kit': ['SvelteKit', 'Full-stack framework'],
  '@angular/core': ['Angular', 'Front-end framework'], 'solid-js': ['Solid', 'Front-end framework'], astro: ['Astro', 'Static site framework'],
  express: ['Express', 'Back-end framework'], fastify: ['Fastify', 'Back-end framework'], koa: ['Koa', 'Back-end framework'],
  hono: ['Hono', 'Back-end framework'], '@nestjs/core': ['NestJS', 'Back-end framework'], 'socket.io': ['Socket.IO', 'Real-time'],
  mongoose: ['Mongoose (MongoDB)', 'Database'], mongodb: ['MongoDB driver', 'Database'], pg: ['PostgreSQL driver', 'Database'],
  mysql2: ['MySQL driver', 'Database'], prisma: ['Prisma', 'Database'], '@prisma/client': ['Prisma', 'Database'], 'drizzle-orm': ['Drizzle ORM', 'Database'],
  sequelize: ['Sequelize', 'Database'], firebase: ['Firebase', 'Backend service'], '@supabase/supabase-js': ['Supabase', 'Backend service'],
  '@upstash/redis': ['Upstash Redis', 'Database'], tailwindcss: ['Tailwind CSS', 'Styling'], bootstrap: ['Bootstrap', 'Styling'],
  'styled-components': ['styled-components', 'Styling'], '@mui/material': ['Material UI', 'UI components'], 'framer-motion': ['Framer Motion', 'Animation'],
  axios: ['Axios', 'HTTP client'], 'react-router-dom': ['React Router', 'Routing'], redux: ['Redux', 'State'], '@reduxjs/toolkit': ['Redux Toolkit', 'State'],
  zustand: ['Zustand', 'State'], '@tanstack/react-query': ['TanStack Query', 'Data fetching'], zod: ['Zod', 'Validation'],
  vite: ['Vite', 'Build tool'], webpack: ['webpack', 'Build tool'], typescript: ['TypeScript', 'Language'], jest: ['Jest', 'Testing'],
  vitest: ['Vitest', 'Testing'], mocha: ['Mocha', 'Testing'], '@playwright/test': ['Playwright', 'Testing'], cypress: ['Cypress', 'Testing'],
  eslint: ['ESLint', 'Code quality'], prettier: ['Prettier', 'Code quality'], nodemon: ['nodemon', 'Dev tool'], dotenv: ['dotenv', 'Configuration'],
  cors: ['cors', 'Back-end middleware'], jsonwebtoken: ['JSON Web Tokens', 'Authentication'], bcrypt: ['bcrypt', 'Authentication'], bcryptjs: ['bcrypt', 'Authentication'],
  'next-auth': ['NextAuth', 'Authentication'], '@clerk/nextjs': ['Clerk', 'Authentication'], 'three': ['three.js', '3D graphics'], 'chart.js': ['Chart.js', 'Charts'],
  'd3': ['D3', 'Charts'], electron: ['Electron', 'Desktop app'], 'react-native': ['React Native', 'Mobile app'], expo: ['Expo', 'Mobile app'],
  notistack: ['notistack', 'UI components'], 'react-icons': ['React Icons', 'UI components'],
};
const KNOWN_PY = {
  django: ['Django', 'Back-end framework'], flask: ['Flask', 'Back-end framework'], fastapi: ['FastAPI', 'Back-end framework'],
  streamlit: ['Streamlit', 'Data app'], numpy: ['NumPy', 'Data science'], pandas: ['pandas', 'Data science'], matplotlib: ['Matplotlib', 'Charts'],
  scikit_learn: ['scikit-learn', 'Machine learning'], 'scikit-learn': ['scikit-learn', 'Machine learning'], torch: ['PyTorch', 'Machine learning'],
  tensorflow: ['TensorFlow', 'Machine learning'], opencv_python: ['OpenCV', 'Computer vision'], 'opencv-python': ['OpenCV', 'Computer vision'],
  requests: ['Requests', 'HTTP client'], sqlalchemy: ['SQLAlchemy', 'Database'], pytest: ['pytest', 'Testing'], pygame: ['Pygame', 'Games'],
  gitpython: ['GitPython', 'Git'], 'google-genai': ['Google Gen AI', 'AI'], openai: ['OpenAI SDK', 'AI'], anthropic: ['Anthropic SDK', 'AI'],
  pyserial: ['pySerial', 'Hardware'], 'rpi.gpio': ['RPi.GPIO', 'Hardware'], micropython: ['MicroPython', 'Hardware'],
};
const ARDUINO_LIBS = { 'Servo.h': 'Servo', 'Wire.h': 'Wire (I2C)', 'SPI.h': 'SPI', 'LiquidCrystal.h': 'LiquidCrystal (LCD)', 'LiquidCrystal_I2C.h': 'LCD over I2C',
  'SoftwareSerial.h': 'SoftwareSerial', 'DHT.h': 'DHT sensor', 'Adafruit_SSD1306.h': 'SSD1306 OLED', 'Adafruit_GFX.h': 'Adafruit GFX', 'NewPing.h': 'NewPing (ultrasonic)',
  'WiFi.h': 'Wi-Fi', 'ESP8266WiFi.h': 'ESP8266 Wi-Fi', 'Adafruit_NeoPixel.h': 'NeoPixel LEDs', 'SD.h': 'SD card', 'IRremote.h': 'IR remote', 'Stepper.h': 'Stepper motor',
  'AFMotor.h': 'Adafruit Motor Shield', 'RF24.h': 'nRF24 radio', 'LoRa.h': 'LoRa radio', 'TinyGPS++.h': 'GPS', 'MPU6050.h': 'MPU6050 IMU', 'Adafruit_BMP280.h': 'BMP280 sensor' };

const TOOL_FILES = [
  [/(^|\/)Dockerfile$|(^|\/)docker-compose\.ya?ml$/i, 'Docker', 'Deployment'],
  [/(^|\/)vercel\.json$/, 'Vercel', 'Hosting'], [/(^|\/)netlify\.toml$/, 'Netlify', 'Hosting'],
  [/^\.github\/workflows\//, 'GitHub Actions', 'Automation'], [/(^|\/)tailwind\.config\./, 'Tailwind CSS', 'Styling'],
  [/(^|\/)vite\.config\./, 'Vite', 'Build tool'], [/(^|\/)next\.config\./, 'Next.js', 'Full-stack framework'],
  [/(^|\/)platformio\.ini$/, 'PlatformIO', 'Hardware'], [/\.ino$/i, 'Arduino', 'Hardware'], [/(^|\/)manage\.py$/, 'Django', 'Back-end framework'],
  [/\.ipynb$/, 'Jupyter', 'Data science'], [/(^|\/)turbo\.json$/, 'Turborepo', 'Monorepo'], [/(^|\/)pnpm-workspace\.yaml$/, 'pnpm workspaces', 'Monorepo'],
  [/\.(kicad_pcb|kicad_sch|sch|brd)$/i, 'PCB design files', 'Hardware'], [/\.(stl|step|f3d)$/i, '3D/CAD models', 'Hardware'],
];

/** Stack Detector: frameworks, libraries and tools, each with the file that proves it. */
export function detectStack(tree, contents = {}) {
  const found = new Map();
  const add = (name, kind, evidence) => { if (!found.has(name)) found.set(name, { name, kind, evidence }); };
  for (const f of tree) {
    if (isIgnoredPath(f.path)) continue;
    for (const [re, name, kind] of TOOL_FILES) if (re.test(f.path)) add(name, kind, f.path);
  }
  for (const [path, text] of Object.entries(contents)) {
    const base = baseOf(path);
    if (base === 'package.json') {
      let pkg; try { pkg = JSON.parse(text); } catch { continue; }
      for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies })) {
        const k = KNOWN_LIBS[dep];
        if (k) add(k[0], k[1], path);
      }
      add('Node.js / npm', 'Runtime', path);
    } else if (/^(requirements\.txt|Pipfile|pyproject\.toml|setup\.py)$/.test(base)) {
      for (const m of text.matchAll(/^[\s"']*([A-Za-z0-9_.\-]+)/gm)) {
        const k = KNOWN_PY[m[1].toLowerCase()];
        if (k) add(k[0], k[1], path);
      }
      add('Python packages', 'Runtime', path);
    } else if (base === 'go.mod') add('Go modules', 'Runtime', path);
    else if (base === 'Cargo.toml') add('Cargo (Rust)', 'Runtime', path);
    else if (base === 'composer.json') { add('Composer (PHP)', 'Runtime', path); if (/laravel\/framework/.test(text)) add('Laravel', 'Back-end framework', path); }
    else if (base === 'Gemfile') { add('Bundler (Ruby)', 'Runtime', path); if (/['"]rails['"]/.test(text)) add('Ruby on Rails', 'Back-end framework', path); }
    else if (/^(pom\.xml|build\.gradle(\.kts)?)$/.test(base)) { add(base === 'pom.xml' ? 'Maven' : 'Gradle', 'Build tool', path); if (/spring-boot/.test(text)) add('Spring Boot', 'Back-end framework', path); if (/com\.android/.test(text)) add('Android', 'Mobile app', path); }
    else if (base === 'pubspec.yaml') add('Flutter / Dart', 'Mobile app', path);
    if (/\.(ino|cpp|c|h)$/i.test(path)) {
      for (const m of text.matchAll(/#include\s*[<"]([\w+.\/]+)[>"]/g)) {
        const lib = ARDUINO_LIBS[baseOf(m[1])];
        if (lib) add(lib, 'Hardware library', path);
      }
    }
  }
  const order = ['Full-stack framework', 'Front-end framework', 'Back-end framework', 'Mobile app', 'Desktop app', 'Hardware', 'Database', 'Backend service', 'Styling', 'UI components', 'Runtime', 'Language'];
  const rank = (k) => { const i = order.indexOf(k); return i < 0 ? 99 : i; };
  return [...found.values()].sort((a, b) => rank(a.kind) - rank(b.kind) || a.name.localeCompare(b.name));
}

const CONFIG_GUIDE = [
  [/(^|\/)package\.json$/, 'Lists the npm packages this project needs and the commands to run it (scripts).'],
  [/(^|\/)(requirements\.txt|Pipfile|pyproject\.toml)$/, 'Lists the Python packages this project needs.'],
  [/(^|\/)\.env\.(example|sample|template)$/, 'Shows which secret settings (API keys, passwords) you must provide. Copy it to .env.'],
  [/(^|\/)\.gitignore$/, 'Tells Git which files never to commit, such as dependencies and secrets.'],
  [/(^|\/)tsconfig[\w.-]*\.json$/, 'TypeScript compiler settings and path aliases.'],
  [/(^|\/)(vite|webpack|rollup|next|nuxt|svelte|astro)\.config\.\w+$/, 'Settings for the build tool or framework.'],
  [/(^|\/)(tailwind|postcss)\.config\.\w+$/, 'Styling configuration.'],
  [/(^|\/)\.?eslint(rc)?[\w.]*$|eslint\.config\.\w+$/, 'Code-style rules checked by ESLint.'],
  [/(^|\/)\.prettierrc[\w.]*$/, 'Formatting rules used by Prettier.'],
  [/(^|\/)vercel\.json$/, 'How the project is deployed on Vercel (routes, headers, functions).'],
  [/(^|\/)netlify\.toml$/, 'How the project is deployed on Netlify.'],
  [/(^|\/)Dockerfile$/, 'Recipe for building a Docker container image of the app.'],
  [/(^|\/)docker-compose\.ya?ml$/, 'Starts several containers together (for example app plus database).'],
  [/^\.github\/workflows\/.+\.ya?ml$/, 'GitHub Actions automation that runs on pushes or pull requests.'],
  [/(^|\/)platformio\.ini$/, 'Board, framework and libraries for a PlatformIO hardware project.'],
  [/(^|\/)(pom\.xml|build\.gradle(\.kts)?)$/, 'Java/Kotlin build settings and dependencies.'],
  [/(^|\/)(go\.mod|Cargo\.toml|composer\.json|Gemfile)$/, 'Dependencies for this language’s package manager.'],
  [/(^|\/)(turbo\.json|pnpm-workspace\.yaml|lerna\.json|nx\.json)$/, 'Monorepo setup: how the packages are built together.'],
  [/(^|\/)\.(nvmrc|node-version|python-version|tool-versions)$/, 'The exact runtime version the project expects.'],
  [/(^|\/)\.editorconfig$/, 'Editor settings such as indentation, shared by the team.'],
  [/(^|\/)(jest|vitest|playwright|cypress)\.config\.\w+$/, 'Settings for the test runner.'],
];

/** Config Guide: important configuration files with a one-line explanation. */
export function configFiles(tree) {
  const out = [];
  for (const f of tree) {
    if (isIgnoredPath(f.path) || f.path.split('/').length > 4) continue;
    const hit = CONFIG_GUIDE.find(([re]) => re.test(f.path));
    if (hit) out.push({ path: f.path, what: hit[1] });
  }
  return out.sort((a, b) => a.path.split('/').length - b.path.split('/').length || a.path.localeCompare(b.path)).slice(0, 40);
}

/** Docs Health: which documentation exists, with a score out of 100. */
export function docsHealth(tree, contents = {}) {
  const has = (re) => tree.find((f) => re.test(f.path) && !isIgnoredPath(f.path))?.path || null;
  const readmePath = tree.filter((f) => /^readme(\.[a-z]+)?$/i.test(f.path)).map((f) => f.path)[0] || null;
  const readme = readmePath ? contents[readmePath] || '' : '';
  const words = readme.replace(/<[^>]+>|!\[[^\]]*\]\([^)]*\)|[#>*_`|-]/g, ' ').split(/\s+/).filter(Boolean).length;
  const section = (re) => re.test(readme);
  const checks = [
    { id: 'readme', label: 'README at the top level', ok: !!readmePath, weight: 25, evidence: readmePath, tip: 'Add a README.md that says what the project does.' },
    { id: 'readme-length', label: 'README explains the project (150+ words)', ok: words >= 150, weight: 10, evidence: readmePath ? `${words} words` : null, tip: 'Describe the purpose, features and screenshots.' },
    { id: 'install', label: 'Setup or install steps', ok: section(/#+\s*(install|setup|getting started|quick ?start|how to run|usage|run)/i) || /npm (install|i)\b|pip install|git clone/i.test(readme), weight: 15, tip: 'Add a “Getting started” section with the exact commands.' },
    { id: 'license', label: 'Licence file', ok: !!has(/(^|\/)(LICEN[CS]E|COPYING)(\.\w+)?$/i), weight: 10, evidence: has(/(^|\/)(LICEN[CS]E|COPYING)(\.\w+)?$/i), tip: 'Add a LICENSE so others know how they may use the code.' },
    { id: 'gitignore', label: '.gitignore', ok: !!has(/(^|\/)\.gitignore$/), weight: 10, evidence: has(/(^|\/)\.gitignore$/), tip: 'Ignore node_modules, build output and .env files.' },
    { id: 'env', label: 'Example settings file (.env.example)', ok: !!has(/(^|\/)\.env\.(example|sample|template)$/), weight: 5, evidence: has(/(^|\/)\.env\.(example|sample|template)$/), tip: 'List required secrets without their values.' },
    { id: 'contributing', label: 'Contributing guide', ok: !!has(/(^|\/)CONTRIBUTING(\.\w+)?$/i), weight: 5, evidence: has(/(^|\/)CONTRIBUTING(\.\w+)?$/i), tip: 'Explain how others can help.' },
    { id: 'changelog', label: 'Changelog or releases notes', ok: !!has(/(^|\/)(CHANGELOG|HISTORY|RELEASES)(\.\w+)?$/i), weight: 5, evidence: has(/(^|\/)(CHANGELOG|HISTORY|RELEASES)(\.\w+)?$/i), tip: 'Record what changed in each version.' },
    { id: 'docs', label: 'Docs folder or wiki pages', ok: !!has(/^docs?\//i), weight: 5, evidence: has(/^docs?\//i), tip: 'Longer guides can live in a docs/ folder.' },
    { id: 'tests', label: 'Tests', ok: !!has(/(^|\/)(tests?|__tests__|spec)\/|\.(test|spec)\.\w+$|(^|\/)test_\w+\.py$/i), weight: 5, evidence: has(/(^|\/)(tests?|__tests__|spec)\/|\.(test|spec)\.\w+$|(^|\/)test_\w+\.py$/i), tip: 'Tests show the project works and keep it working.' },
    { id: 'ci', label: 'Automated checks (CI)', ok: !!has(/^\.github\/workflows\//), weight: 5, evidence: has(/^\.github\/workflows\//), tip: 'A GitHub Actions workflow can run tests on every push.' },
  ];
  const total = checks.reduce((s, c) => s + c.weight, 0);
  const score = Math.round((checks.filter((c) => c.ok).reduce((s, c) => s + c.weight, 0) / total) * 100);
  return { score, grade: score >= 80 ? 'Well documented' : score >= 55 ? 'Partly documented' : score >= 30 ? 'Thin documentation' : 'Barely documented', checks, readmePath, readmeWords: words };
}

const ENTRY_RULES = [
  [/^(src\/)?(index|main|app|server)\.(m?js|ts)$/i, 'Common start file for a Node.js app', 9],
  [/(^|\/)(server|app|index)\.(m?js|ts)$/i, 'Likely starts a server or app', 6],
  [/(^|\/)src\/(main|index)\.(jsx?|tsx?)$/i, 'Front-end entry: mounts the app into the page', 8],
  [/(^|\/)src\/App\.(jsx?|tsx?|vue|svelte)$/i, 'Root component of the user interface', 7],
  [/(^|\/)app\/(page|layout)\.(jsx?|tsx?)$/i, 'Next.js app router: first page and layout', 8],
  [/(^|\/)pages\/(index|_app)\.(jsx?|tsx?)$/i, 'Next.js pages router: home page / app wrapper', 7],
  [/^index\.html?$/i, 'The page a browser opens first', 8],
  [/^[\w-]+\/index\.html?$/i, 'The HTML page the front end is loaded into', 6],
  [/(^|\/)(main|app|__main__|run|manage)\.py$/i, 'Start file for a Python program', 8],
  [/\.ino$/i, 'Arduino sketch: setup() runs once, loop() forever', 9],
  [/(^|\/)src\/main\.(cpp|c)$/i, 'Firmware entry (PlatformIO)', 8],
  [/(^|\/)main\.go$/i, 'Go program entry (package main)', 8],
  [/(^|\/)src\/main\.rs$/i, 'Rust binary entry', 8],
  [/(^|\/)Program\.cs$/i, '.NET program entry', 8],
  [/(^|\/)(Main|Application)\.java$/i, 'Java application entry', 7],
  [/(^|\/)lib\/main\.dart$/i, 'Flutter app entry', 8],
];

/** Entry Points: where the program most likely starts, with the reason. */
export function entryPoints(tree, contents = {}) {
  const out = new Map();
  const add = (path, why, score) => { if (!out.has(path) || out.get(path).score < score) out.set(path, { path, why, score }); };
  const paths = new Set(tree.map((f) => f.path));
  for (const f of tree) {
    if (isIgnoredPath(f.path) || /(^|\/)(tests?|__tests__|examples?|docs?)\//i.test(f.path)) continue;
    for (const [re, why, score] of ENTRY_RULES) if (re.test(f.path)) { add(f.path, why, score - f.path.split('/').length * 0.3); break; }
  }
  for (const [path, text] of Object.entries(contents)) {
    if (baseOf(path) !== 'package.json') continue;
    let pkg; try { pkg = JSON.parse(text); } catch { continue; }
    const dir = dirOf(path);
    const resolve = (p) => joinPath(dir, String(p).replace(/^\.\//, ''));
    if (pkg.main && paths.has(resolve(pkg.main))) add(resolve(pkg.main), `“main” in ${path}`, 10);
    const start = pkg.scripts?.start || pkg.scripts?.dev || '';
    const m = start.match(/(?:node|nodemon|tsx|ts-node|bun)\s+([\w./-]+\.(?:m?js|ts))/);
    if (m && paths.has(resolve(m[1]))) add(resolve(m[1]), `Run by “npm ${pkg.scripts?.start ? 'start' : 'run dev'}” in ${path}`, 11);
  }
  return [...out.values()].sort((a, b) => b.score - a.score).slice(0, 8);
}

/** Plain text of a README: no badges, HTML, links or code blocks. */
export function readmeText(md = '') {
  return md.replace(/```[\s\S]*?```/g, ' ').replace(/<[^>]+>/g, ' ').replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^#+\s*/gm, '').replace(/[*_`>|]/g, '').replace(/[ \t]+/g, ' ');
}

/** Purpose Finder: what kind of project this is and what it is for. */
export function purposeOf({ repo = {}, tree = [], contents = {}, stack = [] }) {
  const readmePath = tree.filter((f) => /^readme(\.[a-z]+)?$/i.test(f.path)).map((f) => f.path)[0];
  const paras = readmeText(contents[readmePath] || '').split(/\n\s*\n/).map((p) => p.replace(/\s+/g, ' ').trim())
    .filter((p) => p.length > 40 && !/^(table of contents|contents|license|installation)/i.test(p) && (p.match(/[a-z]/gi) || []).length > p.length * 0.5);
  const kinds = new Set(stack.map((s) => s.kind));
  const names = new Set(stack.map((s) => s.name));
  const has = (re) => tree.some((f) => re.test(f.path) && !isIgnoredPath(f.path));
  const signals = [];
  let kind;
  // Firmware must be a real share of the code: one stray sketch does not make a web app an electronics project.
  const codeFiles = tree.filter((f) => !isIgnoredPath(f.path) && /\.(ino|c|cpp|h|hpp|py|js|jsx|ts|tsx|java|go|rs|cs|php|rb|kt)$/i.test(f.path));
  const firmware = codeFiles.filter((f) => /\.(ino|c|cpp|h|hpp)$/i.test(f.path)).length;
  const mostlyFirmware = firmware > 0 && firmware >= codeFiles.length * 0.3;
  if ((names.has('Arduino') && mostlyFirmware) || names.has('PlatformIO') || kinds.has('Hardware library')) { kind = 'an electronics / microcontroller project'; signals.push('Arduino or firmware files'); }
  else if (kinds.has('Mobile app')) { kind = 'a mobile app'; signals.push('mobile framework in the dependencies'); }
  else if (kinds.has('Full-stack framework')) { kind = 'a full-stack web app'; signals.push(`${stack.find((s) => s.kind === 'Full-stack framework').name} framework`); }
  else if (kinds.has('Front-end framework') && kinds.has('Back-end framework')) { kind = 'a full-stack web app with a separate front end and back end'; signals.push('both front-end and back-end frameworks'); }
  else if (kinds.has('Back-end framework')) { kind = 'a back-end server or API'; signals.push(`${stack.find((s) => s.kind === 'Back-end framework').name} server`); }
  else if (kinds.has('Front-end framework')) { kind = 'a front-end web app'; signals.push(`${stack.find((s) => s.kind === 'Front-end framework').name} user interface`); }
  else if (has(/\.ipynb$/)) { kind = 'a data science or notebook project'; signals.push('Jupyter notebooks'); }
  else if (kinds.has('Monorepo')) { kind = 'a monorepo of several packages'; signals.push('workspace configuration'); }
  else if (has(/\.html?$/i) && !has(/\.(py|java|go|rs|cs)$/)) { kind = 'a static website'; signals.push('HTML pages'); }
  else if (has(/\.py$/)) { kind = 'a Python program'; signals.push('Python source files'); }
  else kind = 'a software project';
  if (kinds.has('Database')) signals.push(`stores data with ${stack.find((s) => s.kind === 'Database').name}`);
  if (has(/(^|\/)(cli|bin)\//i)) signals.push('has a command-line tool');
  const sentences = [];
  if (repo.description) sentences.push(repo.description.trim().replace(/([^.!?])$/, '$1.'));
  if (paras[0]) sentences.push(paras[0].length > 420 ? `${paras[0].slice(0, 400).replace(/\s\S*$/, '')}…` : paras[0]);
  return { kind, signals, description: repo.description || null, readmeIntro: paras[0] || null, topics: repo.topics || [],
    summary: `This looks like ${kind}${signals.length ? `: ${signals.join(', ')}` : ''}.` };
}

/** Change Size: total lines changed in a commit, with a label. */
export function changeSize(files = []) {
  const lines = files.reduce((s, f) => s + (f.additions || 0) + (f.deletions || 0), 0);
  const label = !files.length ? 'unknown' : lines <= 10 ? 'tiny' : lines <= 60 ? 'small' : lines <= 300 ? 'medium' : lines <= 1500 ? 'large' : 'huge';
  return { lines, files: files.length, label };
}

/** One plain-English line for any commit, from its message and changed files (no diff needed). */
export function commitOneLiner(c, files) {
  const cls = classifyMessage(c.message, c.parents.length);
  const subject = cleanSubject(c.message, c.parents.length);
  if (!files) return `${TYPE_INFO[cls.type].label}: ${subject}`;
  const added = files.filter((f) => f.status === 'added').length;
  const removed = files.filter((f) => f.status === 'removed').length;
  const dirs = [...new Set(files.map((f) => dirOf(f.path) || 'the top level'))];
  const where = dirs.length === 1 ? (dirs[0] === 'the top level' ? ' at the top level' : ` in ${dirs[0]}`) : dirs.length <= 3 ? ` in ${dirs.join(', ')}` : ` across ${dirs.length} folders`;
  const parts = [];
  if (added) parts.push(`adds ${added} file${added > 1 ? 's' : ''}`);
  if (removed) parts.push(`removes ${removed}`);
  const edited = files.length - added - removed;
  if (edited) parts.push(`edits ${edited}${added || removed ? '' : ` file${edited > 1 ? 's' : ''}`}`);
  const size = changeSize(files);
  const what = parts.length ? `${parts.join(', ')}${where}` : 'no file changes';
  return `${TYPE_INFO[cls.type].label}: ${subject.replace(/[.!]$/, '')}. ${what[0].toUpperCase()}${what.slice(1)} (${size.label}, ${size.lines} line${size.lines === 1 ? '' : 's'}).`.replace(/\.\. /, '. ');
}

const monthKey = (iso) => iso.slice(0, 7);
const monthName = (key) => new Date(`${key}-01T00:00:00Z`).toLocaleString('en', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** Project Story: the history as chapters, oldest first, with how it began and what changed last. */
export function projectStory(order, commitFiles = {}) {
  const asc = [...order].sort((a, b) => Date.parse(a.authorDate) - Date.parse(b.authorDate));
  if (!asc.length) return { chapters: [], origins: null, latest: [], biggest: [], months: [] };
  const first = asc[0];
  const day0 = Date.parse(first.authorDate);
  const firstDay = asc.filter((c) => Date.parse(c.authorDate) - day0 < 86_400_000);
  const firstFiles = [...new Set(firstDay.flatMap((c) => (commitFiles[c.sha] || []).filter((f) => f.status === 'added' && !isLockfile(f.path)).map((f) => f.path)))];
  const origins = { commit: first, firstDay, files: firstFiles, authors: [...new Set(firstDay.map((c) => c.author.name))] };

  // A chapter ends when a branch is merged, after a quiet gap of 10+ days, or when the month changes.
  const chapters = [];
  let cur = null;
  for (const c of asc) {
    const t = Date.parse(c.authorDate);
    if (!cur || cur.closed || t - cur.end > 10 * 86_400_000 || monthKey(c.authorDate) !== monthKey(new Date(cur.start).toISOString())) {
      cur = { start: t, end: t, commits: [] };
      chapters.push(cur);
    }
    cur.end = t;
    cur.commits.push(c);
    if (c.parents.length > 1 && asc.length > 12) cur.closed = true;
  }
  // Fold one-commit chapters into the previous one so the story stays readable.
  for (let i = chapters.length - 1; i > 0; i--) {
    if (chapters[i].commits.length < 2 && chapters.length > 3) {
      chapters[i - 1].commits.push(...chapters[i].commits);
      chapters[i - 1].end = chapters[i].end;
      chapters.splice(i, 1);
    }
  }
  for (const ch of chapters) {
    const types = new Map();
    const dirs = new Map();
    let lines = 0;
    for (const c of ch.commits) {
      const ty = classifyMessage(c.message, c.parents.length).type;
      types.set(ty, (types.get(ty) || 0) + 1);
      for (const f of commitFiles[c.sha] || []) {
        const d = f.path.split('/')[0] + (f.path.includes('/') ? '/' : '');
        dirs.set(d, (dirs.get(d) || 0) + 1);
        lines += (f.additions || 0) + (f.deletions || 0);
      }
    }
    const top = [...types].filter(([t]) => t !== 'merge' && t !== 'other').sort((a, b) => b[1] - a[1])[0]?.[0];
    const area = [...dirs].sort((a, b) => b[1] - a[1])[0]?.[0];
    const verbs = { feat: 'New features', fix: 'Fixing bugs', docs: 'Writing documentation', style: 'Polishing the look', refactor: 'Reorganising code', test: 'Adding tests', build: 'Updating dependencies', init: 'Setting up the project', chore: 'Housekeeping', perf: 'Making it faster', revert: 'Undoing changes' };
    const mergeMsg = ch.commits.filter((c) => c.parents.length > 1).map((c) => c.message.match(/from [\w.-]+\/([\w./-]+)|branch '([\w./-]+)'/)).find(Boolean);
    const merged = mergeMsg ? (mergeMsg[1] || mergeMsg[2]) : null;
    ch.title = `${verbs[top] || 'Steady work'}${area && area !== '(top level)' ? ` in ${area}` : ''}${merged ? `, then merging ${merged}` : ''}`;
    ch.merged = merged;
    ch.from = new Date(ch.start).toISOString();
    ch.to = new Date(ch.end).toISOString();
    ch.authors = [...new Set(ch.commits.map((c) => c.author.name))];
    ch.merges = ch.commits.filter((c) => c.parents.length > 1).length;
    ch.features = types.get('feat') || 0;
    ch.fixes = types.get('fix') || 0;
    ch.lines = lines;
  }
  const biggest = asc.filter((c) => commitFiles[c.sha] && c.parents.length < 2)
    .map((c) => ({ commit: c, size: changeSize(commitFiles[c.sha]) })).sort((a, b) => b.size.lines - a.size.lines).slice(0, 5);
  const months = [];
  const counts = new Map();
  for (const c of asc) counts.set(monthKey(c.authorDate), (counts.get(monthKey(c.authorDate)) || 0) + 1);
  for (const [key, n] of counts) months.push({ key, label: monthName(key), commits: n });
  // Short projects: one bar per day instead of per month.
  const spanDays = (Date.parse(asc.at(-1).authorDate) - day0) / 86_400_000;
  if (spanDays <= 62) {
    months.length = 0;
    for (let t = Date.parse(asc[0].authorDate.slice(0, 10)); t <= Date.parse(asc.at(-1).authorDate.slice(0, 10)); t += 86_400_000) {
      const key = new Date(t).toISOString().slice(0, 10);
      months.push({ key, label: new Date(t).toLocaleDateString('en', { month: 'short', day: 'numeric', timeZone: 'UTC' }), commits: asc.filter((c) => c.authorDate.slice(0, 10) === key).length, daily: true });
    }
  }
  return { origins, chapters, latest: asc.slice(-6).reverse(), biggest, months, first: asc[0], last: asc.at(-1) };
}

/** Recent activity (Pulse): the last `days` days of work, counted back from the newest commit. */
export function pulse(order, commitFiles = {}, { days = 30, now = Date.now() } = {}) {
  const newest = order.length ? Math.max(...order.map((c) => Date.parse(c.authorDate))) : now;
  const since = newest - days * 86_400_000;
  const recent = order.filter((c) => Date.parse(c.authorDate) >= since);
  const files = new Map();
  for (const c of recent) for (const f of commitFiles[c.sha] || []) if (!isLockfile(f.path)) files.set(f.path, (files.get(f.path) || 0) + 1);
  const idleDays = Math.max(0, Math.floor((now - newest) / 86_400_000));
  return { days, commits: recent.length, recent, authors: [...new Set(recent.map((c) => c.author.name))], types: typeMix(recent),
    topFiles: [...files].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([path, n]) => ({ path, n })),
    lastCommitAt: new Date(newest).toISOString(), idleDays, status: idleDays <= 30 ? 'active' : idleDays <= 180 ? 'quiet' : 'inactive' };
}

const FIND_STOP = new Set(['when', 'was', 'were', 'the', 'a', 'an', 'is', 'did', 'does', 'feature', 'added', 'add', 'introduced', 'first', 'which', 'commit', 'in', 'of', 'to', 'for', 'and', 'what', 'how', 'it', 'this', 'that', 'where', 'who', 'created', 'implemented']);

/** Feature Finder: the earliest commit that introduced something, plus related commits. */
export function findFeature(query, order, commitFiles = {}) {
  const terms = String(query || '').toLowerCase().split(/[^a-z0-9_.-]+/).filter((w) => w.length > 1 && !FIND_STOP.has(w));
  if (!terms.length) return { terms, matches: [], earliest: null };
  const stems = terms.map(stem);
  const scored = [];
  for (const c of order) {
    const msg = c.message.toLowerCase();
    const words = new Set(msg.split(/[^a-z0-9_.-]+/).map(stem));
    let score = 0;
    const why = [];
    stems.forEach((s, i) => { if (words.has(s) || msg.includes(terms[i])) { score += 3; why.push(`message mentions “${terms[i]}”`); } });
    const files = commitFiles[c.sha] || [];
    for (const f of files) {
      const p = f.path.toLowerCase();
      const hit = terms.find((t) => p.includes(t));
      if (hit) { score += f.status === 'added' ? 4 : 1; why.push(`${f.status === 'added' ? 'adds' : 'changes'} ${f.path}`); break; }
    }
    if (score >= 3 || (score >= 4 && terms.length === 1)) scored.push({ commit: c, score, why: [...new Set(why)] });
  }
  const best = scored.length ? Math.max(...scored.map((s) => s.score)) : 0;
  const strong = scored.filter((s) => s.score >= Math.max(3, best * 0.5));
  strong.sort((a, b) => Date.parse(a.commit.authorDate) - Date.parse(b.commit.authorDate));
  return { terms, matches: strong, earliest: strong[0] || null };
}

/** File Story: every commit that touched a file (following renames), oldest first. */
export function fileStory(path, order, commitFiles = {}) {
  const asc = [...order].sort((a, b) => Date.parse(a.authorDate) - Date.parse(b.authorDate));
  const names = new Set([path]);
  // Walk newest → oldest so earlier names are learned before older commits are checked.
  const touched = [];
  for (let i = asc.length - 1; i >= 0; i--) {
    const c = asc[i];
    const f = (commitFiles[c.sha] || []).find((x) => names.has(x.path) || (x.oldPath && names.has(x.oldPath)));
    if (!f) continue;
    if (f.oldPath) names.add(f.oldPath);
    touched.push({ commit: c, change: f });
  }
  touched.reverse();
  const authors = new Map();
  let added = 0; let removed = 0;
  for (const t of touched) {
    authors.set(t.commit.author.name, (authors.get(t.commit.author.name) || 0) + 1);
    added += t.change.additions || 0; removed += t.change.deletions || 0;
  }
  const created = touched.find((t) => t.change.status === 'added') || null;
  const types = typeMix(touched.map((t) => t.commit));
  const parts = [];
  if (touched.length) {
    parts.push(`${baseOf(path)} was ${created ? `created in ${fmtDay(created.commit.authorDate)} by ${created.commit.author.name}` : `first seen in ${fmtDay(touched[0].commit.authorDate)}`}`);
    parts.push(`and changed in ${touched.length} commit${touched.length > 1 ? 's' : ''} (+${added} / −${removed} lines)`);
    const fixes = types.find((t) => t.type === 'fix');
    if (fixes) parts.push(`, including ${fixes.count} bug fix${fixes.count > 1 ? 'es' : ''}`);
    if (names.size > 1) parts.push(`. It was renamed from ${[...names].filter((n) => n !== path).join(', ')}`);
  }
  return { path, touched, created, authors: [...authors].sort((a, b) => b[1] - a[1]).map(([name, n]) => ({ name, n })), added, removed, names: [...names],
    summary: touched.length ? `${parts.join(' ').replace(' ,', ',').replace(' .', '.')}.` : `No loaded commit changed ${path}.` };
}
const fmtDay = (iso) => new Date(iso).toLocaleDateString('en', { year: 'numeric', month: 'short', day: 'numeric' });

/** Nested folder tree for the File Explorer. */
export function buildFileTree(tree) {
  const root = { name: '', path: '', dirs: new Map(), files: [], count: 0, size: 0 };
  for (const f of tree) {
    const parts = f.path.split('/');
    let node = root;
    node.count++; node.size += f.size || 0;
    for (let i = 0; i < parts.length - 1; i++) {
      const p = parts.slice(0, i + 1).join('/');
      if (!node.dirs.has(parts[i])) node.dirs.set(parts[i], { name: parts[i], path: p, dirs: new Map(), files: [], count: 0, size: 0 });
      node = node.dirs.get(parts[i]);
      node.count++; node.size += f.size || 0;
    }
    node.files.push({ name: parts.at(-1), path: f.path, size: f.size || 0 });
  }
  return root;
}

/** Compare two branches: commits only on each side and whether they have diverged. */
export function compareBranches(bySha, order, a, b) {
  const ancA = ancestors(bySha, [a]);
  const ancB = ancestors(bySha, [b]);
  const onlyA = order.filter((c) => ancA.has(c.sha) && !ancB.has(c.sha));
  const onlyB = order.filter((c) => ancB.has(c.sha) && !ancA.has(c.sha));
  const base = order.find((c) => ancA.has(c.sha) && ancB.has(c.sha)) || null;
  return { onlyA, onlyB, base, same: !onlyA.length && !onlyB.length, aContainsB: !onlyB.length, bContainsA: !onlyA.length };
}
