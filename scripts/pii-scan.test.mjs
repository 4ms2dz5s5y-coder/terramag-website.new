import { test } from 'node:test';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  constants as zlibConstants,
  deflateRawSync,
  deflateSync,
  gzipSync,
  inflateSync,
} from 'node:zlib';
import {
  EXIT_INPUT,
  EXIT_OK,
  EXIT_VIOLATION,
  LARGE_ALLOWLIST_FILE,
  MAX_BLOB_BYTES,
  base64Texts,
  base64Payloads,
  expandBinary,
  scanBlob,
  MAX_DEPTH,
  MIN_BINARY_RUN,
  MAX_DECODED_BYTES,
  UNREADABLE_RULE,
  cliMain,
  decodedText,
  codePoints,
  utf16Structured,
  isBinary,
  loadLargeAllowlist,
  lossyText,
  LOSSY_HEAD,
  findHits,
  main,
  mainPrMeta,
  metadataAllowed,
  normalize,
  objectPaths,
  parseBatchCheck,
  parseLargeAllowlist,
  parseCatFileBatch,
  parseCommitMeta,
  redact,
  scanPrMeta,
  utf32,
  variants,
  base64Runs,
  MAX_PDF_STREAMS,
  MAX_PDF_WALK_BYTES,
  PDF_HEADER_WINDOW,
  isZlibHeader,
} from './pii-scan.mjs';

const SCRIPT = fileURLToPath(new URL('./pii-scan.mjs', import.meta.url));
// Alle Proben mit personenbezogen aussehendem Inhalt entstehen zur Laufzeit aus Teilen, damit dieser
// Quelltext selbst keinen Treffer auslöst. Erlaubt im Quelltext bleiben nur kontakt@terramag.eu und die Platzhalter-Domain .invalid.
const j = (...parts) => parts.join('');
const STREET = j('Haupt', 'straße'); // Straßenname ohne Hausnummer
const MAIL = j('max.muster', '@', 'gmail', '.com');

/** Temporäres Git-Repository mit einem Commit; files: Pfad → Inhalt (Text oder Buffer). */
function repo(files) {
  const dir = mkdtempSync(join(tmpdir(), 'pii-repo-'));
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
  for (const [name, data] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true });
    writeFileSync(join(dir, name), data);
  }
  git('add', '-A');
  git('commit', '-qm', 'probe');
  return { dir, git };
}

/** Führt den Scan aus und sammelt die Ausgabe. */
function scan(dir, revs) {
  const out = { log: [], error: [] };
  const code = main({ log: (m) => out.log.push(m), error: (m) => out.error.push(m) }, dir, revs);
  return { code, ...out };
}

const rm = (t, dir) => t.after(() => rmSync(dir, { recursive: true, force: true }));

test('Dateiendungen ohne Ausnahme: SVG, PDF, GIF, JPG, BIN, DOC und PNG mit Kopfzeile', (t) => {
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from(MAIL)]);
  const { dir } = repo({
    'a.svg': `<svg><text>${MAIL}</text></svg>`,
    'b.pdf': `%PDF-1.4 ${MAIL}`,
    'c.gif': Buffer.concat([Buffer.from('GIF89a'), Buffer.from(MAIL)]),
    'd.jpg': Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(MAIL)]),
    'e.bin': Buffer.concat([Buffer.from([0, 1, 2, 0xfe]), Buffer.from(MAIL)]),
    'f.doc': Buffer.from(MAIL),
    'g.png': png,
  });
  rm(t, dir);
  const r = scan(dir);
  assert.equal(r.code, EXIT_VIOLATION);
  for (const name of ['a.svg', 'b.pdf', 'c.gif', 'd.jpg', 'e.bin', 'f.doc', 'g.png']) {
    assert.ok(
      r.error.some((l) => new RegExp(`^PII_HIT: "${name}":\\d+ personal-email`).test(l)),
      name,
    );
  }
});

test('Kodierungen: UTF-16LE, UTF-16BE und Latin-1 werden gefunden', (t) => {
  const le = Buffer.from(`${MAIL}\n`, 'utf16le');
  const be = Buffer.from(le).swap16();
  const latin = Buffer.from(`x\n${STREET} 12\n`, 'latin1');
  const { dir } = repo({ 'le.txt': le, 'be.txt': be, 'latin.txt': latin });
  rm(t, dir);
  const r = scan(dir);
  assert.equal(r.code, EXIT_VIOLATION);
  assert.ok(r.error.some((l) => l.startsWith('PII_HIT: "le.txt":1 personal-email')));
  assert.ok(r.error.some((l) => l.startsWith('PII_HIT: "be.txt":1 personal-email')));
  assert.ok(r.error.some((l) => l.startsWith('PII_HIT: "latin.txt":2 street-address')));
});

test('HTML-Entitäten und unsichtbare Leerzeichen zwischen Straße und Hausnummer', () => {
  const seps = [
    '&#32;',
    '&#x20;',
    '&#8194;',
    '&#x2002;',
    '&#x2009;',
    '&#x202F;',
    '&#x2060;',
    '&#8288;',
    '&hairsp;',
    '&ZeroWidthSpace;',
    '&numsp;',
    '&nbsp',
    '\u3000',
    '\ufeff',
    '\u205f',
    '\u00ad',
    '\u2003',
    '\u00a0',
  ];
  for (const sep of seps) {
    const hits = findHits(`${STREET}${sep}12`);
    assert.equal(hits.length, 1, JSON.stringify(sep));
    assert.equal(hits[0].rule, 'street-address');
  }
});

test('Nr., Komma und Vollbreite-Ziffern gelten als Hausnummer', () => {
  for (const tail of [', Nr. 12', ' Nr 12', ',12', ' １２', ' 4a', '12']) {
    assert.equal(findHits(`${STREET}${tail}`).length, 1, JSON.stringify(tail));
  }
  assert.equal(findHits(`${STREET} ${'1'.repeat(5)}`).length, 0);
});

test('E-Mail mit HTML-Entität, benannter Entität, Prozentkodierung und [at] wird erkannt', () => {
  const forms = [
    j('max', '&#64;', 'mailer.de'),
    j('max', '&#x40;', 'mailer.de'),
    j('max', '&commat;', 'mailer.de'),
    j('max', '%40', 'mailer.de'),
    j('max', '[at]', 'mailer.de'),
    j('max', '(AT)', 'mailer.de'),
    j('max', ' at ', 'mailer.de'),
    j('max', '＠', 'mailer.de'),
  ];
  for (const f of forms) {
    const hits = findHits(f);
    assert.equal(hits.length, 1, f);
    assert.equal(hits[0].rule, 'personal-email');
  }
});

test('Retina-Umgehung mit Namensteil wird erkannt', () => {
  for (const name of [
    j('hero_x', '@', '2x.png'),
    j('icon-a-b', '@', '2x.png'),
    j('vorname.nachname', '@', '2x.png'),
  ]) {
    assert.equal(findHits(name).length, 1, name);
  }
});

test('Negativ: Logo-Dateien, Organisationsadresse, Platzhalter-Domain und Zeilenumbruch', () => {
  for (const ok of [
    j('logo', '@', '2x.png'),
    j('icon', '@', '4x.webp'),
    'kontakt@terramag.eu',
    j('"', 'kontakt@terramag.eu', '"'),
    j('`', 'kontakt', '@', 'terramag.eu', '`'),
    'x@example.invalid',
    j("'", 't@example.invalid', "'"),
    `${STREET}\n12`,
    'Schritt weg 2',
    'gering 2',
    'Sportplatz\n2.',
  ]) {
    assert.deepEqual(findHits(ok), [], ok);
  }
});

test('Gequotete Lokalkennung und Präfix mit Apostroph bleiben Treffer', () => {
  assert.equal(findHits(j('"max name"', '@', 'mailer.de')).length, 1);
  assert.equal(findHits(j("max'", 'kontakt@terramag.eu')).length, 1);
  assert.equal(findHits(j('xkontakt', '@', 'terramag.eu')).length, 1);
  assert.equal(findHits(j('kontakt', '@', 'terramag.eux')).length, 1);
});

test('Normalisierung: NFKC, Entitäten, Prozentkodierung und unsichtbare Zeichen', () => {
  assert.equal(normalize('Ａ'), 'A');
  assert.equal(normalize('&#x41;&#66;'), 'AB');
  assert.equal(normalize('&#1114112;&#x110000;'), '&#1114112;&#x110000;');
  assert.equal(normalize('a&nbspb&emsp13;c&emsp1x'), 'a b c 1x');
  assert.equal(normalize('&foo; &commat'), '&foo; @');
  assert.equal(normalize('a%40b%20c%2a'), 'a@b c%2a');
  assert.equal(normalize('x[at]y(at)z'), 'x@y@z');
  assert.equal(normalize('max at mail'), 'max@mail');
  assert.equal(normalize('  at x'), '  at x');
  assert.equal(normalize('a\tb\u200bc\u00add\u180ee'), 'a bcde');
});

test('variants: UTF-8, UTF-16LE, UTF-16BE (Bytes vertauscht) und Latin-1; ungerade Länge', () => {
  const even = Buffer.from('ab', 'utf16le');
  const [u8, le, be, latin] = variants(even);
  assert.equal(u8, 'a\0b\0');
  assert.equal(le, 'ab');
  assert.equal(be, '愀戀');
  assert.equal(latin, 'a\0b\0');
  const odd = variants(Buffer.from([0x61, 0, 0x62]));
  assert.equal(odd.length, 6);
  assert.equal(odd[1], 'a');
  assert.equal(odd[2], '愀');
  assert.equal(odd[4], '');
});

test('findHits: Zeilennummer ab 1 und Regel je Treffer', () => {
  const hits = findHits(`eins\nzwei\n${MAIL} und ${STREET} 3\n`);
  assert.deepEqual(
    hits.map((h) => [h.rule, h.line]),
    [
      ['personal-email', 3],
      ['street-address', 3],
    ],
  );
});

test('scanBlob: derselbe Treffer aus mehreren Lesarten zählt einmal', () => {
  assert.equal(scanBlob(Buffer.from(MAIL)).length, 1);
  assert.equal(scanBlob(Buffer.from('nichts hier')).length, 0);
});

test('redact: nur die ersten zwei Zeichen, dann …', () => {
  assert.equal(redact(MAIL), `ma…`);
  assert.equal(redact('a'), 'a…');
});

test('Redaktion in der Ausgabe: der volle Wert erscheint nicht', (t) => {
  const { dir } = repo({ 'x.txt': `${MAIL}\n` });
  rm(t, dir);
  const r = scan(dir);
  assert.equal(r.code, EXIT_VIOLATION);
  assert.ok(r.error[0].endsWith('personal-email ma…'));
  assert.ok(!r.error.join('\n').includes(MAIL));
});

test('übergroße Blobs (über 5 MB) sind ein Fehler; genau 5 MB wird gelesen', (t) => {
  const big = Buffer.alloc(MAX_BLOB_BYTES + 1, 0x61);
  const { dir } = repo({ 'gross.bin': big });
  rm(t, dir);
  const r = scan(dir);
  assert.equal(r.code, EXIT_VIOLATION);
  assert.ok(r.error.some((l) => l.startsWith('PII_SCAN_SKIPPED_LARGE: "gross.bin"')));

  const edge = Buffer.alloc(MAX_BLOB_BYTES, 0x2e);
  const ok = repo({ 'grenze.bin': edge });
  rm(t, ok.dir);
  const r2 = scan(ok.dir);
  assert.equal(r2.code, EXIT_OK);
  assert.match(r2.log[0], /0 Treffer in 1 Blobs/);
});

