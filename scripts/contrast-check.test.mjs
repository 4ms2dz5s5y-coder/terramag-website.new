import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  PAIRS,
  parseTokens,
  parseDunkel,
  checkDeklarationen,
  contrastRatio,
  checkPairs,
  main,
} from './contrast-check.mjs';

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

test('PAIRS: enthält die festgelegten Text-, Link- und Knopfpaare (handgepflegte Liste)', () => {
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
    assert.ok(
      schluessel.includes(`--farbe-flaeche|${fg}`),
      `Knopf: --farbe-flaeche auf ${fg} fehlt`,
    );
  }
  assert.ok(schluessel.includes('--farbe-text|--farbe-akzent-hell'));
  for (const bg of ['--farbe-text', '--farbe-text-gedaempft']) {
    assert.ok(
      schluessel.includes(`--farbe-hintergrund|${bg}`),
      `Knopf: --farbe-hintergrund auf ${bg} fehlt`,
    );
  }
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
  // Helles und dunkles Schema: je eine Zeile pro Paar, dazu die Abschlusszeile.
  assert.equal(zeilen.info.length, PAIRS.length * 2 + 1);
  assert.match(zeilen.info[0], /--farbe-text auf --farbe-hintergrund: \d+\.\d{2}:1/);
  assert.ok(zeilen.info.some((z) => /^dunkel: --farbe-text auf --farbe-hintergrund: /.test(z)));
  assert.match(zeilen.info.at(-1), new RegExp(`alle ${PAIRS.length * 2} Textpaare`));
});

test('parseDunkel: liest --dunkel-* unter dem Rollennamen --farbe-*, ignoriert anderes', () => {
  const css = '--dunkel-text: #eee; --dunkel-flaeche: #101010; --farbe-text: #000; --ton-x: #fff;';
  assert.deepEqual(
    [...parseDunkel(css).entries()],
    [
      ['--farbe-text', '#eee'],
      ['--farbe-flaeche', '#101010'],
    ],
  );
});

test('parseDunkel: echte tokens.css enthält ein vollständiges dunkles Schema', () => {
  const dunkel = parseDunkel(ECHTE_TOKENS);
  assert.equal(dunkel.size, 9);
  assert.deepEqual(checkPairs(dunkel, PAIRS), []);
});

const DUNKEL_BLOCK = (inhalt) => `@media (prefers-color-scheme: dark) { :root { ${inhalt} } }`;
const befund = (name, grund) => ({ code: 'TOKEN_DEKLARATION', name, grund });
const ROOT = (inhalt) => `:root { ${inhalt} }`;
const gruende = (css) => checkDeklarationen(css).map((b) => b.grund);

test('checkDeklarationen: erlaubte Formen ergeben keinen Befund', () => {
  assert.deepEqual(
    checkDeklarationen(ROOT('--farbe-text: #000; --farbe-flaeche: #fff; --ton-x: red')),
    [],
  );
  assert.deepEqual(
    checkDeklarationen(
      `:root { --farbe-text: #000; --dunkel-text: #eee; /* --farbe-x: rot; */ }
       ${DUNKEL_BLOCK('--farbe-text: VAR( --dunkel-text )')}`,
    ),
    [],
  );
  assert.deepEqual(checkDeklarationen(ECHTE_TOKENS), []);
});

test('checkDeklarationen: Werte außerhalb des dunklen Blocks nur als Hex, je einmal', () => {
  assert.deepEqual(checkDeklarationen(ROOT('--farbe-text: var(--dunkel-text);')), [
    befund('--farbe-text', 'Wert „var(--dunkel-text)“ nicht erlaubt, nur ein Hex-Wert'),
  ]);
  assert.deepEqual(checkDeklarationen(ROOT('--farbe-akzent: rgb(1 2 3);')), [
    befund('--farbe-akzent', 'Wert „rgb(1 2 3)“ nicht erlaubt, nur ein Hex-Wert'),
  ]);
  assert.deepEqual(checkDeklarationen(ROOT('--dunkel-text: #eee; --dunkel-text: #fff')), [
    befund('--dunkel-text', 'mehr als ein Hex-Wert'),
  ]);
  // Anderer Media-Block zählt nicht als dunkles Schema.
  assert.ok(
    gruende('@media (x) { :root { --farbe-text: var(--dunkel-text) } }').includes(
      'Wert „var(--dunkel-text)“ nicht erlaubt, nur ein Hex-Wert',
    ),
  );
});

