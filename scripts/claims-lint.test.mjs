// Tests der Aussagen-Prüfung: Faltung, Begriffssuche (jede Umgehung als Fall), Register, Verweise, Textdateien.
// Die Seiten-Prüfung im Browser steht in tests/e2e/claims.spec.mjs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  falte,
  findeVerboteneBegriffe,
  validateRegister,
  findClaimRefs,
  checkRefs,
  lintDist,
  parseRegister,
  readRegister,
  main,
  TEXTDATEIEN,
  qualifizierteIds,
} from './claims-lint.mjs';

const wurzeln = [];
after(() => {
  for (const wurzel of wurzeln) rmSync(wurzel, { recursive: true, force: true });
});

const QUELLE = {
  source_url: 'https://www.example.org/bericht',
  source_retrieved: '2026-11-01',
  archive_hash: 'ab'.repeat(32),
};
const FAKT = {
  id: 'fakt-1',
  text_de: 'Die Anlage speichert 90 % der Energie.',
  kind: 'fact',
  ...QUELLE,
  approver: 'Product Owner',
  state: 'approved',
};
const DRITT = {
  id: 'dritt-1',
  text_de: 'Laut dem Bericht ist die Anlage ruhig.',
  kind: 'third-party',
  ...QUELLE,
  approver: 'Product Owner',
  state: 'published',
};
const QUALI = {
  id: 'quali-1',
  text_de: 'Die Anlage ist im Betrieb leise.',
  kind: 'qualitative',
  approver: 'Product Owner',
  state: 'approved',
};
const ALT = { id: 'alt-1', text_de: 'Altes Versprechen.', kind: 'qualitative', state: 'retired' };
const ENTWURF = {
  id: 'entwurf-1',
  text_de: 'Noch in Arbeit.',
  kind: 'qualitative',
  approver: 'Product Owner',
  state: 'draft',
};
const GUELTIG = { claims: [FAKT, DRITT, QUALI, ALT] };

/** Die Codes einer Befundliste. */
function codes(befunde) {
  return befunde.map((b) => b.code);
}

/** Dateifunktionen aus einer Tabelle (absoluter Pfad -> Inhalt), wie der echte Dateizugriff. */
function dateien(tabelle) {
  return {
    readdir: async (ordner) => {
      const eintraege = new Map();
      for (const pfad of Object.keys(tabelle)) {
        if (!pfad.startsWith(ordner + '/')) continue;
        const rest = pfad.slice(ordner.length + 1).split('/');
        eintraege.set(rest[0], rest.length > 1);
      }
      return [...eintraege].map(([name, istOrdner]) => ({
        name,
        isDirectory: () => istOrdner,
        isFile: () => !istOrdner,
      }));
    },
    readFile: async (pfad) => {
      if (!(pfad in tabelle)) throw Object.assign(new Error(`ENOENT ${pfad}`), { code: 'ENOENT' });
      return tabelle[pfad];
    },
  };
}

/** Protokoll, das Meldungen sammelt. */
function protokoll() {
  const meldungen = { log: [], error: [] };
  return {
    log: (text) => meldungen.log.push(text),
    error: (text) => meldungen.error.push(text),
    meldungen,
  };
}

/** Eine HTML-Seite mit dem gegebenen Inhalt. */
function seite(inhalt) {
  return `<!doctype html><html lang="de"><head><title>Test</title></head><body>${inhalt}</body></html>`;
}

// --- falte --------------------------------------------------------------------------------------

test('falte: Groß- und Kleinschreibung, Umlaute, ß, æ, œ', () => {
  assert.equal(falte('Grün'), 'grun');
  assert.equal(falte('Ärger Öl Übung'), 'arger ol ubung');
  assert.equal(falte('Straße Æther Œuvre'), 'strasse aether oeuvre');
});

test('falte: NFD-Zerlegung und Kombinationszeichen fallen weg', () => {
  assert.equal(falte('grün'), 'grun');
  assert.equal(falte('klimáneutral'), 'klimaneutral');
});

