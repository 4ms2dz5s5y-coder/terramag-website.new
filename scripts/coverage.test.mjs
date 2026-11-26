import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseLcov,
  parseDiff,
  totals,
  globToRegExp,
  matchesAny,
  gitChangedLines,
  isEntrypoint,
  parseLabels,
  readAtRef,
  mergeBase,
  changedPaths,
  validateBaseline,
  validatePolicy,
  policyWeakened,
  findHidden,
  hasNoContentChange,
  trackedInScope,
  reportCompleteness,
  criticalFileFloor,
  criticalPathsMissing,
} from './coverage-lib.mjs';
import { evaluate, scriptMatchesPolicy, argValue, readCoverageScript } from './diff-coverage.mjs';
import { compare, baselineTamper } from './coverage-ratchet.mjs';

const DIFF_CLI = fileURLToPath(new URL('./diff-coverage.mjs', import.meta.url));
const RATCHET_CLI = fileURLToPath(new URL('./coverage-ratchet.mjs', import.meta.url));

const POLICY = {
  include: ['scripts/**/*.mjs'],
  exclude: ['scripts/**/*.test.mjs'],
  changed: { lines: 90, branches: 80 },
  critical: { paths: ['scripts/crit.mjs'], lines: 100, branches: 95 },
  ratchetTolerance: 0.1,
};
// Richtlinie der Test-Repositories: kritischer Pfad ist eine tatsächlich versionierte Datei.
const REPO_POLICY = { ...POLICY, critical: { ...POLICY.critical, paths: ['scripts/a.mjs'] } };
const SCRIPT =
  "node --test --test-coverage-include='scripts/**/*.mjs' --test-coverage-exclude='scripts/**/*.test.mjs'";

const LCOV = [
  'TN:',
  'SF:scripts/a.mjs',
  'DA:1,1',
  'DA:2,0',
  'DA:3,5',
  'BRDA:3,0,0,2',
  'BRDA:3,0,1,0',
  'end_of_record',
  'SF:scripts/crit.mjs',
  'DA:1,1',
  'DA:2,1',
  'BRDA:2,0,0,1',
  'BRDA:2,0,1,-',
  'end_of_record',
].join('\n');

const changed = (obj, extra = {}) =>
  Object.assign(new Map(Object.entries(obj).map(([f, ls]) => [f, new Set(ls)])), extra);
const hdr = (f) => [`diff --git a/${f} b/${f}`, `--- a/${f}`, `+++ b/${f}`];

test('parseLcov liest Zeilen und Zweige, "-" zählt als 0, doppelte Blöcke nach Maximum', () => {
  const f = parseLcov(LCOV);
  assert.equal(f.get('scripts/a.mjs').lines.get(2), 0);
  assert.equal(f.get('scripts/crit.mjs').branches[1].taken, 0);
  const d = parseLcov('SF:x.mjs\nDA:1,0\nend_of_record\nSF:x.mjs\nDA:1,3\nend_of_record\n');
  assert.equal(d.get('x.mjs').lines.get(1), 3);
  const k = parseLcov('DA:1,1\nSF:y.mjs\nDA:2,x\nBRDA:2,0,0,x\n');
  assert.equal(k.get('y.mjs').lines.get(2), 0);
  assert.equal(k.get('y.mjs').branches[0].taken, 0);
});

test('parseDiff: Hunks, Einzelzeilen, gelöschte Dateien, kaputte Hunks', () => {
  const d = parseDiff(
    [
      ...hdr('scripts/a.mjs'),
      '@@ -1,0 +2,2 @@',
      '+x',
      '+y',
      '@@ -9 +10 @@',
      '-alt',
      '+neu',
      '@@ -20,3 +21,0 @@',
      '-a',
      '-b',
      '-c',
      '@@ kaputt @@',
      'diff --git a/scripts/weg.mjs b/scripts/weg.mjs',
      '--- a/scripts/weg.mjs',
      '+++ /dev/null',
      '@@ -1,2 +0,0 @@',
      '-a',
      '-b',
    ].join('\n'),
  );
  assert.deepEqual(
    [...d.get('scripts/a.mjs')].sort((x, y) => x - y),
    [2, 3, 10],
  );
  assert.equal(d.size, 1);
});

