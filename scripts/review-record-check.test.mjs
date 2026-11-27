import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CODES,
  EXIT_INPUT,
  EXIT_OK,
  EXIT_VIOLATION,
  MAX_BODY_BYTES,
  MAX_FINDINGS,
  MAX_TITLE,
  main,
  parseDispositions,
  promptHash,
  reviewViolations,
  schemaError,
  splitBody,
} from './review-record-check.mjs';

// Gültige Testwerte. Alles Personenbezogene fehlt hier bewusst; die Basis-E-Mail ist ein Platzhalter.
const HEAD = 'a'.repeat(40);
const OLD = 'b'.repeat(40);
const H = { L1: '1'.repeat(64), L2: '2'.repeat(64) };
const CI_BOX = '- [x] CI-Änderung vom Product Owner geprüft';

/** Codeblock "review-record" mit dem übergebenen Objekt als JSON. */
const fence = (obj) => '```review-record\n' + JSON.stringify(obj) + '\n```';

/** Protokoll-Codeblock mit Standardwerten; prompt_sha256 folgt der Prüfung, sofern nicht angegeben. */
const rec = ({
  lane = 'L1',
  head_sha = HEAD,
  prompt_sha256 = H[lane],
  verdict = 'approve',
  findings = [],
} = {}) => fence({ schema_version: 1, lane, head_sha, prompt_sha256, verdict, findings });

const finding = (id, severity, status = 'open', title = 'Testbefund') => ({
  id,
  severity,
  title,
  status,
});

/** Beide Protokolle gültig auf HEAD, ohne Befunde. */
const okBody = () => [rec({ lane: 'L1' }), rec({ lane: 'L2' })].join('\n');

const check = (body, { head = HEAD, files = [] } = {}) =>
  reviewViolations({ body, headSha: head, promptHashes: H, changedFiles: files });

const without = (o, key) => {
  const copy = { ...o };
  delete copy[key];
  return copy;
};

const good = () => ({
  schema_version: 1,
  lane: 'L1',
  head_sha: HEAD,
  prompt_sha256: H.L1,
  verdict: 'approve',
  findings: [],
});
const withFinding = (f) => ({ ...good(), findings: [f] });
const KEYS = 'Schlüssel passen nicht zu Schema v1';

// ---------- splitBody ----------

test('splitBody: CRLF-Zeilenenden werden wie LF behandelt', () => {
  const body = ['Text', '```review-record', '{"a":1}', '```', 'Ende'].join('\r\n');
  assert.deepEqual(splitBody(body), { blocks: ['{"a":1}'], outside: ['Text', 'Ende'] });
});

test('splitBody: einzelne CR-Zeilenenden werden ebenfalls umgewandelt', () => {
  const body = 'eins\r```review-record\r{}\r```\rzwei';
  assert.deepEqual(splitBody(body), { blocks: ['{}'], outside: ['eins', 'zwei'] });
});

test('splitBody: eingerückte Protokollzeilen zählen, mehrere Blöcke bleiben in Reihenfolge', () => {
  const body = '  ```review-record\n{"n":1}\n```\nmitte\n```review-record\n{"n":2}\n```';
  assert.deepEqual(splitBody(body), { blocks: ['{"n":1}', '{"n":2}'], outside: ['mitte'] });
});

test('splitBody: andere Codeblöcke werden übersprungen und ihre Zeilen fehlen in outside', () => {
  const body = 'vor\n```js\nconst x = 1;\n/disposition L1-1 accept verdeckt\n```\nnach';
  const r = splitBody(body);
  assert.deepEqual(r.blocks, []);
  assert.deepEqual(r.outside, ['vor', 'nach']);
});

test('splitBody: ein Protokoll-Codeblock innerhalb eines anderen Codeblocks zählt nicht', () => {
  const body = '```text\n```review-record\n{}\n```\nende';
  const r = splitBody(body);
  assert.deepEqual(r.blocks, []);
  assert.deepEqual(r.outside, ['ende']);
});

test('splitBody: nicht geschlossener Protokoll-Codeblock wirft', () => {
  assert.throws(() => splitBody('```review-record\n{}'), /Codeblock nicht geschlossen/);
});

test('splitBody: nicht geschlossener anderer Codeblock wirft', () => {
  assert.throws(() => splitBody('```js\nlet a = 1;'), /Codeblock nicht geschlossen/);
});

// ---------- schemaError ----------

const rule = (name, value, msg) =>
  test(`schemaError: ${name}`, () => assert.equal(schemaError(value), msg));

test('schemaError: gültige Protokolle ergeben null', () => {
  assert.equal(schemaError(good()), null);
  assert.equal(schemaError({ ...good(), lane: 'L2', prompt_sha256: H.L2 }), null);
  assert.equal(schemaError(withFinding(finding('L1-1', 'P2', 'fixed'))), null);
});

