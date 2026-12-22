import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { matchesAny } from './coverage-lib.mjs';
import {
  addedLines,
  autoMergeViolations,
  binaryViolations,
  commitMarkerFiles,
  gitlinkViolations,
  GITLINK_CODE,
  GITLINK_MODE,
  lfsPointerViolations,
  LFS_CODE,
  lockfileSourceViolations,
  LOCKFILE_SOURCE_CODE,
  parseLsTree,
  shrinkwrapViolations,
  SHRINKWRAP_CODE,
  inlineViolations,
  licenseWeakenings,
  gitleaksChanged,
  guardedFileViolations,
  markerCount,
  npmrcKeyViolations,
  npmrcModeViolations,
  npmrcViolations,
  GIT_MAX,
  NON_WAIVABLE,
  parseNumstat,
  policyViolations,
  signatureMatches,
  main,
  AUTO_MERGE_CODE,
  BINARY_CODE,
  INLINE_CODE,
  LICENSE_FILE,
  GITLEAKS_FILE,
  GUARDED_GLOBS,
  NPMRC_ALLOWED_KEYS,
  NPMRC_CODE,
  GITLEAKSIGNORE_CODE,
  gitleaksIgnoreViolations,
  waiverViolations,
  AGENT_ALLOWLIST_GLOBS,
  OWNER_REVIEW_CODE,
  AGENT_SCOPE_CODE,
  normalizeMarkerText,
} from './policy-guard.mjs';

const SCRIPT = fileURLToPath(new URL('./policy-guard.mjs', import.meta.url));
const CONTRIBUTING = fileURLToPath(new URL('../CONTRIBUTING.md', import.meta.url));
const POLICY = { allow: ['MIT', 'ISC'], exceptions: [] };
const EX = { package: 'p', version: '1.0.0', license: 'GPL-3.0', reason: 'R', reviewer: 'PO' };
const TOML = '[extend]\nuseDefault = true\n';
const json = (v) => JSON.stringify(v);
// Der Marker steht nur zur Laufzeit im Text, damit diese Datei selbst keinen Treffer auslöst.
const MARK = ['gitleaks', 'allow'].join(':');

/** Temporäres Git-Repo mit Basis "main": license-policy.json, .gitleaks.toml (optional) und Zusatzdateien. */
function gitRepo({ license = json(POLICY), gitleaks = TOML, extra = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'policy-repo-'));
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
  if (license !== null) writeFileSync(join(dir, LICENSE_FILE), license);
  if (gitleaks !== null) writeFileSync(join(dir, GITLEAKS_FILE), gitleaks);
  for (const [name, text] of Object.entries(extra)) writeFileSync(join(dir, name), text);
  writeFileSync(join(dir, 'x.txt'), 'x\n');
  git('add', '-A');
  git('commit', '-qm', 'base');
  return { dir, git };
}

/** Sammelt Logausgaben statt auf die Konsole zu schreiben. */
function logger() {
  const out = { log: [], error: [] };
  return {
    out,
    log: { log: (m) => out.log.push(m), error: (m) => out.error.push(m) },
  };
}

/** Pull Request: Zweig "feature" von "main", setup() ändert die Arbeitskopie, danach ein Commit. */
function changeRepo(setup, opts) {
  const repo = gitRepo(opts);
  repo.git('checkout', '-qb', 'feature');
  setup(repo.dir, repo.git);
  repo.git('add', '-A');
  repo.git('commit', '-qm', 'PR');
  return repo;
}