test('Standard HEAD: Zweig, der nicht in HEAD liegt, wird nicht gescannt; mit --all schon', (t) => {
  const { dir, git } = repo({ 'a.txt': 'harmlos\n' });
  rm(t, dir);
  git('checkout', '-q', '-b', 'alt');
  writeFileSync(join(dir, 'b.txt'), `${MAIL}\n`);
  git('add', '-A');
  git('commit', '-qm', 'zweig');
  git('checkout', '-q', 'main');
  const r0 = scan(dir);
  assert.equal(r0.code, EXIT_OK);
  assert.match(r0.log[0], /\(HEAD\)/);
  const r = scan(dir, ['--all']);
  assert.equal(r.code, EXIT_VIOLATION);
  assert.ok(r.error.some((l) => l.startsWith('PII_HIT: "b.txt":1 personal-email')));
});

test('Blob ohne Pfad (nur über einen Tag erreichbar) wird mit "(ohne Pfad)" gemeldet', (t) => {
  const { dir, git } = repo({ 'a.txt': 'harmlos\n' });
  rm(t, dir);
  const sha = execFileSync('git', ['hash-object', '-w', '--stdin'], {
    cwd: dir,
    input: `${MAIL}\n`,
    encoding: 'utf8',
  }).trim();
  git('tag', 'nur-blob', sha);
  const r = scan(dir, ['--all']);
  assert.equal(r.code, EXIT_VIOLATION);
  assert.ok(r.error.some((l) => l.includes('"(ohne Pfad)":1 personal-email')));
});

test('Dateiname mit Zeilenumbruch: der Blob wird trotzdem gefunden, der Pfad ist JSON-escaped', (t) => {
  const { dir } = repo({ 'a\nb.txt': `${MAIL}\n` });
  rm(t, dir);
  const r = scan(dir);
  assert.equal(r.code, EXIT_VIOLATION);
  // Git gibt nur den Teil vor dem Zeilenumbruch aus; der Blob selbst wird vollständig gelesen.
  assert.ok(r.error.some((l) => l.startsWith('PII_HIT: "a":1 personal-email')));
});

test('sauberes Repository: Exit 0 mit Zählung', (t) => {
  const { dir } = repo({ 'a.txt': 'nichts\n', 'logo.png': `${j('logo', '@', '2x.png')}\n` });
  rm(t, dir);
  const r = scan(dir);
  assert.equal(r.code, EXIT_OK);
  assert.match(r.log[0], /0 Treffer in 2 Blobs/);
});

test('kein Git-Repository: Exit 2 (fail closed)', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pii-kein-repo-'));
  rm(t, dir);
  const r = scan(dir);
  assert.equal(r.code, EXIT_INPUT);
  assert.match(r.error[0], /EINGABE_UNGUELTIG/);
});

test('parseBatchCheck: Typ, Objekt-ID und Größe; fehlendes Objekt wirft', () => {
  assert.deepEqual(parseBatchCheck('blob abc 12\ncommit def 3\n'), [
    { type: 'blob', sha: 'abc', size: 12 },
    { type: 'commit', sha: 'def', size: 3 },
  ]);
  assert.throws(() => parseBatchCheck('abc missing\n'), /FEHLENDES_OBJEKT/);
});

test('parseCatFileBatch: Inhalte in Reihenfolge; Kopf ohne Zeilenende und fehlendes Objekt werfen', () => {
  const buf = Buffer.concat([Buffer.from('aa blob 3\nxyz\n'), Buffer.from('bb blob 0\n\n')]);
  const parsed = parseCatFileBatch(buf);
  assert.deepEqual(
    parsed.map((p) => [p.sha, p.size, p.data.toString()]),
    [
      ['aa', 3, 'xyz'],
      ['bb', 0, ''],
    ],
  );
  assert.equal(parseCatFileBatch(Buffer.alloc(0)).length, 0);
  assert.throws(() => parseCatFileBatch(Buffer.from('aa blob 3')), /CAT_FILE_FORMAT/);
  assert.throws(() => parseCatFileBatch(Buffer.from('aa missing\n')), /FEHLENDES_OBJEKT/);
});

test('objectPaths: Pfade mit Leerzeichen, Objekte ohne Pfad, Zeilen ohne Objekt-ID zählen nicht', () => {
  const sha = 'a'.repeat(40);
  const other = 'b'.repeat(64);
  const map = objectPaths(`${sha} ein Pfad.txt\nzeile2\n${other}\n${sha} zweiter.txt\n${other} \n`);
  assert.deepEqual([...map.get(sha)], ['ein Pfad.txt', 'zweiter.txt']);
  assert.deepEqual([...map.get(other)], ['(ohne Pfad)']);
  assert.equal(map.size, 2);
});

test('CLI: Exit-Code über den Prozess', (t) => {
  const { dir } = repo({ 'a.txt': 'nichts\n' });
  rm(t, dir);
  const res = spawnSync(process.execPath, [SCRIPT], { cwd: dir, encoding: 'utf8' });
  assert.equal(res.status, EXIT_OK);
  assert.match(res.stdout, /0 Treffer/);
});

// ---- Regressionstests: ReDoS, Dekodierung, UTF-32, Base64, Commit-Metadaten ----

/** Laufzeit eines Scans in Millisekunden zusammen mit den Treffern. */
function timed(buf) {
  const t0 = performance.now();
  const hits = scanBlob(buf);
  return { ms: performance.now() - t0, hits };
}

/** UTF-32-Bytes eines Textes (je Codepunkt vier Bytes, Reihenfolge nach be). */
function u32buf(text, be) {
  const cps = [...text].map((c) => c.codePointAt(0));
  const buf = Buffer.alloc(cps.length * 4);
  cps.forEach((n, i) => (be ? buf.writeUInt32BE(n, i * 4) : buf.writeUInt32LE(n, i * 4)));
  return buf;
}

const b64 = (text) => Buffer.from(text).toString('base64');
const PROBE = j('zz.probe', '@', 'probe.test');
const STREET_HAUPT = j('Haupt', 'straße');
const GIT_ASSIST = j('noreply', '@', 'anthropic', '.com');
const GIT_WEB = j('noreply', '@', 'github', '.com');
const GIT_NOREPLY = j('12345+ab-1', '@', 'users.noreply.github', '.com');
// Ausgedachter Lokalteil im Relay-Format (keine echte Adresse); muss abgelehnt werden.
const GIT_RELAY = j('kd7x0q2m9z', '@', 'privaterelay.appleid', '.com');

test('ReDoS: "a@" x 512k (1 MB) wird in unter 2 s gescannt', () => {
  const { ms } = timed(Buffer.from('a@'.repeat(524288)));
  assert.ok(ms < 2000, `${ms.toFixed(0)} ms`);
});

test('ReDoS: "a at " x 1 MB wird in unter 2 s gescannt', () => {
  const { ms } = timed(Buffer.from('a at '.repeat(209716)));
  assert.ok(ms < 2000, `${ms.toFixed(0)} ms`);
});

test('ReDoS: "ab@cd-ef_" x 1 MB wird in unter 2 s gescannt', () => {
  const { ms } = timed(Buffer.from('ab@cd-ef_'.repeat(116508)));
  assert.ok(ms < 2000, `${ms.toFixed(0)} ms`);
});

test('ReDoS: Straßenname mit 1 MB Leerraum ohne Hausnummer wird in unter 2 s gescannt', () => {
  const { ms } = timed(Buffer.from(`${STREET_HAUPT}${' '.repeat(1048576)}x`));
  assert.ok(ms < 2000, `${ms.toFixed(0)} ms`);
});

test('ReDoS: 4 MB gemischter Angriffsblob, Laufzeit wird berichtet', (t) => {
  const blob = Buffer.from(
    `${'a@'.repeat(1048576)}${'a at '.repeat(419430)}${'ab@cd-ef_'.repeat(232)}`,
  );
  assert.ok(blob.length >= 4 * 1024 * 1024 - 1024 && blob.length <= MAX_BLOB_BYTES);
  const { ms, hits } = timed(blob);
  t.diagnostic(
    `4-MB-Angriffsblob (${blob.length} Bytes): ${ms.toFixed(0)} ms, ${hits.length} Treffer`,
  );
  assert.ok(ms < 5000, `${ms.toFixed(0)} ms`);
});

const XK = j('x', String.fromCharCode(64), 'kontakt@terramag.eu');
test(`E-Mail: "${XK}" ist ein einziger Treffer ab "x"`, () => {
  const hits = findHits(XK);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].rule, 'personal-email');
  assert.equal(hits[0].value, XK);
});

test('Normalisierung: JS-Escapes \\uXXXX, \\u{…} und \\xXX; ungültige Codepunkte bleiben', () => {
  assert.equal(normalize(String.raw`A\u{1F600}\x42`), 'A😀B');
  assert.equal(normalize(String.raw`\u{FFFFFF}`), String.raw`\u{FFFFFF}`);
  assert.equal(normalize(String.raw`😀`), '😀');
  assert.equal(normalize(String.raw`\u{1f600}`), '😀');
  const hits = findHits(j('max', String.raw`@`, 'mailer.de'));
  assert.equal(hits.length, 1);
  assert.equal(hits[0].rule, 'personal-email');
  assert.equal(findHits(j('Haupt', String.raw`\x73traße`, ' 12')).length, 1);
});

test('Entitäten: alle Leerraum- und Wortverbinder-Namen zählen als Leerzeichen in Straßenadressen', () => {
  const names = [
    'Tab',
    'ThinSpace',
    'NonBreakingSpace',
    'VeryThinSpace',
    'ThickSpace',
    'MediumSpace',
    'NegativeThinSpace',
    'NegativeMediumSpace',
    'NegativeThickSpace',
    'NegativeVeryThinSpace',
    'hairsp',
    'numsp',
    'puncsp',
    'emsp13',
    'emsp14',
    'ensp',
    'emsp',
    'thinsp',
    'nbsp',
    'ZeroWidthSpace',
    'zwj',
    'zwnj',
    'shy',
    'NoBreak',
  ];
  for (const n of names) {
    const hits = findHits(`${STREET_HAUPT}&${n};12`);
    assert.equal(hits.length, 1, n);
    assert.equal(hits[0].rule, 'street-address', n);
  }
  assert.equal(findHits(`${STREET_HAUPT}&ThinSpace;12`).length, 1);
  assert.equal(findHits(`${STREET_HAUPT}&NonBreakingSpace;12`).length, 1);
  assert.equal(findHits(`${STREET_HAUPT}&Tab;12`).length, 1);
});

test('Entitäten: NewLine ist ein Zeilenumbruch und kein Leerzeichen', () => {
  assert.equal(normalize('a&NewLine;b'), 'a\nb');
  assert.equal(findHits(`${STREET_HAUPT}&NewLine;12`).length, 0);
});

test('Entitäten: "commat" und "NoBreak" werden ohne abschließendes Semikolon gelesen', () => {
  assert.equal(normalize(j('max', '&commat;', 'mailer.de')), j('max', '@', 'mailer.de'));
  assert.equal(normalize('a&NoBreakb'), 'ab');
});

test('Base64: E-Mail-Probe, zur Laufzeit gebaut, in Base64 einer Textzeile wird gefunden', () => {
  assert.equal(findHits(PROBE).length, 1);
  const line = `${b64(`Kontakt: ${PROBE}\n`)}\n`;
  assert.ok(scanBlob(Buffer.from(line)).some((h) => h.rule === 'personal-email'));
});