test('parseDiff: Inhaltszeilen, die mit "++ " beginnen, werden nicht als Dateikopf gelesen', () => {
  const d = parseDiff(
    [
      ...hdr('scripts/a.mjs'),
      '@@ -0,0 +1,2 @@',
      '+++ /dev/null',
      '+++ andere/datei',
      '\\ No newline at end of file',
      '@@ -5,0 +7,2 @@',
      '+u()',
      '+u()',
    ].join('\n'),
  );
  assert.deepEqual([...d.keys()], ['scripts/a.mjs']);
  assert.deepEqual([...d.get('scripts/a.mjs')], [1, 2, 7, 8]);
});

test('parseDiff meldet Binärdateien und gequotete Pfade', () => {
  const d = parseDiff(
    [
      'diff --git a/scripts/b.mjs b/scripts/b.mjs',
      'Binary files a/scripts/b.mjs and b/scripts/b.mjs differ',
      'diff --git a/x b/x',
      'Binary files a/x and /dev/null differ',
      'diff --git "a/sch\\303\\266n.mjs" "b/sch\\303\\266n.mjs"',
      '+++ "b/sch\\303\\266n.mjs"',
      '@@ -0,0 +1 @@',
      '+x',
    ].join('\n'),
  );
  assert.deepEqual(d.binary, ['scripts/b.mjs']);
  assert.equal(d.unparseable.length, 1);
  assert.equal(d.size, 0);
});

test('totals rechnet Prozent und behandelt leere Berichte als 100 %', () => {
  const t = totals(parseLcov(LCOV));
  assert.equal(t.lines, 80);
  assert.equal(t.branches, 50);
  assert.deepEqual(totals(new Map()), { lines: 100, branches: 100, lf: 0, lh: 0, bf: 0, bh: 0 });
});

test('globToRegExp und matchesAny', () => {
  assert.ok(globToRegExp('scripts/**/*.mjs').test('scripts/a.mjs'));
  assert.ok(globToRegExp('scripts/**/*.mjs').test('scripts/x/y/a.mjs'));
  assert.ok(!globToRegExp('scripts/*.mjs').test('scripts/x/a.mjs'));
  assert.ok(!globToRegExp('scripts/a.mjs').test('scripts/aXmjs'));
  assert.ok(matchesAny('scripts/a.test.mjs', ['nope', 'scripts/**/*.test.mjs']));
  assert.ok(globToRegExp('.github/**').test('.github/workflows/ci.yml'));
  assert.ok(globToRegExp('.github/**').test('.github/x'));
  assert.ok(!globToRegExp('.github/**').test('.github'));
  assert.ok(!globToRegExp('.github/**').test('x/.github/a'));
  // Führendes "**/" trifft null oder beliebig viele Verzeichnisse: Wurzeldatei und verschachtelte Datei
  assert.ok(globToRegExp('**/.prettierrc').test('.prettierrc'));
  assert.ok(globToRegExp('**/.prettierrc').test('site/a/.prettierrc'));
  assert.ok(!globToRegExp('**/.prettierrc').test('site/a.prettierrc'));
  assert.ok(!globToRegExp('**/*.test.*').test('a.test.js/b'));
});

test('isEntrypoint und parseLabels', () => {
  const diffUrl = new URL('./diff-coverage.mjs', import.meta.url).href;
  assert.equal(isEntrypoint(diffUrl, DIFF_CLI), true);
  assert.equal(isEntrypoint(diffUrl, RATCHET_CLI), false);
  assert.equal(isEntrypoint(import.meta.url, null), false);
  assert.deepEqual(parseLabels('["a", 1]'), ['a', '1']);
  assert.deepEqual(parseLabels('{"a":1}'), []);
  assert.deepEqual(parseLabels('kaputt'), []);
  assert.deepEqual(parseLabels(undefined), []);
  assert.deepEqual(parseLabels('null'), []);
});

test('validateBaseline: nur Zahlen 0..100', () => {
  assert.deepEqual(validateBaseline({ lines: 1, branches: 2 }), { lines: 1, branches: 2 });
  const bad = [
    null,
    {},
    { lines: 'x', branches: 1 },
    { lines: 101, branches: 1 },
    { lines: NaN, branches: 1 },
  ];
  for (const b of bad) assert.throws(() => validateBaseline(b), /INVALID_BASELINE/);
});

test('validatePolicy: Struktur wird geprüft', () => {
  assert.equal(validatePolicy(POLICY), POLICY);
  const { exclude, ratchetTolerance, ...minimal } = POLICY;
  assert.ok(exclude && ratchetTolerance);
  assert.equal(validatePolicy(minimal), minimal);
  const bad = [
    null,
    { ...POLICY, include: [] },
    { ...POLICY, exclude: [1] },
    { ...POLICY, exclude: 'x' },
    { ...POLICY, changed: { lines: -1, branches: 0 } },
    { ...POLICY, changed: undefined },
    { ...POLICY, critical: { ...POLICY.critical, paths: [] } },
    { ...POLICY, critical: undefined },
    { ...POLICY, ratchetTolerance: 5 },
    { ...POLICY, ratchetTolerance: 'x' },
  ];
  for (const p of bad) assert.throws(() => validatePolicy(p), /INVALID_POLICY/);
});