/** Pull Request mit neuen Dateien (Kurzform von changeRepo). */
function prRepo(files, { mainChange } = {}) {
  const repo = changeRepo((dir) => {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(join(dir, name, '..'), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
  });
  const { dir, git } = repo;
  if (mainChange) {
    git('checkout', '-q', 'main');
    writeFileSync(join(dir, mainChange.file), mainChange.text);
    git('commit', '-qam', 'main ändert sich');
    git('checkout', '-q', 'feature');
  }
  return repo;
}

const rm = (t, dir) => t.after(() => rmSync(dir, { recursive: true, force: true }));

/** PR-Beschreibung mit dem Häkchen des Product Owners (OD-38). */
const OWNER_BODY =
  '- [x] Dateiliste des PR selbst geprüft; alle sensiblen Pfade Zeile für Zeile gelesen (oder: laut Dateiliste keine geändert)\n';
const OWNER_ENV = { PR_LABELS: '["policy-exception"]', PR_BODY: OWNER_BODY };

test('licenseWeakenings: ohne Basis nichts zu vergleichen', () => {
  assert.deepEqual(licenseWeakenings(null, { allow: ['GPL-3.0'], exceptions: [EX] }), []);
});

test('licenseWeakenings: neue Erlaubnis und neue oder geänderte Ausnahme', () => {
  assert.deepEqual(
    licenseWeakenings(POLICY, { allow: ['MIT', 'ISC', 'GPL-3.0'], exceptions: [] }),
    ['allow'],
  );
  assert.deepEqual(licenseWeakenings(POLICY, { allow: ['MIT', 'ISC'], exceptions: [EX] }), [
    'exceptions',
  ]);
  const prev = { allow: ['MIT'], exceptions: [EX] };
  assert.deepEqual(
    licenseWeakenings(prev, { allow: ['MIT'], exceptions: [{ ...EX, reason: 'neu' }] }),
    ['exceptions'],
  );
});

test('licenseWeakenings: Verschärfungen und unveränderte Richtlinie sind unauffällig', () => {
  const prev = { allow: ['MIT', 'ISC'], exceptions: [EX] };
  assert.deepEqual(licenseWeakenings(prev, { allow: ['MIT'], exceptions: [] }), []);
  assert.deepEqual(licenseWeakenings(prev, { allow: ['ISC', 'MIT'], exceptions: [EX] }), []);
});

test('gitleaksChanged: nur echte Textänderungen gegenüber einer vorhandenen Basis', () => {
  assert.equal(gitleaksChanged(null, 'neu'), false);
  assert.equal(gitleaksChanged('alt', 'alt'), false);
  assert.equal(gitleaksChanged('alt', 'alt '), true);
});

test('guardedFileViolations: keine Datei → leer, sonst ein Verstoß mit allen Dateien', () => {
  assert.deepEqual(guardedFileViolations([]), []);
  assert.deepEqual(guardedFileViolations(['.gitleaks.toml', 'scripts/license-check.mjs']), [
    { code: 'GUARDED_FILE_CHANGED', files: ['.gitleaks.toml', 'scripts/license-check.mjs'] },
  ]);
});

test('addedLines: nur hinzugefügte Inhaltszeilen mit Pfad; Kopfzeilen, Löschungen und Hinweise ausgenommen', () => {
  const diff = [
    'diff --git a/a.txt b/a.txt',
    'index 1..2 100644',
    '--- a/a.txt',
    '+++ b/a.txt',
    '@@ -1 +1,3 @@',
    '-alt',
    '+neu',
    '++x',
    '+++ b/vorgetaeuscht',
    '\\ No newline at end of file',
    'diff --git a/.npmrc b/.npmrc',
    'new file mode 100644',
    '--- /dev/null',
    '+++ b/.npmrc',
    '@@ -0,0 +1 @@',
    '+z',
    '',
  ].join('\n');
  assert.deepEqual(addedLines(diff), [
    { file: 'a.txt', text: 'neu' },
    { file: 'a.txt', text: '+x' },
    { file: 'a.txt', text: '++ b/vorgetaeuscht' },
    { file: '.npmrc', text: 'z' },
  ]);
});

test('inlineViolations: ohne Treffer leer, sonst ein Verstoß mit den Dateien ohne Doppelungen', () => {
  assert.deepEqual(inlineViolations([{ file: 'a', text: 'frei' }]), []);
  assert.deepEqual(
    inlineViolations([
      { file: 'a.txt', text: `x ${MARK.toUpperCase()}` },
      { file: 'a.txt', text: `y ${MARK}` },
      { file: 'b.txt', text: MARK },
    ]),
    [{ code: INLINE_CODE, files: ['a.txt', 'b.txt'] }],
  );
});

test('policyViolations: kombiniert Richtlinien, Inline-Marker und geschützte Dateien', () => {
  const base = {
    prevLicense: POLICY,
    nextLicense: POLICY,
    prevGitleaks: TOML,
    nextGitleaks: TOML,
    changedGuarded: [],
    added: [],
  };
  assert.deepEqual(policyViolations(base), []);
  assert.deepEqual(
    policyViolations({
      ...base,
      nextLicense: { allow: ['MIT', 'ISC', 'GPL-3.0'], exceptions: [] },
      nextGitleaks: '',
      changedGuarded: ['.gitleaks.toml'],
      added: [{ file: 'a.txt', text: MARK }],
    }),
    [
      { code: 'LICENSE_POLICY_WEAKENED', fields: ['allow'] },
      { code: 'GITLEAKS_CONFIG_CHANGED' },
      { code: INLINE_CODE, files: ['a.txt'] },
      { code: 'GUARDED_FILE_CHANGED', files: ['.gitleaks.toml'] },
    ],
  );
  assert.deepEqual(
    policyViolations({
      prevLicense: null,
      nextLicense: POLICY,
      prevGitleaks: null,
      nextGitleaks: '',
      changedGuarded: [],
      added: [],
    }),
    [],
  );
});

test('GUARDED_GLOBS: vollständige Liste der geschützten Pfade', () => {
  assert.deepEqual(GUARDED_GLOBS, [
    '.github/**',
    'scripts/**',
    'tests/**',
    'package.json',
    'package-lock.json',
    '**/npm-shrinkwrap.json',
    '.npmrc',
    '.nvmrc',
    '.gitignore',
    '.gitattributes',
    '**/.gitattributes',
    '.gitleaks.toml',
    '.gitleaksignore',
    '.prettierrc',
    '.prettierignore',
    '.editorconfig',
    'eslint.config.*',
    '*.config.*',
    'coverage-policy.json',
    'coverage-baseline.json',
    'license-policy.json',
    'content/claims.json',
    'content/legal.json',
    'src/pages/impressum.astro',
    'src/pages/datenschutz.astro',
    'src/pages/index.astro',
    'src/components/Kontakt.astro',
    'src/components/Team.astro',
    'CONTRIBUTING.md',
    'pii-large-blobs.json',
    'osv-scanner.toml',
    '.review/**',
    'public/_headers',
    'public/_redirects',
    'astro.config.*',
    'functions/**',
    'wrangler.*',
    '**/*.test.*',
    '**/*-test.*',
    '**/*_test.*',
    '**/test-*.*',
    '**/test.*',
    '**/test/**',
    '**/package.json',
    'tsconfig*.json',
    'jsconfig.json',
    '**/.env*',
    'renovate.json',
    '.node-version',
    '**/.prettierrc',
    '**/.prettierrc.*',
    '**/prettier.config.*',
    '**/.prettierignore',
    '**/.editorconfig',
    '**/*.config.*',
    '**/.npmrc',
    '**/*.spec.*',
    '**/__tests__/**',
    'e2e/**',
    '**/vitest.*',
    '**/.babelrc*',
    '**/.mocharc*',
    '**/.stylelintrc*',
    '**/.swcrc',
    '**/.lintstagedrc*',
    '.yarnrc.yml',
    '.pnpmfile.cjs',
    'bunfig.toml',
    '.husky/**',
    '.vscode/**',
    '.devcontainer/**',
    'Dockerfile',
    'Makefile',
    'netlify.toml',
    'vercel.json',
    '.tool-versions',
    '.mise.toml',
    '**/.dev.vars*',
    'src/middleware.*',
    '**/wrangler.*',
  ]);
});

test('content/claims.json und CONTRIBUTING.md sind geschützt: Änderungen brauchen das Label policy-exception', () => {
  assert.ok(matchesAny('content/claims.json', GUARDED_GLOBS));
  assert.ok(matchesAny('CONTRIBUTING.md', GUARDED_GLOBS));
  assert.ok(!matchesAny('content/claims.jsonx', GUARDED_GLOBS));
  assert.ok(!matchesAny('content/other.json', GUARDED_GLOBS));
});

test('GUARDED_GLOBS: Muster treffen geschützte Pfade, nicht aber gewöhnliche Dateien', () => {
  const hits = [
    '.github/workflows/ci.yml',
    'scripts/a/b.mjs',
    'content/claims.json',
    'package.json',
    'docs/.gitattributes',
    'eslint.config.js',
    'vite.config.mjs',
    'public/_headers',
    'functions/api/x.js',
    'wrangler.toml',
    '.gitleaksignore',
    'coverage-baseline.json',
    // Erweiterte Muster: führendes "**/" trifft die Wurzel (null Verzeichnisse) und tiefe Dateien
    '.prettierrc',
    'app/.prettierrc',
    'src/app.test.js',
    'src/a/app-test.ts',
    'src/a/app_test.ts',
    'src/test-data.json',
    'a/b/test.js',
    'tests/unit/x.js',
    'packages/web/package.json',
    'tsconfig.json',
    'jsconfig.json',
    'app/.env.local',
    'renovate.json',
    '.node-version',
    'site/.editorconfig',
    'a/b/prettier.config.cjs',
    'a/vite.config.ts',
    'a/.npmrc',
    // Ergänzte Muster (Prüfkette, Build, Editor, Umgebung)
    'src/a.spec.ts',
    'src/__tests__/x.js',
    'e2e/login.js',
    'vitest.config.ts',
    'web/.babelrc.json',
    '.mocharc.yml',
    '.stylelintrc',
    '.swcrc',
    '.lintstagedrc.json',
    '.yarnrc.yml',
    '.pnpmfile.cjs',
    'bunfig.toml',
    '.husky/pre-commit',
    '.vscode/settings.json',
    '.devcontainer/devcontainer.json',
    'Dockerfile',
    'Makefile',
    'netlify.toml',
    'vercel.json',
    '.tool-versions',
    '.mise.toml',
    'app/.dev.vars.local',
    'src/middleware.ts',
    'workers/wrangler.jsonc',
  ];
  for (const p of hits) assert.ok(matchesAny(p, GUARDED_GLOBS), p);
  for (const p of [
    'README.md',
    'src/app.js',
    'public/robots.txt',
    'docs/config/x.md',
    'xwrangler.toml',
    'src/attest.js',
    'src/latest-data.json',
    'docs/testing.md',
    'packages/web/tsconfig.base.json',
    'x/renovate.json',
    'src/middleware-helfer.ts',
    'docs/Makefile.md',
    'e2e-notizen.md',
  ]) {
    assert.ok(!matchesAny(p, GUARDED_GLOBS), p);
  }
});

test('policyViolations: .npmrc und Auto-Merge werden zusammen mit den übrigen Verstößen gemeldet', () => {
  const base = {
    prevLicense: POLICY,
    nextLicense: POLICY,
    prevGitleaks: TOML,
    nextGitleaks: TOML,
    changedGuarded: ['.npmrc'],
    added: [],
  };
  assert.deepEqual(
    policyViolations({
      ...base,
      npmrcFiles: [{ file: '.npmrc', text: 'script-shell=/bin/sh\n' }],
      autoMerge: true,
    }).map((v) => v.code),
    [NPMRC_CODE, 'GUARDED_FILE_CHANGED', AUTO_MERGE_CODE],
  );
});

test('policyViolations: Binärdatei und Marker in Dateiinhalt werden gemeldet', () => {
  const base = {
    prevLicense: POLICY,
    nextLicense: POLICY,
    prevGitleaks: TOML,
    nextGitleaks: TOML,
    changedGuarded: [],
    added: [],
  };
  assert.deepEqual(
    policyViolations({
      ...base,
      files: [{ file: 'daten.bin', binary: true, bytes: TEXT }],
      markerFiles: ['a.txt'],
    }),
    [
      { code: INLINE_CODE, files: ['a.txt'] },
      { code: BINARY_CODE, files: ['daten.bin'] },
    ],
  );
});

test('markerCount: zählt ohne Groß-/Kleinschreibung in UTF-8, UTF-16LE und UTF-16BE', () => {
  const text = `x ${MARK.toUpperCase()} ${MARK}`;
  const le = Buffer.from(text, 'utf16le');
  const be = Buffer.from(le).swap16();
  assert.equal(markerCount(Buffer.from(text, 'utf8')), 2);
  assert.equal(markerCount(le), 2);
  assert.equal(markerCount(be), 2);
  // Ungerade Länge: das letzte Byte zählt für UTF-16 nicht, UTF-8 bleibt maßgeblich
  assert.equal(markerCount(Buffer.concat([Buffer.from(MARK, 'utf8'), Buffer.from([0])])), 1);
  assert.equal(markerCount(Buffer.from([0x61, 0, 0x62, 0x0a])), 0);
});

test('parseNumstat: -z-Ausgabe, "-" ist binär, Pfade mit Tabulator bleiben ganz', () => {
  assert.deepEqual(parseNumstat(''), []);
  assert.deepEqual(parseNumstat('1\t0\tx.txt\0-\t-\tb.bin\0'), [
    { file: 'x.txt', binary: false },
    { file: 'b.bin', binary: true },
  ]);
  assert.deepEqual(parseNumstat('1\t0\ta\tb.txt\0'), [{ file: 'a\tb.txt', binary: false }]);
});

const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
const TEXT = Buffer.from('reiner Text\n');
const WEBP = Buffer.from('RIFF\0\0\0\0WEBP', 'latin1');

test('binaryViolations: nur binäre Dateien ohne passende Bild- oder Schriftsignatur', () => {
  assert.deepEqual(
    binaryViolations([
      { file: 'a.txt', binary: false, bytes: TEXT },
      { file: 'b.png', binary: true, bytes: PNG },
      { file: 'C.WEBP', binary: true, bytes: WEBP },
    ]),
    [],
  );
  assert.deepEqual(
    binaryViolations([
      { file: 'a.txt', binary: true, bytes: TEXT },
      { file: 'b.woff2', binary: true, bytes: Buffer.from('wOF2') },
      { file: 'c.pdf', binary: true, bytes: Buffer.from('%PDF-1.4') },
      { file: 'd.png', binary: true, bytes: TEXT },
    ]),
    [{ code: BINARY_CODE, files: ['a.txt', 'c.pdf', 'd.png'] }],
  );
});

test('signatureMatches: Endung ohne Beachtung der Schreibweise und passende Signatur', () => {
  const cases = [
    ['a.png', PNG],
    ['a.jpg', Buffer.from('ffd8ffe0', 'hex')],
    ['a.JPEG', Buffer.from('ffd8ff', 'hex')],
    ['a.gif', Buffer.from('GIF89a')],
    ['a.webp', WEBP],
    ['a.avif', Buffer.from('\0\0\0\x1cftypavif', 'latin1')],
    ['a.avif', Buffer.from('\0\0\0\x1cftypavis', 'latin1')],
    ['a.ico', Buffer.from('00000100', 'hex')],
    ['a.woff2', Buffer.from('wOF2')],
  ];
  for (const [file, bytes] of cases) assert.equal(signatureMatches(file, bytes), true, file);
  // Falsche Signatur, unbekannte Endung, zu kurzer Inhalt und RIFF ohne WEBP
  assert.equal(signatureMatches('a.png', TEXT), false);
  assert.equal(signatureMatches('a.jpg', PNG), false);
  assert.equal(signatureMatches('a.webp', Buffer.from('RIFF0000WAVE')), false);
  assert.equal(signatureMatches('a.avif', Buffer.from('\0\0\0\x1cftypmif1', 'latin1')), false);
  assert.equal(signatureMatches('a.pdf', Buffer.from('%PDF')), false);
  assert.equal(signatureMatches('a.png', Buffer.alloc(0)), false);
});

test('npmrcKeyViolations: nur Erlaubnisliste; Kommentare, Leerzeilen und Schreibweise', () => {
  assert.deepEqual(
    npmrcKeyViolations(
      '.npmrc',
      'registry=https://registry.npmjs.org\n\n   \n# kommentar\n; anderer\nSave-Exact = true\nfund\r\nAUDIT-LEVEL=high\n',
    ),
    [],
  );
  assert.deepEqual(
    npmrcKeyViolations(
      '.npmrc',
      'node-options=--import=./hook.mjs\nNODE_OPTIONS=x\nnode_options=y\nscript-shell=/bin/bash\nscope:registry=https://x.invalid\n=leer\nbogus\n',
    ),
    [
      { file: '.npmrc', line: 1, key: 'node-options' },
      { file: '.npmrc', line: 2, key: 'node_options' },
      { file: '.npmrc', line: 3, key: 'node_options' },
      { file: '.npmrc', line: 4, key: 'script-shell' },
      { file: '.npmrc', line: 5, key: 'scope:registry' },
      { file: '.npmrc', line: 6, key: '' },
      { file: '.npmrc', line: 7, key: 'bogus' },
    ],
  );
});

test('npmrcViolations: ohne Verstöße leer, sonst ein Code mit allen Stellen', () => {
  assert.deepEqual(npmrcViolations([{ file: '.npmrc', text: 'fund=false\n' }]), []);
  assert.deepEqual(npmrcViolations([{ file: 'a/.npmrc', text: 'node-options=x\n' }]), [
    {
      code: NPMRC_CODE,
      entries: [{ file: 'a/.npmrc', line: 1, key: 'node-options' }],
    },
  ]);
});

test('autoMergeViolations: nur bei geschützten Dateien und aktiviertem Auto-Merge', () => {
  assert.deepEqual(autoMergeViolations([], true), []);
  assert.deepEqual(autoMergeViolations(['scripts/a.mjs'], false), []);
  assert.deepEqual(autoMergeViolations(['scripts/a.mjs'], true), [
    {
      code: AUTO_MERGE_CODE,
      files: ['scripts/a.mjs'],
      message: 'the owner must merge guarded PRs manually after reading them',
    },
  ]);
});

test('CONTRIBUTING.md: "Sensible Pfade" nennt genau dieselben Einträge wie der Wächter', () => {
  const md = readFileSync(CONTRIBUTING, 'utf8');
  const section = md.slice(md.indexOf('## Sensible Pfade'), md.indexOf('## Abdeckung'));
  const listed = [...section.matchAll(/^- (.*)$/gm)].flatMap((m) =>
    [...m[1].matchAll(/`([^`]+)`/g)].map((x) => x[1]),
  );
  assert.deepEqual([...listed].sort(), [...GUARDED_GLOBS].sort());
});

test('main: ohne --base, mit unbekannter Basis oder ungültiger Eingabe → Exit 2', (t) => {
  const { dir } = gitRepo();
  rm(t, dir);
  const { log, out } = logger();
  assert.equal(main([], {}, log, dir), 2);
  assert.equal(main(['--base'], {}, log, dir), 2);
  assert.equal(main(['--base', 'gibt-es-nicht'], {}, log, dir), 2);
  assert.match(out.error[0], /EINGABE_UNGUELTIG/);
});

test('main: ungültige Basis-Richtlinie oder Arbeitskopie → Exit 2 (fail closed)', (t) => {
  const broken = gitRepo({ license: '{ kaputt' });
  rm(t, broken.dir);
  assert.equal(main(['--base', 'main'], {}, logger().log, broken.dir), 2);

  const invalidNow = gitRepo();
  rm(t, invalidNow.dir);
  writeFileSync(join(invalidNow.dir, LICENSE_FILE), json({ allow: [] }));
  assert.equal(main(['--base', 'main'], {}, logger().log, invalidNow.dir), 2);
});

test('main: fehlende Datei in der Arbeitskopie → Exit 2', (t) => {
  const { dir } = gitRepo();
  rm(t, dir);
  rmSync(join(dir, GITLEAKS_FILE));
  assert.equal(main(['--base', 'main'], {}, logger().log, dir), 2);
});

test('main: unveränderte Dateien sind unauffällig', (t) => {
  const { dir } = gitRepo();
  rm(t, dir);
  const { log, out } = logger();
  assert.equal(main(['--base', 'main'], {}, log, dir), 0);
  assert.equal(out.log.length, 1);
});

test('main: erste Einführung ohne Basisdateien ist keine Abschwächung, nur geschützte Dateien', (t) => {
  const { dir } = changeRepo(
    (d) => {
      writeFileSync(join(d, LICENSE_FILE), json(POLICY));
      writeFileSync(join(d, GITLEAKS_FILE), TOML);
    },
    { license: null, gitleaks: null },
  );
  rm(t, dir);
  const { log, out } = logger();
  assert.equal(main(['--base', 'main'], {}, log, dir), 1);
  assert.ok(out.error.length > 0 && out.error.every((l) => l.startsWith('GUARDED_FILE_CHANGED:')));
  assert.equal(main(['--base', 'main'], OWNER_ENV, logger().log, dir), 0);
});

test('main: neue Erlaubnis und geänderter Geheimnisscan → Exit 1 mit Codes', (t) => {
  const { dir } = changeRepo((d) => {
    writeFileSync(
      join(d, LICENSE_FILE),
      json({ allow: ['MIT', 'ISC', 'GPL-3.0'], exceptions: [] }),
    );
    writeFileSync(join(d, GITLEAKS_FILE), '');
  });
  rm(t, dir);
  const { log, out } = logger();
  assert.equal(main(['--base', 'main'], {}, log, dir), 1);
  assert.ok(out.error.some((l) => l.startsWith('LICENSE_POLICY_WEAKENED:')));
  assert.ok(out.error.some((l) => l.startsWith('GITLEAKS_CONFIG_CHANGED:')));
});

test('main: neue Ausnahme → Exit 1', (t) => {
  const { dir } = changeRepo((d) =>
    writeFileSync(join(d, LICENSE_FILE), json({ allow: ['MIT', 'ISC'], exceptions: [EX] })),
  );
  rm(t, dir);
  const { log, out } = logger();
  assert.equal(main(['--base', 'main'], {}, log, dir), 1);
  assert.match(out.error[0], /"fields":\["exceptions"\]/);
});

test('main: Label policy-exception waives Abschwächungen', (t) => {
  const { dir } = changeRepo((d) => writeFileSync(join(d, GITLEAKS_FILE), ''));
  rm(t, dir);
  const { log, out } = logger();
  const env = { PR_LABELS: '["x","policy-exception"]', PR_BODY: OWNER_BODY };
  assert.equal(main(['--base', 'main'], env, log, dir), 0);
  assert.equal(out.error.length, 0);
  assert.match(out.log[0], /ausgenommen/);
  // Ungültige Label-Liste zählt nicht als Ausnahme
  assert.equal(main(['--base', 'main'], { PR_LABELS: 'kaputt' }, logger().log, dir), 1);
});

test('main: geschützte Datei im PR → GUARDED_FILE_CHANGED, Label hebt es auf', (t) => {
  const { dir } = prRepo({
    '.github/workflows/ci.yml': 'name: x\n',
    'scripts/policy-guard.mjs': 'export {};\n',
    'scripts/license-check.mjs': 'export {};\n',
  });
  rm(t, dir);
  const { log, out } = logger();
  assert.equal(main(['--base', 'main'], {}, log, dir), 1);
  const line = out.error.find((l) => l.startsWith('GUARDED_FILE_CHANGED:'));
  assert.ok(line);
  for (const f of [
    '.github/workflows/ci.yml',
    'scripts/policy-guard.mjs',
    'scripts/license-check.mjs',
  ]) {
    assert.ok(line.includes(f), f);
  }
  const waived = logger();
  assert.equal(main(['--base', 'main'], OWNER_ENV, waived.log, dir), 0);
  assert.equal(waived.out.error.length, 0);
});

test('main: package.json, coverage-lib.mjs und neue .gitleaksignore sind geschützt', (t) => {
  const { dir } = changeRepo((d) => {
    writeFileSync(join(d, 'package.json'), '{}\n');
    mkdirSync(join(d, 'scripts'));
    writeFileSync(join(d, 'scripts', 'coverage-lib.mjs'), 'export {};\n');
  });
  rm(t, dir);
  const { log, out } = logger();
  assert.equal(main(['--base', 'main'], {}, log, dir), 1);
  const line = out.error.find((l) => l.startsWith('GUARDED_FILE_CHANGED:'));
  assert.ok(line.includes('"package.json"') && line.includes('"scripts/coverage-lib.mjs"'));

  const ignore = prRepo({ '.gitleaksignore': 'abc\n' });
  rm(t, ignore.dir);
  assert.equal(main(['--base', 'main'], {}, logger().log, ignore.dir), 1);
});

test('main: Umbenennung zählt beide Pfade (ohne Rename-Erkennung)', (t) => {
  const into = changeRepo((d, git) => git('mv', 'x.txt', '.gitleaksignore'));
  rm(t, into.dir);
  const { log, out } = logger();
  assert.equal(main(['--base', 'main'], {}, log, into.dir), 1);
  const line = out.error.find((l) => l.startsWith('GUARDED_FILE_CHANGED:'));
  assert.ok(line.includes('".gitleaksignore"'));
  assert.ok(!line.includes('x.txt'));

  const out2 = changeRepo((d, git) => git('mv', '.prettierrc', 'docs.txt'), {
    extra: { '.prettierrc': '{}\n' },
  });
  rm(t, out2.dir);
  const second = logger();
  assert.equal(main(['--base', 'main'], {}, second.log, out2.dir), 1);
  assert.ok(second.out.error[0].includes('".prettierrc"'));
});

test('main: Löschen einer geschützten Datei zählt', (t) => {
  const { dir } = changeRepo((d) => rmSync(join(d, '.prettierignore')), {
    extra: { '.prettierignore': 'x\n' },
  });
  rm(t, dir);
  const { log, out } = logger();
  assert.equal(main(['--base', 'main'], {}, log, dir), 1);
  assert.ok(out.error[0].includes('".prettierignore"'));
});

test('main: andere Dateien im PR sind unauffällig', (t) => {
  const { dir } = prRepo({ 'src/anders.js': 'export {};\n', 'README.txt': 'x\n' });
  rm(t, dir);
  assert.equal(main(['--base', 'main'], {}, logger().log, dir), 0);
});

test('main: Änderungen nur auf der Basis zählen nicht (Vergleich gegen den gemeinsamen Vorfahren)', (t) => {
  const { dir } = prRepo(
    { 'src/anders.js': 'export {};\n' },
    { mainChange: { file: GITLEAKS_FILE, text: 'auf main geändert\n' } },
  );
  rm(t, dir);
  // Gegenüber der Basis-Spitze fehlte die Änderung; gegen den Vorfahren ist der PR unauffällig.
  assert.equal(main(['--base', 'main'], {}, logger().log, dir), 0);
});

test('main: Inline-Marker in einer hinzugefügten Zeile → INLINE_SUPPRESSION, auch mit Label', (t) => {
  const { dir } = changeRepo((d) => writeFileSync(join(d, 'docs.txt'), `Hinweis ${MARK}\n`));
  rm(t, dir);
  const { log, out } = logger();
  assert.equal(main(['--base', 'main'], {}, log, dir), 1);
  assert.ok(out.error.some((l) => l.startsWith(`${INLINE_CODE}:`) && l.includes('docs.txt')));
  const labeled = logger();
  assert.equal(main(['--base', 'main'], OWNER_ENV, labeled.log, dir), 1);
  assert.ok(labeled.out.error.some((l) => l.startsWith(`${INLINE_CODE}:`)));
});

test('main: Inline-Marker in Großschreibung zählt ebenfalls', (t) => {
  const { dir } = changeRepo((d) => writeFileSync(join(d, 'x.txt'), `${MARK.toUpperCase()}\n`));
  rm(t, dir);
  assert.equal(main(['--base', 'main'], {}, logger().log, dir), 1);
});

test('main: Label hebt nur die übrigen Verstöße auf, nicht den Inline-Marker', (t) => {
  const { dir } = changeRepo((d) => {
    writeFileSync(join(d, GITLEAKS_FILE), 'geändert\n');
    writeFileSync(join(d, 'x.txt'), `${MARK}\n`);
  });
  rm(t, dir);
  const { log, out } = logger();
  assert.equal(main(['--base', 'main'], OWNER_ENV, log, dir), 1);
  assert.ok(out.error.some((l) => l.startsWith(`${INLINE_CODE}:`)));
  assert.ok(!out.error.some((l) => l.startsWith('GUARDED_FILE_CHANGED:')));
  assert.ok(!out.error.some((l) => l.startsWith('GITLEAKS_CONFIG_CHANGED:')));
});

test('main: Marker nur in einer entfernten Zeile → unauffällig', (t) => {
  const { dir } = changeRepo((d) => writeFileSync(join(d, 'docs.txt'), 'neu\n'), {
    extra: { 'docs.txt': `alt ${MARK}\n` },
  });
  rm(t, dir);
  assert.equal(main(['--base', 'main'], {}, logger().log, dir), 0);
});

test('main: Marker in einer Datei mit NUL-Byte → INLINE_SUPPRESSION, auch mit Label', (t) => {
  const { dir } = changeRepo((d) =>
    writeFileSync(
      join(d, 'daten.txt'),
      Buffer.concat([Buffer.from([0]), Buffer.from(`${MARK}\n`)]),
    ),
  );
  rm(t, dir);
  const { log, out } = logger();
  assert.equal(main(['--base', 'main'], {}, log, dir), 1);
  assert.ok(out.error.some((l) => l.startsWith(`${INLINE_CODE}:`) && l.includes('daten.txt')));
  assert.ok(out.error.some((l) => l.startsWith(`${BINARY_CODE}:`)));
  const labeled = logger();
  assert.equal(main(['--base', 'main'], OWNER_ENV, labeled.log, dir), 1);
  assert.ok(labeled.out.error.some((l) => l.startsWith(`${INLINE_CODE}:`)));
  assert.ok(!labeled.out.error.some((l) => l.startsWith(`${BINARY_CODE}:`)));
});

test('main: Marker in einer Datei mit "-diff"-Attribut → INLINE_SUPPRESSION, mit und ohne Label', (t) => {
  const { dir } = changeRepo((d) => {
    writeFileSync(join(d, '.gitattributes'), 'versteckt.txt -diff\n');
    writeFileSync(join(d, 'versteckt.txt'), `${MARK}\n`);
  });
  rm(t, dir);
  const plain = logger();
  assert.equal(main(['--base', 'main'], {}, plain.log, dir), 1);
  assert.ok(
    plain.out.error.some((l) => l.startsWith(`${INLINE_CODE}:`) && l.includes('versteckt.txt')),
  );
  const labeled = logger();
  assert.equal(main(['--base', 'main'], OWNER_ENV, labeled.log, dir), 1);
  assert.ok(labeled.out.error.some((l) => l.startsWith(`${INLINE_CODE}:`)));
});

test('main: Zunahme der Marker-Anzahl in einer "-diff"-Datei zählt', (t) => {
  const { dir } = changeRepo((d) => writeFileSync(join(d, 'versteckt.txt'), `${MARK}\n${MARK}\n`), {
    extra: { '.gitattributes': 'versteckt.txt -diff\n', 'versteckt.txt': `${MARK}\n` },
  });
  rm(t, dir);
  const { log, out } = logger();
  assert.equal(main(['--base', 'main'], {}, log, dir), 1);
  assert.ok(out.error.some((l) => l.startsWith(`${INLINE_CODE}:`) && l.includes('versteckt.txt')));
});

test('main: reine Umbenennung einer Datei mit Marker (ohne Diff-Zeilen) → INLINE_SUPPRESSION', (t) => {
  const { dir } = changeRepo((d, git) => git('mv', 'alt.txt', 'neu.txt'), {
    extra: { 'alt.txt': `${MARK}\n` },
  });
  rm(t, dir);
  const { log, out } = logger();
  assert.equal(main(['--base', 'main'], {}, log, dir), 1);
  assert.ok(out.error.some((l) => l.startsWith(`${INLINE_CODE}:`) && l.includes('neu.txt')));
});

test('main: Marker in UTF-16-Datei zählt ebenfalls', (t) => {
  const { dir } = changeRepo((d) =>
    writeFileSync(join(d, 'docs.txt'), Buffer.from(`${MARK}\n`, 'utf16le')),
  );
  rm(t, dir);
  const { log, out } = logger();
  assert.equal(main(['--base', 'main'], {}, log, dir), 1);
  assert.ok(out.error.some((l) => l.startsWith(`${INLINE_CODE}:`)));
});

test('main: Binärdatei .txt ohne Marker → BINARY_FILE_ADDED, mit Label unauffällig', (t) => {
  const { dir } = changeRepo((d) =>
    writeFileSync(join(d, 'daten.txt'), Buffer.from([0x61, 0, 0x62, 0x0a])),
  );
  rm(t, dir);
  const plain = logger();
  assert.equal(main(['--base', 'main'], {}, plain.log, dir), 1);
  assert.equal(plain.out.error.length, 1);
  assert.ok(
    plain.out.error[0].startsWith(`${BINARY_CODE}:`) && plain.out.error[0].includes('daten.txt'),
  );
  const labeled = logger();
  assert.equal(main(['--base', 'main'], OWNER_ENV, labeled.log, dir), 0);
  assert.equal(labeled.out.error.length, 0);
});

test('main: Bilddatei mit Binärinhalt (.png, Endung ohne Beachtung der Schreibweise) ist unauffällig', (t) => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
  const { dir } = changeRepo((d) => writeFileSync(join(d, 'BILD.PNG'), png));
  rm(t, dir);
  assert.equal(main(['--base', 'main'], {}, logger().log, dir), 0);
});

test('main: Marker, der schon im gemeinsamen Vorfahren stand, zählt nicht', (t) => {
  const { dir } = changeRepo((d) => writeFileSync(join(d, 'docs.txt'), `alt ${MARK}\nneu\n`), {
    extra: { 'docs.txt': `alt ${MARK}\n` },
  });
  rm(t, dir);
  assert.equal(main(['--base', 'main'], {}, logger().log, dir), 0);
});

test('CLI: Exit-Codes über den Prozess', (t) => {
  const { dir } = gitRepo();
  rm(t, dir);
  const run = (cwd, args, env = {}) =>
    spawnSync(process.execPath, [SCRIPT, ...args], {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, PR_LABELS: '[]', ...env },
    });
  assert.equal(run(dir, ['--base', 'main']).status, 0);
  assert.equal(run(dir, ['--base', 'unbekannt']).status, 2);
  writeFileSync(join(dir, 'x.txt'), 'nicht committet\n');
  assert.equal(run(dir, ['--base', 'main']).status, 2);
  const changed = changeRepo((d) => writeFileSync(join(d, GITLEAKS_FILE), 'geändert\n'));
  rm(t, changed.dir);
  assert.equal(run(changed.dir, ['--base', 'main']).status, 1);
  assert.equal(run(changed.dir, ['--base', 'main'], OWNER_ENV).status, 0);
});

test('main: Dateiname mit Tabulator, Zeilenumbruch und Anführungszeichen ist geschützt', (t) => {
  const name = '.github/x\ty\nz"w.yml';
  const { dir } = changeRepo((d) => {
    mkdirSync(join(d, '.github'), { recursive: true });
    writeFileSync(join(d, name), 'name: x\n');
  });
  rm(t, dir);
  const { log, out } = logger();
  assert.equal(main(['--base', 'main'], {}, log, dir), 1);
  const line = out.error.find((l) => l.startsWith('GUARDED_FILE_CHANGED:'));
  assert.ok(line);
  assert.ok(line.includes(JSON.stringify(name)));
});

test('main: unsaubere Arbeitskopie → Exit 2 (Dateiliste und Inhalt sollen aus HEAD stammen)', (t) => {
  const { dir } = gitRepo();
  rm(t, dir);
  writeFileSync(join(dir, 'neu.txt'), 'x\n');
  const { log, out } = logger();
  assert.equal(main(['--base', 'main'], {}, log, dir), 2);
  assert.match(out.error[0], /ARBEITSKOPIE_NICHT_SAUBER/);
});

test('main: .npmrc mit Schlüssel außerhalb der Erlaubnisliste → NPMRC_KEY_FORBIDDEN, auch mit Label', (t) => {
  const { dir } = prRepo({ '.npmrc': 'node-options=--import=./hook.mjs\n' });
  rm(t, dir);
  const plain = logger();
  assert.equal(main(['--base', 'main'], {}, plain.log, dir), 1);
  assert.ok(
    plain.out.error.some((l) => l.startsWith(`${NPMRC_CODE}:`) && l.includes('node-options')),
  );
  const labeled = logger();
  assert.equal(main(['--base', 'main'], OWNER_ENV, labeled.log, dir), 1);
  assert.ok(labeled.out.error.some((l) => l.startsWith(`${NPMRC_CODE}:`)));
  assert.ok(!labeled.out.error.some((l) => l.startsWith('GUARDED_FILE_CHANGED:')));
});

test('main: .npmrc in Unterordnern wird im HEAD-Stand geprüft', (t) => {
  const { dir } = prRepo({ 'web/.npmrc': 'script-shell=/bin/sh\n' });
  rm(t, dir);
  const { log, out } = logger();
  assert.equal(main(['--base', 'main'], {}, log, dir), 1);
  assert.ok(out.error.some((l) => l.startsWith(`${NPMRC_CODE}:`) && l.includes('web/.npmrc')));
});

test('main: .npmrc mit erlaubten Schlüsseln erzeugt keinen NPMRC-Verstoß', (t) => {
  const { dir } = prRepo({ '.npmrc': 'registry=https://registry.npmjs.org/\nfund=false\n' });
  rm(t, dir);
  const { log, out } = logger();
  assert.equal(main(['--base', 'main'], OWNER_ENV, log, dir), 0);
  assert.equal(out.error.length, 0);
});

test('main: Auto-Merge bei geschützter Datei → AUTO_MERGE_ON_GUARDED, auch mit Label', (t) => {
  const { dir } = changeRepo((d) => {
    mkdirSync(join(d, 'scripts'), { recursive: true });
    writeFileSync(join(d, 'scripts', 'x.mjs'), 'export {};\n');
  });
  rm(t, dir);
  const env = { PR_AUTO_MERGE: 'true', ...OWNER_ENV };
  const { log, out } = logger();
  assert.equal(main(['--base', 'main'], env, log, dir), 1);
  assert.ok(out.error.some((l) => l.startsWith(`${AUTO_MERGE_CODE}:`)));
  assert.ok(!out.error.some((l) => l.startsWith('GUARDED_FILE_CHANGED:')));
  // Ohne Auto-Merge nur der übliche Verstoß, der durch das Label entfällt
  assert.equal(
    main(['--base', 'main'], { PR_AUTO_MERGE: 'false', ...OWNER_ENV }, logger().log, dir),
    0,
  );
});

test('main: Auto-Merge ohne geschützte Dateien ist unauffällig', (t) => {
  const { dir } = prRepo({ 'src/anders.js': 'export {};\n' });
  rm(t, dir);
  assert.equal(main(['--base', 'main'], { PR_AUTO_MERGE: 'true' }, logger().log, dir), 0);
});

// ---- Regressionstests: npm-shrinkwrap, Paketquellen, Gitlinks, LFS-Zeiger, Marker in Zwischen-Commits ----

const SHRINKWRAP_NAME = 'npm-shrinkwrap.json';
const LFS_TEXT = `version https://git-lfs.github.com/spec/v1\noid sha256:${'0'.repeat(64)}\nsize 12\n`;
const ZERO_SHA = 'a'.repeat(40);
const REG = 'https://registry.npmjs.org/';

test('shrinkwrapViolations: keine Datei → leer, sonst ein Verstoß mit allen Pfaden', () => {
  assert.deepEqual(shrinkwrapViolations([]), []);
  assert.deepEqual(shrinkwrapViolations(['a/npm-shrinkwrap.json']), [
    { code: SHRINKWRAP_CODE, files: ['a/npm-shrinkwrap.json'] },
  ]);
});

test('lockfileSourceViolations: nur registry.npmjs.org ohne link; Wurzel zählt nicht', () => {
  assert.deepEqual(lockfileSourceViolations(null), []);
  assert.deepEqual(
    lockfileSourceViolations(
      JSON.stringify({ packages: { '': {}, 'node_modules/a': { resolved: `${REG}a/-/a-1.tgz` } } }),
    ),
    [],
  );
  const text = JSON.stringify({
    packages: {
      '': {},
      'node_modules/a': { resolved: `${REG}a/-/a-1.tgz`, link: false },
      'node_modules/b': {},
      'node_modules/c': { resolved: 'https://example.invalid/c.tgz' },
      'node_modules/d': { resolved: `${REG}d/-/d-1.tgz`, link: true },
      'node_modules/e': { resolved: 7 },
    },
  });
  const [v] = lockfileSourceViolations(text);
  assert.equal(v.code, LOCKFILE_SOURCE_CODE);
  assert.deepEqual(
    v.entries.map((e) => e.path),
    ['node_modules/b', 'node_modules/c', 'node_modules/d', 'node_modules/e'],
  );
  assert.deepEqual(v.entries[0], { path: 'node_modules/b', resolved: null, link: false });
  assert.equal(v.entries[2].link, true);
  assert.equal(v.entries[3].resolved, 7);
});

test('lockfileSourceViolations: fehlendes packages-Feld ist ein Verstoß; defektes JSON wirft', () => {
  assert.deepEqual(lockfileSourceViolations('{"lockfileVersion":1}'), [
    { code: LOCKFILE_SOURCE_CODE, entries: [{ path: '(kein packages-Feld)' }] },
  ]);
  assert.throws(() => lockfileSourceViolations('{ kaputt'));
});

test('gitlinkViolations: Modus 160000 meldet, andere Modi nicht', () => {
  assert.deepEqual(gitlinkViolations([{ mode: '100644', path: 'a.txt' }]), []);
  assert.deepEqual(gitlinkViolations([{ mode: GITLINK_MODE, path: 'sub' }]), [
    { code: GITLINK_CODE, files: ['sub'] },
  ]);
});

test('lfsPointerViolations: Zeigerkopf am Anfang meldet; kurze Dateien und Mitte nicht', () => {
  assert.deepEqual(lfsPointerViolations([{ file: 'g.bin', bytes: Buffer.from(LFS_TEXT) }]), [
    { code: LFS_CODE, files: ['g.bin'] },
  ]);
  assert.deepEqual(
    lfsPointerViolations([
      { file: 'kurz.txt', bytes: Buffer.from('version') },
      { file: 'mitte.txt', bytes: Buffer.from(`x\n${LFS_TEXT}`) },
      { file: 'leer', bytes: Buffer.alloc(0) },
    ]),
    [],
  );
});

test('parseLsTree: Modus und Pfad je Eintrag, Tabulator im Pfad bleibt ganz', () => {
  assert.deepEqual(parseLsTree(''), []);
  const NUL = String.fromCharCode(0);
  const TAB = String.fromCharCode(9);
  const listing = `100644 blob ${ZERO_SHA}${TAB}a${TAB}b.txt${NUL}160000 commit ${ZERO_SHA}${TAB}sub${NUL}`;
  assert.deepEqual(parseLsTree(listing), [
    { mode: '100644', path: 'a\tb.txt' },
    { mode: GITLINK_MODE, path: 'sub' },
  ]);
});

test('NON_WAIVABLE: Schattenlisten, Paketquellen und Gitlinks lassen sich nie per Label aufheben', () => {
  assert.deepEqual(
    [...NON_WAIVABLE].sort(),
    [
      AUTO_MERGE_CODE,
      GITLINK_CODE,
      INLINE_CODE,
      LOCKFILE_SOURCE_CODE,
      NPMRC_CODE,
      SHRINKWRAP_CODE,
      GITLEAKSIGNORE_CODE,
    ].sort(),
  );
  assert.equal(NON_WAIVABLE.has(LFS_CODE), false);
});

test('main: npm-shrinkwrap.json im PR → SHRINKWRAP_FORBIDDEN, auch mit Label', (t) => {
  const { dir } = changeRepo((d) => writeFileSync(join(d, SHRINKWRAP_NAME), '{}\n'));
  rm(t, dir);
  const plain = logger();
  assert.equal(main(['--base', 'main'], {}, plain.log, dir), 1);
  assert.ok(plain.out.error.some((l) => l.startsWith(`${SHRINKWRAP_CODE}:`)));
  const labeled = logger();
  assert.equal(main(['--base', 'main'], OWNER_ENV, labeled.log, dir), 1);
  assert.ok(labeled.out.error.some((l) => l.startsWith(`${SHRINKWRAP_CODE}:`)));
});

test('main: package-lock.json mit fremder Quelle → LOCKFILE_SOURCE_FORBIDDEN, auch mit Label', (t) => {
  const bad = JSON.stringify({
    packages: { '': {}, 'node_modules/x': { resolved: 'https://example.invalid/x.tgz' } },
  });
  const { dir } = changeRepo((d) => writeFileSync(join(d, 'package-lock.json'), bad));
  rm(t, dir);
  const { log, out } = logger();
  assert.equal(main(['--base', 'main'], {}, log, dir), 1);
  assert.ok(out.error.some((l) => l.startsWith(`${LOCKFILE_SOURCE_CODE}:`)));
  const labeled = logger();
  assert.equal(main(['--base', 'main'], OWNER_ENV, labeled.log, dir), 1);
  assert.ok(labeled.out.error.some((l) => l.startsWith(`${LOCKFILE_SOURCE_CODE}:`)));
});

test('main: package-lock.json mit nur registry-Quellen ist unauffällig', (t) => {
  const good = JSON.stringify({
    packages: { '': {}, 'node_modules/x': { resolved: `${REG}x/-/x-1.tgz` } },
  });
  const { dir } = changeRepo((d) => writeFileSync(join(d, 'package-lock.json'), good));
  rm(t, dir);
  assert.equal(main(['--base', 'main'], {}, logger().log, dir), 1); // nur GUARDED_FILE_CHANGED
  assert.equal(main(['--base', 'main'], OWNER_ENV, logger().log, dir), 0);
});

test('main: Gitlink im PR → GITLINK_FORBIDDEN, auch mit Label', (t) => {
  // Ein echtes verschachteltes Repository als Gitlink: die Arbeitskopie bleibt sauber (sonst Exit 2).
  const { dir, git } = gitRepo();
  rm(t, dir);
  git('checkout', '-qb', 'feature');
  const sub = join(dir, 'sub');
  mkdirSync(sub);
  const inner = ['-c', 'user.name=t', '-c', 'user.email=' + 't@example.invalid'];
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: sub });
  execFileSync('git', [...inner, 'commit', '-q', '--allow-empty', '-m', 'sub'], { cwd: sub });
  const subSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: sub, encoding: 'utf8' }).trim();
  git('update-index', '--add', '--cacheinfo', `160000,${subSha},sub`);
  git('commit', '-qm', 'PR');
  const { log, out } = logger();
  assert.equal(main(['--base', 'main'], {}, log, dir), 1);
  assert.ok(out.error.some((l) => l.startsWith(`${GITLINK_CODE}:`) && l.includes('"sub"')));
  const labeled = logger();
  assert.equal(main(['--base', 'main'], OWNER_ENV, labeled.log, dir), 1);
  assert.ok(labeled.out.error.some((l) => l.startsWith(`${GITLINK_CODE}:`)));
});