test('Base64: URL-Alphabet wird ebenfalls dekodiert', () => {
  const payload = Buffer.from(`${MAIL} ${MAIL}ÿþý`).toString('base64url');
  assert.ok(scanBlob(Buffer.from(`x ${payload}`)).some((h) => h.rule === 'personal-email'));
});

test('Base64: SVG mit data:text/plain;base64 wird gefunden', () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg"><image href="data:text/plain;base64,${b64(MAIL)}"/></svg>`;
  assert.ok(scanBlob(Buffer.from(svg)).some((h) => h.rule === 'personal-email'));
});

test('Base64: dekodierter Text muss gültig und überwiegend druckbar sein', () => {
  assert.equal(decodedText(Buffer.from(MAIL)), MAIL);
  assert.equal(decodedText(Buffer.alloc(0)), null);
  assert.equal(decodedText(Buffer.from([0xff, 0x41, 0x42])), null); // ungültiges UTF-8, ungerade Länge
  assert.equal(decodedText(Buffer.from([0x00, 0xd8])), null); // ungültiges UTF-8, UTF-16 mit einzelnem Ersatzzeichen
  assert.equal(decodedText(Buffer.from([1, 2, 3, 4])), null); // nur Steuerzeichen
  assert.equal(decodedText(Buffer.from([1, 0x41, 0x42, 0x43])), null); // 25 % druckbar
  const utf16 = 'Grüße über alles, bitte';
  assert.equal(decodedText(Buffer.from(utf16, 'utf16le')), utf16);
});

test('Base64: Budget von 1 MB je Blob wird eingehalten', () => {
  const budget = { used: 0 };
  // 1,6 MB Base64 ergeben 1,2 MB Bytes und überschreiten das Budget schon beim ersten Dekodieren.
  assert.deepEqual(base64Texts('QUFB'.repeat(400000), budget), []);
  assert.equal(budget.used, 0);
  // Ausrichtungen 1 bis 3 liefern zusätzlich Müll; der richtige Text ist aber dabei.
  assert.ok(base64Texts(` ${b64(MAIL)} `, { used: 0 }).includes(MAIL));
});

test('UTF-32: Little- und Big-Endian-Lesarten finden E-Mail und Straße', () => {
  const text = `${MAIL}\n${STREET_HAUPT} 12\n`;
  for (const be of [false, true]) {
    const hits = scanBlob(u32buf(text, be));
    assert.ok(
      hits.some((h) => h.rule === 'personal-email'),
      `be=${be}`,
    );
    assert.ok(
      hits.some((h) => h.rule === 'street-address'),
      `be=${be}`,
    );
  }
});

test('UTF-32: ungültige Codepunkte und ein Rest unter vier Bytes', () => {
  assert.equal(utf32(Buffer.from([0x00, 0xd8, 0x00, 0x00]), false), '�');
  assert.equal(utf32(Buffer.from([0x00, 0x00, 0xd8, 0x00]), true), '�');
  assert.equal(utf32(Buffer.from([0x00, 0x00, 0x11, 0x00]), false), '�');
  assert.equal(utf32(Buffer.from([0x41, 0, 0, 0, 0x42]), false), 'A');
  assert.equal(utf32(Buffer.from([0, 0, 0, 0x41]), true), 'A');
  assert.equal(utf32(Buffer.alloc(0), false), '');
});

test('Commit-Metadaten: Datensätze mit NUL-Trennzeichen werden gelesen', () => {
  const NUL = String.fromCharCode(0);
  const AT = String.fromCharCode(64);
  const text =
    `${NUL}aaa${NUL}[Name 1]${NUL}a${AT}example.invalid${NUL}[Name 2]${NUL}b${AT}example.invalid${NUL}Nachricht eins\n` +
    `${NUL}bbb${NUL}[Name 3]${NUL}c${AT}example.invalid${NUL}[Name 4]${NUL}d${AT}example.invalid${NUL}Nachricht zwei\n`;
  const commits = parseCommitMeta(text);
  assert.equal(commits.length, 2);
  assert.equal(commits[1].sha, 'bbb');
  assert.equal(commits[1].committerEmail, 'd@example.invalid');
  assert.equal(commits[0].message, 'Nachricht eins\n');
  assert.deepEqual(parseCommitMeta(''), []);
});

test('metadataAllowed: Git-Dienste, Organisation und Platzhalter; alles andere nicht', () => {
  for (const ok of [
    GIT_ASSIST,
    GIT_WEB,
    GIT_NOREPLY,
    j('NoReply', '@', 'GitHub', '.com'),
    'kontakt@terramag.eu',
    'x@example.invalid',
  ]) {
    assert.equal(metadataAllowed(ok), true, ok);
  }
  for (const bad of [
    MAIL,
    j('x', '@', 'users.noreply.github', '.com', '.evil', '.de'),
    j('@', 'users.noreply.github', '.com'),
    // Name als Lokalteil in den Dienst-Domains (falsches Format)
    j('max.muster', '@', 'users.noreply.github', '.com'),
    j('ab-1', '@', 'users.noreply.github', '.com'),
    // Relay-Adressen sind nicht mehr erlaubt (OD-31)
    GIT_RELAY,
    j('max.muster', '@', 'privaterelay.appleid', '.com'),
    j('kd7', '@', 'privaterelay.appleid', '.com'),
  ]) {
    assert.equal(metadataAllowed(bad), false, bad);
  }
});

/** Repository mit einem Commit und frei wählbaren Autor-, Committer- und Nachrichtenangaben. */
function commitRepo({
  author = 't@example.invalid',
  committer = 't@example.invalid',
  name = 'T',
  message = 'probe',
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pii-meta-'));
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: name,
        GIT_AUTHOR_EMAIL: author,
        GIT_COMMITTER_NAME: name,
        GIT_COMMITTER_EMAIL: committer,
      },
    });
  git('init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'a.txt'), 'nichts\n');
  git('add', '-A');
  git('commit', '-qm', message);
  return { dir, git };
}

test('Metadaten: persönliche Autor-E-Mail wird gemeldet, nur mit Ort und Redaktion', (t) => {
  const { dir } = commitRepo({ author: MAIL });
  rm(t, dir);
  const r = scan(dir);
  assert.equal(r.code, EXIT_VIOLATION);
  assert.ok(
    r.error.some((l) =>
      /^PII_HIT: "\(Commit [0-9a-f]{7}\) Autor-E-Mail":1 personal-email ma…$/.test(l),
    ),
  );
  assert.ok(!r.error.join('\n').includes(MAIL));
});