test('falte: LRM, RLM und andere Format- und Unsichtbare Zeichen fallen weg', () => {
  assert.equal(falte('gr‏ün'), 'grun');
  assert.equal(falte('gr‎ün'), 'grun');
  assert.equal(falte('kli­maneutral'), 'klimaneutral');
  assert.equal(falte('a​b⁠c﻿d⁤e'), 'abcde');
});

test('falte: alle Striche werden zu „-“', () => {
  assert.equal(falte('co2–neutral'), 'co2-neutral');
  assert.equal(falte('a—b−c‑d‒e'), 'a-b-c-d-e');
});

test('falte: Kompatibilitätszeichen (Hochzahl, Index, Ligatur) und Leerraum', () => {
  assert.equal(falte('CO₂ ²'), 'co2 2');
  assert.equal(falte('ﬁnal'), 'final');
  assert.equal(falte('a \t\n  b c'), 'a b c');
});

// --- findeVerboteneBegriffe: Begriffe und Schreibweisen ------------------------------------------

test('Begriffe in Grundform und in Zusammensetzungen', () => {
  assert.deepEqual(findeVerboteneBegriffe('klimaneutral'), ['klimaneutral']);
  assert.deepEqual(findeVerboteneBegriffe('Klimaneutralität'), ['klimaneutral']);
  assert.deepEqual(findeVerboteneBegriffe('umweltfreundliche Lösung'), ['umweltfreundlich']);
  assert.deepEqual(findeVerboteneBegriffe('Nachhaltigkeit'), ['nachhaltig']);
  assert.deepEqual(findeVerboteneBegriffe('ökologisch'), ['ökologisch']);
  assert.deepEqual(findeVerboteneBegriffe('oekologische Bilanz'), ['ökologisch']);
  assert.deepEqual(findeVerboteneBegriffe('emissionsfreien Betrieb'), ['emissionsfrei']);
});

test('CO2-neutral in allen Schreibweisen', () => {
  const fälle = [
    'CO2-neutral',
    'CO₂-neutral',
    'CO2 neutral',
    'co2neutral',
    'CO2–neutral',
    'CO²-neutral',
    'CO2  neutral',
  ];
  for (const fall of fälle) {
    assert.deepEqual(findeVerboteneBegriffe(fall), ['co2-neutral'], fall);
  }
});

test('Netto-Null in allen Schreibweisen', () => {
  for (const fall of ['netto-null', 'nettonull', 'netto null', 'Netto–Null', 'netto−null']) {
    assert.deepEqual(findeVerboteneBegriffe(fall), ['netto-null'], fall);
  }
});

test('100 % recycelbar und Varianten', () => {
  const fälle = [
    '100 % recycelbar',
    '100% recycelbar',
    '100-prozentig recycelbar',
    '100 Prozent recycelbar',
    '100 % recyclebar',
    '100‑% recycelbar',
    'vollständig recycelbar',
    'vollstandig-recycelbar',
  ];
  for (const fall of fälle) {
    assert.deepEqual(findeVerboteneBegriffe(fall), ['100 % recycelbar'], fall);
  }
});

test('grün als Adjektiv mit allen Endungen, Komparativen und Superlativen', () => {
  const fälle = [
    'grün',
    'Grüne',
    'grüner',
    'grünes',
    'grünen',
    'grünem',
    'grünste',
    'grünere',
    'grünsten',
    'grünerer',
    'gruen',
    'gruene',
    'GRÜN',
    'grün',
    'gr‏ün',
    'klimagrüne',
    'grünstem',
  ];
  for (const fall of fälle) {
    assert.deepEqual(findeVerboteneBegriffe(fall), ['grün'], fall);
  }
});

