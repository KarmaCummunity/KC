// Unit tests for scripts/check-test-integrity.mjs.
// Run: node --test scripts/check-test-integrity.test.mjs
//
// Markers are assembled from pieces ('.sk' + 'ip(') so this file never adds a
// literal marker itself, which the guard would flag on the PR adding it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ancestryGapMessage, applyReviewed, countAssertions, countAssertionsTextual, findViolationRecords, findViolations, isTest, loadDiff, parseDiff, parseReviewed, prsThatChangedReviewed, REVIEWED_FILE, reviewedAt, stripComments } from './check-test-integrity.mjs';
import { countJsAssertions } from './check-test-integrity-ast.mjs';

const SK = '.sk' + 'ip';
const MARKER_LINES = [
  `it${SK}('x', () => {})`,
  'describe' + '.on' + "ly('x', () => {})",
  'it' + '.to' + "do('later')",
  'test' + '.fix' + "me('flaky')",
  `it${SK}.each([1])('x %s', () => {})`,
  'describe' + '.on' + 'ly.each`a`',
  `const pending = describe${SK};`,
  'it' + '.sk' + "ipIf(isCi)('x', () => {})",
  'it' + '.ru' + "nIf(isCi)('x', () => {})",
  "test('x', { " + 'sk' + 'ip: true }, () => {})',
  "test('x', { " + 'on' + 'ly: true }, () => {})',
  "Deno.test({ name: 'x', " + 'ign' + 'ore: true, fn() {} })',
  'Deno.test' + '.ign' + "ore('x', () => {})",
  'Deno.test' + '.on' + "ly('x', () => {})",
  'x' + "it('x', () => {})",
  '// @ts-' + 'nocheck',
  '  ' + 're' + 'turn;',
];
const NO_TESTS = '--pass' + 'WithNoTests';

const mod = (path, { added = [], removed = [], oldText = '', newText = '' } = {}) => ({
  oldPath: path,
  newPath: path,
  path,
  added,
  removed,
  oldText,
  newText,
});
const created = (path, newText) => ({ oldPath: null, newPath: path, path, added: newText.split('\n'), removed: [], newText });

test('isTest covers unit, spec, __tests__, SQL and E2E files only', () => {
  for (const p of ['app/a.test.ts', 'scripts/x.test.mjs', 'app/src/__tests__/helpers.ts', 'supabase/tests/0001_x.sql', 'tests/e2e/journeys/feed.spec.ts']) {
    assert.equal(isTest(p), true, p);
  }
  for (const p of ['app/src/a.ts', 'supabase/migrations/0001_x.sql', 'docs/testing.md']) assert.equal(isTest(p), false, p);
});

test('a clean diff (new tests, app code) has no violations', () => {
  const files = [
    created('app/new.test.ts', 'expect(1).toBe(1);'),
    mod('app/src/a.ts', { added: ['export const a = 2;'], removed: ['export const a = 1;'] }),
  ];
  assert.deepEqual(findViolations(files), []);
});

test('deleting a test file is flagged', () => {
  const files = [{ oldPath: 'app/a.test.ts', newPath: null, path: 'app/a.test.ts', added: [], removed: [] }];
  assert.deepEqual(findViolations(files), ['app/a.test.ts: deletes a test file']);
});

test('any rename or move of a test file is flagged, even to another test path', () => {
  const moved = (to) => [{ oldPath: 'app/a.test.ts', newPath: to, path: to, added: [], removed: [], oldText: '', newText: '' }];
  assert.deepEqual(findViolations(moved('app/b.ts')), ['app/a.test.ts: renamed or moved to app/b.ts']);
  assert.deepEqual(findViolations(moved('app/x/a.test.ts')), ['app/a.test.ts: renamed or moved to app/x/a.test.ts']);
});

test('every skip / focus / todo / conditional / alias / option / nocheck / bare-return marker is flagged', () => {
  for (const line of MARKER_LINES) {
    assert.equal(findViolations([mod('app/a.test.ts', { added: [line] })]).length, 1, line);
  }
});

