// Tests der Aussagen-Prüfung: Faltung, Konfusable, Begriffssuche mit ausgewählten Schreibweisen, Dekodierung je
// Dateityp, Befreiung qualifizierter Aussagen, Register und Verweise. Die Browser-Prüfung steht in tests/e2e/.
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
  qualifizierteIds,
  qualifizierteTexte,
  befreiteElemente,
  entferneBefreiteHtml,
  decodeHtmlEntities,
  htmlTextContent,
  htmlZuText,
  decodeJson,
  decodeJs,
  decodeCss,
  dekodiere,
  BINAER_ENDUNGEN,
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

// --- falte und Konfusable -----------------------------------------------------------------------

test('falte: Groß- und Kleinschreibung, Umlaute, ß, æ, œ', () => {
  assert.equal(falte('Grün'), 'grun');
  assert.equal(falte('Ärger Öl Übung'), 'arger ol ubung');
  assert.equal(falte('Straße Æther Œuvre'), 'strasse aether oeuvre');
});

test('falte: NFD-Zerlegung und Kombinationszeichen fallen weg', () => {
  assert.equal(falte('gru\u0308n'), 'grun');
  assert.equal(falte('klima\u0301neutral'), 'klimaneutral');
});

test('falte: LRM, RLM und andere Format- und Unsichtbare Zeichen fallen weg', () => {
  assert.equal(falte('gr\u200fün'), 'grun');
  assert.equal(falte('gr\u200eün'), 'grun');
  assert.equal(falte('kli\u00admaneutral'), 'klimaneutral');
  assert.equal(falte('a\u200bb\u2060c\ufeffd\u2064e'), 'abcde');
});

test('falte: alle Striche werden zu „-“', () => {
  assert.equal(falte('co2–neutral'), 'co2-neutral');
  assert.equal(falte('a—b−c‑d‒e'), 'a-b-c-d-e');
});

test('falte: Kompatibilitätszeichen (Hochzahl, Index, Ligatur) und Leerraum', () => {
  assert.equal(falte('CO₂ ²'), 'co2 2');
  assert.equal(falte('ﬁnal'), 'final');
  assert.equal(falte('a \t\n  b\u00a0c'), 'a b c');
});