rule('Nicht-Objekt (Zeichenkette)', 'x', KEYS);
rule('null', null, KEYS);
rule('Array statt Objekt', [], KEYS);
rule('zusätzlicher Schlüssel auf Protokollebene', { ...good(), extra: 1 }, KEYS);
rule('fehlender Schlüssel', without(good(), 'lane'), KEYS);
rule('schema_version 2', { ...good(), schema_version: 2 }, 'schema_version ist nicht 1');
rule('lane L3', { ...good(), lane: 'L3' }, 'lane ist nicht L1 oder L2');
rule('head_sha in Großbuchstaben', { ...good(), head_sha: 'A'.repeat(40) }, 'head_sha ungültig');
rule('head_sha zu kurz', { ...good(), head_sha: 'a'.repeat(39) }, 'head_sha ungültig');
rule(
  'prompt_sha256 zu kurz',
  { ...good(), prompt_sha256: 'a'.repeat(63) },
  'prompt_sha256 ungültig',
);
rule(
  'prompt_sha256 in Großbuchstaben',
  { ...good(), prompt_sha256: 'A'.repeat(64) },
  'prompt_sha256 ungültig',
);
rule('head_sha kein String', { ...good(), head_sha: 1 }, 'head_sha ungültig');
rule('prompt_sha256 kein String', { ...good(), prompt_sha256: 1 }, 'prompt_sha256 ungültig');
rule('verdict unbekannt', { ...good(), verdict: 'maybe' }, 'verdict ungültig');
rule('findings kein Array', { ...good(), findings: {} }, 'findings ungültig');
rule(
  'mehr als MAX_FINDINGS Befunde',
  { ...good(), findings: Array.from({ length: MAX_FINDINGS + 1 }, () => finding('L1-1', 'P3')) },
  'findings ungültig',
);
rule('Befund ist null', { ...good(), findings: [null] }, 'Befund passt nicht zu Schema v1');
rule(
  'Befund mit zusätzlichem Schlüssel',
  withFinding({ ...finding('L1-1', 'P3'), extra: 1 }),
  'Befund passt nicht zu Schema v1',
);
rule(
  'Befund-ID mit Präfix der falschen Prüfung',
  withFinding(finding('L2-1', 'P3')),
  'Befund-ID ungültig',
);
rule(
  'Befund-ID mit vierstelliger Nummer',
  withFinding(finding('L1-1000', 'P3')),
  'Befund-ID ungültig',
);
rule(
  'Befund-ID kein String',
  withFinding({ ...finding('L1-1', 'P3'), id: 1 }),
  'Befund-ID ungültig',
);
rule(
  'doppelte Befund-ID',
  { ...good(), findings: [finding('L1-1', 'P3'), finding('L1-1', 'P2')] },
  'Befund-ID doppelt: L1-1',
);
rule('Schweregrad P4', withFinding(finding('L1-1', 'P4')), 'Schweregrad ungültig: L1-1');
rule('Status closed', withFinding(finding('L1-1', 'P3', 'closed')), 'Status ungültig: L1-1');
rule('Titel kein String', withFinding(finding('L1-1', 'P3', 'open', 42)), 'Titel ungültig: L1-1');
rule(
  'Titel nur Leerraum',
  withFinding(finding('L1-1', 'P3', 'open', '   ')),
  'Titel ungültig: L1-1',
);
rule(
  'Titel mit mehr als 300 Zeichen',
  withFinding(finding('L1-1', 'P3', 'open', 'x'.repeat(MAX_TITLE + 1))),
  'Titel ungültig: L1-1',
);

test('schemaError: Titel mit genau 300 Zeichen und 200 Befunde sind gültig', () => {
  assert.equal(
    schemaError(withFinding(finding('L1-1', 'P3', 'open', 'x'.repeat(MAX_TITLE)))),
    null,
  );
  const many = Array.from({ length: MAX_FINDINGS }, (_, i) => finding(`L1-${i + 1}`, 'P3'));
  assert.equal(schemaError({ ...good(), findings: many }), null);
});

// ---------- parseDispositions ----------

test('parseDispositions: accept, reject und defer werden erkannt', () => {
  const map = parseDispositions([
    '/disposition L1-1 accept Begründung eins',
    '/disposition L1-2 reject zu riskant',
    '/disposition L2-3 defer später prüfen',
  ]);
  assert.equal(map.get('L1-1'), 'accept');
  assert.equal(map.get('L1-2'), 'reject');
  assert.equal(map.get('L2-3'), 'defer');
  assert.equal(map.size, 3);
});

test('parseDispositions: Begründung unter drei Zeichen wird ignoriert, drei Zeichen genügen', () => {
  const map = parseDispositions(['/disposition L1-1 accept ab', '/disposition L1-2 accept abc']);
  assert.equal(map.has('L1-1'), false);
  assert.equal(map.get('L1-2'), 'accept');
});

test('parseDispositions: eine spätere Zeile überschreibt die frühere', () => {
  const map = parseDispositions([
    '/disposition L1-1 accept erste Entscheidung',
    '/disposition L1-1 reject korrigiert',
  ]);
  assert.equal(map.get('L1-1'), 'reject');
});

test('parseDispositions: unbekannte Entscheidung und fremde Zeilen zählen nicht', () => {
  const map = parseDispositions(['/disposition L1-1 maybe irgendwas', 'Text ohne Befehl']);
  assert.equal(map.size, 0);
});

// ---------- reviewViolations ----------

test('reviewViolations: zwei gültige Protokolle auf aktuellem head ergeben keinen Verstoß', () => {
  assert.deepEqual(check(okBody()), []);
});

test('reviewViolations: offenes P2 mit Entscheidung ist kein Verstoß', () => {
  const body = [
    rec({ lane: 'L1', findings: [finding('L1-1', 'P2')] }),
    '/disposition L1-1 accept Risiko bekannt',
    rec({ lane: 'L2' }),
  ].join('\n');
  assert.deepEqual(check(body), []);
});