test('main: Git-LFS-Zeiger im PR → LFS_POINTER_ADDED, mit Label aufhebbar', (t) => {
  const { dir } = changeRepo((d) => writeFileSync(join(d, 'gross.bin'), LFS_TEXT));
  rm(t, dir);
  const { log, out } = logger();
  assert.equal(main(['--base', 'main'], {}, log, dir), 1);
  assert.ok(out.error.some((l) => l.startsWith(`${LFS_CODE}:`) && l.includes('gross.bin')));
  assert.equal(main(['--base', 'main'], OWNER_ENV, logger().log, dir), 0);
});

test('main: Marker in Zwischen-Commit, später gelöscht → INLINE_SUPPRESSION, auch mit Label', (t) => {
  const { dir, git } = gitRepo();
  rm(t, dir);
  git('checkout', '-qb', 'feature');
  writeFileSync(join(dir, 'hinweis.txt'), `${MARK}\n`);
  git('add', '-A');
  git('commit', '-qm', 'A: Marker');
  git('rm', '-q', 'hinweis.txt');
  git('commit', '-qm', 'B: gelöscht');
  const { log, out } = logger();
  assert.equal(main(['--base', 'main'], {}, log, dir), 1);
  assert.ok(out.error.some((l) => l.startsWith(`${INLINE_CODE}:`) && l.includes('hinweis.txt')));
  const labeled = logger();
  assert.equal(main(['--base', 'main'], OWNER_ENV, labeled.log, dir), 1);
  assert.ok(labeled.out.error.some((l) => l.startsWith(`${INLINE_CODE}:`)));
});

