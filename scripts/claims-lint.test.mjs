// Tests der Aussagen-Prüfung: ein Fixture je Fehlerart, ein gültiges Register und die Seitenprüfung
// über austauschbare Dateifunktionen (kein echtes dist nötig).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  validateRegister,
  findClaimRefs,
  checkRefs,
  findForbiddenTerms,
  decodeEntities,
  scanPage,
  lintDist,
  parseRegister,
  readRegister,
  main,
  REGISTER_PFAD,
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

/** Ein Fehlercode muss in der Liste vorkommen. */
function codes(befunde) {
  return befunde.map((b) => b.code);
}

/**
 * Dateifunktionen aus einer Tabelle (absoluter Pfad -> Inhalt). readdir liefert die direkten Einträge eines Ordners,
 * readFile liest eine Datei; fehlende Dateien werfen wie der echte Dateizugriff.
 */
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

/** Eine Seite mit dem gegebenen Inhalt im <body>. */
function seite(inhalt, kopf = '') {
  return `<!doctype html><html lang="de"><head><title>Test</title>${kopf}</head><body>${inhalt}</body></html>`;
}

// --- validateRegister: gültige Eingabe ----------------------------------------------------------

test('gültiges Register ohne Befund', () => {
  assert.deepEqual(validateRegister(GUELTIG), []);
  assert.deepEqual(validateRegister({ claims: [] }), []);
});

test('Das Register im Repository ist gültig und leer', async () => {
  const register = await readRegister();
  assert.deepEqual(register, { claims: [] });
  assert.deepEqual(validateRegister(register), []);
  assert.equal(REGISTER_PFAD.endsWith('content/claims.json'), true);
});

// --- CLAIM_SCHEMA ------------------------------------------------------------------------------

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

// --- CLAIM_NO_SOURCE ----------------------------------------------------------------------------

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

// --- CLAIM_UNAPPROVED ---------------------------------------------------------------------------

test('CLAIM_UNAPPROVED: approved oder published ohne approver', () => {
  const ohneKey = { ...QUALI };
  delete ohneKey.approver;
  assert.deepEqual(codes(validateRegister({ claims: [ohneKey] })), ['CLAIM_UNAPPROVED']);
  const leer = { ...QUALI, approver: '  ' };
  assert.deepEqual(codes(validateRegister({ claims: [leer] })), ['CLAIM_UNAPPROVED']);
  const veroeffentlicht = { ...DRITT, approver: '' };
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
});

test('parseRegister: gültiges JSON, doppelter Schlüssel und Syntaxfehler', () => {
  assert.deepEqual(parseRegister('{"claims":[]}'), { claims: [] });
  assert.throws(() => parseRegister('{"claims":[],"claims":[]}'), /CLAIM_SCHEMA: .*doppelter/);
  assert.throws(() => parseRegister('{'), /CLAIM_SCHEMA/);
});

// --- Verweise: findClaimRefs und checkRefs ------------------------------------------------------

test('findClaimRefs liest IDs in Anführungszeichen und ohne sie, in Dokumentreihenfolge', () => {
  const html = seite(
    `<span data-claim="fakt-1">a</span><p data-claim='quali-1'>b</p><i data-claim=dritt-1>c</i>`,
  );
  assert.deepEqual(findClaimRefs(html), ['fakt-1', 'quali-1', 'dritt-1']);
});

test('findClaimRefs ignoriert Verweise in Kommentaren, Skripten und Stilen', () => {
  const html = seite(
    `<!-- <span data-claim="a"> --><script>var x='<i data-claim="b">';</script><style>i[data-claim="c"]{}</style><span data-claim="d">x</span>`,
  );
  assert.deepEqual(findClaimRefs(html), ['d']);
});

test('findClaimRefs erkennt Großschreibung bei Tags und Attributen', () => {
  assert.deepEqual(findClaimRefs(seite('<SPAN DATA-CLAIM="fakt-1">x</SPAN>')), ['fakt-1']);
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
  const register = { claims: [ALT, ENTWURF] };
  const befunde = checkRefs(['alt-1', 'entwurf-1'], register);
  assert.deepEqual(codes(befunde), ['CLAIM_UNAPPROVED', 'CLAIM_UNAPPROVED']);
  assert.match(befunde[0].detail, /retired/);
});

// --- Entitäten und Text ------------------------------------------------------------------------

