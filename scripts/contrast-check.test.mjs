import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PAIRS, parseTokens, contrastRatio, checkPairs, main } from './contrast-check.mjs';

const TOKENS_DATEI = fileURLToPath(new URL('../src/styles/tokens.css', import.meta.url));
const ECHTE_TOKENS = readFileSync(TOKENS_DATEI, 'utf8');

/** Sammelt die Ausgaben von main() statt sie auf die Konsole zu schreiben. */
function sammler() {
  const zeilen = { info: [], fehler: [] };
  return {
    zeilen,
    log: { log: (t) => zeilen.info.push(t), error: (t) => zeilen.fehler.push(t) },
  };
}

test('contrastRatio: Schwarz auf Weiß ergibt 21', () => {
  assert.ok(Math.abs(contrastRatio('#000000', '#ffffff') - 21) < 1e-9);
  assert.ok(Math.abs(contrastRatio('#ffffff', '#000000') - 21) < 1e-9);
});

test('contrastRatio: gleiche Farben ergeben 1', () => {
  assert.equal(contrastRatio('#123456', '#123456'), 1);
});

test('contrastRatio: #rgb und #rrggbb sind dieselbe Farbe', () => {
  assert.equal(contrastRatio('#fff', '#000'), contrastRatio('#ffffff', '#000000'));
  assert.equal(contrastRatio('#777', '#888'), contrastRatio('#777777', '#888888'));
});

test('contrastRatio: dunkle Kanäle liegen unterhalb der Schwelle der Linearisierung', () => {
  // #010101 liegt unter 0.03928 und nutzt den linearen Zweig; das Ergebnis gegen Weiß bleibt groß.
  assert.ok(contrastRatio('#010101', '#ffffff') > 20);
});

test('contrastRatio: ungültige Farbe wirft TypeError', () => {
  assert.throws(() => contrastRatio('rot', '#ffffff'), TypeError);
  assert.throws(() => contrastRatio('#ffffff', '#12345'), /Ungültige Farbe/);
});

test('parseTokens: liest #rrggbb und #rgb, ignoriert andere Eigenschaften', () => {
  const css = `
    :root {
      --farbe-lang: #16191d;
      --farbe-kurz: #fff;
      --farbe-text: #000;
      --schrift-text: 'Inter';
      --breite-inhalt: 68rem;
      --farbe-kaputt: rot;
    }`;
  const tokens = parseTokens(css);
  assert.deepEqual(
    [...tokens.entries()],
    [
      ['--farbe-lang', '#16191d'],
      ['--farbe-kurz', '#fff'],
      ['--farbe-text', '#000'],
    ],
  );
});

test('parseTokens: echte tokens.css liefert alle Farben', () => {
  const tokens = parseTokens(ECHTE_TOKENS);
  assert.equal(tokens.get('--farbe-text'), '#16191d');
  assert.equal(tokens.get('--farbe-akzent-hell'), '#f6e9e2');
  assert.equal(tokens.size, 9);
});

test('PAIRS: deckt alle Text- und Linkpaare aus src/ ab', () => {
  const schluessel = PAIRS.map((p) => `${p.fg}|${p.bg}`);
  for (const fg of ['--farbe-text', '--farbe-text-gedaempft', '--farbe-text-leise']) {
    for (const bg of ['--farbe-hintergrund', '--farbe-flaeche']) {
      assert.ok(schluessel.includes(`${fg}|${bg}`), `${fg} auf ${bg} fehlt`);
    }
  }
  for (const fg of ['--farbe-akzent', '--farbe-akzent-dunkel']) {
    for (const bg of ['--farbe-hintergrund', '--farbe-flaeche']) {
      assert.ok(schluessel.includes(`${fg}|${bg}`), `${fg} auf ${bg} fehlt`);
    }
  }
  assert.ok(schluessel.includes('--farbe-text|--farbe-akzent-hell'));
});

test('checkPairs: echte Tokens bestehen alle Paare', () => {
  assert.deepEqual(checkPairs(parseTokens(ECHTE_TOKENS), PAIRS), []);
});