test('main: kodierter Marker (UTF-16) in Zwischen-Commit, später gelöscht → INLINE_SUPPRESSION', (t) => {
  const { dir, git } = gitRepo();
  rm(t, dir);
  git('checkout', '-qb', 'feature');
  writeFileSync(join(dir, 'kodiert.txt'), Buffer.from(`${MARK}\n`, 'utf16le'));
  git('add', '-A');
  git('commit', '-qm', 'A: UTF-16');
  git('rm', '-q', 'kodiert.txt');
  git('commit', '-qm', 'B: gelöscht');
  const { log, out } = logger();
  assert.equal(main(['--base', 'main'], {}, log, dir), 1);
  assert.ok(out.error.some((l) => l.startsWith(`${INLINE_CODE}:`) && l.includes('kodiert.txt')));
});

test('main: Marker, der schon im Vorfahren stand, ohne Zunahme → unauffällig; Zunahme zählt', (t) => {
  const keep = changeRepo(
    (d) => writeFileSync(join(d, 'notiz.txt'), `neu ${'x'.repeat(3)}\n${MARK}\n`),
    {
      extra: { 'notiz.txt': `alt\n${MARK}\n` },
    },
  );
  rm(t, keep.dir);
  assert.equal(main(['--base', 'main'], {}, logger().log, keep.dir), 0);

  const more = changeRepo((d) => writeFileSync(join(d, 'notiz.txt'), `${MARK}\n${MARK}\n`), {
    extra: { 'notiz.txt': `alt\n${MARK}\n` },
  });
  rm(t, more.dir);
  const { log, out } = logger();
  assert.equal(main(['--base', 'main'], {}, log, more.dir), 1);
  assert.ok(out.error.some((l) => l.startsWith(`${INLINE_CODE}:`) && l.includes('notiz.txt')));
});

