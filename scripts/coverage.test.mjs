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
} from './coverage-lib.mjs';
import { evaluate } from './diff-coverage.mjs';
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

const changed = (obj) => new Map(Object.entries(obj).map(([f, ls]) => [f, new Set(ls)]));

test('parseLcov liest Zeilen und Zweige, "-" zählt als 0', () => {
  const f = parseLcov(LCOV);
  assert.equal(f.get('scripts/a.mjs').lines.get(2), 0);
  assert.equal(f.get('scripts/crit.mjs').branches[1].taken, 0);
  assert.equal(f.size, 2);
});

test('parseLcov führt doppelte SF-Blöcke zusammen und nimmt den höchsten Treffer', () => {
  const f = parseLcov('SF:x.mjs\nDA:1,0\nend_of_record\nSF:x.mjs\nDA:1,3\nend_of_record\n');
  assert.equal(f.get('x.mjs').lines.get(1), 3);
});

test('parseLcov ignoriert Zeilen außerhalb eines Blocks und kaputte Werte', () => {
  const f = parseLcov('DA:1,1\nSF:y.mjs\nDA:2,x\nBRDA:2,0,0,x\n');
  assert.equal(f.get('y.mjs').lines.get(2), 0);
  assert.equal(f.get('y.mjs').branches[0].taken, 0);
});

test('parseDiff liest Hunks inkl. Einzelzeilen, gelöschte Dateien und Nullhunks', () => {
  const d = parseDiff(
    [
      'diff --git a/scripts/a.mjs b/scripts/a.mjs',
      '--- a/scripts/a.mjs',
      '+++ b/scripts/a.mjs',
      '@@ -1,0 +2,2 @@',
      '@@ -9 +10 @@',
      '@@ -20,3 +21,0 @@',
      '+++ /dev/null',
      '@@ -1,2 +0,0 @@',
      '@@ kaputt @@',
    ].join('\n'),
  );
  assert.deepEqual(
    [...d.get('scripts/a.mjs')].sort((x, y) => x - y),
    [2, 3, 10],
  );
  assert.equal(d.size, 1);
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
});

test('evaluate: ausreichend abgedeckt → ok', () => {
  const r = evaluate(changed({ 'scripts/a.mjs': [1, 3, 4] }), parseLcov(LCOV), {
    ...POLICY,
    changed: { lines: 90, branches: 50 },
  });
  assert.equal(r.ok, true, JSON.stringify(r.failures));
  assert.equal(r.report[0].lines, '2/2');
});

test('evaluate: ungetestete geänderte Zeile und Zweig → Fehler', () => {
  const r = evaluate(changed({ 'scripts/a.mjs': [1, 2, 3] }), parseLcov(LCOV), POLICY);
  const codes = r.failures.map((f) => f.code);
  assert.ok(codes.includes('LINES_BELOW_THRESHOLD'));
  assert.ok(codes.includes('BRANCHES_BELOW_THRESHOLD'));
});

test('evaluate: kritischer Pfad braucht 95 % Zweige', () => {
  const r = evaluate(changed({ 'scripts/crit.mjs': [2] }), parseLcov(LCOV), {
    ...POLICY,
    changed: { lines: 0, branches: 0 },
  });
  assert.deepEqual(
    r.failures.map((f) => f.code),
    ['CRITICAL_BRANCHES_BELOW_THRESHOLD'],
  );
  assert.equal(r.report[0].critical, true);
});

test('evaluate: geänderte Datei fehlt im Bericht → FILE_NOT_IN_REPORT', () => {
  const r = evaluate(changed({ 'scripts/neu.mjs': [1] }), parseLcov(LCOV), POLICY);
  assert.equal(r.failures[0].code, 'FILE_NOT_IN_REPORT');
});

test('evaluate: Tests, Dateien außerhalb und leere Änderungen werden übersprungen', () => {
  const r = evaluate(
    changed({ 'scripts/a.test.mjs': [1], 'README.md': [1], 'scripts/a.mjs': [] }),
    parseLcov(LCOV),
    POLICY,
  );
  assert.equal(r.ok, true);
  assert.equal(r.report.length, 0);
});