test('Metadaten: persönliche Committer-E-Mail, Namen mit Straße und Nachrichten werden gemeldet', (t) => {
  const { dir } = commitRepo({
    committer: MAIL,
    name: `${STREET_HAUPT} 12`,
    message: `Hinweis ${MAIL}\nSitz ${STREET_HAUPT} 4\n`,
  });
  rm(t, dir);
  const r = scan(dir);
  assert.equal(r.code, EXIT_VIOLATION);
  const text = r.error.join('\n');
  assert.match(text, /Committer-E-Mail":1 personal-email/);
  assert.match(text, /Autor-Name":1 street-address/);
  assert.match(text, /Committer-Name":1 street-address/);
  assert.match(text, /Nachricht":1 personal-email/);
  assert.match(text, /Nachricht":2 street-address/);
});

test('Metadaten: Git-Dienst-Adressen in Trailern zählen nicht; Git-Dienst-Autor ist erlaubt', (t) => {
  const { dir } = commitRepo({
    author: GIT_WEB,
    committer: GIT_NOREPLY,
    message: `Fix\n\nCo-Authored-By: Claude <${GIT_ASSIST}>\n`,
  });
  rm(t, dir);
  const r = scan(dir, ['--all']);
  assert.equal(r.code, EXIT_OK);
  assert.match(r.log[0], /0 Treffer in 1 Blobs und 1 Commit-Metadaten/);
});

test('Metadaten: leere Committer-E-Mail ist kein Treffer', (t) => {
  const { dir } = commitRepo({ committer: '' });
  rm(t, dir);
  assert.equal(scan(dir).code, EXIT_OK);
});

// ---- Nachtrag: Base64-Ausrichtung, benannte Entitäten, Formatzeichen, Groß-/Kleinschreibung, PR-Metadaten ----

test('Base64: Präfix beliebiger Länge direkt vor dem Lauf wird ausgeglichen', () => {
  const payload = b64(`Lieber Support, bitte meldet euch unter ${PROBE} zurück.\n`);
  const abc = 'abcdefghijklmnopqrstuvwxyz';
  for (let p = 1; p <= 21; p++) {
    const prefix = abc.slice(0, p);
    assert.ok(
      scanBlob(Buffer.from(`${prefix}${payload}`)).some((h) => h.rule === 'personal-email'),
      prefix,
    );
  }
  // Ein Präfix ohne Base64-Zeichen (Leerzeichen) trennt den Lauf; der Treffer kommt trotzdem vom Lauf selbst.
  assert.ok(scanBlob(Buffer.from(`Text ${payload}`)).some((h) => h.rule === 'personal-email'));
});

test('Entitäten: die neuen benannten Namen werden zu ihrem Zeichen', () => {
  assert.equal(
    normalize(
      '&lt;&gt;&amp;&quot;&apos;&colon;&sol;&bsol;&num;&percnt;&plus;&equals;&hyphen;&dash;&period;&lowbar;',
    ),
    `<>&"':/\\#%+=--._`,
  );
  assert.equal(findHits(j('max&period;muster', '&commat;', 'gmail&period;com')).length, 1);
  assert.equal(findHits(j('max&hyphen;muster&lowbar;a', '&commat;', 'gmail&period;com')).length, 1);
});

test('Formatzeichen: Cf entfallen ersatzlos; Zs und Tabulator bleiben ein Leerzeichen', () => {
  assert.equal(normalize('a\u00ad\u200db\u200ec'), 'abc');
  assert.equal(normalize('a\u200bb\u2060c\ufeffd'), 'abcd');
  assert.equal(normalize('a\u3000b\tc'), 'a b c');
});

test('Formatzeichen: ein Cf zwischen Straße und Hausnummer bleibt ein Treffer (E-Mail und Straße)', () => {
  for (const cf of ['‍', '‌', '⁠', '​', '­']) {
    assert.equal(findHits(`${STREET_HAUPT}${cf}12`).length, 1, JSON.stringify(cf));
    assert.equal(findHits(j('max.muster', cf, '@', 'gmail', '.com')).length, 1, JSON.stringify(cf));
  }
  // Bewusste Kehrseite: ein Formatzeichen mitten im Wort verbindet es ("Schritt" + "weg" wird "Schrittweg").
  assert.equal(findHits(j('Schritt', '\u200b', 'weg 2')).length, 1);
  assert.equal(findHits(j('Schritt weg', ' 2')).length, 0);
});

test('Formatzeichen: E-Mail mit ZWSP vor dem At-Zeichen bleibt ein Treffer (nicht zerteilt)', () => {
  // Als Leerzeichen gelesen gäbe es keinen Lokalteil mehr; mit Entfernen ist die Adresse vollständig.
  const hits = findHits(j('max', '\u200b', '@', 'gmail', '.com'));
  assert.equal(hits.length, 1);
  assert.equal(hits[0].rule, 'personal-email');
  assert.equal(hits[0].value, j('max', '@', 'gmail', '.com'));
});

test('Organisationsadresse: Groß- und Kleinschreibung zählt nicht; fremde Schreibweise bleibt Treffer', () => {
  assert.equal(findHits(j('KONTAKT', '@', 'TerraMag.EU')).length, 0);
  assert.equal(findHits(j('"Kontakt', '@', 'TERRAMAG.eu"')).length, 0);
  assert.equal(metadataAllowed(j('Kontakt', '@', 'TerraMag.eu')), true);
  assert.equal(findHits(j('KONTAKT', '@', 'terramag', '.de')).length, 1);
});

test('PR-Metadaten: Titel, Beschreibung und Branch-Namen mit denselben Regeln; Git-Dienst erlaubt', () => {
  const findings = scanPrMeta({
    PR_TITLE: `Hinweis ${MAIL}`,
    PR_BODY: `Sitz ${STREET_HAUPT} 4\nCo-Authored-By: <${GIT_ASSIST}>`,
    PR_HEAD_REF: 'claude/p-ci-03c',
    PR_BASE_REF: 'main',
  });
  assert.equal(findings.length, 2);
  assert.deepEqual(
    findings.map((f) => [f.path, f.rule]),
    [
      ['PR_TITLE', 'personal-email'],
      ['PR_BODY', 'street-address'],
    ],
  );
});

test('PR-Metadaten: fehlende Variablen zählen als leer; Branch-Name mit Adresse ist ein Treffer', () => {
  assert.deepEqual(scanPrMeta({}), []);
  const findings = scanPrMeta({ PR_HEAD_REF: `feature/${MAIL}` });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].path, 'PR_HEAD_REF');
});

test('PR-Metadaten: CLI-Modus gibt redigierte Treffer aus und Exit 1; sauber gibt Exit 0', () => {
  const plain = { log: [], error: [] };
  const logger = { log: (m) => plain.log.push(m), error: (m) => plain.error.push(m) };
  assert.equal(mainPrMeta(logger, { PR_TITLE: `Hinweis ${MAIL}` }), EXIT_VIOLATION);
  assert.deepEqual(plain.error, [`PII_HIT: "PR_TITLE":1 personal-email ma…`]);
  assert.ok(!plain.error.join('\n').includes(MAIL));

  const clean = { log: [], error: [] };
  const cleanLogger = { log: (m) => clean.log.push(m), error: (m) => clean.error.push(m) };
  assert.equal(
    mainPrMeta(cleanLogger, {
      PR_TITLE: 'Titel',
      PR_BODY: 'Text',
      PR_HEAD_REF: 'claude/p-ci-03c',
      PR_BASE_REF: 'main',
    }),
    EXIT_OK,
  );
  assert.match(clean.log[0], /0 Treffer in PR_TITLE, PR_BODY, PR_HEAD_REF, PR_BASE_REF/);
});

test('cliMain: "--pr-meta" wählt die PR-Prüfung, sonst der Historien-Scan', (t) => {
  const { dir } = repo({ 'a.txt': 'nichts\n' });
  rm(t, dir);
  const out = { log: [], error: [] };
  const log = { log: (m) => out.log.push(m), error: (m) => out.error.push(m) };
  assert.equal(cliMain(['--pr-meta'], { PR_BODY: MAIL }, log), EXIT_VIOLATION);
  assert.equal(cliMain([], {}, log, dir), EXIT_OK);
  assert.match(out.log.at(-1), /0 Treffer in 1 Blobs/);
  assert.equal(cliMain(['--pr-metadaten'], {}, log, dir), EXIT_INPUT);
  assert.equal(cliMain(['--pr-meta', '--pr-meta'], {}, log, dir), EXIT_INPUT);
  assert.match(out.error.at(-1), /^EINGABE_UNGUELTIG: unbekannte Argumente/);
});

test('Base64: zufällige Prüfsummen (wie im Lockfile) ergeben keine Treffer', () => {
  // Deterministische Pseudozufallsbytes aus einer Hash-Kette, keine echten Daten.
  let seed = Buffer.from('terramag-pruefsummen');
  const lines = [];
  for (let i = 0; i < 2000; i++) {
    seed = createHash('sha512').update(seed).digest();
    lines.push(`"integrity": "sha512-${seed.toString('base64')}"`);
  }
  assert.deepEqual(scanBlob(Buffer.from(lines.join('\n'))), []);
});

test('lossyText: Müll nur am Rand wird abgeschnitten, Müll in der Mitte verwirft', () => {
  const junk = Buffer.from([0xff, 0x01, 0xfe]);
  const text = Buffer.from('Ein lesbarer Satz.');
  assert.equal(lossyText(Buffer.concat([junk, text])), 'Ein lesbarer Satz.');
  assert.equal(lossyText(Buffer.concat([text, junk])), 'Ein lesbarer Satz.');
  // Müll jenseits des Randbereichs (nach 32 Zeichen) verwirft den ganzen Text.
  assert.equal(lossyText(Buffer.concat([text, text, junk, text])), null);
  assert.equal(lossyText(Buffer.from('kurz')), null);
  assert.equal(lossyText(Buffer.alloc(0)), null);
  assert.equal(lossyText(Buffer.concat([Buffer.alloc(LOSSY_HEAD + 1, 0xff), text])), null);
});

test('Base64: Nutzlast hinter viel Base64-Füllmaterial und mit Rest am Ende wird gefunden', () => {
  const filler = Array.from({ length: 2000 }, (_, i) =>
    Buffer.from(`fuellung-${i}-`.repeat(8)).toString('base64'),
  ).join('\n');
  const payload = b64(`Kontakt: ${PROBE} und mehr Text hier.`);
  assert.ok(
    scanBlob(Buffer.from(`${filler}\n${payload}\n`)).some((h) => h.rule === 'personal-email'),
  );
  for (const tail of ['x', 'xy', 'xyz']) {
    assert.ok(
      scanBlob(Buffer.from(`${payload.replace(/=+$/, '')}${tail}`)).some(
        (h) => h.rule === 'personal-email',
      ),
      tail,
    );
  }
});

test('CLI: "--pr-meta" über den Prozess; Umgebungsvariable mit Adresse ergibt Exit 1', () => {
  const env = { ...process.env, PR_TITLE: 'Titel', PR_BODY: `Kontakt ${MAIL}` };
  const res = spawnSync(process.execPath, [SCRIPT, '--pr-meta'], { encoding: 'utf8', env });
  assert.equal(res.status, EXIT_VIOLATION);
  assert.match(res.stderr, /^PII_HIT: "PR_BODY":1 personal-email ma…$/m);
  const clean = spawnSync(process.execPath, [SCRIPT, '--pr-meta'], {
    encoding: 'utf8',
    env: { ...process.env, PR_TITLE: 'Titel', PR_BODY: '', PR_HEAD_REF: '', PR_BASE_REF: '' },
  });
  assert.equal(clean.status, EXIT_OK);
});

test('Straße: Base64-artige Folgen ohne Trenner und gemischte Endungen sind keine Treffer', () => {
  for (const t of [
    j('+dSS', 'tr9H/'),
    j('/xab', 'Str12+'),
    j('Haupt', 'sTr 9'),
    j('Haupt', 'stR. 9'),
  ]) {
    assert.equal(findHits(t).length, 0, t);
  }
  for (const t of [
    j('HAUPT', 'STRASSE 12'),
    j('Haupt', 'str. 9'),
    j('Haupt', 'str.9'),
    j('Haupt', 'strasse12'),
  ]) {
    assert.equal(findHits(t).length, 1, t);
  }
});

test('Binär-Blobs: zufällige Bytes ergeben keine Treffer, echte Adressen im Binärteil schon', () => {
  let seed = Buffer.from('terramag-binaer');
  const parts = [];
  for (let i = 0; i < 4096; i++) {
    seed = createHash('sha512').update(seed).digest();
    parts.push(seed);
  }
  const noise = Buffer.concat(parts); // 256 KB Pseudozufall, wie komprimierte Bilddaten
  assert.equal(isBinary(noise), true);
  assert.deepEqual(scanBlob(noise), []);
  const withMail = Buffer.concat([
    noise.subarray(0, 1000),
    Buffer.from(` ${MAIL} `),
    noise.subarray(1000, 2000),
  ]);
  assert.ok(scanBlob(withMail).some((h) => h.rule === 'personal-email'));
  const withStreet = Buffer.concat([
    noise.subarray(0, 1000),
    Buffer.from(`\n${STREET} 12\n`),
    noise.subarray(0, 50),
  ]);
  assert.ok(scanBlob(withStreet).some((h) => h.rule === 'street-address'));
  assert.equal(isBinary(Buffer.from('nur Text\n')), false);
  // Latin-1-Text mit Umlauten bleibt Text (weite Regeln): kurze Straßennamen und seltene Endungen werden gefunden.
  const latin = Buffer.from(
    `Grüße aus Köln.\nAnschrift: Am ${j('W', 'eg')} 7.\n${j('x.y', '@', 'hallo', '.berlin')}\n`,
    'latin1',
  );
  assert.equal(isBinary(latin), false);
  const rules = scanBlob(latin).map((h) => h.rule);
  assert.ok(rules.includes('street-address') && rules.includes('personal-email'));
  // In Binär-Blobs: beliebige Endung aus Buchstaben und ein einzelnes Zeichen vor dem At-Zeichen.
  const bin = Buffer.concat([
    noise.subarray(0, 500),
    Buffer.from(` ${j('a', '@', 'hallo', '.berlin')} `),
  ]);
  assert.ok(scanBlob(bin).some((h) => h.rule === 'personal-email'));
  assert.equal(isBinary(Buffer.from([0x41, 0x00, 0x42])), true);
  // UTF-16-Text (LE und BE) ist kein Binär-Blob, obwohl er NUL-Bytes enthält.
  const u16 = Buffer.from(`Kontakt ${j('x.y', '@', 'hallo', '.example')}\n`, 'utf16le');
  assert.equal(isBinary(u16), false);
  assert.equal(isBinary(Buffer.from(u16).swap16()), false);
  assert.ok(scanBlob(u16).some((h) => h.rule === 'personal-email'));
});

test('Nicht-lateinischer UTF-16-Text und Text mit vielen Emoji bleiben Text (weite Regeln)', () => {
  const street = j('Ri', 'ng 4');
  const zh = `${'中文测试文本，这是一个句子。'.repeat(40)}\n${street}\n`;
  const ru = `${'Это тестовый текст на русском языке. '.repeat(30)}\n${street}\n`;
  for (const text of [zh, ru]) {
    const le = Buffer.from(text, 'utf16le');
    for (const buf of [le, Buffer.from(le).swap16()]) {
      assert.equal(isBinary(buf), false);
      assert.ok(scanBlob(buf).some((h) => h.rule === 'street-address'));
    }
  }
  const emoji = `${'Grüße 😀 aus 🎉 Köln '.repeat(60)}\n${street}\n`;
  const utf8 = Buffer.from(emoji);
  assert.equal(isBinary(utf8), false);
  assert.ok(scanBlob(utf8).some((h) => h.rule === 'street-address'));
});

test('codePoints und utf16Structured', () => {
  assert.equal(codePoints('a😀b'), 3);
  assert.equal(codePoints(''), 0);
  assert.equal(utf16Structured(Buffer.from('abc', 'utf16le')), true);
  assert.equal(utf16Structured(Buffer.from('abcdef')), false); // keine NUL-Bytes
  assert.equal(utf16Structured(Buffer.from([0, 0, 0, 0])), false); // NUL gleich verteilt
  assert.equal(utf16Structured(Buffer.from([0, 0x41])), false); // nur ein NUL-Byte
});

test('Kombinations- und Formatzeichen zählen als Text (Emoji-Folgen, NFD)', () => {
  const street = j('Ri', 'ng 4');
  const zwj = '👩‍👩‍👧️';
  const emoji = Buffer.from(`${`Familie ${zwj} grüßt ${zwj} `.repeat(80)}\n${street}\n`);
  const nfd = `${'Tiếng Việt có dấu rất nhiều. '.repeat(60)}\n${street}\n`.normalize('NFD');
  for (const buf of [emoji, Buffer.from(nfd), Buffer.from(nfd, 'utf16le')]) {
    assert.equal(isBinary(buf), false);
    assert.ok(scanBlob(buf).some((h) => h.rule === 'street-address'));
  }
});

// ---------- Liste großer Blobs (pii-large-blobs.json) ----------

/** Blob-SHA eines Inhalts (wie git hash-object, ohne Schreiben in ein Repository). */
const blobSha = (data) =>
  execFileSync('git', ['hash-object', '--stdin'], {
    cwd: tmpdir(),
    input: data,
    encoding: 'utf8',
  }).trim();

const largeList = (blobs) => JSON.stringify({ version: 1, blobs });
const GROSS = Buffer.alloc(MAX_BLOB_BYTES + 1, 0x61); // zur Laufzeit erzeugt, nie als Fixture committet
const GROSS_ENTRY = { sha: blobSha(GROSS), reason: 'Testdatei, vom Product Owner geprüft' };

test('parseLargeAllowlist: gültige Liste liefert die SHAs als Menge', () => {
  const set = parseLargeAllowlist(largeList([GROSS_ENTRY]));
  assert.deepEqual([...set], [GROSS_ENTRY.sha]);
  assert.equal(parseLargeAllowlist(largeList([])).size, 0);
});

const rejects = (name, text) =>
  test(`parseLargeAllowlist lehnt ab: ${name}`, () => {
    assert.throws(() => parseLargeAllowlist(text), /pii-large-blobs\.json/);
  });

rejects('Zeichenkette auf oberster Ebene', '"text"');
rejects('Zahl auf oberster Ebene', '5');
rejects('null', 'null');
rejects('Array statt Objekt', '[]');
rejects('zusätzlicher Schlüssel auf oberster Ebene', '{"version":1,"blobs":[],"extra":1}');
rejects('version 2', '{"version":2,"blobs":[]}');
rejects('blobs ist kein Array', '{"version":1,"blobs":{}}');
rejects('Eintrag ist eine Zeichenkette', '{"version":1,"blobs":["x"]}');
rejects('Eintrag ist null', '{"version":1,"blobs":[null]}');
rejects('Eintrag ist ein Array', '{"version":1,"blobs":[[]]}');
rejects('Eintrag mit zusätzlichem Schlüssel', largeList([{ ...GROSS_ENTRY, extra: 1 }]));
rejects('Eintrag ohne sha', largeList([{ reason: 'Testdatei, geprüft' }]));
rejects('sha kein String', largeList([{ sha: 1, reason: 'Testdatei, geprüft' }]));
rejects('sha in Großbuchstaben', largeList([{ ...GROSS_ENTRY, sha: 'A'.repeat(40) }]));
rejects('sha zu kurz', largeList([{ ...GROSS_ENTRY, sha: 'a'.repeat(39) }]));
rejects('Begründung zu kurz', largeList([{ ...GROSS_ENTRY, reason: 'ab' }]));
rejects('Begründung nur Leerraum', largeList([{ ...GROSS_ENTRY, reason: '  a  ' }]));
rejects('Begründung kein String', largeList([{ ...GROSS_ENTRY, reason: 42 }]));

test('parseLargeAllowlist: ungültiges JSON wirft den JSON-Fehler', () => {
  assert.throws(() => parseLargeAllowlist('{'), SyntaxError);
});

test('loadLargeAllowlist: committete Liste wird aus HEAD gelesen', (t) => {
  const { dir } = repo({
    'gross.bin': 'klein\n',
    [LARGE_ALLOWLIST_FILE]: largeList([GROSS_ENTRY]),
  });
  rm(t, dir);
  assert.deepEqual([...loadLargeAllowlist(dir)], [GROSS_ENTRY.sha]);
});

test('loadLargeAllowlist: fehlende Liste in HEAD ergibt eine leere Menge', (t) => {
  const { dir } = repo({ 'a.txt': 'klein\n' });
  rm(t, dir);
  assert.equal(loadLargeAllowlist(dir).size, 0);
});

test('großer Blob ohne Liste: Exit 1 mit PII_SCAN_SKIPPED_LARGE', (t) => {
  const { dir } = repo({ 'gross.bin': GROSS });
  rm(t, dir);
  const r = scan(dir);
  assert.equal(r.code, EXIT_VIOLATION);
  assert.ok(r.error.some((l) => l.startsWith('PII_SCAN_SKIPPED_LARGE: "gross.bin"')));
  assert.ok(!r.log.some((l) => l.startsWith('PII_SCAN_LARGE_ALLOWED')));
});

test('großer Blob mit SHA in committeter Liste: Exit 0 mit PII_SCAN_LARGE_ALLOWED', (t) => {
  const { dir } = repo({ 'gross.bin': GROSS, [LARGE_ALLOWLIST_FILE]: largeList([GROSS_ENTRY]) });
  rm(t, dir);
  const r = scan(dir);
  assert.equal(r.code, EXIT_OK);
  assert.deepEqual(r.error, []);
  const line = r.log.find((l) => l.startsWith('PII_SCAN_LARGE_ALLOWED'));
  assert.ok(line, 'Hinweis fehlt');
  assert.ok(line.startsWith('PII_SCAN_LARGE_ALLOWED: "gross.bin"'));
  assert.ok(line.includes(GROSS_ENTRY.sha));
  assert.ok(line.includes(LARGE_ALLOWLIST_FILE));
});

test('großer Blob, dessen SHA nicht in der Liste steht: bleibt ein Fehler', (t) => {
  const other = blobSha(Buffer.from('anderer Inhalt'));
  const { dir } = repo({
    'gross.bin': GROSS,
    [LARGE_ALLOWLIST_FILE]: largeList([{ sha: other, reason: 'Testdatei, geprüft' }]),
  });
  rm(t, dir);
  const r = scan(dir);
  assert.equal(r.code, EXIT_VIOLATION);
  assert.ok(r.error.some((l) => l.startsWith('PII_SCAN_SKIPPED_LARGE: "gross.bin"')));
});

test('Liste nur in der Arbeitskopie, nicht committet: wird ignoriert', (t) => {
  const { dir } = repo({ 'gross.bin': GROSS });
  rm(t, dir);
  writeFileSync(join(dir, LARGE_ALLOWLIST_FILE), largeList([GROSS_ENTRY]));
  const r = scan(dir);
  assert.equal(r.code, EXIT_VIOLATION);
  assert.ok(r.error.some((l) => l.startsWith('PII_SCAN_SKIPPED_LARGE: "gross.bin"')));
});

test('ungültige Liste in HEAD: Exit 2 (Eingabefehler)', (t) => {
  const { dir } = repo({ 'gross.bin': GROSS, [LARGE_ALLOWLIST_FILE]: '{"version":2,"blobs":[]}' });
  rm(t, dir);
  const r = scan(dir);
  assert.equal(r.code, EXIT_INPUT);
  assert.ok(r.error[0].startsWith('EINGABE_UNGUELTIG: pii-large-blobs.json'));
});

test('PII_ALLOWLIST_REF: Eintrag nur im PR-Stand, nicht in der Basis, gibt den Blob nicht frei', (t) => {
  const { dir, git } = repo({ 'a.txt': 'klein\n' });
  rm(t, dir);
  git('branch', 'basis');
  writeFileSync(join(dir, 'gross.bin'), GROSS);
  writeFileSync(join(dir, LARGE_ALLOWLIST_FILE), largeList([GROSS_ENTRY]));
  git('add', '-A');
  git('commit', '-qm', 'pr');
  const out = { log: [], error: [] };
  const log = { log: (m) => out.log.push(m), error: (m) => out.error.push(m) };
  assert.equal(main(log, dir, ['HEAD'], { PII_ALLOWLIST_REF: 'basis' }), EXIT_VIOLATION);
  assert.ok(out.error.some((l) => l.startsWith('PII_SCAN_SKIPPED_LARGE: "gross.bin"')));
  // Ohne Variable gilt HEAD (Push auf main nach dem Merge): dort ist der Eintrag geprüft und gemergt.
  assert.equal(main({ log() {}, error() {} }, dir, ['HEAD'], {}), EXIT_OK);
});

test('PII_ALLOWLIST_REF: Eintrag in der Basis gibt den Blob im PR frei', (t) => {
  const { dir, git } = repo({ [LARGE_ALLOWLIST_FILE]: largeList([GROSS_ENTRY]) });
  rm(t, dir);
  git('branch', 'basis');
  writeFileSync(join(dir, 'gross.bin'), GROSS);
  git('add', '-A');
  git('commit', '-qm', 'pr');
  assert.equal(
    main({ log() {}, error() {} }, dir, ['HEAD'], { PII_ALLOWLIST_REF: 'basis' }),
    EXIT_OK,
  );
});

test('PII_ALLOWLIST_REF: ungültiger oder als Option lesbarer Wert ist ein Eingabefehler', (t) => {
  const { dir } = repo({ 'a.txt': 'klein\n' });
  rm(t, dir);
  for (const ref of ['--output=x', '-x', 'a b', 'a:b']) {
    assert.throws(() => loadLargeAllowlist(dir, ref), /PII_ALLOWLIST_REF ungültig/);
    assert.equal(
      main({ log() {}, error() {} }, dir, ['HEAD'], { PII_ALLOWLIST_REF: ref }),
      EXIT_INPUT,
    );
  }
});

test('pii-large-blobs.json mit doppeltem Schlüssel ist ungültig', () => {
  assert.throws(
    () => parseLargeAllowlist('{"version":1,"blobs":[],"blobs":[]}'),
    /doppelter Schlüssel/,
  );
});

test('freigegebener großer Blob steht in der Job-Zusammenfassung (nur SHA und Größe)', (t) => {
  const { dir } = repo({ 'gross.bin': GROSS, [LARGE_ALLOWLIST_FILE]: largeList([GROSS_ENTRY]) });
  rm(t, dir);
  const summary = join(dir, '..', `summary-${process.pid}-${Date.now()}.md`);
  t.after(() => rmSync(summary, { force: true }));
  assert.equal(
    main({ log() {}, error() {} }, dir, ['HEAD'], { GITHUB_STEP_SUMMARY: summary }),
    EXIT_OK,
  );
  const text = readFileSync(summary, 'utf8');
  assert.ok(text.includes(GROSS_ENTRY.sha));
  assert.ok(!text.includes('gross.bin'));
});

// ---------- Binärdaten in Base64, entpackte Formate, Budget (L2-13, L2-18, L2-19, L2-20) ----------

/** PNG-Chunk: Länge, Typ, Daten, Prüfsumme (die Prüfsumme liest der Scan nicht; Nullen genügen). */
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  return Buffer.concat([len, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)]);
};
const PNG_SIG = Buffer.from('89504e470d0a1a0a', 'hex');
const png = (...chunks) =>
  Buffer.concat([
    PNG_SIG,
    chunk('IHDR', Buffer.alloc(13)),
    ...chunks,
    chunk('IEND', Buffer.alloc(0)),
  ]);
const ztxt = (text) =>
  chunk('zTXt', Buffer.concat([Buffer.from('Comment\0\0', 'latin1'), deflateSync(text)]));
const itxt = (text, compressed = true) =>
  chunk(
    'iTXt',
    Buffer.concat([
      Buffer.from(`Comment\0${compressed ? '\x01' : '\x00'}\0de\0\0`, 'latin1'),
      compressed ? deflateSync(text) : Buffer.from(text),
    ]),
  );
const pdf = (...streams) =>
  Buffer.concat([
    Buffer.from('%PDF-1.7\n', 'latin1'),
    // Ein Buffer ist ein Flate-Strom; { raw } ein Strom ohne Filter.
    ...streams.flatMap((st, k) => [
      Buffer.from(
        `${k + 1} 0 obj\n${st.raw ? '<<>>' : '<< /Filter /FlateDecode >>'}\nstream\n`,
        'latin1',
      ),
      st.raw ?? st,
      Buffer.from('\nendstream\nendobj\n', 'latin1'),
    ]),
  ]);
const rules = (hits) => hits.map((h) => `${h.rule}:${h.value}`);
const hasMail = (hits) => hits.some((h) => h.rule === 'personal-email');

test('scanBlob: Bild als data-URI mit E-Mail in tEXt wird als Binärdatei gelesen (L2-18)', () => {
  const image = png(
    chunk('tEXt', Buffer.from(`Author\0${MAIL}`, 'latin1')),
    chunk('IDAT', Buffer.alloc(64, 0)),
  );
  const html = Buffer.from(`<img src="data:image/png;base64,${image.toString('base64')}">`);
  assert.ok(hasMail(scanBlob(html)));
});

test('scanBlob: E-Mail mit Domain in Großbuchstaben in Binärdaten wird gefunden (L2-20)', () => {
  const upper = j('max.muster', '@', 'GMAIL', '.COM');
  assert.ok(
    hasMail(
      scanBlob(
        Buffer.concat([Buffer.alloc(16, 0), Buffer.from(` ${upper} `), Buffer.alloc(16, 0)]),
      ),
    ),
  );
});

test('expandBinary: PNG zTXt und komprimiertes iTXt werden entpackt; unkomprimiertes iTXt bleibt roh', () => {
  const ex = expandBinary(png(ztxt(MAIL), itxt(STREET), itxt('roh', false)), { used: 0 });
  assert.equal(ex.unreadable, null);
  assert.deepEqual(ex.parts.map(String), [MAIL, STREET]);
  assert.ok(hasMail(scanBlob(png(ztxt(MAIL)))));
  // Unvollständige Chunks (ohne Nullbyte) werden übersprungen.
  assert.deepEqual(
    expandBinary(png(chunk('zTXt', Buffer.from('x')), chunk('iTXt', Buffer.from('x'))), { used: 0 })
      .parts,
    [],
  );
  assert.deepEqual(
    expandBinary(png(chunk('iTXt', Buffer.from('k\0\x01\0de'))), { used: 0 }).parts,
    [],
  );
  assert.deepEqual(
    expandBinary(png(chunk('iTXt', Buffer.from('k\0\x01\0de\0x'))), { used: 0 }).parts,
    [],
  );
});

test('expandBinary: defektes zTXt ist nicht lesbar', () => {
  const bad = png(chunk('zTXt', Buffer.from('Comment\0\0kein-deflate', 'latin1')));
  assert.deepEqual(expandBinary(bad, { used: 0 }), { parts: [], unreadable: 'png-ztxt' });
});

test('scanBlob: PDF mit Flate-Datenstrom wird entpackt, auch als data-URI in Text (L2-13)', () => {
  const doc = pdf(deflateSync(`BT (${MAIL}) Tj ET`), { raw: Buffer.from('roh-ohne-flate') });
  assert.ok(hasMail(scanBlob(doc)));
  const json = Buffer.from(
    JSON.stringify({ file: `data:application/pdf;base64,${doc.toString('base64')}` }),
  );
  assert.ok(hasMail(scanBlob(json)));
  // Ein Datenstrom ohne "endstream" beendet das Lesen.
  assert.deepEqual(expandBinary(Buffer.from('%PDF-1.7\nstream\nabc', 'latin1'), { used: 0 }), {
    parts: [],
    unreadable: null,
  });
});

test('expandBinary: PDF über dem Budget ist nicht lesbar', () => {
  const doc = pdf(deflateSync(Buffer.alloc(MAX_DECODED_BYTES, 0x20)), deflateSync('x'));
  assert.equal(expandBinary(doc, { used: 0 }).unreadable, 'pdf-budget');
});

test('scanBlob: gzip wird entpackt; defektes gzip ist nicht lesbar', () => {
  assert.ok(hasMail(scanBlob(gzipSync(`Kontakt: ${MAIL}\n`))));
  assert.deepEqual(rules(scanBlob(Buffer.from('1f8b0800ffffffff', 'hex'))), [
    `${UNREADABLE_RULE}:gzip`,
  ]);
});

test('scanBlob: zip, 7z, xz, bzip2, zstd und rar sind nicht lesbar (fail closed)', () => {
  for (const [name, hex] of [
    ['zip', '504b0304'],
    ['7z', '377abcaf271c'],
    ['xz', 'fd377a585a00'],
    ['bzip2', '425a68'],
    ['zstd', '28b52ffd'],
    ['rar', '526172211a07'],
  ]) {
    const blob = Buffer.concat([Buffer.from(hex, 'hex'), Buffer.alloc(32, 0)]);
    assert.ok(rules(scanBlob(blob)).includes(`${UNREADABLE_RULE}:${name}`), name);
  }
});

test('base64Payloads: Binärlauf ab MIN_BINARY_RUN, kürzere Läufe und Textläufe nicht', () => {
  const bin = Buffer.alloc(MIN_BINARY_RUN, 0).toString('base64');
  assert.equal(base64Payloads(`x ${bin} y`, { used: 0 }).binaries.length, 1);
  assert.equal(
    base64Payloads(`x ${Buffer.alloc(16, 0).toString('base64')} y`, { used: 0 }).binaries.length,
    0,
  );
  const url = Buffer.from(Array.from({ length: 96 }, (_, i) => (i * 37) & 0xff)).toString(
    'base64url',
  );
  assert.ok(/[-_]/.test(url));
  assert.equal(base64Payloads(url, { used: 0 }).binaries.length, 1);
  assert.equal(
    base64Payloads(b64(`Lesbarer Text ${MAIL} `.repeat(4)), { used: 0 }).binaries.length,
    0,
  );
});

test('scanBlob: erschöpftes Base64-Budget meldet nicht lesbar, statt still abzubrechen (L2-19)', () => {
  const big = Buffer.alloc(MAX_DECODED_BYTES + 3, 0x20).toString('base64');
  const text = Buffer.from(`${big}\n${b64(`Kontakt ${MAIL}`)}\n`);
  assert.ok(rules(scanBlob(text)).includes(`${UNREADABLE_RULE}:base64-budget`));
  assert.equal(base64Payloads(big, { used: 0 }).overflow, true);
});

test('scanBlob: Schachtelung über MAX_DEPTH ist nicht lesbar', () => {
  let blob = Buffer.from(MAIL);
  for (let i = 0; i < MAX_DEPTH + 1; i++) blob = gzipSync(blob);
  assert.ok(rules(scanBlob(blob)).includes(`${UNREADABLE_RULE}:depth`));
});

test('nicht lesbarer Blob: Exit 1; mit SHA in der Liste freigegeben, echte Treffer bleiben Fehler', (t) => {
  const zip = Buffer.concat([Buffer.from('504b0304', 'hex'), Buffer.alloc(32, 0)]);
  const sha = blobSha(zip);
  const a = repo({ 'archiv.zip': zip });
  rm(t, a.dir);
  const r = scan(a.dir);
  assert.equal(r.code, EXIT_VIOLATION);
  assert.ok(r.error.some((l) => l.includes(UNREADABLE_RULE)));
  const b = repo({
    'archiv.zip': zip,
    [LARGE_ALLOWLIST_FILE]: largeList([{ sha, reason: 'Testarchiv, geprüft' }]),
  });
  rm(t, b.dir);
  const r2 = scan(b.dir);
  assert.equal(r2.code, EXIT_OK, JSON.stringify(r2));
  assert.ok(r2.log.some((l) => l.startsWith('PII_SCAN_LARGE_ALLOWED: "archiv.zip"')));
  const withMail = Buffer.concat([zip, Buffer.from(` ${MAIL} `)]);
  const c = repo({
    'archiv.zip': withMail,
    [LARGE_ALLOWLIST_FILE]: largeList([{ sha: blobSha(withMail), reason: 'Testarchiv, geprüft' }]),
  });
  rm(t, c.dir);
  const r3 = scan(c.dir);
  assert.equal(r3.code, EXIT_VIOLATION);
  assert.ok(r3.error.some((l) => l.includes('personal-email')));
});

// ---------- Runde 5: umbrochenes Base64, Budget je Lauf, PDF fail closed, Tiefe, TLDs ----------

const pdfObj = (stream, dict = '<< /Filter /FlateDecode >>') =>
  Buffer.concat([
    Buffer.from(`%PDF-1.7\n1 0 obj\n${dict}\nstream\n`, 'latin1'),
    stream,
    Buffer.from('\nendstream\nendobj\n', 'latin1'),
  ]);

test('base64Runs: umbrochene Kodierung mit fester Breite wird zusammengefügt', () => {
  const run = Buffer.alloc(300, 7).toString('base64');
  const wrapped = run.match(/.{1,76}/g).join('\n');
  assert.deepEqual(base64Runs(`Kopf\n${wrapped}\nEnde`), [run]);
  assert.deepEqual(
    base64Runs(
      `data:x;base64,${run.slice(0, 40)}\n${run
        .slice(40)
        .match(/.{1,76}/g)
        .join('\n')}`,
    ),
    [run],
  );
  // "=" am Ende schließt den Block; eine längere Zeile gehört nicht dazu; kurze zweite Zeile beginnt keinen Block.
  assert.deepEqual(base64Runs('QUJDREVGR0hJSktMTU5PUA==\nQUJDREVGR0hJSktMTU5PUA'), [
    'QUJDREVGR0hJSktMTU5PUA==',
    'QUJDREVGR0hJSktMTU5PUA',
  ]);
  assert.deepEqual(
    base64Runs('QUJDREVGR0hJSktMTU5PUA\nkurz'),
    ['QUJDREVGR0hJSktMTU5PUA', 'kurz'].slice(0, 1),
  );
  assert.deepEqual(base64Runs(`${'A'.repeat(20)}\n${'B'.repeat(20)}\n${'C'.repeat(30)}`), [
    'A'.repeat(20) + 'B'.repeat(20),
    'C'.repeat(30),
  ]);
  assert.deepEqual(base64Runs(`${'A'.repeat(20)} x\n${'B'.repeat(20)}`), [
    'A'.repeat(20),
    'B'.repeat(20),
  ]);
});

test('scanBlob: E-Mail über einem Zeilenumbruch in umbrochenem Base64 wird gefunden (L1-14)', () => {
  const text = `${'Füllung '.repeat(9)}${MAIL} Ende`;
  for (let shift = 0; shift < 76; shift += 5) {
    const enc = Buffer.from(`${'x'.repeat(shift)}${text}`).toString('base64');
    const wrapped = enc.match(/.{1,76}/g).join('\r\n');
    assert.ok(hasMail(scanBlob(Buffer.from(`${wrapped}\n`))), String(shift));
  }
});

test('scanBlob: umbrochene PDF als Base64 wird gelesen (L2-13)', () => {
  const doc = pdfObj(deflateSync(`BT (${MAIL}) Tj ET`));
  const wrapped = doc
    .toString('base64')
    .match(/.{1,76}/g)
    .join('\n');
  assert.ok(hasMail(scanBlob(Buffer.from(`Anhang:\n${wrapped}\nEnde`))));
});

test('base64Payloads: derselbe Lauf in mehreren Lesarten kostet das Budget nur einmal (L1-15)', () => {
  const run = b64('Lesbarer Inhalt '.repeat(8));
  const budget = { used: 0 };
  base64Payloads(run, budget);
  const once = budget.used;
  base64Payloads(run, budget);
  assert.equal(budget.used, once);
  // ASCII-Text: UTF-8 und Latin-1 liefern dieselben Läufe; 0,6 MB wären bei doppelter Zählung zu viel.
  const near = 'Lorem ipsum. '.repeat(Math.floor((MAX_DECODED_BYTES * 0.6) / 13));
  assert.ok(
    !rules(scanBlob(Buffer.from(`${b64(near)}\n`))).includes(`${UNREADABLE_RULE}:base64-budget`),
  );
});

test('expandBinary: beschädigter zlib-Strom wird so weit gelesen, wie er sich entpacken lässt (L1-13, L1-34, L2-35)', () => {
  const bad = Buffer.from(deflateSync(`(${MAIL})`));
  bad[bad.length - 1] ^= 0xff; // falsche Prüfsumme
  assert.ok(hasMail(scanBlob(pdfObj(bad))));
  const truncated = deflateSync(`(${MAIL}) ${'x'.repeat(5000)}`).subarray(0, 60);
  assert.ok(hasMail(scanBlob(pdfObj(truncated))));
  // Zufällige Rohdaten mit zlib-ähnlichem Kopf: kein Fehlalarm.
  const fake = Buffer.concat([
    Buffer.from([0x78, 0x9c]),
    Buffer.from('kein deflate, nur roher Inhalt'),
  ]);
  assert.deepEqual(rules(scanBlob(pdfObj(fake, '<< /Length 9 >>'))), []);
  const big = pdfObj(deflateSync(Buffer.alloc(MAX_DECODED_BYTES + 10, 0x20)));
  assert.equal(expandBinary(big, { used: 0 }).unreadable, 'pdf-budget');
  assert.equal(
    expandBinary(pdfObj(deflateSync('x')), { used: MAX_DECODED_BYTES }).unreadable,
    'pdf-budget',
  );
  assert.deepEqual(
    expandBinary(pdfObj(Buffer.from('jpeg'), '<< /Filter /DCTDecode >>'), { used: 0 }),
    {
      parts: [],
      unreadable: null,
    },
  );
});

test('expandBinary: "stream" mit CR, Leerraum vor dem zlib-Kopf, fehlendes "endstream" (L2-34, L1-35)', () => {
  const z = deflateSync(`(${MAIL})`);
  const head = Buffer.from('%PDF-1.7\n1 0 obj\n<< >>\n', 'latin1');
  const tail = Buffer.from('\nendstream\n', 'latin1');
  assert.ok(hasMail(scanBlob(Buffer.concat([head, Buffer.from('stream\r'), z, tail]))));
  assert.ok(hasMail(scanBlob(Buffer.concat([head, Buffer.from('stream\n\n'), z, tail]))));
  assert.ok(hasMail(scanBlob(Buffer.concat([head, Buffer.from('stream\r\n'), z]))));
});

test('expandBinary: PNG-PDF-Polyglott: beide Teile werden gelesen (L2-36)', () => {
  const image = png(chunk('tEXt', Buffer.from('Note\0%PDF-1.7', 'latin1')));
  assert.ok(
    hasMail(scanBlob(Buffer.concat([image, pdfObj(deflateSync(`(${MAIL})`)).subarray(9)]))),
  );
  const badPng = png(chunk('zTXt', Buffer.from('Comment\0\0kein-deflate', 'latin1')));
  assert.equal(expandBinary(badPng, { used: 0 }).unreadable, 'png-ztxt');
  const overBudget = Buffer.concat([
    Buffer.from('%PDF-1.7\n'),
    pdfObj(deflateSync(Buffer.alloc(MAX_DECODED_BYTES + 10, 0x20))).subarray(9),
  ]);
  assert.equal(expandBinary(overBudget, { used: 0 }).unreadable, 'pdf-budget');
});

test('scanBlob: Base64 in Binärdaten ohne Format an der Tiefengrenze meldet "depth" (L1-32, L2-23)', () => {
  const inner = Buffer.concat([
    Buffer.alloc(96, 0),
    Buffer.from(` ${b64(`Kontakt ${MAIL} bitte`)} `),
    Buffer.alloc(96, 0),
  ]);
  let t = inner.toString('base64');
  for (let i = 0; i < MAX_DEPTH - 1; i++) t = b64(t);
  assert.ok(rules(scanBlob(Buffer.from(t))).includes(`${UNREADABLE_RULE}:depth`));
});

test('expandBinary: mehr als MAX_PDF_STREAMS Datenströme sind nicht lesbar', () => {
  const one = Buffer.from('1 0 obj\n<< >>\nstream\nx\nendstream\nendobj\n', 'latin1');
  const doc = Buffer.concat([Buffer.from('%PDF-1.7\n'), ...Array(MAX_PDF_STREAMS + 1).fill(one)]);
  assert.equal(expandBinary(doc, { used: 0 }).unreadable, 'pdf-streams');
});

test('scanBlob: PDF mit viel Text wird trotzdem entpackt (L2-22)', () => {
  const doc = Buffer.concat([
    Buffer.from(`%PDF-1.7\n${'% Kommentar mit viel lesbarem Text\n'.repeat(300)}`, 'latin1'),
    pdfObj(deflateSync(`(${MAIL})`)).subarray(9),
  ]);
  assert.equal(isBinary(doc), false);
  assert.ok(hasMail(scanBlob(doc)));
});

test('scanBlob: kurzes gzip in Base64, auch mit Präfix, wird gelesen (L1-18, L2-24)', () => {
  const gz = gzipSync(MAIL).toString('base64');
  assert.ok(gz.length < MIN_BINARY_RUN);
  assert.ok(hasMail(scanBlob(Buffer.from(`x${gz} `))));
  assert.ok(hasMail(scanBlob(Buffer.from(` ${gz} `))));
});

test('scanBlob: Base64 in Base64 wird verschachtelt dekodiert (L2-23)', () => {
  const inner = `Text ${gzipSync(MAIL).toString('base64')} Ende`;
  assert.ok(hasMail(scanBlob(Buffer.from(b64(inner)))));
  assert.ok(hasMail(scanBlob(Buffer.from(b64(`a ${b64(`Kontakt ${MAIL}`)} b`)))));
});

test('scanBlob: Binärdaten ohne Format an der Tiefengrenze werden gelesen, nicht als nicht lesbar gemeldet (L1-19)', () => {
  const text = `${'Q'.repeat(120)} ${MAIL}`;
  const hits = rules(scanBlob(Buffer.from(gzipSync(text).toString('base64'))));
  assert.ok(hits.some((h) => h.startsWith('personal-email')));
  assert.ok(!hits.includes(`${UNREADABLE_RULE}:depth`));
  let deep = Buffer.concat([Buffer.alloc(8, 0), Buffer.from(` ${MAIL} `), Buffer.alloc(8, 0)]);
  for (let i = 0; i < MAX_DEPTH; i++) deep = gzipSync(deep);
  const r = scanBlob(deep);
  assert.ok(hasMail(r));
  assert.ok(!rules(r).includes(`${UNREADABLE_RULE}:depth`));
});

test('scanBlob: Blob über MAX_BLOB_BYTES (etwa eine Commit-Nachricht) ist nicht lesbar statt Ausnahme (L1-16)', () => {
  assert.deepEqual(rules(scanBlob(Buffer.alloc(MAX_BLOB_BYTES + 1, 0x41))), [
    `${UNREADABLE_RULE}:size`,
  ]);
});

test('strenge E-Mail-Regel: weitere Länderendungen in Binärdaten (L1-17, L2-25)', () => {
  for (const tld of ['ru', 'ua', 'us', 'xyz', 'jp']) {
    const addr = j('max', '@', 'web', '.', tld);
    const blob = Buffer.concat([
      Buffer.alloc(16, 0),
      Buffer.from(` ${addr} `),
      Buffer.alloc(16, 0),
    ]);
    assert.ok(hasMail(scanBlob(blob)), tld);
  }
});

// ---------- Runde 6: PDF-Vorspann, Filter, Linearität, Tiefe, Dedupe ----------

test('expandBinary: PDF-Kopf nach Vorspann (BOM, Zeilenumbruch, bis 1024 Bytes) wird erkannt (L2-27)', () => {
  const doc = pdfObj(deflateSync(`(${MAIL})`));
  for (const pre of ['\n', '\r\n', '﻿', 'x'.repeat(PDF_HEADER_WINDOW)]) {
    assert.ok(
      hasMail(scanBlob(Buffer.concat([Buffer.from(pre), doc]))),
      JSON.stringify(pre.slice(0, 3)),
    );
  }
  assert.deepEqual(
    expandBinary(Buffer.concat([Buffer.alloc(PDF_HEADER_WINDOW + 1, 0x78), doc]), { used: 0 }),
    {
      parts: [],
      unreadable: null,
    },
  );
});

test('expandBinary: Wörterbuch zählt nicht; jeder zlib-Strom wird gelesen, auch mit Escapes, Zeichenketten, Ketten (L1-25, L1-26, L2-21, L2-33)', () => {
  const good = deflateSync(`(${MAIL})`);
  for (const dict of [
    '<< /Fil#74er /FlateDecode >>',
    '<< /F#69lter /FlateDecode >>',
    '<< /Title (/Filter /DCTDecode >>) /Filter /FlateDecode >>',
    '<< /Filter [/DCTDecode /FlateDecode] >>',
    '<< /Filter 5 0 R >>',
    '<< /Length 9 >>',
  ]) {
    assert.ok(hasMail(scanBlob(pdfObj(good, dict))), dict);
  }
  // Daten ohne zlib-Kopf werden nie als nicht lesbar gemeldet, gleich welcher Filter genannt ist.
  for (const dict of ['<< /Filter /FlateDecode >>', '<< /Filter 5 0 R >>', '<< /Filter /Neu >>']) {
    assert.equal(
      expandBinary(pdfObj(Buffer.from('rohinh'), dict), { used: 0 }).unreadable,
      null,
      dict,
    );
  }
});

test('isZlibHeader: Methode 8, Fenster bis 32 KB, Prüfbits', () => {
  assert.equal(isZlibHeader(deflateSync('x')), true);
  assert.equal(isZlibHeader(Buffer.from([0x78])), false);
  assert.equal(isZlibHeader(Buffer.from([0x79, 0x9c])), false);
  assert.equal(isZlibHeader(Buffer.from([0x88, 0x1c])), false);
  assert.equal(isZlibHeader(Buffer.from([0x78, 0x00])), false);
});

test('expandBinary: PNG mit "%PDF-" im Textblock bleibt eine PNG (L1-27)', () => {
  const image = png(chunk('tEXt', Buffer.from('Note\0%PDF-1.7', 'latin1')), ztxt(MAIL));
  assert.ok(hasMail(scanBlob(image)));
});

test('scanBlob: Binärdaten an der Tiefengrenze melden "depth" (L2-23)', () => {
  let t = Buffer.concat([
    Buffer.alloc(8, 0),
    Buffer.from(` ${MAIL} `),
    Buffer.alloc(80, 0),
  ]).toString('base64');
  for (let i = 0; i < MAX_DEPTH; i++) t = `a ${b64(t)} b`;
  assert.ok(rules(scanBlob(Buffer.from(t))).includes(`${UNREADABLE_RULE}:depth`));
});

test('expandBinary: zufälliges "1f 8b" ohne gültigen gzip-Kopf ist kein gzip (L2-32)', () => {
  assert.deepEqual(expandBinary(Buffer.from('1f8b00ff', 'hex'), { used: 0 }), {
    parts: [],
    unreadable: null,
  });
  assert.deepEqual(expandBinary(Buffer.from('1f8b08ff00', 'hex'), { used: 0 }), {
    parts: [],
    unreadable: null,
  });
});

test('PDF: lange Ziffernfolgen laufen linear (L2-30)', () => {
  const doc = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(1024 * 1024, 0x30)]);
  const t0 = Date.now();
  scanBlob(doc);
  assert.ok(Date.now() - t0 < 3000, `${Date.now() - t0} ms`);
});