test('checkDeklarationen: im dunklen Block nur var(--dunkel-x) für --farbe-x', () => {
  const hell = ':root { --farbe-text: #000; --dunkel-text: #eee; }';
  const grund = (wert) =>
    `Wert „${wert}“ im dunklen Schema nicht erlaubt, nur var(--dunkel-text) für --farbe-*`;
  assert.deepEqual(checkDeklarationen(hell + DUNKEL_BLOCK('--farbe-text: #2a2a2a;')), [
    befund('--farbe-text', grund('#2a2a2a')),
    befund('--farbe-text', 'braucht genau eine Umleitung var(--dunkel-text)'),
  ]);
  assert.deepEqual(checkDeklarationen(hell + DUNKEL_BLOCK('--farbe-text: var(--ton-x);')), [
    befund('--farbe-text', grund('var(--ton-x)')),
    befund('--farbe-text', 'braucht genau eine Umleitung var(--dunkel-text)'),
  ]);
  // Ziel mit anderer Schreibweise ist eine andere Eigenschaft.
  assert.deepEqual(checkDeklarationen(hell + DUNKEL_BLOCK('--farbe-text: var(--DUNKEL-TEXT);')), [
    befund('--farbe-text', grund('var(--DUNKEL-TEXT)')),
    befund('--farbe-text', 'braucht genau eine Umleitung var(--dunkel-text)'),
  ]);
  assert.deepEqual(
    checkDeklarationen(
      hell + DUNKEL_BLOCK('--farbe-text: var(--dunkel-text); --dunkel-text: #111;'),
    ),
    [
      befund(
        '--dunkel-text',
        'Wert „#111“ im dunklen Schema nicht erlaubt, nur var(--dunkel-text) für --farbe-*',
      ),
    ],
  );
  assert.deepEqual(
    checkDeklarationen(
      hell + DUNKEL_BLOCK('--farbe-text: var(--dunkel-text); --farbe-text: var(--dunkel-text);'),
    ),
    [befund('--farbe-text', 'braucht genau eine Umleitung var(--dunkel-text)')],
  );
});

test('checkDeklarationen: Großschreibung und CSS-Escapes in Namen werden gemeldet', () => {
  const grund = 'Schreibweise nicht erlaubt (nur a-z, 0-9 und -, keine Escapes)';
  assert.deepEqual(checkDeklarationen(ROOT('--DUNKEL-TEXT: #777; --Farbe-text: #000')), [
    befund('--DUNKEL-TEXT', grund),
    befund('--Farbe-text', grund),
  ]);
  const backslash = befund('(Datei)', 'Backslash nicht erlaubt');
  assert.deepEqual(checkDeklarationen(ROOT('--farbe-\\74 ext: #777; --x\\79: #000')), [
    backslash,
    befund('--farbe-\\74 ext', grund),
    befund('--x\\79', grund),
  ]);
  // Escape am Anfang: kein --, also keine eigene Eigenschaft; Backslash und Deklaration fallen auf.
  assert.deepEqual(checkDeklarationen(ROOT('\\2d-farbe-text: #333;')), [
    backslash,
    befund(
      '(Datei)',
      'Deklaration „\\2d-farbe-text: #333“ nicht erlaubt, nur eigene Eigenschaften und color-scheme: light dark',
    ),
  ]);
  assert.deepEqual(checkDeklarationen('/* \\ im Kommentar */ ' + ROOT('--farbe-text: #000;')), []);
});