test('compare: Rückgang über Toleranz → COVERAGE_REGRESSION, innerhalb → ok', () => {
  assert.deepEqual(compare({ lines: 90, branches: 80 }, { lines: 90.05, branches: 80 }, 0.1), []);
  const f = compare({ lines: 89, branches: 80 }, { lines: 90, branches: 81 }, 0.1);
  assert.deepEqual(
    f.map((x) => x.metric),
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
  writeFileSync(join(dir, 'coverage-policy.json'), JSON.stringify(POLICY));
  writeFileSync(join(dir, 'coverage-baseline.json'), JSON.stringify({ lines: 50, branches: 50 }));
  git('add', '-A');
  git('commit', '-qm', 'base');
  git('checkout', '-qb', 'feature');
  writeFileSync(join(dir, 'scripts', 'a.mjs'), 'export const a = 1;\nexport const b = 2;\n');
  git('commit', '-qam', 'change');
  return { dir, git };
}

test('gitChangedLines liefert die geänderten Zeilen gegenüber der Basis', () => {
  const { dir } = gitRepo();
  try {
    assert.deepEqual([...gitChangedLines('main', dir).get('scripts/a.mjs')], [2]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('diff-coverage CLI: ohne --base Exit 2, gedeckt 0, ungedeckt 1', () => {
  const { dir } = gitRepo();
  try {
    const run = (args) =>
      spawnSync(process.execPath, [DIFF_CLI, ...args], { cwd: dir, encoding: 'utf8' });
    assert.equal(run([]).status, 2);
    writeFileSync(join(dir, 'ok.info'), 'SF:scripts/a.mjs\nDA:1,1\nDA:2,1\nend_of_record\n');
    const ok = run(['--base', 'main', '--lcov', 'ok.info']);
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /Geändert: Zeilen 100\.0 %/);
    writeFileSync(join(dir, 'bad.info'), 'SF:scripts/a.mjs\nDA:1,1\nDA:2,0\nend_of_record\n');
    const bad = run(['--base', 'main', '--lcov', 'bad.info']);
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /LINES_BELOW_THRESHOLD/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('coverage-ratchet CLI: ok, Rückgang, Manipulation, Update hebt nur an', () => {
  const { dir, git } = gitRepo();
  try {
    const run = (args, env = {}) =>
      spawnSync(process.execPath, [RATCHET_CLI, ...args], {
        cwd: dir,
        encoding: 'utf8',
        env: { ...process.env, ...env },
      });
    writeFileSync(
      join(dir, 'l.info'),
      'SF:scripts/a.mjs\nDA:1,1\nDA:2,1\nBRDA:1,0,0,1\nend_of_record\n',
    );
    assert.equal(run(['--lcov', 'l.info']).status, 0);

    writeFileSync(
      join(dir, 'low.info'),
      'SF:scripts/a.mjs\nDA:1,1\nDA:2,0\nDA:3,0\nend_of_record\n',
    );
    const reg = run(['--lcov', 'low.info']);
    assert.equal(reg.status, 1);
    assert.match(reg.stderr, /COVERAGE_REGRESSION/);

    writeFileSync(join(dir, 'coverage-baseline.json'), JSON.stringify({ lines: 10, branches: 10 }));
    git('commit', '-qam', 'senke Basis');
    const tamper = run(['--lcov', 'l.info', '--base', 'main']);
    assert.equal(tamper.status, 1);
    assert.match(tamper.stderr, /BASELINE_TAMPER/);
    const labelled = run(['--lcov', 'l.info', '--base', 'main'], {
      PR_LABELS: '["coverage-exception"]',
    });
    assert.equal(labelled.status, 0, labelled.stderr);
    const badLabels = run(['--lcov', 'l.info', '--base', 'main'], { PR_LABELS: 'kaputt' });
    assert.equal(badLabels.status, 1);
    const unknownBase = run(['--lcov', 'l.info', '--base', 'gibt-es-nicht']);
    assert.equal(unknownBase.status, 0, 'ohne alte Basislinie keine Manipulationsprüfung');

    assert.equal(run(['--lcov', 'l.info', '--update']).status, 0);
    const b = JSON.parse(readFileSync(join(dir, 'coverage-baseline.json'), 'utf8'));
    assert.deepEqual(b, { lines: 100, branches: 100 });
    assert.equal(run(['--lcov', 'low.info', '--update']).status, 0);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'coverage-baseline.json'), 'utf8')), b);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('isEntrypoint: true für das eigene Modul, false bei fremdem oder fehlendem Pfad', () => {
  assert.equal(isEntrypoint(new URL('./diff-coverage.mjs', import.meta.url).href, DIFF_CLI), true);
  assert.equal(
    isEntrypoint(new URL('./diff-coverage.mjs', import.meta.url).href, RATCHET_CLI),
    false,
  );
  assert.equal(isEntrypoint(import.meta.url, join(tmpdir(), 'gibt-es-nicht-' + Date.now())), false);
  assert.equal(isEntrypoint(import.meta.url, null), false);
});

test('parseLabels: JSON-Liste, sonst leer', () => {
  assert.deepEqual(parseLabels('["a", 1]'), ['a', '1']);
  assert.deepEqual(parseLabels('{"a":1}'), []);
  assert.deepEqual(parseLabels('kaputt'), []);
  assert.deepEqual(parseLabels(undefined), []);
});

test('Randfälle: kaputter Hunk bei bekannter Datei, Policy ohne exclude und ohne Toleranz', () => {
  const d = parseDiff('+++ b/scripts/a.mjs\n@@ kaputt @@\n@@ -1 +5 @@\n');
  assert.deepEqual([...d.get('scripts/a.mjs')], [5]);
  const { exclude, ...noExclude } = POLICY;
  assert.ok(exclude);
  const r = evaluate(changed({ 'scripts/a.mjs': [1] }), parseLcov(LCOV), noExclude);
  assert.equal(r.ok, true);
});

test('CLI: kritische Datei wird markiert; Ratsche ohne Toleranz nutzt 0,1', () => {
  const { dir } = gitRepo();
  try {
    const { ratchetTolerance, ...noTol } = {
      ...POLICY,
      critical: { ...POLICY.critical, paths: ['scripts/a.mjs'] },
    };
    assert.equal(ratchetTolerance, 0.1);
    writeFileSync(join(dir, 'p.json'), JSON.stringify(noTol));
    writeFileSync(join(dir, 'ok.info'), 'SF:scripts/a.mjs\nDA:1,1\nDA:2,1\nend_of_record\n');
    const d = spawnSync(
      process.execPath,
      [DIFF_CLI, '--base', 'main', '--lcov', 'ok.info', '--policy', 'p.json'],
      { cwd: dir, encoding: 'utf8' },
    );
    assert.equal(d.status, 0, d.stderr);
    assert.match(d.stdout, /\[kritisch\] scripts\/a\.mjs/);
    const r = spawnSync(
      process.execPath,
      [RATCHET_CLI, '--lcov', 'ok.info', '--policy', 'p.json'],
      { cwd: dir, encoding: 'utf8' },
    );
    assert.equal(r.status, 0, r.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