test('checkPairs: niedriger Kontrast ergibt CONTRAST_FAIL', () => {
  const tokens = parseTokens('--farbe-a: #777777; --farbe-b: #888888;');
  const befunde = checkPairs(tokens, [{ fg: '--farbe-a', bg: '--farbe-b' }]);
  assert.equal(befunde.length, 1);
  assert.equal(befunde[0].code, 'CONTRAST_FAIL');
  assert.equal(befunde[0].fg, '--farbe-a');
  assert.equal(befunde[0].bg, '--farbe-b');
  assert.ok(befunde[0].ratio < 4.5);
});

test('checkPairs: unbekannter Token ergibt TOKEN_UNKNOWN, auch für beide Namen', () => {
  const tokens = parseTokens('--farbe-a: #000000;');
  assert.deepEqual(checkPairs(tokens, [{ fg: '--farbe-a', bg: '--farbe-fehlt' }]), [
    { code: 'TOKEN_UNKNOWN', name: '--farbe-fehlt' },
  ]);
  assert.deepEqual(checkPairs(tokens, [{ fg: '--farbe-x', bg: '--farbe-y' }]), [
    { code: 'TOKEN_UNKNOWN', name: '--farbe-x' },
    { code: 'TOKEN_UNKNOWN', name: '--farbe-y' },
  ]);
});

test('checkPairs: Mindestwert ist austauschbar, Standard 4.5', () => {
  const tokens = parseTokens('--farbe-a: #000000; --farbe-b: #ffffff;');
  const paar = [{ fg: '--farbe-a', bg: '--farbe-b' }];
  assert.deepEqual(checkPairs(tokens, paar), []);
  assert.equal(checkPairs(tokens, paar, 22)[0].code, 'CONTRAST_FAIL');
});

test('main: echte tokens.css besteht und liefert 0', () => {
  const { zeilen, log } = sammler();
  assert.equal(main({ log }), 0);
  assert.equal(zeilen.fehler.length, 0);
  assert.equal(zeilen.info.length, PAIRS.length + 1);
  assert.match(zeilen.info[0], /--farbe-text auf --farbe-hintergrund: \d+\.\d{2}:1/);
});

test('main: Befund ergibt 1 und eine Meldung je Befund', () => {
  const css = '--farbe-text: #777777; --farbe-hintergrund: #888888; --farbe-flaeche: #ffffff;';
  const { zeilen, log } = sammler();
  assert.equal(main({ readFile: () => css, log }), 1);
  assert.ok(
    zeilen.fehler.some((z) => z.startsWith('CONTRAST_FAIL: --farbe-text auf --farbe-hintergrund')),
  );
  assert.ok(zeilen.fehler.some((z) => /^Kontrastprüfung: \d+ Befund\(e\)$/.test(z)));
});

test('main: fehlender Token ergibt 1 und TOKEN_UNKNOWN, unbekannte Paare werden nicht ausgegeben', () => {
  const { zeilen, log } = sammler();
  assert.equal(main({ readFile: () => '--farbe-text: #000000;', log }), 1);
  assert.ok(zeilen.fehler.includes('TOKEN_UNKNOWN: --farbe-hintergrund'));
  assert.deepEqual(zeilen.info, []);
});

test('main: fehlende Token-Datei ergibt 1', () => {
  const { zeilen, log } = sammler();
  const readFile = () => {
    throw new Error('ENOENT');
  };
  assert.equal(main({ readFile, log }), 1);
  assert.match(zeilen.fehler[0], /^TOKEN_DATEI_FEHLT: ENOENT/);
});

test('main: liest die feste Datei src/styles/tokens.css', () => {
  const gelesen = [];
  const readFile = (file, enc) => {
    gelesen.push([file, enc]);
    return ECHTE_TOKENS;
  };
  assert.equal(main({ readFile, log: sammler().log }), 0);
  assert.deepEqual(gelesen, [[TOKENS_DATEI, 'utf8']]);
});

test('CLI: node scripts/contrast-check.mjs endet mit 0 auf den echten Tokens', () => {
  const skript = fileURLToPath(new URL('./contrast-check.mjs', import.meta.url));
  const lauf = spawnSync(process.execPath, [skript], { encoding: 'utf8' });
  assert.equal(lauf.status, 0, lauf.stderr);
  assert.match(lauf.stdout, /Kontrastprüfung: alle \d+ Textpaare/);
});