test('structural scan adds early / same-line bare returns and empty tests (TD-222)', () => {
  assert.equal(findViolations([mod('app/a.test.ts', { added: ['if (cond) return;'] })]).length, 1);
  assert.equal(findViolations([mod('app/a.test.ts', { added: ['return; expect(1).toBe(1);'] })]).length, 1);
  // Line regex still flags a skip member inside a string (fail closed, same as dev).
  assert.equal(findViolations([mod('app/a.test.ts', { added: [`const decoy = "it${SK}('no')";`] })]).length, 1);
  assert.equal(
    findViolations([mod('app/a.test.ts', { added: ["it('empty', () => {})"] })]).length,
    1,
  );
});

test('regex / JSX decoys before a skip call cannot hide the marker (fail closed, #1818 review)', () => {
  const skipLine = `it${SK}('x', () => {});`;
  const decoys = [
    "const r = /'/;",
    "const r = /[/]'/;",
    'function f(){ return /"/.test(x) }',
    "const el = <div>don't</div>;",
  ];
  for (const decoy of decoys) {
    const newText = `${decoy}\n${skipLine}\n`;
    const files = [mod('app/a.test.tsx', { added: [skipLine], newText, oldText: `${decoy}\n` })];
    assert.ok(findViolations(files).length >= 1, `decoy must not hide marker: ${decoy}`);
    assert.match(findViolations(files)[0], /skip \/ focus/);
  }
});

test('a tokenizer misparse can only lower the assertion count (fails closed)', () => {
  const clean = 'expect(1).toBe(1);\nexpect(2).toBe(2);\n';
  // Decoys that previously swallowed the file: structural count must not rise.
  for (const decoy of ["const r = /'/;\n", "const el = <div>don't</div>;\n"]) {
    const confused = decoy + clean;
    assert.ok(
      countJsAssertions(confused) <= countJsAssertions(clean),
      `misparse must not inflate assertions: ${decoy}`,
    );
    assert.ok(
      countAssertions('a.test.tsx', confused) <= countAssertionsTextual('a.test.tsx', confused),
      'structural count stays ≤ textual (fail closed on net-removal)',
    );
  }
});

test('expect/assert inside a string does not count toward assertion totals (TD-222)', () => {
  const file = mod('app/a.test.ts', {
    oldText: 'expect(a).toBe(1);\nexpect(b).toBe(2);',
    newText: "expect(a).toBe(1);\nconst s = 'expect(b).toBe(2)';",
  });
  assert.equal(findViolations([file]).length, 1);
});

test('markers in non-test code are ignored; pgTAP skip in SQL tests is flagged', () => {
  assert.deepEqual(findViolations([mod('app/src/list.ts', { added: [`rows${SK}(2)`] })]), []);
  assert.equal(findViolations([mod('supabase/tests/0001_x.sql', { added: ["select skip('later', 2);"] })]).length, 1);
});

test('a switch that passes with zero tests is flagged anywhere but Markdown', () => {
  assert.equal(findViolations([mod('app/package.json', { added: [`"test": "vitest run ${NO_TESTS}"`] })]).length, 1);
  assert.deepEqual(findViolations([mod('docs/testing.md', { added: [`never use ${NO_TESTS}`] })]), []);
});

test('lowering or dropping a coverage threshold is flagged; raising is fine', () => {
  const cfg = 'app/packages/domain/vitest.config.ts';
  assert.match(findViolations([mod(cfg, { removed: ['lines: 60,'], added: ['lines: 50,'] })])[0], /loosens coverage threshold "lines" 60 → 50/);
  assert.match(findViolations([mod(cfg, { removed: ['branches: 60,'] })])[0], /drops coverage threshold "branches"/);
  assert.deepEqual(findViolations([mod(cfg, { removed: ['lines: 60,'], added: ['lines: 70,'] })]), []);
});

test('raising or dropping --max-warnings is flagged; lowering is fine', () => {
  const pkg = 'app/apps/mobile/package.json';
  const line = (n) => `"lint": "eslint . --max-warnings=${n}"`;
  assert.match(findViolations([mod(pkg, { removed: [line(70)], added: [line(80)] })])[0], /loosens --max-warnings 70 → 80/);
  assert.match(findViolations([mod(pkg, { removed: [line(70)], added: ['"lint": "eslint ."'] })])[0], /drops --max-warnings/);
  assert.deepEqual(findViolations([mod(pkg, { removed: [line(70)], added: [line(69)] })]), []);
});