test('expandBinary: gültige PDF mit mehreren Objekten meldet nichts; "endstream" ist kein Strombeginn', () => {
  const obj = (n, body) =>
    Buffer.concat([
      Buffer.from(`${n} 0 obj\n<< /Filter /FlateDecode /Length 9 >>\nstream\n`, 'latin1'),
      deflateSync(body),
      Buffer.from('\nendstream\nendobj\n', 'latin1'),
    ]);
  const doc = Buffer.concat([
    Buffer.from('%PDF-1.7\n'),
    obj(1, 'eins'),
    obj(2, 'zwei'),
    obj(3, 'drei'),
  ]);
  const ex = expandBinary(doc, { used: 0 });
  assert.equal(ex.unreadable, null);
  assert.deepEqual(ex.parts.map(String), ['eins', 'zwei', 'drei']);
});

test('expandBinary: viele Datenströme laufen linear (L2-30)', () => {
  const one = Buffer.from('stream\nx\nendstream\n', 'latin1');
  const doc = Buffer.concat([
    Buffer.from('%PDF-1.7\n'),
    Buffer.alloc(4 * 1024 * 1024, 0x20),
    ...Array(MAX_PDF_STREAMS).fill(one),
  ]);
  const t0 = Date.now();
  expandBinary(doc, { used: 0 });
  assert.ok(Date.now() - t0 < 2000, `${Date.now() - t0} ms`);
});