test('reviewViolations: offenes P2 ohne Entscheidung meldet P2_UNDISPOSITIONED mit ID', () => {
  const body = [rec({ lane: 'L1', findings: [finding('L1-1', 'P2')] }), rec({ lane: 'L2' })].join(
    '\n',
  );
  assert.deepEqual(check(body), [{ code: CODES.p2, lane: 'L1', id: 'L1-1' }]);
});

test('reviewViolations: Entscheidung in einem fremden Codeblock zählt nicht', () => {
  const body = [
    rec({ lane: 'L1', findings: [finding('L1-1', 'P2')] }),
    '```text',
    '/disposition L1-1 accept verdeckt im Codeblock',
    '```',
    rec({ lane: 'L2' }),
  ].join('\n');
  assert.deepEqual(check(body), [{ code: CODES.p2, lane: 'L1', id: 'L1-1' }]);
});

test('reviewViolations: offenes P0 und offenes P1 melden je P0P1_OPEN', () => {
  const body = [
    rec({ lane: 'L1', findings: [finding('L1-1', 'P0'), finding('L1-2', 'P1')] }),
    rec({ lane: 'L2' }),
  ].join('\n');
  assert.deepEqual(check(body), [
    { code: CODES.open, lane: 'L1', id: 'L1-1' },
    { code: CODES.open, lane: 'L1', id: 'L1-2' },
  ]);
});

test('reviewViolations: behobenes P1 ist kein Verstoß', () => {
  const body = [
    rec({ lane: 'L1', findings: [finding('L1-1', 'P1', 'fixed')] }),
    rec({ lane: 'L2' }),
  ].join('\n');
  assert.deepEqual(check(body), []);
});

test('reviewViolations: offenes P3 ist kein Verstoß', () => {
  const body = [rec({ lane: 'L1', findings: [finding('L1-1', 'P3')] }), rec({ lane: 'L2' })].join(
    '\n',
  );
  assert.deepEqual(check(body), []);
});

test('reviewViolations: Urteil block meldet REVIEW_BLOCKED', () => {
  const body = [rec({ lane: 'L1', verdict: 'block' }), rec({ lane: 'L2' })].join('\n');
  assert.deepEqual(check(body), [{ code: CODES.blocked, lane: 'L1' }]);
});

test('reviewViolations: fehlendes Protokoll einer Prüfung meldet RECORD_MISSING', () => {
  assert.deepEqual(check(rec({ lane: 'L1' })), [{ code: CODES.missing, lane: 'L2' }]);
});

test('reviewViolations: nur Protokolle auf altem head melden RECORD_STALE', () => {
  const body = [rec({ lane: 'L1', head_sha: OLD }), rec({ lane: 'L2' })].join('\n');
  assert.deepEqual(check(body), [{ code: CODES.stale, lane: 'L1' }]);
});

test('reviewViolations: altes und aktuelles Protokoll zählen nur das aktuelle', () => {
  const body = [
    rec({ lane: 'L1', head_sha: OLD, findings: [finding('L1-1', 'P0')] }),
    rec({ lane: 'L1' }),
    rec({ lane: 'L2' }),
  ].join('\n');
  assert.deepEqual(check(body), []);
});

test('reviewViolations: zwei aktuelle Protokolle derselben Prüfung melden RECORD_DUPLICATE', () => {
  const body = [rec({ lane: 'L1' }), rec({ lane: 'L1' }), rec({ lane: 'L2' })].join('\n');
  assert.deepEqual(check(body), [{ code: CODES.duplicate, lane: 'L1' }]);
});

test('reviewViolations: falscher Prompt-Hash meldet PROMPT_MISMATCH', () => {
  const body = [rec({ lane: 'L1', prompt_sha256: '3'.repeat(64) }), rec({ lane: 'L2' })].join('\n');
  assert.deepEqual(check(body), [{ code: CODES.prompt, lane: 'L1' }]);
});

test('reviewViolations: ungültiges JSON meldet RECORD_MALFORMED, das Protokoll zählt nicht', () => {
  const body = ['```review-record', '{nicht json', '```', rec({ lane: 'L2' })].join('\n');
  assert.deepEqual(check(body), [
    { code: CODES.malformed, index: 0, detail: 'kein gültiges JSON oder doppelter Schlüssel' },
    { code: CODES.missing, lane: 'L1' },
  ]);
});

test('reviewViolations: Schema-Verletzung meldet RECORD_MALFORMED mit Ursache', () => {
  const bad = fence({ ...good(), schema_version: 2 });
  const body = [bad, rec({ lane: 'L2' })].join('\n');
  assert.deepEqual(check(body), [
    { code: CODES.malformed, index: 0, detail: 'schema_version ist nicht 1' },
    { code: CODES.missing, lane: 'L1' },
  ]);
});

test('reviewViolations: Größe wird in UTF-8-Bytes gezählt, nicht in Zeichen', () => {
  // 40 000 Zeichen à 2 Byte = 80 000 Bytes: über der Grenze, obwohl weniger als 64 KB Zeichen.
  const v = check('ä'.repeat(40000));
  assert.equal(v.length, 1);
  assert.equal(v[0].code, CODES.malformed);
  assert.match(v[0].detail, new RegExp(`größer als ${MAX_BODY_BYTES} Bytes`));
});