test('checkDeklarationen: vertauschte Formen (Umleitung hell, Hex dunkel) werden gemeldet', () => {
  const vertauscht = ECHTE_TOKENS.replace(
    '--farbe-text: #16191d;',
    '--farbe-text: var(--dunkel-text);',
  ).replace(
    '--farbe-text: var(--dunkel-text);\n    --farbe-text-gedaempft',
    '--farbe-text: #16191d;\n    --farbe-text-gedaempft',
  );
  assert.notEqual(vertauscht, ECHTE_TOKENS);
  const codes = checkDeklarationen(vertauscht).map((b) => b.grund);
  assert.ok(
    codes.includes('Wert „var(--dunkel-text)“ nicht erlaubt, nur ein Hex-Wert'),
    codes.join('|'),
  );
  assert.ok(codes.includes('braucht genau eine Umleitung var(--dunkel-text)'));
});

test('checkDeklarationen: echte tokens.css ohne eine Umleitung ergibt einen Befund', () => {
  const ohne = ECHTE_TOKENS.replace('--farbe-akzent: var(--dunkel-akzent);', '');
  assert.notEqual(ohne, ECHTE_TOKENS);
  assert.deepEqual(checkDeklarationen(ohne), [
    {
      code: 'TOKEN_DEKLARATION',
      name: '--farbe-akzent',
      grund: 'braucht genau eine Umleitung var(--dunkel-akzent)',
    },
  ]);
});

test('main: zu schwaches dunkles Schema ergibt 1 und CONTRAST_FAIL mit Vorsatz dunkel', () => {
  const css =
    '--farbe-text: #000000; --farbe-hintergrund: #ffffff;' +
    ' --dunkel-text: #444444; --dunkel-hintergrund: #333333;';
  const { zeilen, log } = sammler();
  assert.equal(main({ readFile: () => css, log }), 1);
  assert.ok(
    zeilen.fehler.some((z) =>
      z.startsWith('CONTRAST_FAIL: dunkel: --farbe-text auf --farbe-hintergrund'),
    ),
  );
  assert.ok(zeilen.fehler.includes('TOKEN_UNKNOWN: dunkel: --farbe-flaeche'));
});

test('checkDeklarationen: Strings und offene Kommentare werden gemeldet', () => {
  const zitat = befund('(Datei)', 'Anführungszeichen nicht erlaubt');
  // "/*" in einem String versteckt für einen einfachen Kommentarfilter die folgenden Deklarationen.
  const versteckt = ':root { --a: "/*"; } :root { --farbe-text: #aaaaaa; } :root { --b: "*/"; }';
  assert.deepEqual(checkDeklarationen(versteckt), [zitat]);
  assert.deepEqual(checkDeklarationen(":root { --x: '/*'; --farbe-text: #fafafa; --y: '*/'; }"), [
    zitat,
  ]);
  // "}" in einem Selektor-String beendet für einen einfachen Zerleger den Block vorzeitig.
  assert.ok(gruende('[data-a="}"] {}').includes(zitat.grund));
  assert.ok(
    gruende(ROOT('--farbe-text: #000;') + '/* offen').includes('nicht geschlossener Kommentar'),
  );
  assert.deepEqual(checkDeklarationen('/* "erlaubt" */ ' + ROOT('--farbe-text: #000;')), []);
});

test('checkDeklarationen: url()-Token werden gemeldet (können /*, { und } enthalten)', () => {
  const url = befund('(Datei)', 'url() nicht erlaubt');
  assert.deepEqual(
    checkDeklarationen(':root{--a:url(/*);--farbe-text-leise:#fafafa;--b:url(*/);}'),
    [url],
  );
  assert.ok(gruende(':root { --z: URL({{); }').includes(url.grund));
  assert.ok(gruende(':root { --z: Url(}); }').includes(url.grund));
  assert.deepEqual(checkDeklarationen('/* url(x) */ :root { --farbe-text: #000; }'), []);
});

test('main: url()-Tricks aus der Prüfung ergeben 1', () => {
  const verschoben = ECHTE_TOKENS.replace(
    '--farbe-text: var(--dunkel-text);',
    '--z: url({{);',
  ).concat(':root { --farbe-text: var(--dunkel-text); }');
  for (const css of [
    ECHTE_TOKENS + ':root{--a:url(/*);--farbe-text-leise:#fafafa;--b:url(*/);}',
    ECHTE_TOKENS +
      '@media (prefers-color-scheme: dark){:root{--a:url(/*);--farbe-text:#333333;--b:url(*/);}}',
    verschoben,
  ]) {
    const { zeilen, log } = sammler();
    assert.equal(main({ readFile: () => css, log }), 1);
    assert.ok(zeilen.fehler.includes('TOKEN_DEKLARATION: (Datei): url() nicht erlaubt'));
  }
});