test('scanBlob: Text an der Tiefengrenze mit weiterem Base64 ist nicht lesbar (L2-23)', () => {
  let t = `Kontakt ${MAIL}`;
  for (let i = 0; i < MAX_DEPTH + 1; i++) t = `a ${b64(t)} b`;
  assert.ok(rules(scanBlob(Buffer.from(t))).includes(`${UNREADABLE_RULE}:depth`));
});

test('base64Payloads: derselbe Lauf wird flacher erneut gelesen, tiefer nicht (L2-29)', () => {
  const run = b64(`Kontakt ${MAIL}`);
  const budget = { used: 0 };
  assert.equal(base64Payloads(run, budget, 3).texts.length > 0, true);
  assert.equal(base64Payloads(run, budget, 1).texts.length > 0, true);
  assert.equal(base64Payloads(run, budget, 2).texts.length, 0);
});

// ---------- Runde 7: Budget nur für ergiebige Läufe, rohe PDF-Ströme, Formatkopf nach Vorspann ----------

test('base64Payloads: Bezeichner und Pfade ohne Ergebnis kosten kein Budget (L1-23)', () => {
  const budget = { used: 0 };
  const p = base64Payloads(
    '/usr/share/doc/libexample/copyright abcdefghijklmnopqrstuvwxyz0123',
    budget,
  );
  assert.equal(budget.used, 0);
  assert.deepEqual(p.binaries, []);
});