test('policyWeakened erkennt jede Abschwächung', () => {
  assert.deepEqual(policyWeakened(null, POLICY), []);
  assert.deepEqual(policyWeakened(POLICY, { ...POLICY, changed: { lines: 95, branches: 85 } }), []);
  const weak = {
    include: ['scripts/x.mjs'],
    exclude: ['scripts/**/*.test.mjs', 'scripts/**'],
    changed: { lines: 0, branches: 0 },
    critical: { paths: ['scripts/other.mjs'], lines: 0, branches: 0 },
    ratchetTolerance: 1,
  };
  assert.deepEqual(policyWeakened(POLICY, weak).sort(), [
    'changed.branches',
    'changed.lines',
    'critical.branches',
    'critical.lines',
    'critical.paths',
    'exclude',
    'include',
    'ratchetTolerance',
  ]);
  const { ratchetTolerance, exclude, ...noTol } = POLICY;
  assert.ok(ratchetTolerance && exclude);
  assert.deepEqual(policyWeakened(noTol, { ...noTol }), []);
  assert.deepEqual(policyWeakened(noTol, { ...noTol, exclude: ['x'] }), ['exclude']);
});

test('scriptMatchesPolicy vergleicht include/exclude im npm-Skript', () => {
  assert.deepEqual(scriptMatchesPolicy(SCRIPT, POLICY), []);
  assert.deepEqual(
    scriptMatchesPolicy('node --test --test-coverage-include="scripts/**/*.mjs"', POLICY),
    ['exclude'],
  );
  assert.deepEqual(scriptMatchesPolicy(undefined, POLICY), ['include', 'exclude']);
  const spaced = `${SCRIPT} --test-coverage-exclude scripts/crit.mjs`;
  assert.deepEqual(scriptMatchesPolicy(spaced, POLICY), ['exclude']);
  const dup =
    "x --test-coverage-include='scripts/**/*.mjs' --test-coverage-include='scripts/**/*.mjs' --test-coverage-exclude='scripts/**/*.test.mjs'";
  const two = { ...POLICY, include: ['scripts/**/*.mjs', 'other/**'] };
  assert.deepEqual(scriptMatchesPolicy(dup, two), ['include']);
  const { exclude, ...noEx } = POLICY;
  assert.ok(exclude);
  assert.deepEqual(scriptMatchesPolicy('x --test-coverage-include=scripts/**/*.mjs', noEx), []);
});

test('argValue: Wert, Fallback, fehlender Wert wirft', () => {
  assert.equal(argValue(['--base', 'main'], 'base'), 'main');
  assert.equal(argValue([], 'base', 'x'), 'x');
  assert.throws(() => argValue(['--base'], 'base'), /USAGE/);
  assert.throws(() => argValue(['--base', '--lcov'], 'base'), /USAGE/);
});

test('readCoverageScript: liest Skript, fehlende Datei ergibt undefined', () => {
  assert.match(readCoverageScript(), /test-coverage-include/);
  assert.equal(readCoverageScript(join(tmpdir(), 'nicht-da-' + Date.now())), undefined);
});

test('evaluate: ausreichend abgedeckt → ok', () => {
  const r = evaluate(changed({ 'scripts/a.mjs': [1, 3, 4] }), parseLcov(LCOV), {
    ...POLICY,
    changed: { lines: 90, branches: 50 },
  });
  assert.equal(r.ok, true, JSON.stringify(r.failures));
  assert.equal(r.report[0].lines, '2/2');
});

test('evaluate: ungetestete Zeile und Zweig → Fehler', () => {
  const r = evaluate(changed({ 'scripts/a.mjs': [1, 2, 3] }), parseLcov(LCOV), POLICY);
  const codes = r.failures.map((f) => f.code);
  assert.ok(codes.includes('LINES_BELOW_THRESHOLD'));
  assert.ok(codes.includes('BRANCHES_BELOW_THRESHOLD'));
});