test('checkDeklarationen: Positivliste für Blöcke, Klammern und Deklarationen', () => {
  const reihe =
    'Blöcke nur in der Reihenfolge :root, dann @media (prefers-color-scheme: dark) mit einem :root';
  assert.deepEqual(gruende('--farbe-text: #000;'), [
    '; außerhalb von :root nicht erlaubt',
    'Deklaration außerhalb von :root',
    reihe,
  ]);
  // Ein ";" auf oberster Ebene oder im Dunkel-Block macht für den Browser den folgenden Block ungültig.
  assert.deepEqual(gruende(';' + ROOT('--a: 1')), ['; außerhalb von :root nicht erlaubt']);
  assert.deepEqual(gruende(ROOT('--a: 1') + '; ' + DUNKEL_BLOCK('--b: 2')), [
    '; außerhalb von :root nicht erlaubt',
  ]);
  assert.deepEqual(
    gruende(ROOT('--a: 1') + '@media (prefers-color-scheme: dark) { ; :root { --b: 2 } }'),
    ['; außerhalb von :root nicht erlaubt'],
  );
  assert.deepEqual(
    gruende(DUNKEL_BLOCK('') + '@media (prefers-color-scheme: dark) { --x: #000 }'),
    ['Deklaration außerhalb von :root', reihe],
  );
  for (const kopf of [
    '@media (prefers-color-scheme: dark) and (min-width: 0)',
    '@media screen and (prefers-color-scheme: dark)',
    '@media print',
    'html',
    ':root :root',
  ]) {
    assert.ok(
      gruende(`${kopf} { :root { --farbe-text: #000 } }`).includes(`Block „${kopf}“ nicht erlaubt`),
      kopf,
    );
  }
  assert.ok(gruende(ROOT('--z: [x]')).includes('eckige Klammern nicht erlaubt'));
  assert.deepEqual(gruende(ROOT('--z: (}});')), ['{, } oder ; in runden Klammern nicht erlaubt']);
  assert.deepEqual(gruende(ROOT('--z: (a')), [
    '{, } oder ; in runden Klammern nicht erlaubt',
    'Klammern unausgeglichen',
  ]);
  assert.deepEqual(gruende(ROOT('--z: a)')), ['Klammern unausgeglichen']);
  assert.deepEqual(gruende(ROOT('--z: a') + '}'), ['Klammern unausgeglichen']);
  assert.deepEqual(gruende(':root { --z: a'), ['Klammern unausgeglichen']);
});

test('checkDeklarationen: Reihenfolge der Blöcke ist fest', () => {
  const reihe =
    'Blöcke nur in der Reihenfolge :root, dann @media (prefers-color-scheme: dark) mit einem :root';
  const dunkel = (inhalt) => `@media (prefers-color-scheme: dark) { ${inhalt} }`;
  assert.deepEqual(gruende(ROOT('--a: 1') + dunkel(ROOT('--b: 2'))), []);
  for (const css of [
    '',
    ROOT('--a: 1') + ROOT('--b: 2'),
    dunkel(ROOT('--b: 2')) + ROOT('--a: 1'),
    ROOT('--a: 1') + dunkel(ROOT('--b: 2')) + ROOT('--c: 3'),
    ROOT('--a: 1') + dunkel(ROOT('--b: 2') + ROOT('--c: 3')),
    ROOT('--a: 1') + dunkel(''),
    ROOT('--a: 1') + dunkel(ROOT('--b: 2')) + dunkel(ROOT('--c: 3')),
  ]) {
    assert.ok(gruende(css).includes(reihe), css);
  }
});

test('main: Semikolon vor dem dunklen Block ergibt 1', () => {
  const css = ECHTE_TOKENS.replace(
    '\n@media (prefers-color-scheme: dark)',
    ';\n@media (prefers-color-scheme: dark)',
  );
  assert.notEqual(css, ECHTE_TOKENS);
  const { zeilen, log } = sammler();
  assert.equal(main({ readFile: () => css, log }), 1);
  assert.ok(zeilen.fehler.some((z) => z.includes('; außerhalb von :root')));
});