test('Erlaubte Wörter: grün nur als eigenes Adjektiv, nicht in anderen Wörtern', () => {
  for (const wort of [
    'Gründer',
    'gründen',
    'Grund',
    'Grünfläche',
    'Grünstrom',
    'Kreislaufwirtschaft',
  ]) {
    assert.deepEqual(findeVerboteneBegriffe(wort), [], wort);
  }
  assert.deepEqual(findeVerboteneBegriffe('Gründer der Grünfläche'), []);
});

test('mehrere Treffer je Text, in Regelreihenfolge gemeldet', () => {
  assert.deepEqual(findeVerboteneBegriffe('nachhaltig und klimaneutral, klimaneutral'), [
    'klimaneutral',
    'klimaneutral',
    'nachhaltig',
  ]);
  assert.deepEqual(findeVerboteneBegriffe('kein Treffer hier'), []);
});

test('Rohtext wird intern gefaltet', () => {
  assert.deepEqual(findeVerboteneBegriffe('Grün'), ['grün']);
});

// --- findeVerboteneBegriffe: Laufzeit ----------------------------------------------------------

test('Laufzeit: viele Leerzeichen und Tags nach „co2“ bleiben unter 500 ms', () => {
  const text = 'co2' + ' '.repeat(200000) + '<a'.repeat(100000);
  const start = performance.now();
  assert.deepEqual(findeVerboteneBegriffe(text), []);
  assert.ok(performance.now() - start < 500, 'zu langsam');
});

test('Laufzeit: langes Wort mit vielen „gru“ bleibt unter 500 ms', () => {
  const text = 'a'.repeat(200000) + 'gru'.repeat(50000) + 'x';
  const start = performance.now();
  findeVerboteneBegriffe(text);
  assert.ok(performance.now() - start < 500, 'zu langsam');
});

// --- validateRegister -----------------------------------------------------------------------------

test('gültiges Register ohne Befund', () => {
  assert.deepEqual(validateRegister(GUELTIG), []);
  assert.deepEqual(validateRegister({ claims: [] }), []);
});

test('Das Register im Repository ist gültig', async () => {
  assert.deepEqual(validateRegister(await readRegister()), []);
});

test('CLAIM_SCHEMA: Wurzel ist kein Objekt', () => {
  for (const wert of [null, [], 'text', 3]) {
    assert.deepEqual(codes(validateRegister(wert)), ['CLAIM_SCHEMA']);
  }
});

test('CLAIM_SCHEMA: unbekannter Wurzelschlüssel und fehlende oder ungültige claims-Liste', () => {
  assert.deepEqual(codes(validateRegister({ claims: [], extra: 1 })), ['CLAIM_SCHEMA']);
  assert.deepEqual(codes(validateRegister({})), ['CLAIM_SCHEMA']);
  assert.deepEqual(codes(validateRegister({ claims: 'keine Liste' })), ['CLAIM_SCHEMA']);
});

test('CLAIM_SCHEMA: Eintrag ist kein Objekt', () => {
  assert.deepEqual(codes(validateRegister({ claims: [null] })), ['CLAIM_SCHEMA']);
  assert.deepEqual(codes(validateRegister({ claims: ['text'] })), ['CLAIM_SCHEMA']);
});

test('CLAIM_SCHEMA: unbekannter Schlüssel in einer Aussage', () => {
  const befunde = validateRegister({ claims: [{ ...FAKT, notiz: 'x' }] });
  assert.deepEqual(codes(befunde), ['CLAIM_SCHEMA']);
  assert.match(befunde[0].detail, /notiz/);
});

test('CLAIM_SCHEMA: fehlende Pflichtschlüssel', () => {
  for (const schluessel of ['id', 'text_de', 'kind', 'state']) {
    const aussage = { ...QUALI };
    delete aussage[schluessel];
    assert.ok(codes(validateRegister({ claims: [aussage] })).includes('CLAIM_SCHEMA'), schluessel);
  }
});