test('falte: kyrillische und griechische Konfusable werden auf Latein abgebildet', () => {
  assert.equal(falte('klіmaneutral'), 'klimaneutral'); // Kyrillisches і
  assert.equal(falte('нachhaltig'), 'nachhaltig'); // Kyrillisches н
  assert.equal(falte('Н'), 'h'); // Kyrillisches Н (Großbuchstabe)
  assert.equal(falte('Κ'), 'k'); // Griechisch Κ
  assert.equal(falte('ο α ε ι'), 'o a e i'); // Griechisch ο α ε ι
  assert.equal(falte('оаеі'), 'oaei'); // Kyrillisch о а е і
  assert.equal(falte('ԁ'), 'd');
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

test('Trennzeichen und Leerraum zwischen den Teilen zählen nicht (Review-Proben)', () => {
  assert.deepEqual(findeVerboteneBegriffe('klima-neutral'), ['klimaneutral']);
  assert.deepEqual(findeVerboteneBegriffe('klima neutral'), ['klimaneutral']);
  assert.deepEqual(findeVerboteneBegriffe('umwelt-freundlich'), ['umweltfreundlich']);
  assert.deepEqual(findeVerboteneBegriffe('umwelt freundlich'), ['umweltfreundlich']);
  assert.deepEqual(findeVerboteneBegriffe('CO2 - neutral'), ['co2-neutral']);
  assert.deepEqual(findeVerboteneBegriffe('CO2- neutral'), ['co2-neutral']);
  assert.deepEqual(findeVerboteneBegriffe('netto - null'), ['netto-null']);
  assert.deepEqual(findeVerboteneBegriffe('100 %-recycelbar'), ['100 % recycelbar']);
  assert.deepEqual(findeVerboteneBegriffe('vollstaendig recycelbar'), ['vollständig recycelbar']);
  assert.deepEqual(findeVerboteneBegriffe('vollständig recycelbar'), ['vollständig recycelbar']);
});

test('CSS-Verkettung: aneinandergehängte Pseudo-Texte ergeben den Begriff', () => {
  assert.deepEqual(findeVerboteneBegriffe('klima' + 'neutral'), ['klimaneutral']);
});

test('Satzgrenzen: Satzzeichen und Zeilenumbrüche trennen, Striche und Leerraum nicht', () => {
  assert.deepEqual(findeVerboteneBegriffe('Netto. Null Euro'), []);
  assert.deepEqual(findeVerboteneBegriffe('Klima, neutral'), []);
  assert.deepEqual(findeVerboteneBegriffe('Klima\nneutral'), []);
  assert.deepEqual(findeVerboteneBegriffe('Klima; neutral!'), []);
  assert.deepEqual(findeVerboteneBegriffe('klima - neutral'), ['klimaneutral']);
  assert.deepEqual(findeVerboteneBegriffe('Netto - Null'), ['netto-null']);
  assert.deepEqual(findeVerboteneBegriffe('Netto.Null'), []);
});

test('OD-37: getrenntes grün wird bewusst nicht erkannt', () => {
  assert.deepEqual(findeVerboteneBegriffe('gr ün'), []);
});

test('ɡ (U+0261) und һ (U+04BB) werden auf g und h abgebildet', () => {
  assert.equal(falte('ɡ'), 'g');
  assert.equal(falte('һ'), 'h');
  assert.deepEqual(findeVerboteneBegriffe('\u0261ruen'), ['grün']);
  assert.deepEqual(findeVerboteneBegriffe('nac\u04bbhaltig'), ['nachhaltig']);
});

test('Cyrillic і und Н in Begriffen werden erkannt', () => {
  assert.deepEqual(findeVerboteneBegriffe('klіmaneutral'), ['klimaneutral']);
  assert.deepEqual(findeVerboteneBegriffe('нachhaltig'), ['nachhaltig']);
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
    '100% recyclebar',
    '100-prozentig recycelbar',
    '100 Prozent recycelbar',
    '100 % recyclebar',
    '100‑% recycelbar',
    'hundertprozentig recycelbar',
  ];
  for (const fall of fälle) {
    assert.deepEqual(findeVerboteneBegriffe(fall), ['100 % recycelbar'], fall);
  }
});

test('recyclingfähig in beiden Schreibweisen', () => {
  assert.deepEqual(findeVerboteneBegriffe('recyclingfähig'), ['recyclingfähig']);
  assert.deepEqual(findeVerboteneBegriffe('recyclingfaehig'), ['recyclingfähig']);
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
    'gru\u0308n',
    'gr\u200fün',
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
    'Grünkohl',
    'Gruendung',
  ]) {
    assert.deepEqual(findeVerboteneBegriffe(wort), [], wort);
  }
  assert.deepEqual(findeVerboteneBegriffe('Gründer der Grünfläche'), []);
});

test('mehrere Treffer je Text, Stämme vor grün gemeldet', () => {
  assert.deepEqual(findeVerboteneBegriffe('nachhaltig und klimaneutral, klimaneutral'), [
    'klimaneutral',
    'klimaneutral',
    'nachhaltig',
  ]);
  assert.deepEqual(findeVerboteneBegriffe('kein Treffer hier'), []);
  assert.deepEqual(findeVerboteneBegriffe('Grüne nachhaltig'), ['nachhaltig', 'grün']);
});

test('Rohtext wird intern gefaltet', () => {
  assert.deepEqual(findeVerboteneBegriffe('Gr\u00fcn'), ['grün']);
});

// --- Laufzeit -----------------------------------------------------------------------------------

/**
 * Laufzeit linear statt fester Millisekunden: Die vierfache Eingabe darf höchstens zehnmal so lange dauern
 * (quadratisch wäre etwa sechzehnmal), und die große Eingabe bleibt unter 5 s. Feste Grenzen wie 500 ms scheitern
 * auf langsameren CI-Rechnern mit Abdeckungsmessung, ohne dass sich der Code geändert hat.
 */