test('evaluate: kritischer Pfad je Datei und gesamt', () => {
  const loose = { ...POLICY, changed: { lines: 0, branches: 0 } };
  const r = evaluate(changed({ 'scripts/crit.mjs': [2] }), parseLcov(LCOV), loose);
  assert.deepEqual(r.failures.map((f) => f.code).sort(), [
    'CRITICAL_BRANCHES_BELOW_THRESHOLD',
    'CRITICAL_FILE_BRANCHES_BELOW_THRESHOLD',
  ]);
  const lcov = parseLcov('SF:scripts/crit.mjs\nDA:1,0\nDA:2,1\nend_of_record\n');
  const r2 = evaluate(changed({ 'scripts/crit.mjs': [1, 2] }), lcov, loose);
  assert.ok(r2.failures.some((f) => f.code === 'CRITICAL_FILE_LINES_BELOW_THRESHOLD'));
  assert.equal(r2.report[0].critical, true);
});

test('evaluate: fehlend im Bericht, versteckt, binär, unlesbar → Fehler', () => {
  const lcov = parseLcov(LCOV);
  const r = evaluate(changed({ 'scripts/neu.mjs': [1] }), lcov, POLICY);
  assert.equal(r.failures[0].code, 'FILE_NOT_IN_REPORT');
  const extra = {
    missing: ['scripts/versteckt.mjs', 'README.md'],
    binary: ['scripts/b.mjs'],
    unparseable: ['"b/x"'],
  };
  const codes = evaluate(changed({}, extra), lcov, POLICY).failures.map((f) => f.code);
  assert.deepEqual(codes.sort(), ['BINARY_IN_DIFF', 'DIFF_UNPARSEABLE', 'FILE_HIDDEN_FROM_DIFF']);
});

test('evaluate: Tests, Dateien außerhalb, leere Änderungen und Policy ohne exclude', () => {
  const input = changed({ 'scripts/a.test.mjs': [1], 'README.md': [1], 'scripts/a.mjs': [] });
  const r = evaluate(input, parseLcov(LCOV), POLICY);
  assert.equal(r.ok, true);
  assert.equal(r.report.length, 0);
  const { exclude, ...noEx } = POLICY;
  assert.ok(exclude);
  assert.equal(evaluate(changed({ 'scripts/a.mjs': [1] }), parseLcov(LCOV), noEx).ok, true);
});

test('compare: Rückgang über Toleranz → COVERAGE_REGRESSION, innerhalb → ok', () => {
  assert.deepEqual(compare({ lines: 90, branches: 80 }, { lines: 90.05, branches: 80 }, 0.1), []);
  assert.deepEqual(
    compare({ lines: 89, branches: 80 }, { lines: 90, branches: 81 }, 0.1).map((x) => x.metric),
    ['lines', 'branches'],
  );
});

test('baselineTamper: Absenken ohne Label → Fehler, mit Label oder Anheben → ok', () => {
  const prev = { lines: 90, branches: 80 };
  assert.equal(baselineTamper(prev, { lines: 85, branches: 80 }, [])[0].code, 'BASELINE_TAMPER');
  assert.deepEqual(baselineTamper(prev, { lines: 85, branches: 80 }, ['coverage-exception']), []);
  assert.deepEqual(baselineTamper(prev, { lines: 95, branches: 85 }, []), []);
  assert.deepEqual(baselineTamper(null, { lines: 1, branches: 1 }, []), []);
});

function gitRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'cov-repo-'));
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 't',
        GIT_AUTHOR_EMAIL: 't@example.invalid',
        GIT_COMMITTER_NAME: 't',
        GIT_COMMITTER_EMAIL: 't@example.invalid',
      },
    });
  git('init', '-q', '-b', 'main');
  mkdirSync(join(dir, 'scripts'));
  writeFileSync(join(dir, 'scripts', 'a.mjs'), 'export const a = 1;\n');
  writeFileSync(join(dir, 'coverage-policy.json'), JSON.stringify(REPO_POLICY));
  writeFileSync(join(dir, 'coverage-baseline.json'), JSON.stringify({ lines: 50, branches: 50 }));
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ scripts: { 'test:coverage': SCRIPT } }),
  );
  git('add', '-A');
  git('commit', '-qm', 'base');
  git('checkout', '-qb', 'feature');
  writeFileSync(join(dir, 'scripts', 'a.mjs'), 'export const a = 1;\nexport const b = 2;\n');
  git('commit', '-qam', 'change');
  return { dir, git };
}

const run = (cli, dir, args, env = {}) =>
  spawnSync(process.execPath, [cli, ...args], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });

