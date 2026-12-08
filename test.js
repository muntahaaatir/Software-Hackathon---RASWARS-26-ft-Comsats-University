/** RepoLens unit tests — run with: npm test (Node 22+). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRepoUrl } from './js/core.js';
import { indexCommits, findCommit, topoSort, ancestors, branchMembership, rangeCommits, describeMerge, layoutLanes, originBranches, TYPE_INFO, subjectOf, bodyOf, classifyMessage, cleanSubject, extractReason, AREA_LABEL, isLockfile, fileArea, analyzePatch, sizeLabel, explainCommit, summarizeRange, LANG_BY_EXT, LANG_NAME, extOf, langOf, isIgnoredPath, filesToFetch, joinPath, stripCComments, parseJsonc, extractImports, packageName, createResolver, detectModules, moduleLabel, analyzeDependencies, findCycles, stem, tokenize, expandQuery, BM25, detectIntents, extractEntities, topicOf, GLOSSARY, lookupTerm, LESSONS, FIXES, CHEATSHEET, explainCommand, scoreCommitMessage, hotspots, coChange, contributors, ownership, activityByWeek, findEntryPoints, learningPath, typeMix, DEFAULT_RUBRIC, gradeRepository, createChatEngine, buildEvidence, verifyReferences, buildKnowledge } from './js/analysis.js';

// ----- url -----
{
test('accepts the common ways people paste a repo', () => {
  for (const input of [
    'https://github.com/JosephDoUrden/Book-Store-Project',
    'https://github.com/JosephDoUrden/Book-Store-Project.git',
    'github.com/JosephDoUrden/Book-Store-Project',
    'https://www.github.com/JosephDoUrden/Book-Store-Project/tree/main/backend',
    'git@github.com:JosephDoUrden/Book-Store-Project.git',
    'JosephDoUrden/Book-Store-Project',
  ]) {
    const r = parseRepoUrl(input);
    assert.equal(r.valid, true, input);
    assert.equal(r.fullName, 'JosephDoUrden/Book-Store-Project');
  }
});

test('rejects invalid links with a reason', () => {
  for (const input of ['', 'https://gitlab.com/a/b', 'https://github.com/onlyowner', 'https://github.com/settings/profile', 'not a url', 'https://github.com/-bad-/repo', 'https://gist.github.com/x/y']) {
    const r = parseRepoUrl(input);
    assert.equal(r.valid, false, input);
    assert.ok(r.reason.length > 10);
  }
});
}

// ----- graph -----
{
// A small history:  a ← b ← d (merge of b and c) ← e ;  a ← c (feature branch)
const t = (n) => `2024-01-0${n}T00:00:00Z`;
const mk = (sha, parents, n, message = sha) => ({ sha, parents, authorDate: t(n), committerDate: t(n), message, author: { name: 'x' } });
const commits = [
  mk('a', [], 1), mk('b', ['a'], 2), mk('c', ['a'], 3, 'add feature'),
  mk('d', ['b', 'c'], 4, "Merge branch 'feature'"), mk('e', ['d'], 5),
];

test('topological order puts children before parents', () => {
  const order = topoSort(commits).map((c) => c.sha);
  assert.deepEqual(order[0], 'e');
  for (const c of commits) for (const p of c.parents) assert.ok(order.indexOf(c.sha) < order.indexOf(p));
});

test('a merge draws an edge to every parent', () => {
  const order = topoSort(commits);
  const { segments, nodes, laneCount } = layoutLanes(order);
  const d = nodes.get('d');
  const fromD = segments.filter((s) => s.fromRow === d.row && s.fromOff === 0.5);
  assert.equal(fromD.length, 2);
  assert.ok(laneCount >= 2);
});

test('range a..d contains b, c and d', () => {
  const order = topoSort(commits);
  const { bySha } = indexCommits(order);
  assert.deepEqual(rangeCommits(bySha, order, 'a', 'd').map((c) => c.sha).sort(), ['b', 'c', 'd']);
  const m = describeMerge(bySha, order, bySha.get('d'));
  assert.equal(m.from, 'feature');
  assert.deepEqual(m.brought.map((c) => c.sha), ['c']);
});

test('branch membership follows ancestry', () => {
  const { bySha } = indexCommits(commits);
  const mem = branchMembership(bySha, [{ name: 'main', sha: 'e' }, { name: 'feature', sha: 'c' }]);
  assert.deepEqual(mem.get('c'), ['main', 'feature']);
  assert.deepEqual(mem.get('b'), ['main']);
});
}

// ----- explain -----
{
test('classifies conventional and informal messages', () => {
  assert.equal(classifyMessage('feat(auth): add login').type, 'feat');
  assert.equal(classifyMessage('fix: crash on empty cart').type, 'fix');
  assert.equal(classifyMessage('ADDED: Edit Book in React').type, 'feat');
  assert.equal(classifyMessage('UPDATE: README.md').type, 'docs');
  assert.equal(classifyMessage('Merge pull request #5 from user/card', 2).type, 'merge');
});

test('only reports a reason when the message states one', () => {
  assert.equal(extractReason('Add book modal'), null);
  assert.match(extractReason('Add retry to uploads because the API times out'), /because the API times out/);
  assert.match(extractReason('Debounce search so that typing stays fast'), /so that typing/);
});

test('explains a commit from its real diff', () => {
  const commit = { sha: 'x', parents: ['p'], message: 'Add book modal', authorDate: '2024-01-01' };
  const detail = { files: [
    { path: 'src/components/BookModal.jsx', status: 'added', additions: 20, deletions: 0, patch: '+const BookModal = ({ book }) => {\n+  return null;\n+};' },
    { path: 'package.json', status: 'modified', additions: 1, deletions: 0, patch: '+    "notistack": "^3.0.1",' },
  ] };
  const ex = explainCommit(commit, detail);
  assert.match(ex.summary, /adds 1 new file/);
  assert.deepEqual(ex.symbols.added, ['BookModal']);
  assert.deepEqual(ex.deps.added, ['notistack']);
  assert.equal(ex.reason, null);
  assert.match(ex.reasonNote, /doesn't say why/);
});

test('summarises a range without inventing reasons', () => {
  const commits = [
    { sha: 'b', parents: ['a'], message: 'feat: add search', author: { name: 'Ali' }, authorDate: '2024-01-02' },
    { sha: 'a', parents: ['z'], message: 'docs: update readme', author: { name: 'Sara' }, authorDate: '2024-01-01' },
  ];
  const commitFiles = { a: [{ path: 'README.md', status: 'modified', additions: 2, deletions: 1 }], b: [{ path: 'src/search.js', status: 'added', additions: 30, deletions: 0 }] };
  const rs = summarizeRange({ commits, commitFiles });
  assert.match(rs.summary, /2 commits by 2 people/);
  assert.equal(rs.reasons.length, 0);
});
}

// ----- deps -----
{
test('extracts imports in JS, Python and Java', () => {
  assert.deepEqual(extractImports('js', "import a from './a';\nconst b = require('../b');\n// import x from 'no'\nexport * from './c';").map((i) => i.spec).sort(), ['../b', './a', './c']);
  assert.deepEqual(extractImports('py', 'from .models import Book, Author\nimport os, app.utils as u').map((i) => i.spec), ['.models', 'os', 'app.utils']);
  assert.equal(extractImports('java', 'package com.x;\nimport com.x.service.BookService;\n').at(0).spec, 'com.x.service.BookService');
});

test('builds module edges from real imports and HTTP calls', () => {
  const contents = {
    'backend/index.js': "import express from 'express';\nimport booksRoute from './routes/booksRoute.js';\nconst app = express();\napp.use('/books', booksRoute);",
    'backend/routes/booksRoute.js': "import express from 'express';\nimport { Book } from '../models/bookModel.js';\nconst router = express.Router();\nrouter.get('/:id', () => {});\nexport default router;",
    'backend/models/bookModel.js': "import mongoose from 'mongoose';\nexport const Book = 1;",
    'frontend/src/pages/Show.jsx': "import axios from 'axios';\nimport Spinner from '../components/Spinner';\naxios.get(`http://localhost:5555/books/${id}`);",
    'frontend/src/components/Spinner.jsx': 'export default function Spinner() { return null; }',
    'frontend/src/main.jsx': "import Show from './pages/Show';",
  };
  const tree = Object.keys(contents).map((path) => ({ path, size: contents[path].length }));
  const model = analyzeDependencies(tree, contents);
  const edge = (a, b) => model.fileEdges.find((e) => e.from === a && e.to === b);
  assert.ok(edge('backend/routes/booksRoute.js', 'backend/models/bookModel.js'));
  assert.ok(edge('frontend/src/pages/Show.jsx', 'frontend/src/components/Spinner.jsx'));
  const http = edge('frontend/src/pages/Show.jsx', 'backend/routes/booksRoute.js');
  assert.equal(http?.kind, 'http');
  assert.ok(model.modules.find((m) => m.id.endsWith('pages')).dependsOn.length >= 1);
});
}

// ----- chat -----
{
const commits = [
  { sha: '1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', parents: [], message: 'Initial commit', author: { name: 'Ali', email: '' }, authorDate: '2024-01-01T00:00:00Z', committerDate: '2024-01-01T00:00:00Z' },
  { sha: '2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', parents: ['1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'], message: 'Add retry logic for uploads', author: { name: 'Sara', email: '' }, authorDate: '2024-01-02T00:00:00Z', committerDate: '2024-01-02T00:00:00Z' },
];
const order = topoSort(commits);
const { bySha, children } = indexCommits(order);
const snap = { repo: { fullName: 'a/b', defaultBranch: 'main' }, branches: [{ name: 'main', sha: commits[1].sha, isDefault: true }], tags: [], tree: [{ path: 'src/upload.js', size: 10 }] };
const commitFiles = { [commits[0].sha]: [{ path: 'README.md', status: 'added', additions: 1, deletions: 0 }], [commits[1].sha]: [{ path: 'src/upload.js', status: 'added', additions: 20, deletions: 0 }] };
const kb = { snap, order, bySha, children, membership: branchMembership(bySha, snap.branches), origin: originBranches(bySha, snap.branches, order), commitFiles, deps: null, contents: {}, ensureDeps: async () => null, ensureIndex: async () => {}, getDetail: async (sha) => ({ files: commitFiles[sha] }), compare: async () => null };
kb.chat = createChatEngine(kb);

test('tokenizer splits identifiers', () => {
  assert.deepEqual(tokenize('getUserName booksRoute.js'), ['user', 'name', 'book', 'rout', 'js']); // "get" is a stop word
});

test('detects intents', () => {
  assert.equal(detectIntents('When was the retry feature added?')[0].intent, 'when_added');
  assert.equal(detectIntents('Why did they use MongoDB?')[0].intent, 'why');
});

test('finds the commit that added a feature without a selection', async () => {
  const a = await kb.chat.ask('When was the retry feature added?');
  assert.match(a.text, /2222222/);
  assert.match(a.text, /Sara/);
});

test('says so when the repository cannot answer', async () => {
  const a = await kb.chat.ask('When was the payment feature added?');
  assert.match(a.text, /found nothing/);
  const why = await kb.chat.ask('Why was retry added?');
  assert.match(why.text, /none of their messages explains why/i);
});

test('flags invented commit references from an LLM', () => {
  const r = verifyReferences('See [2222222] and [deadbee].', kb);
  assert.equal(r.invented, 1);
  assert.match(r.text, /\[\[c:2222222b/);
});
}

// ----- grading -----
{
test('commit message coach rewards specific messages', () => {
  assert.ok(scoreCommitMessage('Fix crash when the book list is empty').score >= 90);
  assert.ok(scoreCommitMessage('update').score < 50);
});

test('command explainer warns about destructive commands', () => {
  assert.match(explainCommand('git reset --hard HEAD~1').warning, /Danger/);
  assert.equal(explainCommand('git status').warning, null);
});

test('grading flags last-minute single-person work', () => {
  const day = (d, h) => `2024-03-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00Z`;
  const commits = Array.from({ length: 6 }, (_, i) => ({ sha: `s${i}`, parents: i ? [`s${i - 1}`] : [], message: 'update', author: { name: 'Ali' }, authorDate: day(10, 10 + i) }));
  const g = gradeRepository({ commits, tree: [{ path: 'index.js' }], branches: [{}] }, { minCommits: 10, minDays: 3, teamSize: 2, minMessageScore: 60, deadline: null, require: { readme: true, gitignore: false, tests: false, license: false } });
  assert.ok(g.flags.includes('Last-minute work'));
  assert.ok(g.score < 40);
  assert.equal(g.has.readme, false);
});
}

// ----- repo profile (Snapshot, Story, Feature Finder, File Story) -----
{
const P = await import('./js/analysis.js');
const tree = [
  { path: 'README.md', size: 900 }, { path: '.gitignore', size: 20 }, { path: 'package.json', size: 300 },
  { path: 'server.js', size: 4000 }, { path: 'public/index.html', size: 1000 }, { path: 'public/style.css', size: 1000 },
  { path: 'robot/robot.ino', size: 2000 }, { path: 'node_modules/x/index.js', size: 99999 },
];
const contents = {
  'README.md': '# Line bot\n\n![badge](x.svg)\n\nA line follower robot with a small Express dashboard that shows sensor readings live.\n\n## Getting started\n\nnpm install',
  'package.json': JSON.stringify({ main: 'server.js', scripts: { start: 'node server.js' }, dependencies: { express: '^4' } }),
  'robot/robot.ino': '#include <Servo.h>\n#include "NewPing.h"\nvoid setup(){}\nvoid loop(){}',
};
const day = (d) => `2026-01-${String(d).padStart(2, '0')}T10:00:00Z`;
const mk = (sha, parents, d, message, author = 'Ayesha') => ({ sha, parents, authorDate: day(d), committerDate: day(d), message, author: { name: author, email: `${author}@x` } });
const commits = [
  mk('c5', ['c4'], 20, 'fix: sensor reads zero', 'Bilal'),
  mk('c4', ['c3'], 12, 'Add delete button for readings'),
  mk('c3', ['c2'], 11, 'Rename app.js to server.js'),
  mk('c2', ['c1'], 2, 'feat: add dashboard'),
  mk('c1', [], 1, 'Initial commit'),
];
const files = {
  c1: [{ path: 'app.js', status: 'added', additions: 20, deletions: 0 }, { path: 'README.md', status: 'added', additions: 5, deletions: 0 }],
  c2: [{ path: 'public/index.html', status: 'added', additions: 40, deletions: 0 }, { path: 'app.js', status: 'modified', additions: 4, deletions: 1 }],
  c3: [{ path: 'server.js', oldPath: 'app.js', status: 'renamed', additions: 0, deletions: 0 }],
  c4: [{ path: 'server.js', status: 'modified', additions: 30, deletions: 2 }],
  c5: [{ path: 'robot/robot.ino', status: 'added', additions: 3, deletions: 1 }],
};
const order = P.topoSort(commits);

test('Snapshot counts files, folders and contributors', () => {
  const s = P.repoStats({ tree, branches: [{}], tags: [] }, order);
  assert.equal(s.files, 8);
  assert.equal(s.contributors, 2);
  assert.ok(s.folders >= 3);
});

test('Stack Detector finds frameworks and Arduino libraries with evidence', () => {
  const names = P.detectStack(tree, contents).map((x) => x.name);
  for (const n of ['Express', 'Arduino', 'Servo', 'NewPing (ultrasonic)']) assert.ok(names.includes(n), n);
  assert.ok(!names.some((n) => /node_modules/.test(n)));
});

test('Language Mix ignores node_modules and adds up to 100%', () => {
  const mix = P.languageMix(tree).languages;
  assert.ok(Math.abs(mix.reduce((s, l) => s + l.percent, 0) - 100) < 0.01);
  assert.equal(mix[0].name, 'JavaScript');
  assert.ok(mix.some((l) => l.name === 'Arduino'));
});

test('Docs Health, Entry Points and Purpose Finder read the real files', () => {
  const d = P.docsHealth(tree, contents);
  assert.equal(d.checks.find((c) => c.id === 'readme').ok, true);
  assert.equal(d.checks.find((c) => c.id === 'install').ok, true);
  assert.equal(d.checks.find((c) => c.id === 'license').ok, false);
  const e = P.entryPoints(tree, contents);
  assert.equal(e[0].path, 'server.js');
  const p = P.purposeOf({ repo: {}, tree, contents, stack: P.detectStack(tree, contents) });
  assert.match(p.kind, /electronics/);
  assert.match(p.readmeIntro, /line follower robot/);
});

test('Project Story starts with the first commit and lists the latest first', () => {
  const st = P.projectStory(order, files);
  assert.equal(st.origins.commit.sha, 'c1');
  assert.equal(st.latest[0].sha, 'c5');
  assert.equal(st.chapters.reduce((n, c) => n + c.commits.length, 0), 5);
});

test('Feature Finder returns the earliest relevant commit', () => {
  assert.equal(P.findFeature('When was the delete feature added?', order, files).earliest.commit.sha, 'c4');
  assert.equal(P.findFeature('dashboard', order, files).earliest.commit.sha, 'c2');
  assert.equal(P.findFeature('when was it added', order, files).earliest, null);
});

test('File Story follows renames back to the original file', () => {
  const fs = P.fileStory('server.js', order, files);
  assert.deepEqual(fs.touched.map((t) => t.commit.sha), ['c1', 'c2', 'c3', 'c4']);
  assert.equal(fs.created.commit.sha, 'c1');
  assert.ok(fs.names.includes('app.js'));
});

test('Change Size labels and Compare Branches', () => {
  assert.equal(P.changeSize(files.c2).label, 'small');
  assert.equal(P.changeSize([{ additions: 900, deletions: 100 }]).label, 'large');
  const { bySha } = P.indexCommits(order);
  const cb = P.compareBranches(bySha, order, 'c5', 'c3');
  assert.deepEqual(cb.onlyA.map((c) => c.sha), ['c5', 'c4']);
  assert.equal(cb.bContainsA, false);
  assert.equal(cb.aContainsB, true);
});

test('File tree nests folders and counts files', () => {
  const root = P.buildFileTree(tree);
  assert.equal(root.count, 8);
  assert.equal(root.dirs.get('public').files.length, 2);
});
}

test('every interface string has all five translations', async () => {
  const { coverage } = await import('./js/i18n.js');
  const c = coverage();
  const counts = Object.values(c);
  assert.ok(counts.every((n) => n === counts[0] && n > 100), JSON.stringify(c));
});