function pruefeLinear(erzeuge, pruefe) {
  // Je Größe dreimal messen und den schnellsten Lauf nehmen: Einzelne GC-Pausen verfälschen das Verhältnis sonst.
  const miss = (n) => {
    const text = erzeuge(n);
    let best = Infinity;
    for (let lauf = 0; lauf < 3; lauf += 1) {
      const start = performance.now();
      pruefe(findeVerboteneBegriffe(text));
      best = Math.min(best, performance.now() - start);
    }
    return best;
  };
  miss(1); // Aufwärmen (JIT)
  const klein = Math.max(miss(1), 1);
  const gross = miss(4);
  assert.ok(gross < 5000, `zu langsam: ${gross.toFixed(0)} ms`);
  assert.ok(gross / klein < 10, `nicht linear: ${klein.toFixed(0)} ms → ${gross.toFixed(0)} ms`);
}

test('Laufzeit linear: viele Leerzeichen und Tags nach „co2“', () => {
  pruefeLinear(
    (n) => 'co2' + ' '.repeat(50000 * n) + '<a'.repeat(25000 * n),
    (treffer) => assert.deepEqual(treffer, []),
  );
});

test('Laufzeit linear: langes Wort mit vielen „gru“', () => {
  pruefeLinear(
    (n) => 'a'.repeat(50000 * n) + 'gru'.repeat(12500 * n) + 'x',
    () => {},
  );
});

test('Laufzeit linear: viele Satzzeichen und Zeilenumbrüche', () => {
  pruefeLinear(
    (n) => 'klima.\n'.repeat(25000 * n) + 'neutral',
    (treffer) => assert.deepEqual(treffer, []),
  );
});

test('Laufzeit linear: viele Trennzeichen zwischen Teilen eines Begriffs', () => {
  pruefeLinear(
    (n) => ('klima' + ' - '.repeat(5000 * n) + 'neutral ').repeat(5),
    (treffer) => assert.equal(treffer.length, 5),
  );
});

// --- Dekodierung je Dateityp --------------------------------------------------------------------

test('Entitäten ohne Semikolon werden dekodiert (benannt und numerisch)', () => {
  assert.equal(decodeHtmlEntities('gr&uumln'), 'grün');
  assert.equal(decodeHtmlEntities('gr&#252n'), 'grün');
  assert.equal(decodeHtmlEntities('gr&#xFCn'), 'grün');
  assert.equal(decodeHtmlEntities('&auml'), 'ä');
  assert.deepEqual(findeVerboteneBegriffe(dekodiere('a.html', '<p>gr&uumln</p>')), ['grün']);
});

test('Entitäten: unbekannte, mit Semikolon unbekannte und zu große Werte bleiben oder werden ersetzt', () => {
  assert.equal(decodeHtmlEntities('&foo; &unknown &amp; &#x110000;'), '&foo; &unknown & \ufffd');
  assert.equal(decodeHtmlEntities('&lt;tag&gt;'), '<tag>');
  assert.equal(decodeHtmlEntities('&#65;'), 'A');
});

test('htmlTextContent behält Text nach einem „<“ ohne schließendes „>“', () => {
  assert.equal(htmlTextContent('a<b'), 'ab');
  assert.equal(
    htmlTextContent('Die Anlage speichert 90 % der Energie.< klimaneutral'),
    'Die Anlage speichert 90 % der Energie. klimaneutral',
  );
  assert.equal(htmlTextContent('klimaneutral<3 nachhaltig'), 'klimaneutral3 nachhaltig');
  assert.equal(htmlTextContent('a<b>c'), 'ac');
});

test('htmlTextContent entfernt auch verschachtelte Tag-Reste (<<script>script>)', () => {
  assert.equal(htmlTextContent('a<<script>script>b'), 'ascriptb');
  assert.equal(htmlTextContent('x <scr<b>ipt> y'), 'x ipt y');
});