test('gitChangedLines: Zeilen, .gitattributes "-diff" wirkungslos, leere Datei ok, Ref-Prüfung', () => {
  const { dir, git } = gitRepo();
  try {
    assert.deepEqual([...gitChangedLines('main', dir).get('scripts/a.mjs')], [2]);
    writeFileSync(join(dir, 'scripts', 'zz.mjs'), 'export const z = 1;\n');
    writeFileSync(join(dir, 'scripts', 'leer.mjs'), '');
    writeFileSync(join(dir, '.gitattributes'), 'scripts/zz.mjs -diff\n');
    git('add', '-A');
    git('commit', '-qm', 'versteckt');
    const c = gitChangedLines('main', dir);
    assert.ok(c.has('scripts/zz.mjs'), '--text macht -diff wirkungslos');
    assert.deepEqual(c.missing, []);
    assert.throws(() => gitChangedLines('--output=/tmp/x', dir), /INVALID_REF/);
    assert.throws(() => gitChangedLines('', dir), /INVALID_REF/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('gitChangedLines meldet Dateien, die nur in --name-only auftauchen', () => {
  const { dir, git } = gitRepo();
  try {
    writeFileSync(join(dir, 'scripts', 'mode.mjs'), 'export const m = 1;\n');
    git('add', '-A');
    git('commit', '-qm', 'neu');
    git('checkout', '-qb', 'nur-modus');
    git('update-index', '--chmod=+x', 'scripts/mode.mjs');
    git('commit', '-qm', 'nur Modus');
    const c = gitChangedLines('feature', dir);
    assert.deepEqual(c.missing, [], 'reine Modus-Änderung ist kein Versteck');
    const mb = execFileSync('git', ['merge-base', 'feature', 'HEAD'], {
      cwd: dir,
      encoding: 'utf8',
    }).trim();
    assert.equal(hasNoContentChange(dir, mb, 'scripts/mode.mjs'), true);
    assert.equal(hasNoContentChange(dir, mb, 'scripts/a.mjs'), true);
    writeFileSync(join(dir, 'scripts', 'neu.mjs'), 'export const n = 1;\n');
    git('add', '-A');
    git('commit', '-qm', 'neu und nicht leer');
    assert.equal(hasNoContentChange(dir, mb, 'scripts/neu.mjs'), false, 'neu, nicht leer');
    writeFileSync(join(dir, 'scripts', 'a.mjs'), 'export const a = 2;\n');
    git('commit', '-qam', 'Inhalt');
    assert.equal(hasNoContentChange(dir, mb, 'scripts/a.mjs'), false, 'Inhalt geändert');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('readAtRef: Inhalt, fehlende Datei im vorhandenen Commit → null', () => {
  const { dir } = gitRepo();
  try {
    assert.match(readAtRef('main', 'coverage-policy.json', dir), /include/);
    assert.equal(readAtRef('main', 'gibt-es-nicht.json', dir), null);

    assert.throws(() => readAtRef('-x', 'a', dir), /INVALID_REF/);
    assert.throws(() => readAtRef('main', 'scripts', dir), 'Verzeichnis ist kein Blob');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('readAtRef: unbekannter Commit und Git-Fehler werfen, nie null', () => {
  const { dir } = gitRepo();
  const outside = mkdtempSync(join(tmpdir(), 'cov-nogit-'));
  try {
    assert.throws(() => readAtRef('gibt-es-nicht', 'coverage-policy.json', dir));
    assert.throws(() => readAtRef('main', 'coverage-policy.json', outside));
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test('mergeBase und changedPaths: gemeinsamer Vorfahren, geänderte geschützte Pfade', () => {
  const { dir, git } = gitRepo();
  try {
    const base = execFileSync('git', ['rev-parse', 'main'], { cwd: dir, encoding: 'utf8' }).trim();
    git('checkout', '-qb', 'mb-zweig');
    writeFileSync(join(dir, 'scripts', 'a.mjs'), 'export const a = 3;\n');
    git('commit', '-qam', 'feature');
    git('checkout', '-q', 'main');
    writeFileSync(join(dir, 'scripts', 'b.mjs'), 'export const b = 1;\n');
    git('add', '-A');
    git('commit', '-qm', 'main');
    git('checkout', '-q', 'mb-zweig');
    assert.equal(mergeBase('main', dir), base);
    assert.deepEqual(changedPaths(base, ['scripts/a.mjs', 'scripts/b.mjs'], dir), [
      'scripts/a.mjs',
    ]);
    assert.deepEqual(changedPaths(base, ['scripts/a.mjs'], dir), ['scripts/a.mjs']);
    assert.throws(() => mergeBase('gibt-es-nicht', dir));
    assert.throws(() => mergeBase('--output=x', dir), /INVALID_REF/);
    assert.throws(() => changedPaths('--x', ['a'], dir), /INVALID_REF/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('diff-coverage CLI: Bedienfehler 2, gedeckt 0, ungedeckt 1, Abschwächung, Skript-Abweichung', () => {
  const { dir, git } = gitRepo();
  try {
    assert.equal(run(DIFF_CLI, dir, []).status, 2);
    assert.equal(run(DIFF_CLI, dir, ['--base']).status, 2);
    writeFileSync(join(dir, 'ok.info'), 'SF:scripts/a.mjs\nDA:1,1\nDA:2,1\nend_of_record\n');
    const ok = run(DIFF_CLI, dir, ['--base', 'main', '--lcov', 'ok.info']);
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /Geändert: Zeilen 100\.0 %/);
    writeFileSync(join(dir, 'bad.info'), 'SF:scripts/a.mjs\nDA:1,1\nDA:2,0\nend_of_record\n');
    const bad = run(DIFF_CLI, dir, ['--base', 'main', '--lcov', 'bad.info']);
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /LINES_BELOW_THRESHOLD/);

    const weaker = { ...REPO_POLICY, changed: { lines: 0, branches: 0 } };
    writeFileSync(join(dir, 'coverage-policy.json'), JSON.stringify(weaker));
    git('commit', '-qam', 'schwächer');
    const weak = run(DIFF_CLI, dir, ['--base', 'main', '--lcov', 'ok.info']);
    assert.equal(weak.status, 1);
    assert.match(weak.stderr, /POLICY_WEAKENED/);
    const exc = { PR_LABELS: '["coverage-exception"]' };
    const allowed = run(DIFF_CLI, dir, ['--base', 'main', '--lcov', 'ok.info'], exc);
    assert.equal(allowed.status, 0, allowed.stderr);

    const pkg = { scripts: { 'test:coverage': 'node --test' } };
    writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg));
    const mism = run(DIFF_CLI, dir, ['--base', 'main', '--lcov', 'ok.info'], exc);
    assert.equal(mism.status, 1);
    assert.match(mism.stderr, /POLICY_SCRIPT_MISMATCH/);

    writeFileSync(
      join(dir, 'weak.json'),
      JSON.stringify({ ...REPO_POLICY, changed: { lines: 0, branches: 0 } }),
    );
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ scripts: { 'test:coverage': SCRIPT } }),
    );
    const other = run(DIFF_CLI, dir, [
      '--base',
      'main',
      '--lcov',
      'ok.info',
      '--policy',
      'weak.json',
    ]);
    assert.match(
      other.stderr,
      /POLICY_WEAKENED/,
      'Vergleich immer mit der kanonischen Basis-Datei',
    );
    writeFileSync(join(dir, 'coverage-policy.json'), '{}');
    assert.equal(run(DIFF_CLI, dir, ['--base', 'main', '--lcov', 'ok.info']).status, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('diff-coverage CLI: kritische Datei wird markiert', () => {
  const { dir } = gitRepo();
  try {
    writeFileSync(join(dir, 'ok.info'), 'SF:scripts/a.mjs\nDA:1,1\nDA:2,1\nend_of_record\n');
    const d = run(DIFF_CLI, dir, ['--base', 'main', '--lcov', 'ok.info']);
    assert.equal(d.status, 0, d.stderr);
    assert.match(d.stdout, /\[kritisch\] scripts\/a\.mjs/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('coverage-ratchet CLI: ok, Rückgang, Manipulation, ungültige Werte, Update hebt nur an', () => {
  const { dir, git } = gitRepo();
  try {
    const good = 'SF:scripts/a.mjs\nDA:1,1\nDA:2,1\nBRDA:1,0,0,1\nend_of_record\n';
    writeFileSync(join(dir, 'l.info'), good);
    // a.mjs ist kritisch und voll abgedeckt; z.mjs senkt die Gesamtabdeckung unter die Basis.
    writeFileSync(
      join(dir, 'low.info'),
      'SF:scripts/a.mjs\nDA:1,1\nDA:2,1\nend_of_record\nSF:scripts/z.mjs\nDA:1,0\nDA:2,0\nDA:3,0\nend_of_record\n',
    );
    assert.equal(run(RATCHET_CLI, dir, ['--lcov', 'l.info']).status, 0);
    const reg = run(RATCHET_CLI, dir, ['--lcov', 'low.info']);
    assert.equal(reg.status, 1);
    assert.match(reg.stderr, /COVERAGE_REGRESSION/);

    writeFileSync(join(dir, 'coverage-baseline.json'), JSON.stringify({ lines: 10, branches: 10 }));
    git('commit', '-qam', 'senke Basis');
    const tamper = run(RATCHET_CLI, dir, ['--lcov', 'low.info', '--base', 'main']);
    assert.equal(tamper.status, 1);
    assert.match(tamper.stderr, /BASELINE_TAMPER/);
    assert.match(tamper.stderr, /COVERAGE_REGRESSION/, 'gegen die höhere Basis der Basis geprüft');
    const exc = { PR_LABELS: '["coverage-exception"]' };
    const labelled = run(RATCHET_CLI, dir, ['--lcov', 'low.info', '--base', 'main'], exc);
    assert.equal(labelled.status, 0, labelled.stderr);
    assert.equal(run(RATCHET_CLI, dir, ['--lcov', 'l.info', '--base', 'gibt-es-nicht']).status, 2);
    assert.equal(run(RATCHET_CLI, dir, ['--lcov', 'l.info', '--base']).status, 2);
    assert.equal(run(RATCHET_CLI, dir, ['--lcov', 'l.info', '--base', 'feature']).status, 0);

    writeFileSync(join(dir, 'coverage-baseline.json'), '{}');
    assert.equal(run(RATCHET_CLI, dir, ['--lcov', 'l.info']).status, 2);
    writeFileSync(join(dir, 'coverage-baseline.json'), JSON.stringify({ lines: 10, branches: 10 }));

    assert.equal(run(RATCHET_CLI, dir, ['--lcov', 'l.info', '--update']).status, 0);
    const b = JSON.parse(readFileSync(join(dir, 'coverage-baseline.json'), 'utf8'));
    assert.deepEqual(b, { lines: 95, branches: 90 }, 'Abstand 5/10 zum aktuellen Stand');
    assert.equal(run(RATCHET_CLI, dir, ['--lcov', 'low.info', '--update']).status, 0);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'coverage-baseline.json'), 'utf8')), b);

    const { ratchetTolerance, ...noTol } = REPO_POLICY;
    assert.ok(ratchetTolerance);
    writeFileSync(join(dir, 'p.json'), JSON.stringify(noTol));
    assert.equal(run(RATCHET_CLI, dir, ['--lcov', 'l.info', '--policy', 'p.json']).status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('findHidden: nur Dateien ohne Hunks und mit Inhaltsänderung', () => {
  const ch = changed({ 'scripts/a.mjs': [1] });
  assert.deepEqual(
    findHidden(
      ['scripts/a.mjs', 'scripts/b.mjs', 'scripts/c.mjs'],
      ch,
      (n) => n === 'scripts/c.mjs',
    ),
    ['scripts/b.mjs'],
  );
});

test('reportCompleteness: leerer Bericht und fehlende Dateien schlagen fehl', () => {
  const lcov = parseLcov(LCOV);
  assert.deepEqual(reportCompleteness(['scripts/a.mjs'], lcov), []);
  assert.deepEqual(
    reportCompleteness(['scripts/fehlt.mjs'], lcov).map((f) => f.code),
    ['FILE_NOT_IN_REPORT_TREE'],
  );
  assert.deepEqual(
    reportCompleteness([], new Map()).map((f) => f.code),
    ['EMPTY_REPORT'],
  );
});

test('trackedInScope: versionierte Dateien laut Richtlinie', () => {
  const { dir, git } = gitRepo();
  try {
    writeFileSync(join(dir, 'scripts', 'a.test.mjs'), '');
    writeFileSync(join(dir, 'README.md'), '');
    git('add', '-A');
    git('commit', '-qm', 'mehr');
    assert.deepEqual(trackedInScope(POLICY, dir), ['scripts/a.mjs']);
    const { exclude, ...noEx } = POLICY;
    assert.ok(exclude);
    assert.deepEqual(trackedInScope(noEx, dir), ['scripts/a.mjs', 'scripts/a.test.mjs']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI: gelöschte Tests bzw. fehlende Dateien im Bericht schlagen in beiden Prüfungen fehl', () => {
  const { dir } = gitRepo();
  try {
    writeFileSync(join(dir, 'empty.info'), '');
    const r = run(RATCHET_CLI, dir, ['--lcov', 'empty.info']);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /EMPTY_REPORT/);
    assert.match(r.stderr, /FILE_NOT_IN_REPORT_TREE/);
    const d = run(DIFF_CLI, dir, ['--base', 'main', '--lcov', 'empty.info']);
    assert.equal(d.status, 1);
    assert.match(d.stderr, /FILE_NOT_IN_REPORT_TREE/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('criticalFileFloor: kritische Datei als Ganzes unter Schwelle → Fehler, fehlend → übersprungen', () => {
  const lcov = parseLcov(LCOV);
  assert.deepEqual(
    criticalFileFloor(lcov, POLICY).map((f) => f.code),
    ['CRITICAL_FILE_FLOOR_BRANCHES'],
  );
  const low = parseLcov('SF:scripts/crit.mjs\nDA:1,0\nDA:2,1\nend_of_record\n');
  assert.deepEqual(
    criticalFileFloor(low, POLICY).map((f) => f.code),
    ['CRITICAL_FILE_FLOOR_LINES'],
  );
  assert.deepEqual(criticalFileFloor(new Map(), POLICY), []);
});

test('Ratsche zeigt n/a bei leerem Bericht', () => {
  const { dir } = gitRepo();
  try {
    writeFileSync(join(dir, 'empty.info'), '');
    assert.match(run(RATCHET_CLI, dir, ['--lcov', 'empty.info']).stdout, /Zeilen n\/a/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('criticalPathsMissing: Muster ohne Treffer → CRITICAL_PATH_MISSING, Glob mit Treffern → ok', () => {
  assert.deepEqual(criticalPathsMissing(['scripts/a.mjs'], POLICY), [
    { code: 'CRITICAL_PATH_MISSING', pattern: 'scripts/crit.mjs' },
  ]);
  const glob = { ...POLICY, critical: { ...POLICY.critical, paths: ['scripts/*.mjs'] } };
  assert.deepEqual(criticalPathsMissing(['scripts/a.mjs', 'scripts/crit.mjs'], glob), []);
  assert.deepEqual(
    criticalPathsMissing(['scripts/x/a.mjs'], glob).map((f) => f.pattern),
    ['scripts/*.mjs'],
    '* überschreitet keine Ordnergrenze',
  );
});

test('criticalFileFloor: Glob gilt für jede passende Datei des Berichts', () => {
  const glob = { ...POLICY, critical: { ...POLICY.critical, paths: ['scripts/*.mjs'] } };
  const found = criticalFileFloor(parseLcov(LCOV), glob).map((f) => [f.code, f.file]);
  assert.deepEqual(found.sort(), [
    ['CRITICAL_FILE_FLOOR_BRANCHES', 'scripts/a.mjs'],
    ['CRITICAL_FILE_FLOOR_BRANCHES', 'scripts/crit.mjs'],
    ['CRITICAL_FILE_FLOOR_LINES', 'scripts/a.mjs'],
  ]);
});

test('CLI: umbenannte kritische Datei (git mv) → CRITICAL_PATH_MISSING in beiden Prüfungen', () => {
  const { dir, git } = gitRepo();
  try {
    git('mv', 'scripts/a.mjs', 'scripts/b.mjs');
    git('commit', '-qm', 'umbenannt');
    writeFileSync(join(dir, 'ren.info'), 'SF:scripts/b.mjs\nDA:1,1\nDA:2,1\nend_of_record\n');
    const d = run(DIFF_CLI, dir, ['--base', 'main', '--lcov', 'ren.info']);
    assert.equal(d.status, 1);
    assert.match(d.stderr, /CRITICAL_PATH_MISSING/);
    const r = run(RATCHET_CLI, dir, ['--lcov', 'ren.info']);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /CRITICAL_PATH_MISSING/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('globToRegExp: Zeilenumbruch im Dateinamen wird vom Muster erfasst (kein Umgehen per Name)', () => {
  assert.ok(matchesAny('.github/x\ny.yml', ['.github/**']));
  assert.ok(matchesAny('scripts/a\nb/c.mjs', ['scripts/**/*.mjs']));
  assert.ok(matchesAny('.npmrc\n', ['**/.npmrc']) === false);
  assert.ok(matchesAny('x/.npmrc', ['**/.npmrc']));
});

test('changedPaths: Dateinamen mit Tabulator, Zeilenumbruch und Anführungszeichen bleiben ganz (-z)', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cl-z-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 't',
        GIT_AUTHOR_EMAIL: 't@example.invalid',
        GIT_COMMITTER_NAME: 't',
        GIT_COMMITTER_EMAIL: 't@example.invalid',
      },
    });
  git('init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'x.txt'), 'x\n');
  git('add', '-A');
  git('commit', '-qm', 'base');
  const name = 'a\tb\nc"d.txt';
  writeFileSync(join(dir, name), 'neu\n');
  git('add', '-A');
  assert.deepEqual(changedPaths('main', [], dir), [name]);
});