test('commitMarkerFiles: Wurzel-Commit ohne Elternteil zählt gegen den leeren Baum', (t) => {
  const { dir, git } = gitRepo();
  rm(t, dir);
  const mb = git('rev-parse', 'main').trim();
  git('checkout', '-q', '--orphan', 'waise');
  writeFileSync(join(dir, 'waise.txt'), `${MARK}\n`);
  git('add', '-A');
  git('commit', '-qm', 'Wurzel');
  assert.deepEqual(commitMarkerFiles(mb, dir), ['waise.txt']);
});

test('commitMarkerFiles: keine Änderungen in mb..HEAD → leer', (t) => {
  const { dir, git } = gitRepo();
  rm(t, dir);
  assert.deepEqual(commitMarkerFiles(git('rev-parse', 'main').trim(), dir), []);
});

// ---- Nachtrag: .npmrc-Modus und Registry-Wert, Zusammenführungs-Commits, Puffergrenze ----

test('npmrcKeyViolations: registry nur mit dem exakten Wert (Schrägstrich optional)', () => {
  const ok = [
    'registry=https://registry.npmjs.org/',
    'registry=https://registry.npmjs.org',
    'Registry = https://registry.npmjs.org/',
  ];
  for (const text of ok) assert.deepEqual(npmrcKeyViolations('.npmrc', `${text}\n`), [], text);
  // Ein einzelnes CR trennt Zeilen wie bei npm; der versteckte Schlüssel wird erkannt.
  assert.deepEqual(
    npmrcKeyViolations('.npmrc', ['save-exact=true', 'registry=https://evil.example/'].join('\r')),
    [{ file: '.npmrc', line: 2, key: 'registry' }],
  );
  const bad = [
    'registry=https://example.invalid/',
    'registry=http://registry.npmjs.org/',
    'registry=https://registry.npmjs.org/x',
    'registry=https://REGISTRY.npmjs.org/',
    'registry=https://registry.npmjs.org.evil.example/',
    'registry',
    'registry=',
  ];
  for (const text of bad) {
    assert.deepEqual(
      npmrcKeyViolations('.npmrc', `${text}\n`),
      [{ file: '.npmrc', line: 1, key: 'registry' }],
      text,
    );
  }
});

