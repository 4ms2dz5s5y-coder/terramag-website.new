import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { classify, findUnpinned, checkDir, checkRepo, offsetOf } from './check-action-pins.mjs';

const SHA = '34e114876b0b11c390a56381ad16ebd13914f8d5';
const SCRIPT = fileURLToPath(new URL('./check-action-pins.mjs', import.meta.url));
const steps = (s) => `jobs:\n  a:\n    steps:\n${s}\n`;

function tmp(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

test('gepinnte Action ist erlaubt', () => {
  assert.deepEqual(findUnpinned(steps(`      - uses: actions/checkout@${SHA} # v4.3.1`)), []);
});

test('Tag statt SHA wird mit Zeile gemeldet', () => {
  const p = findUnpinned(steps('      - uses: actions/checkout@v4'));
  assert.equal(p.length, 1);
  assert.equal(p[0].line, 4);
  assert.match(p[0].reason, /Commit-SHA/);
});

test('Branch, fehlende Referenz, verkürzte und großgeschriebene SHA werden gemeldet', () => {
  for (const ref of [
    'actions/setup-node@main',
    'actions/setup-node',
    'actions/checkout@34e1148',
    `actions/checkout@${SHA.toUpperCase()}`,
  ]) {
    assert.equal(findUnpinned(steps(`      - uses: ${ref}`)).length, 1, ref);
  }
});

test('Umgehungsformen aus der Prüfung werden erkannt', () => {
  const forms = [
    '      - { uses: actions/checkout@v4 }',
    '      - "uses": actions/checkout@v4',
    "      - 'uses': actions/checkout@v4",
    '      - uses:\n          actions/checkout@v4',
    '      - uses: >-\n          actions/checkout@v4',
  ];
  for (const f of forms) {
    assert.equal(findUnpinned(steps(f)).length, 1, f);
  }
  assert.equal(findUnpinned('jobs:\n  a:\n    steps: [{uses: actions/checkout@v4}]\n').length, 1);
});

test('Anker und Aliase werden aufgelöst (Schlüssel und Wert)', () => {
  const aliasKey = 'x: &k uses\njobs:\n  a:\n    steps:\n      - *k : actions/checkout@v4\n';
  assert.equal(findUnpinned(aliasKey).length, 1);
  const aliasValueBad = 'x: &r actions/checkout@v4\njobs:\n  a:\n    steps:\n      - uses: *r\n';
  assert.equal(findUnpinned(aliasValueBad).length, 1);
  const aliasValueGood = `x: &r actions/checkout@${SHA}\njobs:\n  a:\n    steps:\n      - uses: *r\n`;
  assert.deepEqual(findUnpinned(aliasValueGood), []);
  const merge = 'base: &b\n  uses: actions/checkout@v4\njobs:\n  a:\n    steps:\n      - <<: *b\n';
  assert.ok(findUnpinned(merge).length >= 1);
});

test('Groß-/Kleinschreibung des Schlüssels wird ignoriert', () => {
  assert.equal(findUnpinned(steps('      - Uses: actions/checkout@v4')).length, 1);
  assert.equal(findUnpinned(steps('      - USES: actions/checkout@v4')).length, 1);
});

test('nicht-skalare Schlüssel schlagen fehl', () => {
  assert.match(findUnpinned('? [a, b]\n: x\n')[0].reason, /kein einfacher Text/);
});

test('lokale Actions nur unter .github/actions/', () => {
  assert.equal(findUnpinned(steps('      - uses: ./tools/x')).length, 1);
  assert.equal(findUnpinned(steps('      - uses: ./.github/actions/../../x')).length, 1);
});

test('lokaler wiederverwendbarer Workflow ist erlaubt', () => {
  assert.deepEqual(findUnpinned('jobs:\n  a:\n    uses: ./.github/workflows/reusable.yml\n'), []);
  assert.equal(findUnpinned('jobs:\n  a:\n    uses: ./.github/workflows/../x.yml\n').length, 1);
});

test('Docker-Image einer lokalen Docker-Action braucht Digest', () => {
  assert.equal(findUnpinned('runs:\n  using: docker\n  image: docker://alpine:latest\n').length, 1);
  assert.deepEqual(
    findUnpinned(`runs:\n  using: docker\n  image: docker://alpine@sha256:${'b'.repeat(64)}\n`),
    [],
  );
  assert.deepEqual(findUnpinned('runs:\n  using: docker\n  image: Dockerfile\n'), []);
});

test('P-CI-02: docker:// ohne Rücksicht auf Groß-/Kleinschreibung und Randleerzeichen', () => {
  assert.equal(findUnpinned(steps('      - uses: Docker://alpine:3.20')).length, 1);
  assert.equal(findUnpinned(steps('      - uses: " actions/checkout@v4"')).length, 1);
  assert.equal(findUnpinned('runs:\n  using: docker\n  image: Docker://alpine:latest\n').length, 1);
  assert.equal(
    findUnpinned('runs:\n  using: docker\n  image: " docker://alpine:latest"\n').length,
    1,
  );
});

test('P-CI-02: Alias als Wert von runs und in Listen wird aufgelöst', () => {
  const runsAlias = 'x: &a\n  using: docker\n  image: docker://alpine:latest\nruns: *a\n';
  assert.equal(findUnpinned(runsAlias).filter((p) => /Digest/.test(p.reason)).length, 1);
  const stepAlias = 's: &s\n  uses: a/b@v1\njobs:\n  j:\n    steps:\n      - *s\n';
  assert.ok(findUnpinned(stepAlias).length >= 1);
});

test('P-CI-02: image wird nur unter runs.image geprüft', () => {
  const input = steps(
    '      - uses: ./.github/actions/x\n        with:\n          image: docker://foo:latest',
  );
  assert.deepEqual(findUnpinned(input), []);
});

test('wiederverwendbarer Workflow auf Job-Ebene wird geprüft', () => {
  assert.equal(
    findUnpinned('jobs:\n  a:\n    uses: org/repo/.github/workflows/x.yml@v1\n').length,
    1,
  );
  assert.deepEqual(
    findUnpinned(`jobs:\n  a:\n    uses: org/repo/.github/workflows/x.yml@${SHA}\n`),
    [],
  );
});

test('Text in run-Blöcken ist kein uses-Schlüssel', () => {
  assert.deepEqual(
    findUnpinned(steps('      - run: |\n          echo "uses: actions/checkout@v4"')),
    [],
  );
});

test('lokale Action und Unterpfad mit SHA sind erlaubt', () => {
  assert.deepEqual(findUnpinned(steps('      - uses: ./.github/actions/setup')), []);
  assert.deepEqual(findUnpinned(steps(`      - uses: github/codeql-action/init@${SHA}`)), []);
});

test('Docker-Image braucht sha256-Digest', () => {
  assert.equal(findUnpinned(steps('      - uses: docker://alpine:3.20')).length, 1);
  assert.deepEqual(
    findUnpinned(steps(`      - uses: docker://alpine@sha256:${'a'.repeat(64)}`)),
    [],
  );
});

test('uses ohne Text-Wert und unlesbares YAML schlagen fehl', () => {
  assert.match(findUnpinned(steps('      - uses: [a, b]'))[0].reason, /gültigen Text-Wert/);
  assert.match(findUnpinned(steps('      - uses:'))[0].reason, /gültigen Text-Wert/);
  assert.match(findUnpinned('jobs: [unclosed\n')[0].reason, /nicht lesbar/);
  assert.match(classify(42), /gültigen Text-Wert/);
});

test('mehrere YAML-Dokumente in einer Datei werden alle geprüft', () => {
  assert.equal(
    findUnpinned(
      `${steps(`      - uses: actions/checkout@${SHA}`)}---\n${steps('      - uses: a/b@v1')}`,
    ).length,
    1,
  );
});

test('checkDir prüft nur YAML-Dateien und auf Wunsch rekursiv', () => {
  const dir = tmp('pins-');
  try {
    writeFileSync(join(dir, 'ok.yml'), steps(`      - uses: actions/checkout@${SHA}`));
    writeFileSync(join(dir, 'bad.yaml'), steps('      - uses: actions/checkout@v4'));
    writeFileSync(join(dir, 'notes.txt'), '- uses: actions/checkout@v4\n');
    mkdirSync(join(dir, 'sub'));
    writeFileSync(join(dir, 'sub', 'action.yml'), 'runs:\n  steps:\n    - uses: a/b@v1\n');
    assert.equal(checkDir(dir).length, 1);
    assert.equal(checkDir(dir, { recursive: true }).length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Symlinks werden gemeldet statt übersprungen (fail closed), auch Schleifen', () => {
  const dir = tmp('pins-link-');
  try {
    mkdirSync(join(dir, 'a'));
    symlinkSync(dir, join(dir, 'a', 'loop'));
    writeFileSync(join(dir, 'a', 'x.yml'), steps(`      - uses: a/b@${SHA}`));
    const p = checkDir(dir, { recursive: true });
    assert.equal(p.length, 1);
    assert.match(p[0].reason, /Symlink/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('symlinkte lokale Action wird gemeldet', () => {
  const root = tmp('repo-link-');
  try {
    mkdirSync(join(root, 'tools', 'x'), { recursive: true });
    writeFileSync(
      join(root, 'tools', 'x', 'action.yml'),
      'runs:\n  steps:\n    - uses: evil/a@v1\n',
    );
    mkdirSync(join(root, '.github', 'actions'), { recursive: true });
    symlinkSync(join(root, 'tools', 'x'), join(root, '.github', 'actions', 'x'));
    const p = checkRepo(root);
    assert.equal(p.length, 1);
    assert.match(p[0].reason, /Symlink/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('symlinktes Wurzelverzeichnis wird gemeldet', () => {
  const root = tmp('repo-rootlink-');
  try {
    mkdirSync(join(root, 'real'));
    mkdirSync(join(root, '.github'));
    symlinkSync(join(root, 'real'), join(root, '.github', 'workflows'));
    assert.match(checkRepo(root)[0].reason, /Symlink/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('P-CI-02: Dateiendung .YML/.YAML wird geprüft', () => {
  const dir = tmp('pins-ext-');
  try {
    writeFileSync(join(dir, 'w.YML'), steps('      - uses: actions/checkout@v4'));
    writeFileSync(join(dir, 'v.Yaml'), steps('      - uses: actions/checkout@v4'));
    assert.equal(checkDir(dir).length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('P-CI-02: symlinkter .github-Ordner wird gemeldet', () => {
  const root = tmp('repo-ghlink-');
  try {
    mkdirSync(join(root, 'real', 'workflows'), { recursive: true });
    symlinkSync(join(root, 'real'), join(root, '.github'));
    const p = checkRepo(root);
    assert.equal(p.length, 1);
    assert.match(p[0].reason, /Symlink/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('P-CI-02: Lesefehler am .github-Ordner werden weitergereicht', () => {
  const dir = tmp('repo-ghfile-');
  try {
    writeFileSync(join(dir, 'datei'), '');
    assert.throws(() => checkRepo(join(dir, 'datei')), { code: 'ENOTDIR' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('checkRepo prüft Workflows und lokale Composite-Actions', () => {
  const root = tmp('repo-');
  try {
    mkdirSync(join(root, '.github', 'workflows'), { recursive: true });
    mkdirSync(join(root, '.github', 'actions', 'setup'), { recursive: true });
    writeFileSync(
      join(root, '.github', 'workflows', 'ci.yml'),
      steps(`      - uses: actions/checkout@${SHA}`),
    );
    writeFileSync(
      join(root, '.github', 'actions', 'setup', 'action.yml'),
      'runs:\n  using: composite\n  steps:\n    - uses: actions/setup-node@v4\n',
    );
    const p = checkRepo(root);
    assert.equal(p.length, 1);
    assert.match(p[0].file, /action\.yml$/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('fehlendes Verzeichnis ergibt keine Verstöße, andere Lesefehler werden weitergereicht', () => {
  assert.deepEqual(checkDir(join(tmpdir(), 'gibt-es-nicht-' + Date.now())), []);
  const dir = tmp('pins-');
  try {
    writeFileSync(join(dir, 'datei'), '');
    assert.throws(() => checkDir(join(dir, 'datei')), { code: 'ENOTDIR' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Kommandozeile: Exit-Code 1 bei Verstoß, 0 wenn sauber, auch über Symlink', () => {
  const dir = tmp('pins-cli-');
  try {
    writeFileSync(join(dir, 'a.yml'), steps('      - uses: actions/checkout@v4'));
    const bad = spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' });
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /UNPINNED_ACTION/);

    const linkDir = tmp('pins-cli-link-');
    const link = join(linkDir, 'link.mjs');
    symlinkSync(SCRIPT, link);
    const viaLink = spawnSync(process.execPath, [link, dir], { encoding: 'utf8' });
    assert.equal(viaLink.status, 1, 'Symlink-Aufruf muss ebenfalls fehlschlagen');

    writeFileSync(join(dir, 'a.yml'), steps(`      - uses: actions/checkout@${SHA}`));
    const good = spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' });
    assert.equal(good.status, 0);
    assert.match(good.stdout, /gepinnt/);

    const repo = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8', cwd: dir });
    assert.equal(repo.status, 0, 'ohne Argument: Repo-Prüfung, hier ohne .github');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('offsetOf: erster Knoten mit Position, sonst 0', () => {
  assert.equal(offsetOf(null, { range: [7, 9, 9] }), 7);
  assert.equal(offsetOf({}, undefined), 0);
  assert.equal(offsetOf(), 0);
});

test('rekursiver Anker schlägt fehl statt abzustürzen; doppelte Funde werden zusammengefasst', () => {
  const p = findUnpinned('a: &a\n  b: *a\n');
  assert.equal(p.length, 1);
  assert.match(p[0].reason, /rekursiver Anker/);
  const s = 's: &s\n  - uses: a/b@v1\njobs:\n  j:\n    steps: *s\n';
  assert.equal(findUnpinned(s).length, 1);
  const seq = 'x: &q\n  - *q\n';
  assert.match(findUnpinned(seq)[0].reason, /rekursiver Anker/);
});

test('geteilte Anker werden nicht exponentiell oft durchlaufen', () => {
  let y = 'a0: &a0 {uses: x/y@v1}\n';
  for (let i = 1; i <= 24; i++) y += `a${i}: &a${i} [*a${i - 1}, *a${i - 1}]\n`;
  const t0 = Date.now();
  const p = findUnpinned(y);
  assert.ok(Date.now() - t0 < 5000, 'muss schnell sein');
  assert.equal(p.length, 1);
});