test('htmlTextContent entfernt Tags ohne Abstand (wie textContent) und dekodiert', () => {
  assert.equal(htmlTextContent('kli<b>maneutral</b> &amp; x'), 'klimaneutral & x');
});

test('htmlZuText trennt Blocktags und verbindet Inline-Tags', () => {
  assert.equal(htmlZuText('<title>Test</title><p>grün</p>').trim(), 'Test  grün');
  assert.equal(htmlZuText('Mit<b>grün</b>').trim(), 'Mitgrün');
  assert.equal(htmlZuText('<p>klima</p><p>neutral</p>').replace(/\s+/g, ''), 'klimaneutral');
});

test('decodeJson: alle Zeichenketten inkl. Schlüssel, Rohtext bei ungültigem JSON', () => {
  assert.equal(
    decodeJson('{"a":"nachhaltig","b":["Grüne", {"c": null, "d": 3}]}'),
    'a\nnachhaltig\nb\nGrüne\nc\nd',
  );
  assert.equal(decodeJson('"text"'), 'text');
  assert.equal(decodeJson('{kaputt'), '{kaputt');
});

test('decodeJson: sehr tiefe Verschachtelung (100000 Ebenen) löst keinen RangeError aus', () => {
  const tief = '['.repeat(100000) + '"nachhaltig"' + ']'.repeat(100000);
  assert.deepEqual(findeVerboteneBegriffe(decodeJson(tief)), ['nachhaltig']);
  const objekt = '{"a":'.repeat(100000) + '"klimaneutral"' + '}'.repeat(100000);
  assert.deepEqual(findeVerboteneBegriffe(decodeJson(objekt)), ['klimaneutral']);
});

test('dekodiere: .map-Dateien werden als JSON gelesen', () => {
  assert.deepEqual(
    findeVerboteneBegriffe(dekodiere('app.js.map', '{"sources":["netto − null"]}')),
    ['netto-null'],
  );
});

test('decodeJs: \\uXXXX, \\u{…} und \\xXX', () => {
  assert.equal(decodeJs('"\\u006bl\\u{69}ma" + "\\x6eeutral"'), '"klima" + "neutral"');
  assert.equal(decodeJs('\\u{110000}'), '\ufffd');
  assert.equal(decodeJs('kein Escape'), 'kein Escape');
});

test('decodeCss: \\hex mit optionalem Leerraum und \\Zeichen', () => {
  assert.equal(decodeCss('"\\6b lima"'), '"klima"');
  assert.equal(decodeCss('"\\6b\tlima"'), '"klima"');
  assert.equal(decodeCss('\\"\\\\'), '"\\');
  assert.equal(decodeCss('\\110000 x'), '\ufffdx');
  assert.equal(decodeCss('plain'), 'plain');
});

test('dekodiere wählt die Dekodierung nach Endung; unbekannte Endungen bleiben roh', () => {
  assert.equal(dekodiere('a.webmanifest', '{"n":"Grüne"}'), 'n\nGrüne');
  assert.equal(dekodiere('a.json', '{"n":"x"}'), 'n\nx');
  assert.equal(dekodiere('a.mjs', '\\u006b'), 'k');
  assert.equal(dekodiere('a.js', '\\x6b'), 'k');
  assert.equal(dekodiere('a.css', '\\6b'), 'k');
  assert.equal(
    dekodiere('a.svg', '<text>kl</text><text>imaneutral</text>').replace(/\s+/g, ''),
    'klimaneutral',
  );
  assert.equal(dekodiere('a.htm', '<p>x</p>').trim(), 'x');
  assert.equal(dekodiere('a.xml', '<x>&uuml;</x>').trim(), 'ü');
  assert.equal(dekodiere('a.txt', '\\u006b'), '\\u006b');
});

// --- Befreiung qualifizierter Aussagen ----------------------------------------------------------