test('decodeEntities: benannte, numerische und unbekannte Entitäten', () => {
  assert.equal(
    decodeEntities('&uuml;&#252;&#xFC;&amp;&lt;&gt;&quot;&apos;&nbsp;'),
    'üüü&<>"\'\u00a0',
  );
  assert.equal(decodeEntities('&foo; &constructor; &#x110000;'), '&foo; &constructor; �');
  assert.equal(decodeEntities('&sup2;&sub2;&shy;'), '²₂­');
  assert.equal(
    decodeEntities('&Auml;&Ouml;&Uuml;&auml;&ouml;&szlig;&euro;&ndash;&mdash;&middot;'),
    'ÄÖÜäöß€–—·',
  );
});

test('scanPage: Text über Tag-Grenzen, Void-Elemente und verschachtelte Verweise', () => {
  const seiteText = scanPage(
    '<p>kli<b>maneutral</b><br/><img src="x.png"><span data-claim="fakt-1"><i>innen</i></span> außen</p>',
  );
  // Inline-Tags trennen nicht; <p>, <br> und <img> trennen mit einem Abstand.
  assert.equal(seiteText.text.trim(), 'klimaneutral  innen außen');
  assert.equal(seiteText.owners[seiteText.text.indexOf('k')], null);
  assert.equal(seiteText.owners[seiteText.text.indexOf('innen')], 'fakt-1');
  assert.equal(seiteText.owners[seiteText.text.indexOf('außen')], null);
  assert.equal(seiteText.owners.length, seiteText.text.length);
});

test('scanPage: schließende Tags ohne Öffnung und unvollständige Verschachtelung', () => {
  const ergebnis = scanPage('</div><span data-claim="fakt-1"><b>x</span>y');
  assert.equal(ergebnis.text.trim(), 'xy');
  assert.equal(ergebnis.owners[ergebnis.text.indexOf('x')], 'fakt-1');
  assert.equal(ergebnis.owners[ergebnis.text.indexOf('y')], null);
});

test('scanPage: Attributwerte mit > und Schrägstrich am Ende ohne Stapel', () => {
  const ergebnis = scanPage('<a title="a > b" href="/x/">Link</a>');
  assert.equal(ergebnis.text, 'Link');
  assert.equal(scanPage('<p>a<br/>b</p>').text.trim(), 'a b');
});

test('scanPage: Meta-Inhalt zählt als Text, andere Attribute nicht', () => {
  const ergebnis = scanPage(
    '<meta name="description" content="Ein &amp; Test"><img alt="klimaneutral">',
  );
  assert.equal(ergebnis.text.trim(), 'Ein & Test');
  assert.equal(scanPage('<meta name="x">').text.trim(), '');
});

test('scanPage: Surrogatpaare bleiben in der Zuordnung ausgerichtet', () => {
  const ergebnis = scanPage('😀<span data-claim="fakt-1">x</span>');
  assert.equal(ergebnis.owners.length, ergebnis.text.length);
  assert.equal(ergebnis.owners[ergebnis.text.length - 1], 'fakt-1');
});

// --- findForbiddenTerms -------------------------------------------------------------------------

test('FORBIDDEN_TERM: verschiedene Schreibweisen aller verbotenen Begriffe', () => {
  const begriffe = [
    'klimaneutral',
    'Klimaneutral',
    'KLIMANEUTRALE',
    'CO2-neutral',
    'CO₂-neutral',
    'CO2 neutral',
    'CO&sup2;-neutral',
    'umweltfreundlich',
    'umweltfreundliche',
    'grün',
    'Grüne',
    'grüner',
    'grünes',
    'grünen',
    'grünem',
    'nachhaltig',
    'Nachhaltigkeit',
    'Zukunftsnachhaltig',
    'ökologisch',
    'Ökologische',
    'oekologisch',
    'emissionsfrei',
    'emissionsfreien',
    '100 % recycelbar',
    '100% recyclebar',
    '100&nbsp;%&nbsp;recycelbar',
    '100 Prozent recycelbar',
    'Netto-Null',
    'Netto Null',
    'Nettonull',
  ];
  for (const begriff of begriffe) {
    const funde = findForbiddenTerms(seite(`<p>${begriff}</p>`), GUELTIG);
    assert.equal(funde.length, 1, begriff);
    assert.equal(funde[0].term.length > 0, true, begriff);
  }
});

test('FORBIDDEN_TERM: Blockgrenze trennt Wörter, Inline-Tag nicht', () => {
  assert.equal(findForbiddenTerms('<h1>Haus</h1><p>grün</p>', GUELTIG).length, 1);
  assert.equal(findForbiddenTerms('<title>Test</title><p>Grüne Anlage</p>', GUELTIG).length, 1);
  assert.deepEqual(findForbiddenTerms('<p>Mit<b>grün</b> gemeint</p>', GUELTIG), []);
});