test('expandBinary: Ströme ohne Filter oder mit Bildfilter werden nicht entpackt und kosten kein Budget (L1-24)', () => {
  const budget = { used: 0 };
  const img = pdfObj(Buffer.alloc(300 * 1024, 0xab), '<< /Filter /DCTDecode >>');
  const raw = pdfObj(Buffer.alloc(300 * 1024, 0x20), '<< /Length 1 >>');
  for (let i = 0; i < 5; i++)
    assert.equal(expandBinary(Buffer.concat([img, raw]), budget).unreadable, null);
  assert.equal(budget.used, 0);
});

test('scanBlob: Formatkopf nach Vorspann von 4 bis 60 Zeichen im Base64-Lauf wird gelesen (L1-18)', () => {
  const gz = gzipSync(`Kontakt ${MAIL}`).toString('base64');
  for (const pre of ['abcd', 'abcdefgh', 'x'.repeat(40)]) {
    assert.ok(hasMail(scanBlob(Buffer.from(` ${pre}${gz} `))), pre);
  }
});

test('pdfStreams: "endstream" mitten in komprimierten Daten schneidet den Strom nicht ab (L1-36)', () => {
  const stored = deflateSync(Buffer.from(`pad endstream pad (${MAIL}) Ende`), { level: 0 });
  assert.ok(hasMail(scanBlob(pdfObj(stored))));
});