test('CLAIM_SCHEMA: falsche Typen und Werte', () => {
  const fehlerhaft = [
    { ...QUALI, id: 7 },
    { ...QUALI, id: 'mit Leerzeichen' },
    { ...QUALI, text_de: '   ' },
    { ...QUALI, text_de: 12 },
    { ...QUALI, kind: 'meinung' },
    { ...QUALI, state: 'vielleicht' },
    { ...QUALI, approver: 5 },
    { ...FAKT, source_url: 5 },
    { ...FAKT, archive_hash: 5 },
  ];
  for (const aussage of fehlerhaft) {
    assert.ok(codes(validateRegister({ claims: [aussage] })).includes('CLAIM_SCHEMA'), aussage.id);
  }
});

test('CLAIM_SCHEMA: doppelte id', () => {
  const befunde = validateRegister({ claims: [QUALI, { ...QUALI, text_de: 'Zweiter Text.' }] });
  assert.deepEqual(codes(befunde), ['CLAIM_SCHEMA']);
  assert.match(befunde[0].detail, /doppelte id quali-1/);
});

test('CLAIM_SCHEMA: qualitative Aussage mit unvollständiger oder ungültiger Quelle', () => {
  const teilweise = { ...QUALI, source_url: 'https://www.example.org/bericht' };
  assert.deepEqual(codes(validateRegister({ claims: [teilweise] })), ['CLAIM_SCHEMA']);
  const http = { ...QUALI, ...QUELLE, source_url: 'http://www.example.org/bericht' };
  assert.deepEqual(codes(validateRegister({ claims: [http] })), ['CLAIM_SCHEMA']);
});

test('CLAIM_NO_SOURCE: fact und third-party ohne Quelle', () => {
  const ohne = { ...FAKT };
  delete ohne.source_url;
  delete ohne.source_retrieved;
  delete ohne.archive_hash;
  assert.deepEqual(codes(validateRegister({ claims: [ohne] })), ['CLAIM_NO_SOURCE']);
  const dritt = { ...DRITT };
  delete dritt.archive_hash;
  assert.deepEqual(codes(validateRegister({ claims: [dritt] })), ['CLAIM_NO_SOURCE']);
});

test('CLAIM_NO_SOURCE: ungültige Quellenangaben bei fact', () => {
  const fälle = [
    { source_url: 'http://www.example.org/bericht' },
    { source_url: 'https://' },
    { source_retrieved: '2026-02-30' },
    { source_retrieved: '2026-13-45' },
    { source_retrieved: '2026-1-5' },
    { archive_hash: 'abc' },
    { archive_hash: 'AB'.repeat(32) },
  ];
  for (const fall of fälle) {
    const aussage = { ...FAKT, ...fall };
    assert.deepEqual(
      codes(validateRegister({ claims: [aussage] })),
      ['CLAIM_NO_SOURCE'],
      JSON.stringify(fall),
    );
  }
});

test('CLAIM_UNAPPROVED: approved oder published nur mit approver „Product Owner“', () => {
  const ohneKey = { ...QUALI };
  delete ohneKey.approver;
  assert.deepEqual(codes(validateRegister({ claims: [ohneKey] })), ['CLAIM_UNAPPROVED']);
  for (const freigabe of [
    '',
    '  ',
    'Redaktion',
    'product owner',
    'Product Owner ',
    'Product-Owner',
  ]) {
    const aussage = { ...QUALI, approver: freigabe };
    assert.deepEqual(
      codes(validateRegister({ claims: [aussage] })),
      ['CLAIM_UNAPPROVED'],
      freigabe,
    );
  }
  const veroeffentlicht = { ...DRITT, approver: 'Redaktion' };
  assert.deepEqual(codes(validateRegister({ claims: [veroeffentlicht] })), ['CLAIM_UNAPPROVED']);
});

test('CLAIM_UNAPPROVED: approver als Zahl bei freigegebener Aussage', () => {
  const befunde = validateRegister({ claims: [{ ...QUALI, approver: 5 }] });
  assert.deepEqual(codes(befunde).sort(), ['CLAIM_SCHEMA', 'CLAIM_UNAPPROVED']);
});