test('FORBIDDEN_TERM: grün nur als Adjektiv, nicht in Zusammensetzungen', () => {
  assert.deepEqual(findForbiddenTerms(seite('<p>Grünfläche und Greenwashing</p>'), GUELTIG), []);
  assert.deepEqual(findForbiddenTerms(seite('<p>Die Grünflächen.</p>'), GUELTIG), []);
});

test('FORBIDDEN_TERM: Entitäten, Trennzeichen und Tags zerlegen das Wort nicht', () => {
  const fälle = [
    'kli&shy;maneutral',
    'kli&#x0ad;maneutral',
    'kli​maneutral',
    'kli<b>maneutral</b>',
    '<span>kli</span><span>maneutral</span>',
    'gr&uuml;n',
    'gr&#252;n',
    'GR&Uuml;N',
    'nach<!-- x -->haltig',
    'Nach<br>haltig',
    'gr<br>ün',
  ];
  for (const fall of fälle) {
    const funde = findForbiddenTerms(seite(`<p>${fall}</p>`), GUELTIG);
    assert.equal(funde.length >= 1, true, fall);
  }
});

test('FORBIDDEN_TERM: verbotener Begriff in script, style und Kommentar zählt nicht', () => {
  const html = seite(
    '<!-- klimaneutral --><script>var t="klimaneutral";</script><style>.grün{}</style><p>Text</p>',
  );
  assert.deepEqual(findForbiddenTerms(html, GUELTIG), []);
});

test('FORBIDDEN_TERM: Alt-Text, Titel-Attribut und sichtbarer Titel', () => {
  assert.deepEqual(findForbiddenTerms(seite('<img alt="klimaneutral" src="x.png">'), GUELTIG), []);
  const titel = findForbiddenTerms(
    `<!doctype html><html><head><title>Nachhaltig</title></head><body></body></html>`,
    GUELTIG,
  );
  assert.equal(titel.length, 1);
});

test('FORBIDDEN_TERM: im Meta-Inhalt (Beschreibung) gemeldet', () => {
  const html = seite('', '<meta name="description" content="Nachhaltig &amp; sauber">');
  const funde = findForbiddenTerms(html, GUELTIG);
  assert.equal(funde.length, 1);
  assert.equal(funde[0].term, 'Nachhaltig');
});

test('FORBIDDEN_TERM: erlaubt innerhalb einer freigegebenen Fakt- oder qualitativen Aussage', () => {
  const fakt = seite('<p><span data-claim="fakt-1">Die Anlage ist klimaneutral.</span></p>');
  assert.deepEqual(findForbiddenTerms(fakt, GUELTIG), []);
  const quali = seite('<p><span data-claim="quali-1">Ein nachhaltiger Betrieb.</span></p>');
  assert.deepEqual(findForbiddenTerms(quali, GUELTIG), []);
});

test('FORBIDDEN_TERM: nicht erlaubt bei third-party, zurückgezogenen, nicht freigegebenen oder unbekannten Aussagen', () => {
  const register = { claims: [DRITT, ALT, ENTWURF] };
  for (const id of ['dritt-1', 'alt-1', 'entwurf-1', 'gibt-es-nicht']) {
    const html = seite(`<span data-claim="${id}">klimaneutral</span>`);
    assert.equal(findForbiddenTerms(html, register).length, 1, id);
  }
});

test('FORBIDDEN_TERM: außerhalb des Verweises oder über zwei Verweise hinweg gemeldet', () => {
  assert.equal(
    findForbiddenTerms(seite('<span data-claim="fakt-1">x</span> klimaneutral'), GUELTIG).length,
    1,
  );
  assert.equal(
    findForbiddenTerms(seite('kli<span data-claim="fakt-1">maneutral</span>'), GUELTIG).length,
    1,
  );
  const zwei = seite(
    '<span data-claim="fakt-1">kli</span><span data-claim="quali-1">maneutral</span>',
  );
  assert.equal(findForbiddenTerms(zwei, GUELTIG).length, 1);
});