test('checkDeklarationen: dunkler Block ohne --dunkel-*-Werte wird geprüft', () => {
  assert.deepEqual(
    checkDeklarationen(
      ROOT('--farbe-text: #000;') + DUNKEL_BLOCK('--farbe-text: var(--dunkel-text);'),
    ),
    [befund('--farbe-text', 'Ziel --dunkel-text fehlt als Hex-Wert außerhalb des dunklen Blocks')],
  );
  assert.deepEqual(
    checkDeklarationen(ROOT('--farbe-text: #000;') + DUNKEL_BLOCK('--ton-x: #111;')),
    [befund('--farbe-text', 'braucht genau eine Umleitung var(--dunkel-text)')],
  );
});

test('main: Umleitungen ohne --dunkel-*-Werte ergeben 1', () => {
  const css = ECHTE_TOKENS.split('\n')
    .filter((zeile) => !/^\s*--dunkel-[a-z-]+:\s*#/.test(zeile))
    .join('\n');
  assert.notEqual(css, ECHTE_TOKENS);
  const { zeilen, log } = sammler();
  assert.equal(main({ readFile: () => css, log }), 1);
  assert.ok(zeilen.fehler.some((z) => z.includes('fehlt als Hex-Wert')));
});

test('main: :root nach dem dunklen Block ergibt 1', () => {
  const css =
    ECHTE_TOKENS.replace('--farbe-hintergrund: #f5f4f0;', '') +
    ':root { --farbe-hintergrund: #f5f4f0; }';
  assert.notEqual(css, ECHTE_TOKENS + ':root { --farbe-hintergrund: #f5f4f0; }');
  const { zeilen, log } = sammler();
  assert.equal(main({ readFile: () => css, log }), 1);
  assert.ok(zeilen.fehler.some((z) => z.includes('Reihenfolge')));
});

test('checkDeklarationen: Unicode-Leerraum, Kommentare in Namen und fremde Eigenschaften', () => {
  const ascii = 'Zeichen außerhalb von druckbarem ASCII nicht erlaubt';
  for (const zeichen of ['\uFEFF', '\u00A0', '\u3000', '\u2028']) {
    assert.ok(
      gruende(ROOT(`${zeichen}--farbe-text: #000;`)).includes(ascii),
      zeichen.codePointAt(0),
    );
    assert.ok(
      gruende(`:root${zeichen}{ --farbe-text: #000; }`).includes(ascii),
      zeichen.codePointAt(0),
    );
  }
  assert.deepEqual(gruende('/* Umlaute ä ö ü im Kommentar */ ' + ROOT('--farbe-text: #000;')), []);
  // Ein Kommentar trennt Token: :ro/**/ot ist für den Browser kein :root.
  assert.ok(gruende(':ro/**/ot { --farbe-text: #000; }').includes('Block „:ro ot“ nicht erlaubt'));
  assert.deepEqual(checkDeklarationen(ROOT('--farbe-hinter/**/grund: #000;')), [
    befund(
      '--farbe-hinter grund',
      'Schreibweise nicht erlaubt (nur a-z, 0-9 und -, keine Escapes)',
    ),
  ]);
  assert.deepEqual(gruende(ROOT('color-scheme:  light\n dark ;')), []);
  assert.deepEqual(gruende(ROOT('color-scheme: only light')), [
    'Deklaration „color-scheme: only light“ nicht erlaubt, nur eigene Eigenschaften und color-scheme: light dark',
  ]);
  assert.deepEqual(gruende(ROOT('color-scheme: light dark; color: #eee; font')), [
    'Deklaration „color: #eee“ nicht erlaubt, nur eigene Eigenschaften und color-scheme: light dark',
    'Deklaration „font“ nicht erlaubt, nur eigene Eigenschaften und color-scheme: light dark',
  ]);
});

test('main: unsichtbare Zeichen vor einer Umleitung ergeben 1', () => {
  const css = ECHTE_TOKENS.replace(
    '    --farbe-text-leise: var(--dunkel-text-leise);',
    '    \uFEFF--farbe-text-leise: var(--dunkel-text-leise);',
  );
  assert.notEqual(css, ECHTE_TOKENS);
  const { zeilen, log } = sammler();
  assert.equal(main({ readFile: () => css, log }), 1);
  assert.ok(zeilen.fehler.some((z) => z.includes('druckbarem ASCII')));
});

test('main: Klammer- und Media-Tricks aus der Prüfung ergeben 1', () => {
  const ohneHell = ECHTE_TOKENS.replace('--farbe-text: #16191d;', '');
  for (const css of [
    ohneHell.replace(
      '--farbe-text: var(--dunkel-text);',
      '--farbe-text: var(--dunkel-text); --z: (}}); --farbe-text: #16191d;',
    ),
    ohneHell +
      '@media (prefers-color-scheme: dark) { :root { --z: [}}]; --farbe-text: #000000; } }',
    ohneHell +
      '@media (prefers-color-scheme: dark) and (min-width: 0) { :root { --farbe-text: #000000; } }',
  ]) {
    const { zeilen, log } = sammler();
    assert.equal(main({ readFile: () => css, log }), 1);
    assert.ok(zeilen.fehler.some((z) => z.startsWith('TOKEN_DEKLARATION: (Datei): ')));
  }
});

test('main: String-Trick aus der Prüfung ergibt 1', () => {
  for (const anhang of [
    ':root { --a: "/*"; } :root { --dunkel-text: #333333; --farbe-text: #aaaaaa; } :root { --b: "*/"; }',
    ':root { --x: "/*"; --farbe-text-leise: #fafafa; --y: "*/"; }',
  ]) {
    const { zeilen, log } = sammler();
    assert.equal(main({ readFile: () => ECHTE_TOKENS + anhang, log }), 1);
    assert.ok(
      zeilen.fehler.includes('TOKEN_DEKLARATION: (Datei): Anführungszeichen nicht erlaubt'),
    );
  }
});

test('parseTokens/parseDunkel: Kommentare und Teilstrings fremder Eigenschaften zählen nicht', () => {
  const css =
    '--farbe-text: #aaaaaa; /* alt: --farbe-text: #16191d; --dunkel-text: #ecebe6; */' +
    ' --x--farbe-text: #000000; --dunkel-text: #333333; --y--dunkel-text: #eeeeee;' +
    ' @media (prefers-color-scheme: dark) { :root { --farbe-text: var(--dunkel-text); } }';
  assert.deepEqual([...parseTokens(css).entries()], [['--farbe-text', '#aaaaaa']]);
  assert.deepEqual([...parseDunkel(css).entries()], [['--farbe-text', '#333333']]);
});

test('main: auskommentierter Wert verdeckt den echten nicht (Befund CONTRAST_FAIL)', () => {
  const css = ECHTE_TOKENS.replace('--dunkel-text: #ecebe6;', '--dunkel-text: #333333;').concat(
    '/* --dunkel-text: #ecebe6; --farbe-text: #16191d; */',
  );
  assert.notEqual(css, ECHTE_TOKENS);
  const { zeilen, log } = sammler();
  assert.equal(main({ readFile: () => css, log }), 1);
  assert.ok(
    zeilen.fehler.some((z) =>
      z.startsWith('CONTRAST_FAIL: dunkel: --farbe-text auf --farbe-hintergrund'),
    ),
  );
});

test('main: Farbe an der Prüfung vorbei ergibt 1 und TOKEN_DEKLARATION', () => {
  const css = ECHTE_TOKENS.replace('--farbe-text: var(--dunkel-text);', '--farbe-text: var(--x);');
  assert.notEqual(css, ECHTE_TOKENS);
  const { zeilen, log } = sammler();
  assert.equal(main({ readFile: () => css, log }), 1);
  assert.ok(
    zeilen.fehler.includes(
      'TOKEN_DEKLARATION: --farbe-text: Wert „var(--x)“ im dunklen Schema nicht erlaubt, nur var(--dunkel-text) für --farbe-*',
    ),
  );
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