test('CLAIM_UNAPPROVED: draft und in_review gehören nicht ins öffentliche Register', () => {
  assert.deepEqual(codes(validateRegister({ claims: [ENTWURF] })), ['CLAIM_UNAPPROVED']);
  const pruefung = { ...ENTWURF, id: 'pruefung-1', state: 'in_review' };
  assert.deepEqual(codes(validateRegister({ claims: [pruefung] })), ['CLAIM_UNAPPROVED']);
});

test('zurückgezogene Aussage braucht keinen approver', () => {
  assert.deepEqual(validateRegister({ claims: [ALT] }), []);
  assert.deepEqual(validateRegister({ claims: [{ ...ALT, approver: 'Redaktion' }] }), []);
});

test('qualifizierteIds: nur freigegebene fact- und qualitative-Aussagen', () => {
  const register = { claims: [FAKT, DRITT, QUALI, ALT, ENTWURF, null] };
  assert.deepEqual(qualifizierteIds(register), ['fakt-1', 'quali-1']);
  assert.deepEqual(qualifizierteIds(undefined), []);
});

test('parseRegister: gültiges JSON, doppelter Schlüssel und Syntaxfehler', () => {
  assert.deepEqual(parseRegister('{"claims":[]}'), { claims: [] });
  assert.throws(() => parseRegister('{"claims":[],"claims":[]}'), /CLAIM_SCHEMA: .*doppelter/);
  assert.throws(() => parseRegister('{'), /CLAIM_SCHEMA/);
});

// --- Verweise -----------------------------------------------------------------------------------

test('findClaimRefs liest IDs in Anführungszeichen und ohne sie, in Dokumentreihenfolge', () => {
  const html = seite(
    `<span data-claim="fakt-1">a</span><p data-claim='quali-1'>b</p><i data-claim=dritt-1>c</i>`,
  );
  assert.deepEqual(findClaimRefs(html), ['fakt-1', 'quali-1', 'dritt-1']);
  assert.deepEqual(findClaimRefs('<p>ohne Verweis</p>'), []);
});

test('checkRefs: bekannte freigegebene IDs ohne Befund, Dubletten einmal gemeldet', () => {
  assert.deepEqual(checkRefs(['fakt-1', 'quali-1', 'dritt-1', 'fakt-1'], GUELTIG), []);
});

test('CLAIM_UNKNOWN: unbekannte ID, einmal gemeldet', () => {
  const befunde = checkRefs(['gibt-es-nicht', 'gibt-es-nicht'], GUELTIG);
  assert.deepEqual(codes(befunde), ['CLAIM_UNKNOWN']);
  assert.equal(befunde[0].detail, 'gibt-es-nicht');
});

test('CLAIM_UNKNOWN: ohne Register (ungültige Eingabe) und mit leeren Einträgen', () => {
  assert.deepEqual(codes(checkRefs(['fakt-1'], undefined)), ['CLAIM_UNKNOWN']);
  assert.deepEqual(codes(checkRefs(['fakt-1'], { claims: [null, 'x'] })), ['CLAIM_UNKNOWN']);
  assert.deepEqual(codes(checkRefs(['fakt-1'], { claims: [null, FAKT] })), []);
});

test('CLAIM_UNAPPROVED: Verweis auf zurückgezogene oder nicht freigegebene Aussage', () => {
  const befunde = checkRefs(['alt-1', 'entwurf-1'], { claims: [ALT, ENTWURF] });
  assert.deepEqual(codes(befunde), ['CLAIM_UNAPPROVED', 'CLAIM_UNAPPROVED']);
  assert.match(befunde[0].detail, /retired/);
});

// --- lintDist -----------------------------------------------------------------------------------