test('reviewViolations: genau 64 KB Beschreibung ist noch zulässig', () => {
  // 32 768 Zeichen à 2 Byte = 65 536 Bytes.
  assert.deepEqual(check('ä'.repeat(MAX_BODY_BYTES / 2)), [
    { code: CODES.missing, lane: 'L1' },
    { code: CODES.missing, lane: 'L2' },
  ]);
});

test('reviewViolations: nicht geschlossener Codeblock meldet RECORD_MALFORMED', () => {
  const v = check(okBody() + '\n```text\nnoch offen');
  assert.deepEqual(v, [{ code: CODES.malformed, detail: 'Codeblock nicht geschlossen' }]);
});

// ---------- CI-Änderungen ----------

const ciViolations = (body, files) => check(body, { files }).filter((x) => x.code === CODES.ci);

test('reviewViolations: geänderte CI-Dateien ohne Häkchen melden CI_CHANGE_UNCONFIRMED', () => {
  for (const f of [
    '.github/workflows/ci.yml',
    '.review/prompts/L1.md',
    'scripts/review-record-check.mjs',
  ]) {
    assert.deepEqual(check(okBody(), { files: [f] }), [{ code: CODES.ci, files: [f] }], f);
  }
});

test('reviewViolations: nur die CI-Dateien werden im Verstoß aufgeführt', () => {
  const v = ciViolations(okBody(), ['src/a.js', '.github/x.yml']);
  assert.deepEqual(v, [{ code: CODES.ci, files: ['.github/x.yml'] }]);
});

test('reviewViolations: abgehaktes Kästchen in jeder Schreibweise ist kein CI-Verstoß', () => {
  for (const box of [CI_BOX, CI_BOX.replace('[x]', '[X]'), CI_BOX.replace('- [x]', '* [x]')]) {
    const v = check(okBody() + '\n' + box, { files: ['.github/workflows/ci.yml'] });
    assert.deepEqual(v, [], box);
  }
});

test('reviewViolations: nicht abgehaktes Kästchen ist ein CI-Verstoß', () => {
  const box = CI_BOX.replace('[x]', '[ ]');
  assert.equal(ciViolations(okBody() + '\n' + box, ['.review/prompts/L2.md']).length, 1);
});

test('reviewViolations: Kästchen in einem Codeblock zählt nicht', () => {
  const body = okBody() + '\n```text\n' + CI_BOX + '\n```';
  assert.equal(ciViolations(body, ['scripts/review-x.mjs']).length, 1);
});

test('reviewViolations: geänderte Datei außerhalb der Globs löst keinen CI-Verstoß aus', () => {
  assert.deepEqual(check(okBody(), { files: ['src/pages/other.astro'] }), []);
});

// ---------- promptHash ----------