test('FORBIDDEN_TERM: innerster Verweis zählt; ohne eigenen Verweis gilt der äußere', () => {
  const innen = seite('<span data-claim="fakt-1"><b>klimaneutral</b></span>');
  assert.deepEqual(findForbiddenTerms(innen, GUELTIG), []);
  const nicht = seite(
    '<span data-claim="dritt-1"><span data-claim="fakt-1">klimaneutral</span></span>',
  );
  assert.deepEqual(findForbiddenTerms(nicht, GUELTIG), []);
});

test('FORBIDDEN_TERM: Funde sind nach Position sortiert', () => {
  const funde = findForbiddenTerms(seite('<p>nachhaltig und klimaneutral</p>'), GUELTIG);
  assert.deepEqual(
    funde.map((f) => f.regel),
    ['nachhaltig', 'klimaneutral'],
  );
});

test('FORBIDDEN_TERM: ohne Register (ungültige Eingabe) gilt jeder Treffer als verboten', () => {
  assert.equal(
    findForbiddenTerms(seite('<span data-claim="fakt-1">klimaneutral</span>'), undefined).length,
    1,
  );
});

// --- lintDist -----------------------------------------------------------------------------------

test('lintDist: gültiges Register und saubere Seiten ohne Befund', async () => {
  const fs = dateien({
    '/dist/index.html': seite(
      '<span data-claim="fakt-1">Die Anlage speichert 90 % der Energie.</span>',
    ),
    '/dist/technologie/index.html': seite('<span data-claim="fakt-1">klimaneutral</span>'),
    '/dist/_astro/app.js': 'const klimaneutral = 1;',
  });
  assert.deepEqual(await lintDist('/dist', GUELTIG, fs), []);
});

test('lintDist: Befunde nennen Datei, Code und Begriff', async () => {
  const fs = dateien({
    '/dist/index.html': seite('<span data-claim="gibt-es-nicht">x</span>'),
    '/dist/markt/index.html': seite('<p>Klima&shy;neutral heute</p>'),
    '/dist/team/index.html': seite('<span data-claim="alt-1">x</span>'),
  });
  const befunde = await lintDist('/dist', GUELTIG, fs);
  assert.deepEqual(
    befunde.map((b) => [b.code, b.detail.split(':')[0]]),
    [
      ['CLAIM_UNKNOWN', 'index.html'],
      ['FORBIDDEN_TERM', 'markt/index.html'],
      ['CLAIM_UNAPPROVED', 'team/index.html'],
    ],
  );
  assert.match(befunde[1].detail, /Klima.*neutral/);
});

test('lintDist: ungültiges Register meldet Schemafehler und prüft die Seiten trotzdem', async () => {
  const fs = dateien({ '/dist/index.html': seite('<p>nachhaltig</p>') });
  const befunde = await lintDist('/dist', { claims: [{ id: 'x' }] }, fs);
  assert.ok(codes(befunde).includes('CLAIM_SCHEMA'));
  assert.ok(codes(befunde).includes('FORBIDDEN_TERM'));
});

test('lintDist: Entwurf im Register wird gemeldet', async () => {
  const fs = dateien({ '/dist/index.html': seite('<p>ok</p>') });
  const befunde = await lintDist('/dist', { claims: [ENTWURF] }, fs);
  assert.deepEqual(codes(befunde), ['CLAIM_UNAPPROVED']);
});

test('lintDist: ohne Ordner-Funktion nutzt sie das echte Dateisystem (leerer Ordner)', async () => {
  const wurzel = mkdtempSync(join(tmpdir(), 'claims-lint-'));
  wurzeln.push(wurzel);
  writeFileSync(join(wurzel, 'seite.html'), seite('<p>klimaneutral</p>'));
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
    '/dist/index.html': seite('<p>nachhaltig</p><span data-claim="x">y</span>'),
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

test('main: fehlende Registerdatei gibt 1 mit CLAIM_SCHEMA', async () => {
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

test('Aufruf als Skript: Befunde setzen den Exit-Code auf 1, saubere Seiten auf 0', () => {
  const wurzel = mkdtempSync(join(tmpdir(), 'claims-cli-'));
  wurzeln.push(wurzel);
  const skript = fileURLToPath(new URL('./claims-lint.mjs', import.meta.url));
  const leer = spawnSync(process.execPath, [skript, wurzel], { encoding: 'utf8' });
  assert.equal(leer.status, 0, leer.stderr);

  writeFileSync(join(wurzel, 'index.html'), seite('<p>klimaneutral</p>'));
  const befund = spawnSync(process.execPath, [skript, wurzel], { encoding: 'utf8' });
  assert.equal(befund.status, 1);
  assert.match(befund.stderr, /FORBIDDEN_TERM/);
});