test('lintDist: gültiges Register, saubere Seiten und Textdateien ohne Befund', async () => {
  const fs = dateien({
    '/dist/index.html': seite(
      '<span data-claim="fakt-1">Die Anlage speichert 90 % der Energie.</span>',
    ),
    '/dist/technologie/index.html': seite('<span data-claim="quali-1">leise</span>'),
    '/dist/_astro/app.js': 'const x = 1;',
    '/dist/robots.txt': 'User-agent: *',
    '/dist/logo.png': 'klimaneutral',
  });
  assert.deepEqual(await lintDist('/dist', GUELTIG, fs), []);
});

test('lintDist: Verweise auf unbekannte oder nicht freigegebene Aussagen, mit Datei', async () => {
  const fs = dateien({
    '/dist/index.html': seite('<span data-claim="gibt-es-nicht">x</span>'),
    '/dist/team/index.html': seite('<span data-claim="alt-1">x</span>'),
  });
  const befunde = await lintDist('/dist', GUELTIG, fs);
  assert.deepEqual(
    befunde.map((b) => [b.code, b.detail.split(':')[0]]),
    [
      ['CLAIM_UNKNOWN', 'index.html'],
      ['CLAIM_UNAPPROVED', 'team/index.html'],
    ],
  );
});

test('lintDist: verbotene Begriffe in Textdateien werden mit Datei gemeldet', async () => {
  const fs = dateien({
    '/dist/robots.txt': 'Hinweis: klimaneutral',
    '/dist/sitemap.xml': '<x>Nachhaltig</x>',
    '/dist/manifest.webmanifest': '{"name":"Grüne Seite"}',
    '/dist/app.json': '{"a":"umweltfreundlich"}',
    '/dist/app.js': 'const t = "emissionsfrei";',
    '/dist/app.mjs': 'const t = "netto-null";',
    '/dist/app.css': '/* 100% recycelbar */',
    '/dist/logo.svg': '<text>ökologisch</text>',
  });
  const befunde = await lintDist('/dist', GUELTIG, fs);
  assert.equal(befunde.length, TEXTDATEIEN.length);
  assert.ok(befunde.every((b) => b.code === 'FORBIDDEN_TERM'));
  assert.ok(befunde.some((b) => b.detail.startsWith('robots.txt: „klimaneutral“')));
  assert.ok(befunde.some((b) => b.detail.startsWith('manifest.webmanifest: „grün“')));
});

test('lintDist: alle Textendungen werden geprüft, Binärdateien nicht', async () => {
  const tabelle = {};
  for (const endung of TEXTDATEIEN) tabelle[`/dist/datei${endung}`] = 'klimaneutral';
  tabelle['/dist/bild.png'] = 'klimaneutral';
  tabelle['/dist/schrift.woff2'] = 'klimaneutral';
  const befunde = await lintDist('/dist', GUELTIG, dateien(tabelle));
  assert.equal(befunde.length, TEXTDATEIEN.length);
});

test('lintDist: verbotene Begriffe im HTML selbst werden hier nicht gemeldet (das prüft der Browser-Test)', async () => {
  const fs = dateien({ '/dist/index.html': seite('<p>klimaneutral nachhaltig</p>') });
  assert.deepEqual(await lintDist('/dist', GUELTIG, fs), []);
});

test('lintDist: ungültiges Register meldet Schemafehler und prüft die Textdateien trotzdem', async () => {
  const fs = dateien({ '/dist/robots.txt': 'nachhaltig' });
  const befunde = await lintDist('/dist', { claims: [{ id: 'x' }] }, fs);
  assert.ok(codes(befunde).includes('CLAIM_SCHEMA'));
  assert.ok(codes(befunde).includes('FORBIDDEN_TERM'));
});

test('lintDist: Entwurf im Register wird gemeldet', async () => {
  const fs = dateien({ '/dist/index.html': seite('<p>ok</p>') });
  const befunde = await lintDist('/dist', { claims: [ENTWURF] }, fs);
  assert.deepEqual(codes(befunde), ['CLAIM_UNAPPROVED']);
});