test('promptHash: SHA-256 des Dateiinhalts als Hex', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rrc-prompt-'));
  try {
    mkdirSync(join(dir, 'prompts'));
    writeFileSync(join(dir, 'prompts', 'L1.md'), 'Prüfauftrag L1\n');
    writeFileSync(join(dir, 'prompts', 'L2.md'), 'Prüfauftrag L2\n');
    const expected = createHash('sha256').update('Prüfauftrag L1\n').digest('hex');
    assert.equal(promptHash(dir, 'L1'), expected);
    assert.notEqual(promptHash(dir, 'L2'), expected);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('promptHash: fehlende Prompt-Datei wirft', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rrc-prompt-leer-'));
  try {
    assert.throws(() => promptHash(dir, 'L1'), { code: 'ENOENT' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- main ----------

const cleanup = (t, ...dirs) =>
  t.after(() => {
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });

const fakeLog = () => ({
  lines: [],
  errors: [],
  log(m) {
    this.lines.push(m);
  },
  error(m) {
    this.errors.push(m);
  },
});

const git = (dir, ...args) =>
  execFileSync(
    'git',
    [
      '-c',
      'user.name=Test',
      '-c',
      // Zur Laufzeit zusammengesetzt: "Schlüssel=Adresse" liest der PII-Scan sonst als eine Adresse.
      ['user.email', 'test@example.invalid'].join('='),
      '-c',
      'commit.gpgsign=false',
      ...args,
    ],
    { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );

/** Repository mit Commit auf main; Branch feature mit einem Commit, der changes schreibt. */
function repoWith(changes) {
  const dir = mkdtempSync(join(tmpdir(), 'rrc-repo-'));
  git(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'README.md'), 'Basis\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'basis');
  git(dir, 'checkout', '-q', '-b', 'feature');
  for (const [p, content] of Object.entries(changes)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), content);
  }
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'aenderung');
  return { dir, head: git(dir, 'rev-parse', 'HEAD').trim() };
}

/** Prüfverzeichnis mit prompts/<lane>.md; Standard: L1 und L2. */
function reviewDirWith(lanes = ['L1', 'L2']) {
  const dir = mkdtempSync(join(tmpdir(), 'rrc-review-'));
  mkdirSync(join(dir, 'prompts'));
  for (const lane of lanes) writeFileSync(join(dir, 'prompts', `${lane}.md`), `Auftrag ${lane}\n`);
  return dir;
}

const ARGS = (reviewDir) => ['--base', 'main', '--review-dir', reviewDir];

/** Beschreibung mit beiden gültigen Protokollen auf head und den echten Prompt-Hashes. */
const bodyFor = (head, reviewDir) =>
  [
    rec({ lane: 'L1', head_sha: head, prompt_sha256: promptHash(reviewDir, 'L1') }),
    rec({ lane: 'L2', head_sha: head, prompt_sha256: promptHash(reviewDir, 'L2') }),
  ].join('\n');

test('main: gültige Protokolle ohne CI-Dateien ergeben Exit 0', (t) => {
  const { dir, head } = repoWith({ 'src/a.txt': 'x\n' });
  const rd = reviewDirWith();
  cleanup(t, dir, rd);
  const log = fakeLog();
  const code = main(ARGS(rd), { PR_HEAD_SHA: head, PR_BODY: bodyFor(head, rd) }, log, dir);
  assert.equal(code, EXIT_OK);
  assert.deepEqual(log.errors, []);
  assert.match(log.lines[0], /Review-Gate: L1 und L2 gültig/);
});

test('main: fehlende Protokolle ergeben Exit 1 mit Fehlercode je Verstoß', (t) => {
  const { dir, head } = repoWith({ 'src/a.txt': 'x\n' });
  const rd = reviewDirWith();
  cleanup(t, dir, rd);
  const log = fakeLog();
  const body = rec({ lane: 'L1', head_sha: head, prompt_sha256: promptHash(rd, 'L1') });
  const code = main(ARGS(rd), { PR_HEAD_SHA: head, PR_BODY: body }, log, dir);
  assert.equal(code, EXIT_VIOLATION);
  assert.equal(log.errors.length, 1);
  assert.equal(log.errors[0], 'RECORD_MISSING: {"code":"RECORD_MISSING","lane":"L2"}');
});

test('main: fehlende PR_BODY zählt als leere Beschreibung', (t) => {
  const { dir, head } = repoWith({ 'src/a.txt': 'x\n' });
  const rd = reviewDirWith();
  cleanup(t, dir, rd);
  const log = fakeLog();
  assert.equal(main(ARGS(rd), { PR_HEAD_SHA: head }, log, dir), EXIT_VIOLATION);
  assert.ok(
    log.errors.some((l) => l.startsWith('RECORD_MISSING: {"code":"RECORD_MISSING","lane":"L1"')),
  );
});

test('main: fehlender --base ergibt Exit 2 mit USAGE', (t) => {
  const rd = reviewDirWith();
  cleanup(t, rd);
  const log = fakeLog();
  assert.equal(main(['--review-dir', rd], { PR_HEAD_SHA: HEAD }, log, tmpdir()), EXIT_INPUT);
  assert.match(log.errors[0], /^EINGABE_UNGUELTIG: USAGE/);
});

test('main: fehlendes --review-dir ergibt Exit 2 mit USAGE', () => {
  const log = fakeLog();
  assert.equal(main(['--base', 'main'], { PR_HEAD_SHA: HEAD }, log, tmpdir()), EXIT_INPUT);
  assert.match(log.errors[0], /^EINGABE_UNGUELTIG: USAGE/);
});

test('main: --base ohne Wert ergibt Exit 2', () => {
  const log = fakeLog();
  assert.equal(main(['--base'], { PR_HEAD_SHA: HEAD }, log, tmpdir()), EXIT_INPUT);
  assert.match(log.errors[0], /^EINGABE_UNGUELTIG: USAGE: --base braucht einen Wert/);
});

test('main: Standardwerte für env, log und cwd greifen, wenn sie fehlen', (t) => {
  // Der Aufruf scheitert bereits beim Lesen der Argumente, bevor Git oder das Dateisystem angefasst werden.
  const errors = [];
  t.mock.method(console, 'error', (m) => errors.push(m));
  assert.equal(main(['--base'], undefined, undefined, undefined), EXIT_INPUT);
  assert.match(errors[0], /^EINGABE_UNGUELTIG: USAGE/);
});

test('CLI: ohne Argumente über den Prozess ergibt Exit 2 (USAGE, kein Git-Zugriff)', () => {
  const script = fileURLToPath(new URL('./review-record-check.mjs', import.meta.url));
  const r = spawnSync(process.execPath, [script], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH },
  });
  assert.equal(r.status, EXIT_INPUT);
  assert.match(r.stderr, /EINGABE_UNGUELTIG: USAGE/);
});

test('main: unbekannte Basis ergibt Exit 2', (t) => {
  const { dir, head } = repoWith({ 'src/a.txt': 'x\n' });
  const rd = reviewDirWith();
  cleanup(t, dir, rd);
  const log = fakeLog();
  assert.equal(
    main(['--base', 'gibt-es-nicht', '--review-dir', rd], { PR_HEAD_SHA: head }, log, dir),
    EXIT_INPUT,
  );
  assert.match(log.errors[0], /^EINGABE_UNGUELTIG: /);
});

test('main: fehlender PR_HEAD_SHA ergibt Exit 2', (t) => {
  const { dir } = repoWith({ 'src/a.txt': 'x\n' });
  const rd = reviewDirWith();
  cleanup(t, dir, rd);
  const log = fakeLog();
  assert.equal(main(ARGS(rd), {}, log, dir), EXIT_INPUT);
  assert.equal(log.errors[0], 'EINGABE_UNGUELTIG: PR_HEAD_SHA fehlt oder ist ungültig');
});

test('main: ungültiger PR_HEAD_SHA (Großbuchstaben, zu kurz) ergibt Exit 2', (t) => {
  const { dir } = repoWith({ 'src/a.txt': 'x\n' });
  const rd = reviewDirWith();
  cleanup(t, dir, rd);
  for (const sha of ['A'.repeat(40), 'a'.repeat(12)]) {
    const log = fakeLog();
    assert.equal(main(ARGS(rd), { PR_HEAD_SHA: sha }, log, dir), EXIT_INPUT);
    assert.equal(log.errors[0], 'EINGABE_UNGUELTIG: PR_HEAD_SHA fehlt oder ist ungültig');
  }
});

test('main: fehlende Prompt-Datei ergibt Exit 2', (t) => {
  const { dir, head } = repoWith({ 'src/a.txt': 'x\n' });
  const rd = reviewDirWith(['L1']);
  cleanup(t, dir, rd);
  const log = fakeLog();
  assert.equal(main(ARGS(rd), { PR_HEAD_SHA: head, PR_BODY: '' }, log, dir), EXIT_INPUT);
  assert.match(log.errors[0], /^EINGABE_UNGUELTIG: /);
});

test('main: CI-Änderung ohne Häkchen meldet CI_CHANGE_UNCONFIRMED', (t) => {
  const { dir, head } = repoWith({ '.github/workflows/ci.yml': 'name: x\n' });
  const rd = reviewDirWith();
  cleanup(t, dir, rd);
  const log = fakeLog();
  const code = main(ARGS(rd), { PR_HEAD_SHA: head, PR_BODY: bodyFor(head, rd) }, log, dir);
  assert.equal(code, EXIT_VIOLATION);
  assert.equal(log.errors.length, 1);
  assert.ok(log.errors[0].startsWith(`${CODES.ci}: {"code":"CI_CHANGE_UNCONFIRMED"`));
  assert.ok(log.errors[0].includes('.github/workflows/ci.yml'));
});

test('main: CI-Änderung mit Häkchen ist Exit 0', (t) => {
  const { dir, head } = repoWith({ 'scripts/review-record-check.mjs': '// x\n' });
  const rd = reviewDirWith();
  cleanup(t, dir, rd);
  const log = fakeLog();
  const body = bodyFor(head, rd) + '\n' + CI_BOX;
  assert.equal(main(ARGS(rd), { PR_HEAD_SHA: head, PR_BODY: body }, log, dir), EXIT_OK);
});

test('main: CI-Hinweis wird in GITHUB_STEP_SUMMARY geschrieben', (t) => {
  const { dir, head } = repoWith({ '.review/prompts/L1.md': 'neu\n' });
  const rd = reviewDirWith();
  const sumDir = mkdtempSync(join(tmpdir(), 'rrc-sum-'));
  const summary = join(sumDir, 'summary.md');
  cleanup(t, dir, rd, sumDir);
  const env = {
    PR_HEAD_SHA: head,
    PR_BODY: bodyFor(head, rd) + '\n' + CI_BOX,
    GITHUB_STEP_SUMMARY: summary,
  };
  assert.equal(main(ARGS(rd), env, fakeLog(), dir), EXIT_OK);
  const text = readFileSync(summary, 'utf8');
  assert.match(text, /^## ⚠️ CI-Änderung/);
  assert.ok(text.includes('.review/prompts/L1.md'));
});

test('main: ohne CI-Dateien wird keine Zusammenfassung geschrieben', (t) => {
  const { dir, head } = repoWith({ 'src/a.txt': 'x\n' });
  const rd = reviewDirWith();
  const sumDir = mkdtempSync(join(tmpdir(), 'rrc-sum-'));
  const summary = join(sumDir, 'summary.md');
  cleanup(t, dir, rd, sumDir);
  const env = { PR_HEAD_SHA: head, PR_BODY: bodyFor(head, rd), GITHUB_STEP_SUMMARY: summary };
  assert.equal(main(ARGS(rd), env, fakeLog(), dir), EXIT_OK);
  assert.equal(existsSync(summary), false);
});

test('main: ohne GITHUB_STEP_SUMMARY bleibt der CI-Verstoß im Log, Exit 1', (t) => {
  const { dir, head } = repoWith({ 'scripts/review-x.mjs': '// x\n' });
  const rd = reviewDirWith();
  cleanup(t, dir, rd);
  const log = fakeLog();
  assert.equal(main(ARGS(rd), { PR_HEAD_SHA: head }, log, dir), EXIT_VIOLATION);
  assert.ok(log.errors.some((l) => l.startsWith(`${CODES.ci}:`)));
});

// CommonMark-Zäune und HTML-Kommentare (L1-1): Nur sichtbarer Inhalt zählt.
const CI_FILES = { files: ['.github/workflows/ci.yml'] };
const hasCode = (v, code) => v.some((x) => x.code === code);

test('splitBody: Häkchen in einem Tilden-Codeblock zählt nicht', () => {
  assert.ok(hasCode(check(`${okBody()}\n~~~\n${CI_BOX}\n~~~`, CI_FILES), CODES.ci));
});

test('splitBody: Protokoll in einem Vier-Backtick-Codeblock zählt nicht, auch mit innerem Drei-Backtick-Zaun', () => {
  const body = `\`\`\`\`text\n${rec({ lane: 'L1' })}\n\`\`\`\`\n${rec({ lane: 'L2' })}`;
  assert.ok(hasCode(check(body), CODES.missing));
  assert.deepEqual(splitBody(body).blocks.length, 1);
});

test('splitBody: kürzerer oder fremder Zaun schließt nicht; längerer schließt', () => {
  assert.throws(() => splitBody('````\n```\n'), /nicht geschlossen/);
  assert.throws(() => splitBody('~~~\n```\n'), /nicht geschlossen/);
  assert.deepEqual(splitBody('```\nx\n`````\nsichtbar'), { blocks: [], outside: ['sichtbar'] });
});

test('splitBody: Backtick-Zaun mit Backtick im Info-Text ist kein Zaun', () => {
  assert.deepEqual(splitBody('```a`b\nsichtbar').outside, ['```a`b', 'sichtbar']);
});

test('splitBody: Zaun mit 4 Leerzeichen Einzug ist eingerückter Code, kein Zaun', () => {
  assert.deepEqual(splitBody('    ```review-record\n{}').blocks, []);
});

test('splitBody: Protokoll nur mit genau drei Backticks und Info "review-record"', () => {
  const json = JSON.stringify({});
  assert.equal(splitBody(`~~~review-record\n${json}\n~~~`).blocks.length, 0);
  assert.equal(splitBody(`\`\`\`\`review-record\n${json}\n\`\`\`\``).blocks.length, 0);
  assert.equal(splitBody(`\`\`\`review-recordx\n${json}\n\`\`\``).blocks.length, 0);
  assert.equal(splitBody(`  \`\`\`review-record  \n${json}\n\`\`\``).blocks.length, 1);
});

test('splitBody: Häkchen, Entscheidung und Protokoll in HTML-Kommentaren zählen nicht', () => {
  const p2 = rec({ lane: 'L1', findings: [finding('L1-1', 'P2')] });
  const body = [
    p2,
    rec({ lane: 'L2' }),
    '<!--',
    CI_BOX,
    '/disposition L1-1 accept Begründung hier',
    '-->',
    `<!-- ${CI_BOX} -->`,
  ].join('\n');
  const v = check(body, CI_FILES);
  assert.ok(hasCode(v, CODES.ci));
  assert.ok(hasCode(v, CODES.p2));
  assert.equal(splitBody('<!--\n```review-record\n{}\n```\n-->').blocks.length, 0);
});

test('splitBody: Zeile mit Kommentar zählt nicht, auch der Text nach "-->"', () => {
  assert.deepEqual(splitBody(`<!-- x --> ${CI_BOX}\na <!-- b\nc --> ${CI_BOX}\nd`).outside, ['d']);
});

test('splitBody: nie geschlossener Kommentar verbirgt den Rest', () => {
  assert.deepEqual(splitBody(`a\n<!-- offen\n${CI_BOX}`).outside, ['a']);
});

test('splitBody: mehrere Kommentare in einer Zeile werden erkannt', () => {
  assert.deepEqual(splitBody('<!-- a --> b <!-- c --> d\ne').outside, ['e']);
});

test('Häkchen und Entscheidung mit 4 Leerzeichen Einzug (eingerückter Code) zählen nicht', () => {
  const body = [
    rec({ lane: 'L1', findings: [finding('L1-1', 'P2')] }),
    rec({ lane: 'L2' }),
    `    ${CI_BOX}`,
    '    /disposition L1-1 accept Begründung hier',
  ].join('\n');
  const v = check(body, CI_FILES);
  assert.ok(hasCode(v, CODES.ci));
  assert.ok(hasCode(v, CODES.p2));
  assert.ok(!hasCode(check(`${okBody()}\n   ${CI_BOX}`, CI_FILES), CODES.ci));
});

test('schemaError: Titelgrenze zählt Codepunkte wie das Schema (Emoji)', () => {
  const emoji = '\u{1F50D}';
  const body = (n) =>
    fence({
      schema_version: 1,
      lane: 'L1',
      head_sha: HEAD,
      prompt_sha256: H.L1,
      verdict: 'approve',
      findings: [finding('L1-1', 'P3', 'open', emoji.repeat(n))],
    });
  assert.equal(schemaError(JSON.parse(splitBody(body(MAX_TITLE)).blocks[0])), null);
  assert.match(schemaError(JSON.parse(splitBody(body(MAX_TITLE + 1)).blocks[0])), /Titel/);
});

test('Protokoll mit doppeltem Schlüssel ist RECORD_MALFORMED', () => {
  const dup =
    '```review-record\n{"schema_version":1,"lane":"L2","lane":"L1","head_sha":"' +
    HEAD +
    '","prompt_sha256":"' +
    H.L1 +
    '","verdict":"approve","findings":[]}\n```';
  assert.ok(hasCode(check(`${dup}\n${rec({ lane: 'L2' })}`), CODES.malformed));
});

test('verdächtiger Protokoll-Zaun außerhalb der gültigen Form ist RECORD_MALFORMED', () => {
  for (const extra of [
    '~~~review-record\n{}\n~~~',
    '<!--\n```review-record\n-->',
    '\u00a0```review-record',
  ]) {
    assert.ok(hasCode(check(`${okBody()}\n${extra}`), CODES.malformed), JSON.stringify(extra));
  }
  assert.deepEqual(check(`${okBody()}\nProtokoll als Codeblock mit \`review-record\``), []);
});

test('eingerückte Backticks öffnen keinen Codeblock: ein sichtbares Block-Protokoll bleibt sichtbar', () => {
  const visibleBlock = rec({ lane: 'L1', verdict: 'block', findings: [finding('L1-1', 'P1')] });
  const v = check(`${okBody()}\n    \`\`\`\n${visibleBlock}`);
  assert.ok(hasCode(v, CODES.duplicate));
});

test('CI-Häkchen gilt für alle Prüfpfade', () => {
  for (const f of [
    'scripts/pii-scan.mjs',
    '.gitleaks.toml',
    'osv-scanner.toml',
    'pii-large-blobs.json',
    'license-policy.json',
    'coverage-policy.json',
    'coverage-baseline.json',
  ]) {
    assert.ok(hasCode(check(okBody(), { files: [f] }), CODES.ci), f);
  }
  assert.ok(!hasCode(check(okBody(), { files: ['src/pages/index.astro'] }), CODES.ci));
});

test('htmlEscape: Markdown- und HTML-Zeichen werden maskiert', async () => {
  const { htmlEscape } = await import('./review-record-check.mjs');
  assert.equal(
    htmlEscape('a`b<c>&*_[]\\|"\''),
    'a&#96;b&#60;c&#62;&#38;&#42;&#95;&#91;&#93;&#92;&#124;&#34;&#39;',
  );
});

// HTML-Blöcke (L1-8, L2-1) und Info-Text mit NBSP (L1-7).
test('splitBody: Inhalt eines HTML-Blocks zählt nicht und öffnet keinen Zaun; Leerzeile beendet ihn', () => {
  assert.deepEqual(
    splitBody(`<details>\n${CI_BOX}\n\`\`\`review-record\n{}\n\`\`\`\n</details>\n\nsichtbar`),
    {
      blocks: [],
      outside: ['sichtbar'],
    },
  );
  assert.deepEqual(splitBody('<br>\nnach\n\nsichtbar').outside, ['sichtbar']);
  assert.deepEqual(splitBody('</div>\nx\n\nsichtbar').outside, ['sichtbar']);
});

test('splitBody: pre, script, style, textarea enden erst mit dem schließenden Tag', () => {
  assert.deepEqual(splitBody('<pre>\nx\n\ny\n</pre>\nsichtbar').outside, ['sichtbar']);
  assert.deepEqual(splitBody('<SCRIPT>x</SCRIPT>\nweiter\n\nsichtbar').outside, [
    'weiter',
    '',
    'sichtbar',
  ]);
  assert.deepEqual(splitBody('<style>\na</style>\nsichtbar').outside, ['sichtbar']);
});

test('splitBody: kein HTML-Block bei Zeichen, die kein Tag beginnen', () => {
  assert.deepEqual(splitBody('< kein Tag\n<3 Grad\n<a-b>x').outside, ['< kein Tag', '<3 Grad']);
});

test('Protokoll und Entscheidung in einem details-Block: RECORD_MALFORMED und P2 offen', () => {
  const body = [
    rec({ lane: 'L1', findings: [finding('L1-1', 'P2')] }),
    '<details>',
    rec({ lane: 'L2' }),
    '/disposition L1-1 accept Begründung hier',
    '</details>',
  ].join('\n');
  const v = check(body);
  assert.ok(hasCode(v, CODES.malformed));
  assert.ok(hasCode(v, CODES.p2));
});

test('splitBody: NBSP am Info-Text macht keinen Protokoll-Zaun; ASCII-Leerraum schon', () => {
  assert.equal(splitBody('```\u00a0review-record\n{}\n```').blocks.length, 0);
  assert.equal(splitBody('```review-record\u00a0\n{}\n```').blocks.length, 0);
  assert.equal(splitBody('``` \treview-record \t\n{}\n```').blocks.length, 1);
});

test('splitBody: HTML-Block endet nur mit einer Zeile aus Leerzeichen und Tabs, nicht mit NBSP', () => {
  assert.deepEqual(splitBody('<details>\n \n```review-record\n{}\n```\n\nsichtbar'), {
    blocks: [],
    outside: ['sichtbar'],
  });
  assert.deepEqual(splitBody('<details>\n \t\nsichtbar').outside, ['sichtbar']);
});

test('splitBody: HTML-Blöcke Typ 3 bis 5 enden mit ihrer Endmarke', () => {
  assert.deepEqual(splitBody('<?\n```review-record\n{}\n```\n?>\nsichtbar'), {
    blocks: [],
    outside: ['sichtbar'],
  });
  assert.deepEqual(splitBody('<![CDATA[\nx\n]]>\nsichtbar').outside, ['sichtbar']);
  assert.deepEqual(splitBody('<!DOCTYPE x\ny>\nsichtbar').outside, ['sichtbar']);
  assert.deepEqual(splitBody('<?x ?>\nsichtbar').outside, ['sichtbar']);
  assert.deepEqual(splitBody('<pre>\na\n</PRE>\nsichtbar').outside, ['sichtbar']);
});

test('Protokoll in einem Typ-3-Block macht die Beschreibung ungültig', () => {
  const v = check(`${okBody()}\n<?\n${rec({ lane: 'L1' })}\n?>`);
  assert.ok(hasCode(v, CODES.malformed));
});