test('npmrcKeyViolations: replace-registry-host ist verboten (nicht in der Erlaubnisliste)', () => {
  assert.deepEqual(npmrcKeyViolations('.npmrc', 'replace-registry-host=always\n'), [
    { file: '.npmrc', line: 1, key: 'replace-registry-host' },
  ]);
  assert.ok(!NPMRC_ALLOWED_KEYS.includes('replace-registry-host'));
});

test('npmrcModeViolations: nur 100644 und 100755 sind erlaubt; Links, Gitlinks und Unterordner zählen', () => {
  assert.deepEqual(
    npmrcModeViolations([
      { mode: '100644', path: '.npmrc' },
      { mode: '100755', path: 'a/.npmrc' },
      { mode: '120000', path: 'link.txt' },
    ]),
    [],
  );
  assert.deepEqual(
    npmrcModeViolations([
      { mode: '120000', path: 'b/.npmrc' },
      { mode: '160000', path: 'c/.npmrc' },
      { mode: '100666', path: '.npmrc' },
    ]),
    [
      {
        code: NPMRC_CODE,
        entries: [
          { file: 'b/.npmrc', mode: '120000' },
          { file: 'c/.npmrc', mode: '160000' },
          { file: '.npmrc', mode: '100666' },
        ],
      },
    ],
  );
});