test('lintDist: ohne Ordner- und Dateifunktion nutzt sie das echte Dateisystem', async () => {
  const wurzel = mkdtempSync(join(tmpdir(), 'claims-lint-'));
  wurzeln.push(wurzel);
  writeFileSync(join(wurzel, 'hinweis.txt'), 'klimaneutral');
  const befunde = await lintDist(wurzel, GUELTIG);
  assert.deepEqual(codes(befunde), ['FORBIDDEN_TERM']);
});

// --- main ---------------------------------------------------------------------------------------

test('main: gültig ohne Befund gibt 0 und eine Zusammenfassung aus', async () => {
  const prot = protokoll();
  const fs = dateien({
    '/register.json': JSON.stringify(GUELTIG),
    '/dist/index.html': seite('<p>Text</p>'),
  });
  const code = await main({
    argv: ['/dist'],
    registerPfad: '/register.json',
    readdir: fs.readdir,
    readFile: fs.readFile,
    log: prot,
  });
  assert.equal(code, 0);
  assert.match(prot.meldungen.log[0], /4 Einträge, keine Befunde/);
});

test('main: Befunde geben 1 und je Befund eine Fehlerzeile', async () => {
  const prot = protokoll();
  const fs = dateien({
    '/register.json': JSON.stringify(GUELTIG),
    '/dist/index.html': seite('<span data-claim="x">y</span>'),
    '/dist/robots.txt': 'nachhaltig',
  });
  const code = await main({
    argv: ['/dist'],
    registerPfad: '/register.json',
    readdir: fs.readdir,
    readFile: fs.readFile,
    log: prot,
  });
  assert.equal(code, 1);
  assert.equal(prot.meldungen.error.length, 2);
  assert.match(prot.meldungen.error[0], /^CLAIM_UNKNOWN/);
  assert.match(prot.meldungen.error[1], /^FORBIDDEN_TERM/);
});

test('main: Register mit doppeltem Schlüssel gibt 1 mit CLAIM_SCHEMA', async () => {
  const prot = protokoll();
  const fs = dateien({ '/register.json': '{"claims":[],"claims":[]}' });
  const code = await main({ registerPfad: '/register.json', readFile: fs.readFile, log: prot });
  assert.equal(code, 1);
  assert.match(prot.meldungen.error[0], /CLAIM_SCHEMA/);
});

test('main: fehlende Registerdatei gibt 1 mit Fehlermeldung', async () => {
  const prot = protokoll();
  const fs = dateien({});
  assert.equal(await main({ registerPfad: '/fehlt.json', readFile: fs.readFile, log: prot }), 1);
  assert.match(prot.meldungen.error[0], /ENOENT/);
});

test('main: ohne argv prüft main den Standard-Ordner (hier leer, also 0)', async () => {
  const prot = protokoll();
  const fs = dateien({ '/register.json': JSON.stringify({ claims: [] }) });
  const code = await main({
    registerPfad: '/register.json',
    readdir: fs.readdir,
    readFile: fs.readFile,
    log: prot,
  });
  assert.equal(code, 0);
});

test('readRegister liest eine Datei über die austauschbare Lesefunktion', async () => {
  const fs = dateien({ '/r.json': '{"claims":[]}' });
  assert.deepEqual(await readRegister('/r.json', { readFile: fs.readFile }), { claims: [] });
});

test('Aufruf als Skript: Befunde setzen den Exit-Code auf 1, saubere Ordner auf 0', () => {
  const wurzel = mkdtempSync(join(tmpdir(), 'claims-cli-'));
  wurzeln.push(wurzel);
  const skript = fileURLToPath(new URL('./claims-lint.mjs', import.meta.url));
  const leer = spawnSync(process.execPath, [skript, wurzel], { encoding: 'utf8' });
  assert.equal(leer.status, 0, leer.stderr);

  writeFileSync(join(wurzel, 'hinweis.txt'), 'klimaneutral');
  const befund = spawnSync(process.execPath, [skript, wurzel], { encoding: 'utf8' });
  assert.equal(befund.status, 1);
  assert.match(befund.stderr, /FORBIDDEN_TERM/);
});