test('qualifizierteIds: nur freigegebene fact und third-party mit „Product Owner“ und Quelle', () => {
  const register = {
    claims: [
      FAKT,
      DRITT,
      QUALI,
      ALT,
      ENTWURF,
      null,
      { ...FAKT, id: 'andere-freigabe', approver: 'Redaktion' },
      {
        ...FAKT,
        id: 'ohne-quelle',
        source_url: undefined,
        source_retrieved: undefined,
        archive_hash: undefined,
      },
      { ...FAKT, id: 'zurueckgezogen', state: 'retired' },
    ],
  };
  assert.deepEqual(qualifizierteIds(register), ['fakt-1', 'dritt-1']);
  assert.deepEqual(qualifizierteIds(undefined), []);
});

test('qualifizierteTexte: ID auf gefalteten text_de', () => {
  const texte = qualifizierteTexte({ claims: [FAKT, QUALI] });
  assert.equal(texte.get('fakt-1'), falte(FAKT.text_de));
  assert.equal(texte.has('quali-1'), false);
});

test('befreiteElemente: positiv nur bei qualifizierter ID und exakt gleichem Text (Groß/Klein egal)', () => {
  const elemente = [
    { id: 'fakt-1', text: 'Die Anlage speichert 90 % der Energie.' },
    { id: 'fakt-1', text: 'DIE ANLAGE SPEICHERT 90 % DER ENERGIE.' },
    { id: 'fakt-1', text: 'Die Anlage speichert 90 % der Energie. Zusatz nachhaltig' },
    { id: 'quali-1', text: 'Die Anlage ist im Betrieb leise.' },
    { id: 'unbekannt', text: 'x' },
  ];
  assert.deepEqual(befreiteElemente(elemente, GUELTIG), [0, 1]);
});

test('befreiteElemente: qualitative Aussagen befreien nie, auch bei gleichem Text', () => {
  const register = { claims: [{ ...QUALI, text_de: 'Die Anlage ist leise.' }] };
  assert.deepEqual(
    befreiteElemente([{ id: 'quali-1', text: 'Die Anlage ist leise.' }], register),
    [],
  );
});

test('entferneBefreiteHtml: exakt gleicher Text wird entfernt, Zusatztext bleibt; Anführungszeichen egal', () => {
  const html =
    '<main data-claim="fakt-1">Die Anlage speichert 90 % der Energie.</main>' +
    "<p data-claim='fakt-1'>Die Anlage speichert 90 % der Energie. Zusatz klimaneutral</p>" +
    '<span data-claim="quali-1">Die Anlage ist im Betrieb leise.</span>';
  const ergebnis = entferneBefreiteHtml(html, GUELTIG);
  assert.equal(ergebnis.includes('Die Anlage speichert 90 % der Energie.</main>'), false);
  assert.ok(ergebnis.includes('Zusatz klimaneutral'));
  assert.ok(ergebnis.includes('quali-1'));
});

test('lintDist: befreiter Text ist kein Befund, Zusatztext im selben Element schon', async () => {
  const fs = dateien({
    '/dist/ok.html': seite(
      '<main data-claim="fakt-1">Die Anlage speichert 90 % der Energie.</main>',
    ),
    '/dist/zusatz.html': seite(
      '<main data-claim="fakt-1">Die Anlage speichert 90 % der Energie. nachhaltig</main>',
    ),
  });
  const befunde = await lintDist('/dist', GUELTIG, fs);
  assert.deepEqual(
    befunde.map((b) => [b.code, b.detail.split(':')[0]]),
    [['FORBIDDEN_TERM', 'zusatz.html']],
  );
});

test('validateRegister: qualitative Aussage mit verbotenem Begriff ist FORBIDDEN_TERM', () => {
  const befunde = validateRegister({
    claims: [{ ...QUALI, text_de: 'Die Anlage ist klimaneutral.' }],
  });
  assert.deepEqual(codes(befunde), ['FORBIDDEN_TERM']);
});

test('validateRegister: fact und third-party dürfen verbotene Begriffe tragen (belegt)', () => {
  assert.deepEqual(
    validateRegister({ claims: [{ ...FAKT, text_de: 'Die Anlage ist klimaneutral.' }] }),
    [],
  );
  assert.deepEqual(
    validateRegister({ claims: [{ ...DRITT, text_de: 'Laut Bericht nachhaltig.' }] }),
    [],
  );
});