test('main: .npmrc als symbolischer Link → NPMRC_KEY_FORBIDDEN, auch mit Label', (t) => {
  // Das Ziel "fund=false" ist für sich erlaubt; gemeldet wird allein der Modus 120000.
  const { dir } = changeRepo((d) => symlinkSync('fund=false', join(d, '.npmrc')));
  rm(t, dir);
  const plain = logger();
  assert.equal(main(['--base', 'main'], {}, plain.log, dir), 1);
  assert.ok(plain.out.error.some((l) => l.startsWith(`${NPMRC_CODE}:`) && l.includes('"120000"')));
  const labeled = logger();
  assert.equal(main(['--base', 'main'], OWNER_ENV, labeled.log, dir), 1);
  assert.ok(labeled.out.error.some((l) => l.startsWith(`${NPMRC_CODE}:`)));
});

test('main: .npmrc mit Ausführungsrecht (100755) ist unauffällig; mit Label ausgenommen', (t) => {
  const { dir } = changeRepo((d) => {
    writeFileSync(join(d, '.npmrc'), 'fund=false\n');
    chmodSync(join(d, '.npmrc'), 0o755);
  });
  rm(t, dir);
  const { log, out } = logger();
  assert.equal(main(['--base', 'main'], OWNER_ENV, log, dir), 0);
  assert.equal(out.error.length, 0);
});

test('main: .npmrc als Gitlink → NPMRC_KEY_FORBIDDEN und GITLINK_FORBIDDEN, auch mit Label', (t) => {
  const { dir, git } = gitRepo();
  rm(t, dir);
  git('checkout', '-qb', 'feature');
  const sub = join(dir, '.npmrc');
  mkdirSync(sub);
  const inner = ['-c', 'user.name=t', '-c', 'user.email=' + 't@example.invalid'];
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: sub });
  execFileSync('git', [...inner, 'commit', '-q', '--allow-empty', '-m', 'sub'], { cwd: sub });
  const subSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: sub, encoding: 'utf8' }).trim();
  git('update-index', '--add', '--cacheinfo', `160000,${subSha},.npmrc`);
  git('commit', '-qm', 'PR');
  const labeled = logger();
  assert.equal(main(['--base', 'main'], OWNER_ENV, labeled.log, dir), 1);
  assert.ok(labeled.out.error.some((l) => l.startsWith(`${NPMRC_CODE}:`)));
  assert.ok(labeled.out.error.some((l) => l.startsWith(`${GITLINK_CODE}:`)));
});

test('main: registry mit fremdem Host → NPMRC_KEY_FORBIDDEN, auch mit Label', (t) => {
  const { dir } = prRepo({ '.npmrc': 'registry=https://example.invalid/\n' });
  rm(t, dir);
  const labeled = logger();
  assert.equal(main(['--base', 'main'], OWNER_ENV, labeled.log, dir), 1);
  assert.ok(
    labeled.out.error.some((l) => l.startsWith(`${NPMRC_CODE}:`) && l.includes('registry')),
  );
});

test('main: Zusammenführungs-Commit (CI-Merge) mit Marker in der Basis → kein INLINE_SUPPRESSION', (t) => {
  // Die Basis bekommt den Marker, nachdem der PR-Zweig abgezweigt wurde. Der CI-Merge (HEAD) vergleicht sonst
  // seinen zweiten Elternteil (PR-Zweig, ohne Marker) und meldet den Marker als hinzugefügt.
  const { dir, git } = gitRepo();
  rm(t, dir);
  git('checkout', '-qb', 'feature');
  writeFileSync(join(dir, 'benign.txt'), 'hallo\n');
  git('add', '-A');
  git('commit', '-qm', 'PR');
  git('checkout', '-q', 'main');
  writeFileSync(join(dir, 'notiz.txt'), `alt\n${MARK}\n`);
  git('add', '-A');
  git('commit', '-qm', 'main: Marker');
  git('checkout', '-qb', 'ci-merge', 'main');
  git('merge', '-q', '--no-ff', '-m', 'Merge', 'feature');
  const { log, out } = logger();
  assert.equal(main(['--base', 'main'], {}, log, dir), 0, JSON.stringify(out));
  assert.equal(out.error.length, 0);
});

test('GIT_MAX: 512 MiB; CONTRIBUTING.md nennt die Grenze', () => {
  assert.equal(GIT_MAX, 512 * 1024 * 1024);
  assert.match(readFileSync(CONTRIBUTING, 'utf8'), /512 MiB/);
});

test('gitleaksIgnoreViolations: .gitleaksignore in jedem Verzeichnis meldet, andere Dateien nicht', () => {
  const tree = (paths) => paths.map((path) => ({ mode: '100644', type: 'blob', path }));
  assert.deepEqual(gitleaksIgnoreViolations(tree(['a.txt', 'docs/x.gitleaksignore'])), []);
  assert.deepEqual(gitleaksIgnoreViolations(tree(['.gitleaksignore', 'sub/dir/.gitleaksignore'])), [
    { code: GITLEAKSIGNORE_CODE, files: ['.gitleaksignore', 'sub/dir/.gitleaksignore'] },
  ]);
  assert.ok(NON_WAIVABLE.has(GITLEAKSIGNORE_CODE));
});

test('main: .gitleaksignore im PR meldet GITLEAKSIGNORE_FORBIDDEN, auch mit Label', (t) => {
  const { dir } = prRepo({ 'sub/.gitleaksignore': 'abc:datei:regel:1\n' });
  rm(t, dir);
  const labeled = logger();
  assert.equal(main(['--base', 'main'], OWNER_ENV, labeled.log, dir), 1);
  assert.ok(labeled.out.error.some((l) => l.startsWith(`${GITLEAKSIGNORE_CODE}:`)));
});

test('waiverViolations: nur Positivliste OD-38 braucht kein Häkchen', () => {
  const guarded = [{ code: 'GUARDED_FILE_CHANGED', files: [] }];
  assert.deepEqual(AGENT_ALLOWLIST_GLOBS, ['content/claims.json']);
  assert.deepEqual(waiverViolations(guarded, ['content/claims.json'], ''), []);
  assert.deepEqual(waiverViolations(guarded, ['content/claims.json'], undefined), []);
  // Die PR-Vorlage steht nicht auf der Liste: Sie könnte das Häkchen vorbelegen.
  assert.equal(
    waiverViolations(guarded, ['.github/pull_request_template.md'], '')[0]?.code,
    OWNER_REVIEW_CODE,
  );
  // Mit Agenten-Vermerk bleibt die Positivliste erlaubt.
  assert.deepEqual(
    waiverViolations(guarded, ['content/claims.json'], 'Label gesetzt vom Agenten nach OD-38\n'),
    [],
  );
});

test('waiverViolations: außerhalb der Positivliste nur mit Häkchen und ohne Agenten-Vermerk', () => {
  const guarded = [{ code: 'GUARDED_FILE_CHANGED', files: [] }];
  const files = ['content/claims.json', 'tests/e2e/a.spec.mjs'];
  const [ohne] = waiverViolations(guarded, files, '');
  assert.equal(ohne.code, OWNER_REVIEW_CODE);
  assert.deepEqual(ohne.files, ['tests/e2e/a.spec.mjs']);
  assert.deepEqual(waiverViolations(guarded, files, OWNER_BODY), []);
  // Häkchen leer, im Codeblock, eingerückt oder im Kommentar zählt nicht.
  for (const body of [
    '- [ ] Dateiliste des PR selbst geprüft; alle sensiblen Pfade Zeile für Zeile gelesen\n',
    '```\n' + OWNER_BODY + '```\n',
    '    ' + OWNER_BODY,
    '<!-- ' + OWNER_BODY.trim() + ' -->\n',
  ]) {
    assert.equal(waiverViolations(guarded, files, body)[0]?.code, OWNER_REVIEW_CODE, body);
  }
  // Nicht geschlossener Codeblock: fail closed.
  assert.equal(waiverViolations(guarded, files, OWNER_BODY + '```\n')[0]?.code, OWNER_REVIEW_CODE);
  // Agenten-Vermerk außerhalb der Positivliste blockiert auch mit Häkchen.
  const [agent] = waiverViolations(guarded, files, OWNER_BODY + 'gesetzt vom Agenten nach OD-38\n');
  assert.equal(agent.code, AGENT_SCOPE_CODE);
  assert.deepEqual(agent.files, ['tests/e2e/a.spec.mjs']);
});