test('a net loss of assertions in existing tests is flagged', () => {
  const file = mod('app/a.test.ts', { oldText: 'expect(a).toBe(1);\nassert.equal(b, 2);', newText: 'expect(a).toBe(1);' });
  assert.deepEqual(findViolations([file]), ['removes 1 assertion(s) net from tests (2 before, 1 after; files losing some: app/a.test.ts)']);
});

test('commenting assertions out counts as removing them, line or block comments', () => {
  const oldText = 'expect(a).toBe(1);\nexpect(b).toBe(2);';
  for (const newText of ['// expect(a).toBe(1);\nexpect(b).toBe(2);', '/*\nexpect(a).toBe(1);\n*/\nexpect(b).toBe(2);']) {
    assert.equal(findViolations([mod('app/a.test.ts', { oldText, newText })]).length, 1, newText);
  }
});

test('assertions moved into a new test file are not a loss', () => {
  const files = [
    mod('app/a.test.ts', { oldText: 'expect(a).toBe(1);\nexpect(b).toBe(2);', newText: '' }),
    created('app/a2.test.ts', 'expect(a).toBe(1);\nexpect(b).toBe(2);'),
  ];
  assert.deepEqual(findViolations(files), []);
});

test('countAssertions knows JS and SQL styles and ignores comments', () => {
  assert.equal(countAssertions('a.test.ts', 'expect(x).toBe(1); expect.soft(y).toBe(2);\nassert.deepEqual(a, b) // expect(z)'), 3);
  assert.equal(countAssertions('supabase/tests/x.sql', "assert v = 1, 'msg';\nraise exception 'bad';\nselect ok(true); -- assert x"), 3);
  assert.equal(stripComments('a /* b */ c // d'), 'a  c ');
});