// --- validateRegister ---------------------------------------------------------------------------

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

test('lintDist: gültiges Register, saubere Seiten und Dateien ohne Befund', async () => {
  const fs = dateien({
    '/dist/index.html': seite('<span data-claim="quali-1">Die Anlage ist im Betrieb leise.</span>'),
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

test('lintDist: HTML-Text wird geprüft (Tags stripped, Entitäten ohne Semikolon)', async () => {
  const fs = dateien({ '/dist/index.html': seite('<p>gr&uumln</p><p>klima<b>neutral</b></p>') });
  const befunde = await lintDist('/dist', GUELTIG, fs);
  assert.deepEqual(
    befunde.map((b) => b.detail.replace(/^index\.html: /, '')),
    ['„klimaneutral“', '„grün“'],
  );
});

test('lintDist: alle Dateitypen außer Binär werden geprüft', async () => {
  const fs = dateien({
    '/dist/robots.txt': 'Hinweis: klimaneutral',
    '/dist/sitemap.xml': '<x>Nachhaltig</x>',
    '/dist/manifest.webmanifest': '{"name":"Grüne Seite"}',
    '/dist/app.json': '{"a":"umweltfreundlich"}',
    '/dist/app.js': 'const t = "emissionsfrei";',
    '/dist/app.mjs': 'const t = "netto-null";',
    '/dist/app.css': '/* 100% recycelbar */',
    '/dist/logo.svg': '<text>ökologisch</text>',
    '/dist/_headers': 'Notiz: klima neutral',
    '/dist/karte.htm': '<p>nachhaltig</p>',
    '/dist/info.md': 'CO2–neutral',
    '/dist/app.js.map': '{"sources":["netto − null"]}',
  });
  const befunde = await lintDist('/dist', GUELTIG, fs);
  assert.equal(befunde.length, 12);
  assert.ok(befunde.every((b) => b.code === 'FORBIDDEN_TERM'));
  assert.ok(befunde.some((b) => b.detail === 'robots.txt: „klimaneutral“'));
  assert.ok(befunde.some((b) => b.detail === 'manifest.webmanifest: „grün“'));
});

test('lintDist: Binärendungen werden nicht gelesen, aber ihr Name geprüft', async () => {
  const tabelle = {};
  for (const endung of BINAER_ENDUNGEN) tabelle[`/dist/datei${endung}`] = 'klimaneutral';
  tabelle['/dist/nachhaltig.png'] = 'harmlos';
  const befunde = await lintDist('/dist', GUELTIG, dateien(tabelle));
  assert.deepEqual(
    befunde.map((b) => b.detail),
    ['nachhaltig.png (Pfad): „nachhaltig“'],
  );
});

test('lintDist: PDF, Archive und Brotli-Dateien sind UNCHECKED_FILE; Schriften, Bilder und Medien nicht', async () => {
  const fs = dateien({
    '/dist/doc.pdf': 'x',
    '/dist/archiv.zip': 'x',
    '/dist/a.gz': 'x',
    '/dist/b.br': 'x',
    '/dist/font.woff2': 'x',
    '/dist/bild.png': 'x',
    '/dist/film.webm': 'x',
    '/dist/ton.mp3': 'x',
  });
  const befunde = await lintDist('/dist', GUELTIG, fs);
  assert.deepEqual(
    befunde.map((b) => [b.code, b.detail.split(':')[0]]),
    [
      ['UNCHECKED_FILE', 'a.gz'],
      ['UNCHECKED_FILE', 'archiv.zip'],
      ['UNCHECKED_FILE', 'b.br'],
      ['UNCHECKED_FILE', 'doc.pdf'],
    ],
  );
});

test('lintDist: verbotene Begriffe im Pfad (Ordner oder Dateiname) werden gemeldet', async () => {
  const fs = dateien({ '/dist/klimaneutral/info.txt': 'harmlos' });
  const befunde = await lintDist('/dist', GUELTIG, fs);
  assert.deepEqual(
    befunde.map((b) => b.detail),
    ['klimaneutral/info.txt (Pfad): „klimaneutral“'],
  );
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

test('lintDist: unbekannte Dateitypen sind UNCHECKED_FILE (Standard: ablehnen, L1-15)', async () => {
  const fs = dateien({
    '/dist/modul.wasm': 'klimaneutral',
    '/dist/brief.docx': 'harmlos',
    '/dist/LIESMICH': 'harmlos',
    '/dist/_redirects': '/a /b 301',
    '/dist/index.html': '<p>ok</p>',
  });
  const befunde = await lintDist('/dist', GUELTIG, fs);
  assert.deepEqual(befunde.map((b) => [b.code, b.detail.split(':')[0]]).sort(), [
    ['UNCHECKED_FILE', 'LIESMICH'],
    ['UNCHECKED_FILE', 'brief.docx'],
    ['UNCHECKED_FILE', 'modul.wasm'],
  ]);
});

test('lintDist: symbolische Links und Sonderdateien sind UNCHECKED_FILE', async () => {
  const readdir = async () => [
    { name: 'link.html', isDirectory: () => false, isFile: () => false },
    { name: 'index.html', isDirectory: () => false, isFile: () => true },
  ];
  const readFile = async () => '<p>ok</p>';
  const befunde = await lintDist('/dist', GUELTIG, { readdir, readFile });
  assert.deepEqual(
    befunde.map((b) => [b.code, b.detail.split(':')[0]]),
    [['UNCHECKED_FILE', 'link.html']],
  );
});

// --- findeVerboteneBegriffe: englische Begriffe ---------------------------------------------------

test('findeVerboteneBegriffe: englische Umweltbegriffe werden gemeldet', () => {
  assert.deepEqual(findeVerboteneBegriffe('climate neutral'), ['climate neutral']);
  assert.deepEqual(findeVerboteneBegriffe('carbon-neutral production'), ['carbon neutral']);
  assert.deepEqual(findeVerboteneBegriffe('carbon free'), ['carbon free']);
  assert.deepEqual(findeVerboteneBegriffe('climate-friendly'), ['climate friendly']);
  assert.deepEqual(findeVerboteneBegriffe('eco-friendly'), ['eco-friendly']);
  assert.deepEqual(findeVerboteneBegriffe('environmentally friendly'), [
    'environmentally friendly',
  ]);
  assert.deepEqual(findeVerboteneBegriffe('Sustainable recycling'), ['sustainable']);
  assert.deepEqual(findeVerboteneBegriffe('sustainability'), ['sustainable']);
  assert.deepEqual(findeVerboteneBegriffe('ecological'), ['ecological']);
  assert.deepEqual(findeVerboteneBegriffe('emission-free'), ['emission-free']);
  assert.deepEqual(findeVerboteneBegriffe('zero emissions'), ['zero emission']);
  assert.deepEqual(findeVerboteneBegriffe('net zero'), ['net zero']);
  assert.deepEqual(findeVerboteneBegriffe('100 % recyclable'), ['100 % recyclable']);
  assert.deepEqual(findeVerboteneBegriffe('100-percent recyclable'), ['100 % recyclable']);
  assert.deepEqual(findeVerboteneBegriffe('fully recyclable'), ['100 % recyclable']);
  assert.deepEqual(findeVerboteneBegriffe('a green process'), ['green']);
  assert.deepEqual(findeVerboteneBegriffe('greener'), ['green']);
});

test('findeVerboteneBegriffe: englische Wörter ohne Umweltaussage sind kein Treffer', () => {
  assert.deepEqual(findeVerboteneBegriffe('greenhouse'), []);
  assert.deepEqual(findeVerboteneBegriffe('evergreen'), []);
  assert.deepEqual(findeVerboteneBegriffe('carbon. Neutral'), []);
  assert.deepEqual(findeVerboteneBegriffe('recyclable magnets'), []);
  assert.deepEqual(findeVerboteneBegriffe('Recycling permanent magnets is possible'), []);
});