test('pdfStreams: Leerzeichen nach "stream" vor dem Zeilenende (L1-38)', () => {
  const doc = Buffer.concat([
    Buffer.from('%PDF-1.7\n1 0 obj\n<< >>\nstream  \n', 'latin1'),
    deflateSync(`(${MAIL})`),
    Buffer.from('\nendstream\n', 'latin1'),
  ]);
  assert.ok(hasMail(scanBlob(doc)));
});

test('pdfStreams: fehlgeschlagenes Entpacken kostet nur die Stromlänge, nicht den Rest des Blobs (L1-40)', () => {
  const fake = Buffer.concat([Buffer.from([0x78, 0x9c]), Buffer.alloc(100 * 1024, 0xff)]);
  const doc = Buffer.concat([pdfObj(fake), pdfObj(fake).subarray(9), pdfObj(fake).subarray(9)]);
  assert.equal(expandBinary(doc, { used: 0 }).unreadable, null);
  assert.deepEqual(rules(scanBlob(doc)), []);
});

test('pdfStreams: defekte Prüfsumme und wörtliches "endstream" verbergen die Adresse nicht (L2-42)', () => {
  // zlib-Kopf, nicht letzter stored-Block mit "endstream", dann die Adresse komprimiert, dann falsche Prüfsumme.
  const p1 = Buffer.from('pad endstream pad ');
  const stored = Buffer.from([0x00, p1.length, 0x00, ~p1.length & 0xff, 0xff]);
  const z = Buffer.concat([
    Buffer.from([0x78, 0x9c]),
    stored,
    p1,
    deflateRawSync(`(${MAIL}) Ende`),
    Buffer.alloc(4),
  ]);
  assert.ok(!z.toString('latin1').includes(MAIL));
  assert.throws(() => inflateSync(z));
  assert.ok(hasMail(scanBlob(pdfObj(z))));
});

test('pdfStreams: das Lesen über "endstream" hinaus ist je Blob begrenzt (L2-41)', () => {
  // Jeder Strom scheitert bis "endstream" und wird bis zum Blobende gelesen; 200 KB Füllung je Strom.
  const opener = Buffer.concat([
    Buffer.from([0x78, 0x9c, 0x00, 0x09, 0x00, 0xf6, 0xff]),
    Buffer.from('endstream'),
  ]);
  const fill = Buffer.alloc(200 * 1024, 0x20);
  const one = Buffer.concat([Buffer.from('\nstream\n'), opener, fill]);
  const n = Math.ceil(Math.sqrt((2 * MAX_PDF_WALK_BYTES) / fill.length)) + 2;
  const doc = Buffer.concat([Buffer.from('%PDF-1.7\n'), ...Array(n).fill(one)]);
  assert.equal(expandBinary(doc, { used: 0 }).unreadable, 'pdf-budget');
  assert.equal(
    expandBinary(Buffer.concat([Buffer.from('%PDF-1.7\n'), one, one]), { used: 0 }).unreadable,
    null,
  );
});

test('pdfStreams: Datenfehler mitten im Strom verwirft den lesbaren Anfang nicht (L2-43)', () => {
  let seed = 7;
  const noise = Buffer.alloc(30 * 1024);
  for (let k = 0; k < noise.length; k++)
    noise[k] = 97 + ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % 20);
  const z = Buffer.from(
    deflateSync(Buffer.concat([Buffer.from(`Kopf (${MAIL}) `), noise]), { level: 9 }),
  );
  z[Math.floor(z.length * 0.3)] ^= 0x55;
  assert.ok(!z.toString('latin1').includes(MAIL));
  assert.throws(() => inflateSync(z, { finishFlush: zlibConstants.Z_SYNC_FLUSH }));
  assert.ok(hasMail(scanBlob(pdfObj(z))));
});

test('pdfStreams: wörtliches "endstream" und späterer Datenfehler verbergen den lesbaren Teil nicht (L1-44, L2-46)', () => {
  // zlib-Kopf, stored-Block mit "endstream", Block mit der Adresse (sync-flush), dann ungültiger Blocktyp.
  const p1 = Buffer.from('pad endstream pad ');
  const stored = Buffer.from([0x00, p1.length, 0x00, ~p1.length & 0xff, 0xff]);
  const mid = deflateRawSync(`(${MAIL}) Ende`, { finishFlush: zlibConstants.Z_SYNC_FLUSH });
  const z = Buffer.concat([
    Buffer.from([0x78, 0x9c]),
    stored,
    p1,
    mid,
    Buffer.from([0x07, 0xff, 0xff]),
  ]);
  assert.ok(!z.toString('latin1').includes(MAIL));
  assert.ok(hasMail(scanBlob(pdfObj(z))));
});

test('pdfStreams: mehrere Ströme ohne "endstream" werden alle gelesen (L2-44)', () => {
  const doc = Buffer.concat([
    Buffer.from('%PDF-1.7\n1 0 obj\n<< >>\nstream\n'),
    deflateSync('harmlos'),
    Buffer.from('\nendobj\n2 0 obj\n<< >>\nstream\n'),
    deflateSync(`(${MAIL}) zwei`),
    Buffer.from('\nendobj\n'),
  ]);
  assert.ok(hasMail(scanBlob(doc)));
});

test('pdfStreams: ein defekter Strom wird nur einmal belegt, auch bei drei Entpackversuchen (L1-41)', () => {
  const fake = Buffer.concat([Buffer.from([0x78, 0x9c]), Buffer.alloc(100 * 1024, 0xff)]);
  const one = pdfObj(fake);
  const doc = Buffer.concat([one, ...Array.from({ length: 8 }, () => one.subarray(9))]);
  const budget = { used: 0 };
  assert.equal(expandBinary(doc, budget).unreadable, null);
  assert.ok(budget.used <= 9 * (fake.length + 2), `belegt: ${budget.used}`);
  assert.deepEqual(rules(scanBlob(doc)), []);
});