test('parseDiff reads statuses, renames and hunks, and treats removed SQL comments as content', () => {
  const diff = [
    'diff --git a/app/a.test.ts b/app/a.test.ts',
    'index 1..2 100644',
    '--- a/app/a.test.ts',
    '+++ b/app/a.test.ts',
    '@@ -1 +1 @@',
    '-expect(a).toBe(1);',
    '+expect(a).toBe(2);',
    'diff --git a/supabase/tests/x.sql b/supabase/tests/x.sql',
    'deleted file mode 100644',
    '--- a/supabase/tests/x.sql',
    '+++ /dev/null',
    '@@ -1,2 +0,0 @@',
    '--- a comment',
    '-select 1;',
    'diff --git a/old.test.ts b/new.ts',
    'similarity index 100%',
    'rename from old.test.ts',
    'rename to new.ts',
  ].join('\n');
  const [a, b, c] = parseDiff(diff);
  assert.deepEqual(a, { oldPath: 'app/a.test.ts', newPath: 'app/a.test.ts', path: 'app/a.test.ts', added: ['expect(a).toBe(2);'], removed: ['expect(a).toBe(1);'] });
  assert.equal(b.newPath, null);
  assert.deepEqual(b.removed, ['-- a comment', 'select 1;']);
  assert.deepEqual([c.oldPath, c.newPath], ['old.test.ts', 'new.ts']);
});

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function withRepo(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'test-integrity-'));
  try {
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, 'config', 'user.email', 'ci@example.com');
    git(dir, 'config', 'user.name', 'ci');
    mkdirSync(join(dir, 'app'), { recursive: true });
    writeFileSync(join(dir, 'app/a.test.ts'), 'expect(1).toBe(1);\nexpect(2).toBe(2);\n');
    writeFileSync(join(dir, 'app/pnpm-lock.yaml'), 'lockfileVersion: 9\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'base');
    fn(dir, git(dir, 'rev-parse', 'HEAD'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('loadDiff + findViolations catch a deleted test in a real repository', () => {
  withRepo((dir, base) => {
    git(dir, 'rm', '-q', 'app/a.test.ts', 'app/pnpm-lock.yaml');
    git(dir, 'commit', '-q', '-m', 'drop');
    const files = loadDiff(base, git(dir, 'rev-parse', 'HEAD'), dir);
    assert.deepEqual(files.map((f) => f.path), ['app/a.test.ts']);
    assert.deepEqual(findViolations(files), ['app/a.test.ts: deletes a test file']);
  });
});

test('loadDiff counts whole files, so a commented-out assertion is caught', () => {
  withRepo((dir, base) => {
    writeFileSync(join(dir, 'app/a.test.ts'), 'expect(1).toBe(1);\n// expect(2).toBe(2);\n');
    git(dir, 'commit', '-qam', 'comment out');
    const files = loadDiff(base, git(dir, 'rev-parse', 'HEAD'), dir);
    assert.deepEqual(findViolations(files), ['removes 1 assertion(s) net from tests (2 before, 1 after; files losing some: app/a.test.ts)']);
  });
});

test('ancestryGapMessage is null when base is an ancestor of head', () => {
  withRepo((dir, base) => {
    writeFileSync(join(dir, 'app/a.test.ts'), 'expect(1).toBe(1);\nexpect(2).toBe(2);\nexpect(3).toBe(3);\n');
    git(dir, 'commit', '-qam', 'on head');
    assert.equal(ancestryGapMessage(base, git(dir, 'rev-parse', 'HEAD'), dir), null);
  });
});

test('ancestryGapMessage names the stale merge-base when main is not an ancestor of head', () => {
  withRepo((dir, first) => {
    git(dir, 'checkout', '-q', '-b', 'dev');
    writeFileSync(join(dir, 'app/a.test.ts'), 'expect(1).toBe(1);\n');
    git(dir, 'commit', '-qam', 'delete assertions on dev');
    const head = git(dir, 'rev-parse', 'HEAD');
    git(dir, 'checkout', '-q', 'main');
    writeFileSync(join(dir, 'app/other.ts'), '1\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'later commit on main (as after a squash)');
    const mainTip = git(dir, 'rev-parse', 'HEAD');
    const msg = ancestryGapMessage(mainTip, head, dir);
    assert.equal(typeof msg, 'string');
    assert.match(msg, /is not an ancestor/);
    assert.match(msg, new RegExp(first.slice(0, 12)));
    assert.match(msg, /Sync main → dev/);
  });
});

// ── Reviewed conditional skips (.github/test-integrity-reviewed.json) ──────────

const skipLine = "test.skip(!id, 'opt-in only');";
const entry = (over = {}) => ({ file: 'app/a.test.ts', line: skipLine, reason: 'opt-in diagnostic, runs only when asked', reviewedIn: 7, ...over });
const skipDiff = () => [{ oldPath: 'app/a.test.ts', newPath: 'app/a.test.ts', path: 'app/a.test.ts', added: [`  ${skipLine}`], removed: [],
  oldText: 'expect(1).toBe(1);\n', newText: `expect(1).toBe(1);\n${skipLine}\n` }];

test('parseReviewed accepts a complete entry and rejects incomplete ones', () => {
  assert.deepEqual(parseReviewed(''), []);
  assert.deepEqual(parseReviewed(JSON.stringify({ entries: [entry()] })), [entry()]);
  for (const bad of [
    { file: 'app/a.ts' },                 // not a test file
    { line: ` ${skipLine}` },             // not trimmed
    { line: '' },
    { reason: 'too short' },
    { reviewedIn: 0 },
    { reviewedIn: '7' },
  ]) assert.throws(() => parseReviewed(JSON.stringify({ entries: [entry(bad)] })), /entry 0/);
  assert.throws(() => parseReviewed('{"entries":{}}'), /must be an array/);
});

test('a marker record carries its file and exact trimmed line; other findings carry none', () => {
  const recs = findViolationRecords(skipDiff());
  assert.deepEqual(recs.map((r) => [r.path, r.line]), [['app/a.test.ts', skipLine]]);
  const del = findViolationRecords([{ oldPath: 'app/b.test.ts', newPath: null, path: 'app/b.test.ts', added: [], removed: [], oldText: 'expect(1)' }]);
  assert.equal(del[0].line, null);
  assert.deepEqual(findViolations(skipDiff()), recs.map((r) => r.text));
});

test('applyReviewed accepts only an exact file + line match from a trusted entry', () => {
  const recs = findViolationRecords(skipDiff());
  // Base entries are trusted as they are.
  assert.equal(applyReviewed(recs, { baseEntries: [entry()] }).remaining.length, 0);
  // A head entry counts only when the PR it names changed the list in this diff.
  assert.equal(applyReviewed(recs, { headEntries: [entry()] }).remaining.length, 1);
  assert.equal(applyReviewed(recs, { headEntries: [entry()], introducedPrs: new Set([8]) }).remaining.length, 1);
  const ok = applyReviewed(recs, { headEntries: [entry()], introducedPrs: new Set([7]) });
  assert.equal(ok.remaining.length, 0);
  assert.equal(ok.accepted[0].entry.reviewedIn, 7);
  // Another file or another line is not covered.
  assert.equal(applyReviewed(recs, { baseEntries: [entry({ file: 'app/c.test.ts' })] }).remaining.length, 1);
  assert.equal(applyReviewed(recs, { baseEntries: [entry({ line: 'test.skip(true);' })] }).remaining.length, 1);
  // Deletions and lost assertions can never be accepted by an entry.
  const del = findViolationRecords([{ oldPath: 'app/a.test.ts', newPath: null, path: 'app/a.test.ts', added: [], removed: [], oldText: '' }]);
  assert.equal(applyReviewed(del, { baseEntries: [entry({ line: 'app/a.test.ts: deletes a test file' })] }).remaining.length, 1);
});

test('prsThatChangedReviewed and reviewedAt read the list and its PRs from git', () => {
  withRepo((dir, base) => {
    assert.deepEqual(reviewedAt(base, dir), []);
    mkdirSync(join(dir, '.github'), { recursive: true });
    writeFileSync(join(dir, REVIEWED_FILE), JSON.stringify({ entries: [entry()] }));
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'ci: review a skip (#7)');
    writeFileSync(join(dir, 'app/a.test.ts'), `expect(1).toBe(1);\nexpect(2).toBe(2);\n${skipLine}\n`);
    git(dir, 'commit', '-qam', 'test: add opt-in (#9)');
    const head = git(dir, 'rev-parse', 'HEAD');
    assert.deepEqual([...prsThatChangedReviewed(base, head, dir)], [7]);
    assert.deepEqual(reviewedAt(head, dir), [entry()]);
    const recs = findViolationRecords(loadDiff(base, head, dir));
    const { remaining } = applyReviewed(recs, { headEntries: reviewedAt(head, dir), introducedPrs: prsThatChangedReviewed(base, head, dir) });
    assert.deepEqual(remaining, []);
  });
});

// CI-owner re-review at b814152b: each decoy zeroes the structural OLD count, so
// only dev's textual count can see the removed expect. Flag on either measure.
function assertOldMisparseStillFlagged(decoy) {
  const three = 'expect(a).toBe(1);\nexpect(b).toBe(2);\nexpect(c).toBe(3);';
  const two = 'expect(a).toBe(1);\nexpect(b).toBe(2);';
  for (const newText of [`${decoy}\n${two}`, two]) {
    const file = mod('app/a.test.tsx', { oldText: `${decoy}\n${three}`, newText });
    assert.ok(findViolations([file]).some((v) => v.includes('removes 1 assertion(s) net')), `${decoy} -> ${newText}`);
  }
}

test('removed assertion is flagged after an old-side regex-after-`)` decoy', () => {
  assertOldMisparseStillFlagged("if (ok) /'/.test(s);");
});

test('removed assertion is flagged after an old-side generic-arrow decoy', () => {
  assertOldMisparseStillFlagged('const f = <T,>(x: T) => x; const s = "\'";');
});

test('removed assertion is flagged after an old-side angle-bracket type-assertion decoy', () => {
  assertOldMisparseStillFlagged('const x = <any>y; const s = "don\'t";');
});