test('waiverViolations: andere aufhebbare Meldungen brauchen das Häkchen, auch ohne geschützte Datei', () => {
  const binary = [{ code: 'BINARY_FILE_ADDED', files: ['public/a.pdf'] }];
  const [v] = waiverViolations(binary, [], '');
  assert.equal(v.code, OWNER_REVIEW_CODE);
  assert.deepEqual(v.codes, ['BINARY_FILE_ADDED']);
  assert.deepEqual(waiverViolations(binary, [], OWNER_BODY), []);
});

test('main: Label ohne Häkchen hebt nur die Positivliste OD-38 auf', (t) => {
  const claims = prRepo({ 'content/claims.json': '{"claims":[]}\n' });
  rm(t, claims.dir);
  const label = { PR_LABELS: '["policy-exception"]' };
  assert.equal(main(['--base', 'main'], label, logger().log, claims.dir), 0);

  const tests = prRepo({
    'content/claims.json': '{"claims":[]}\n',
    'tests/e2e/x.spec.mjs': 'export {};\n',
  });
  rm(t, tests.dir);
  const { log, out } = logger();
  assert.equal(main(['--base', 'main'], label, log, tests.dir), 1);
  const line = out.error.find((l) => l.startsWith(`${OWNER_REVIEW_CODE}:`));
  assert.ok(line);
  assert.ok(line.includes('tests/e2e/x.spec.mjs'));
  assert.ok(!line.includes('content/claims.json'));
  assert.equal(main(['--base', 'main'], OWNER_ENV, logger().log, tests.dir), 0);
  const agent = logger();
  const body = OWNER_BODY + 'Häkchen gesetzt vom Agenten nach OD-38\n';
  assert.equal(main(['--base', 'main'], { ...label, PR_BODY: body }, agent.log, tests.dir), 1);
  assert.ok(agent.out.error.some((l) => l.startsWith(`${AGENT_SCOPE_CODE}:`)));
});

test('waiverViolations: Agenten-Vermerk wird auch versteckt erkannt (Selbstauskunft, OD-28)', () => {
  const guarded = [{ code: 'GUARDED_FILE_CHANGED', files: [] }];
  const files = ['tests/e2e/a.spec.mjs'];
  for (const marker of [
    'gesetzt vom Agenten nach OD-38',
    'gesetzt  vom\u00A0Agenten nach OD-38',
    'gesetzt vom Age\u200Bnten nach OD-38',
    '<!-- gesetzt vom Agenten nach OD-38 -->',
    '```\ngesetzt vom Agenten nach OD-38\n```',
    'GESETZT VOM AGENTEN NACH OD-38',
  ]) {
    const [v] = waiverViolations(guarded, files, OWNER_BODY + marker + '\n');
    assert.equal(v?.code, AGENT_SCOPE_CODE, marker);
  }
  assert.equal(normalizeMarkerText('a\u200B b\t\nc'), 'a b c');
});

test('normalizeMarkerText: übergroße numerische Entitäten werden U+FFFD statt Absturz (L1-7)', () => {
  assert.equal(normalizeMarkerText('a&#' + '9'.repeat(400) + ';b'), 'a\uFFFDb');
  assert.equal(normalizeMarkerText('a&#x' + 'f'.repeat(300) + ';b'), 'a\uFFFDb');
  assert.equal(normalizeMarkerText('&#x110000;&#1114111;'), '\uFFFD\u{10FFFF}');
});

test('waiverViolations: Häkchen mit Plus als Listenzeichen gilt (L1-8)', () => {
  const guarded = [{ code: 'GUARDED_FILE_CHANGED', files: [] }];
  const body = OWNER_BODY.replace(/^- \[x\] Dateiliste/m, '+ [x] Dateiliste');
  assert.notEqual(body, OWNER_BODY);
  assert.deepEqual(waiverViolations(guarded, ['tests/e2e/a.spec.mjs'], body), []);
});

test('waiverViolations: Häkchen in zuklappbarem Bereich oder Codezaun in Liste zählt nicht', () => {
  const guarded = [{ code: 'GUARDED_FILE_CHANGED', files: [] }];
  const files = ['tests/e2e/a.spec.mjs'];
  for (const body of [
    '<details>\n\n' + OWNER_BODY + '\n</details>\n',
    '<DETAILS open>\n\n' + OWNER_BODY,
    '- ```\n' + OWNER_BODY,
    '1. ~~~\n' + OWNER_BODY,
  ]) {
    assert.equal(waiverViolations(guarded, files, body)[0]?.code, OWNER_REVIEW_CODE, body);
  }
  // CRLF und Stern als Listenzeichen sind gültig.
  assert.deepEqual(waiverViolations(guarded, files, OWNER_BODY.replaceAll('\n', '\r\n')), []);
  assert.deepEqual(waiverViolations(guarded, files, OWNER_BODY.replace('- [x]', '* [X]')), []);
});

test('waiverViolations: Meldung nennt den Grund auch ohne geschützte Datei', () => {
  const [v] = waiverViolations(
    [{ code: 'LFS_POINTER_ADDED', files: ['a.bin'] }],
    [],
    'gesetzt vom Agenten nach OD-38',
  );
  assert.equal(v.code, AGENT_SCOPE_CODE);
  assert.deepEqual(v.files, []);
  assert.match(v.message, /findings other than GUARDED_FILE_CHANGED/);
});

test('main: gelöschte geschützte Datei mit Label braucht das Häkchen', (t) => {
  const { dir } = changeRepo((d) => rmSync(join(d, '.prettierrc')), {
    extra: { '.prettierrc': '{}\n' },
  });
  rm(t, dir);
  const label = { PR_LABELS: '["policy-exception"]' };
  const { log, out } = logger();
  assert.equal(main(['--base', 'main'], label, log, dir), 1);
  assert.ok(
    out.error.some((l) => l.startsWith(`${OWNER_REVIEW_CODE}:`) && l.includes('.prettierrc')),
  );
  assert.equal(main(['--base', 'main'], OWNER_ENV, logger().log, dir), 0);
});

test('waiverViolations: symbolischer Link oder Gitlink auf der Positivliste braucht das Häkchen', () => {
  const guarded = [{ code: 'GUARDED_FILE_CHANGED', files: [] }];
  const files = ['content/claims.json'];
  for (const mode of ['120000', '160000']) {
    const [v] = waiverViolations(guarded, files, '', [{ path: 'content/claims.json', mode }]);
    assert.equal(v?.code, OWNER_REVIEW_CODE, mode);
    assert.deepEqual(v.files, ['content/claims.json']);
  }
  for (const mode of ['100644', '100755']) {
    assert.deepEqual(
      waiverViolations(guarded, files, '', [{ path: 'content/claims.json', mode }]),
      [],
    );
  }
});

test('waiverViolations: übergeordneter Ordner als Link oder Gitlink braucht das Häkchen', () => {
  const guarded = [{ code: 'GUARDED_FILE_CHANGED', files: [] }];
  const files = ['content/claims.json'];
  for (const mode of ['120000', '160000', '100644']) {
    const tree = [
      { path: 'content', mode },
      { path: 'public/claims2.json', mode: '100644' },
    ];
    const [v] = waiverViolations(guarded, files, '', tree);
    assert.equal(v?.code, OWNER_REVIEW_CODE, mode);
    assert.deepEqual(v.files, ['content/claims.json']);
  }
  // Ein echter Ordner erscheint im rekursiven Baum nicht als eigener Eintrag.
  assert.deepEqual(
    waiverViolations(guarded, files, '', [
      { path: 'content/claims.json', mode: '100644' },
      { path: 'contentx', mode: '120000' },
    ]),
    [],
  );
});

test('waiverViolations: Beschreibung aus der unveränderten Vorlage mit Häkchen besteht', () => {
  const template = readFileSync(
    join(fileURLToPath(new URL('..', import.meta.url)), '.github/pull_request_template.md'),
    'utf8',
  );
  const body = template.replace(
    '- [ ] Dateiliste des PR selbst geprüft',
    '- [x] Dateiliste des PR selbst geprüft',
  );
  assert.notEqual(body, template);
  const guarded = [{ code: 'GUARDED_FILE_CHANGED', files: [] }];
  assert.deepEqual(waiverViolations(guarded, ['tests/e2e/a.spec.mjs'], body), []);
  assert.equal(
    waiverViolations(guarded, ['tests/e2e/a.spec.mjs'], template)[0]?.code,
    OWNER_REVIEW_CODE,
  );
});

test('waiverViolations: eingerückter Codezaun unter Listeneintrag; Vermerk mit Entitäten oder Bindestrich-Varianten', () => {
  const guarded = [{ code: 'GUARDED_FILE_CHANGED', files: [] }];
  const files = ['tests/e2e/a.spec.mjs'];
  for (const body of [
    '- foo\n    ```\n  ' + OWNER_BODY + '    ```\n',
    '- foo\n\t~~~\n' + OWNER_BODY + '\t~~~\n',
  ]) {
    assert.equal(waiverViolations(guarded, files, body)[0]?.code, OWNER_REVIEW_CODE, body);
  }
  for (const marker of [
    '&#103;esetzt vom Agenten nach OD-38',
    '&#x67;esetzt vom Agenten&nbsp;nach OD-38',
    'gesetzt vom Agenten nach OD\u201138',
    'gesetzt vom Agenten nach OD\u221238',
  ]) {
    assert.equal(
      waiverViolations(guarded, files, OWNER_BODY + marker)[0]?.code,
      AGENT_SCOPE_CODE,
      marker,
    );
  }
});
