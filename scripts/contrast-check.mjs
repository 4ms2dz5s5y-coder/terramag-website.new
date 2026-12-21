// Kontrastprüfung der Gestaltungs-Tokens nach WCAG 2.x. Liest die Farben aus src/styles/tokens.css, prüft die
// Text-Hintergrund-Paare aus PAIRS gegen den Mindestwert und meldet die Verhältnisse. Ohne Abhängigkeiten.
// Dunkles Schema: Werte stehen als --dunkel-<rolle> mit Hex-Wert und werden per var() auf --farbe-<rolle> gelegt.
// Sind --dunkel-*-Farben vorhanden, gelten dieselben PAIRS auch für sie. Damit keine Farbe an der Prüfung vorbei
// gesetzt wird, gilt eine Positivliste (sonst TOKEN_DEKLARATION). Blöcke nur :root und
// @media (prefers-color-scheme: dark) { :root { … } }, Deklarationen nur in :root. Außerhalb von
// @media (prefers-color-scheme: dark) --farbe-x und --dunkel-x je genau einmal mit Hex-Wert; innerhalb nur
// --farbe-x: var(--dunkel-x), bei vorhandenem dunklem Schema genau einmal je --farbe-x. Namen nur in Kleinbuchstaben,
// Ziffern und Bindestrichen; Backslashes (CSS-Escapes), Anführungszeichen (Strings), url() und offene Kommentare
// sind in der ganzen Datei verboten, außerhalb von Kommentaren auch alle Zeichen jenseits von druckbarem ASCII.
// In :root nur eigene Eigenschaften und color-scheme: light dark; Blöcke in fester Reihenfolge. Kontrastwerte und Formprüfung lesen dieselbe Zerlegung, in der
// ein Kommentar wie ein Leerzeichen zählt.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isEntrypoint } from './coverage-lib.mjs';

const TOKENS_DATEI = fileURLToPath(new URL('../src/styles/tokens.css', import.meta.url));
const MINDESTKONTRAST = 4.5;
const EXIT_OK = 0;
const EXIT_FEHLER = 1;

/**
 * Text- und Flächenpaare, die die Seiten verwenden oder verwenden dürfen. Bewusst weiter gefasst als der heutige
 * Stand in src/: Jede Kombination aus Textfarbe und Fläche, die die Tokens anbieten, muss 4,5:1 erreichen.
 */
export const PAIRS = [
  { fg: '--farbe-text', bg: '--farbe-hintergrund' },
  { fg: '--farbe-text', bg: '--farbe-flaeche' },
  { fg: '--farbe-text-gedaempft', bg: '--farbe-hintergrund' },
  { fg: '--farbe-text-gedaempft', bg: '--farbe-flaeche' },
  { fg: '--farbe-text-leise', bg: '--farbe-hintergrund' },
  { fg: '--farbe-text-leise', bg: '--farbe-flaeche' },
  { fg: '--farbe-akzent', bg: '--farbe-hintergrund' },
  { fg: '--farbe-akzent', bg: '--farbe-flaeche' },
  { fg: '--farbe-akzent-dunkel', bg: '--farbe-hintergrund' },
  { fg: '--farbe-akzent-dunkel', bg: '--farbe-flaeche' },
  { fg: '--farbe-text', bg: '--farbe-akzent-hell' },
  // Knöpfe: Schrift in Flächenfarbe auf Akzent, beim Überfahren auf Akzent-dunkel (frühere Gestaltung).
  { fg: '--farbe-flaeche', bg: '--farbe-akzent' },
  { fg: '--farbe-flaeche', bg: '--farbe-akzent-dunkel' },
  // Knöpfe heute (global.css, .knopf): Schrift in Hintergrundfarbe auf Text, beim Überfahren auf Text-gedämpft.
  { fg: '--farbe-hintergrund', bg: '--farbe-text' },
  { fg: '--farbe-hintergrund', bg: '--farbe-text-gedaempft' },
];

/**
 * Liest alle --farbe-*-Eigenschaften mit Hex-Wert (#rrggbb oder #rgb) außerhalb des dunklen Blocks. Liefert eine Map
 * von Name (mit --farbe-) auf Hex-Wert. Grundlage ist dieselbe Zerlegung wie für checkDeklarationen: Kommentare und
 * Teilstrings fremder Eigenschaften zählen nicht.
 */
export function parseTokens(css) {
  return hexWerte(css, '--farbe-', (name) => name);
}

/** Liest alle --dunkel-*-Farben. Liefert eine Map mit den Rollennamen des hellen Schemas (--farbe-…) als Schlüssel. */
export function parseDunkel(css) {
  return hexWerte(css, '--dunkel-', (name) => name.replace('--dunkel-', '--farbe-'));
}

/** Hex-Werte der Eigenschaften mit dem Präfix, außerhalb des dunklen Blocks, Schlüssel über umbenennen. */
function hexWerte(css, praefix, umbenennen) {
  const tokens = new Map();
  for (const { name, wert, dunkel } of deklarationen(css)) {
    if (!dunkel && name.startsWith(praefix) && NAME_RE.test(name) && HEX_RE.test(wert)) {
      tokens.set(umbenennen(name), wert);
    }
  }
  return tokens;
}

const KOMMENTAR_RE = /\/\*[\s\S]*?\*\//g;
// Leerraum nach CSS Syntax Level 3 (nur ASCII); JS-trim() und \s kennen mehr Zeichen als der Browser.
const RAND_RE = /^[ \t\n\r\f]+|[ \t\n\r\f]+$/g;
const LEER_RE = /[ \t\n\r\f]+/g;
const kuerzen = (text) => text.replace(RAND_RE, '');
// Ein Kommentar trennt für den Browser Token; er wird deshalb durch ein Leerzeichen ersetzt, nicht gelöscht.
const ohneKommentare = (css) => css.replace(KOMMENTAR_RE, ' ');
const DUNKEL_MEDIA_RE = /^@media \(prefers-color-scheme: ?dark\)$/;
const NAME_RE = /^--(?:farbe|dunkel)-[a-z0-9-]+$/;
const HEX_RE = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/;

/**
 * Zerlegt CSS (ohne Kommentare) in Deklarationen eigener Eigenschaften. Liefert { liste, fehler }: liste enthält
 * { name, wert, dunkel } (dunkel: Deklaration steht in @media (prefers-color-scheme: dark)), fehler die Abweichungen
 * von der erlaubten Struktur. Positivliste: Blöcke nur `:root` und `@media (prefers-color-scheme: dark)` mit genau
 * `:root` darin; Deklarationen nur direkt in `:root`; keine eckigen Klammern; runde Klammern ausgeglichen und ohne
 * `{`, `}` oder `;` darin; in `:root` nur eigene Eigenschaften und `color-scheme: light dark`; Blöcke in fester Reihenfolge. Zusammen mit dem Verbot von
 * Zeichen außerhalb von druckbarem ASCII (checkDeklarationen) lesen Prüfung und Browser so dieselben Block- und
 * Deklarationsgrenzen.
 */
function zerlegung(css) {
  const liste = [];
  const fehler = new Set();
  const stapel = [];
  // Reihenfolge der Blöcke: oben genau ein :root, danach höchstens ein Dunkel-Block mit genau einem :root darin.
  const folge = [];
  let klammern = 0;
  let puffer = '';
  const abschliessen = () => {
    const teil = kuerzen(puffer);
    puffer = '';
    if (teil === '') return;
    // Außerhalb von :root ist ein Fehler; die Deklaration zählt trotzdem (für Tests mit Bruchstücken).
    if (stapel.at(-1) !== ':root') fehler.add('Deklaration außerhalb von :root');
    const doppelpunkt = teil.indexOf(':');
    if (!teil.startsWith('--')) {
      const wert = kuerzen(teil.slice(doppelpunkt + 1)).replace(LEER_RE, ' ');
      if (
        doppelpunkt < 0 ||
        kuerzen(teil.slice(0, doppelpunkt)) !== 'color-scheme' ||
        wert !== 'light dark'
      ) {
        fehler.add(
          `Deklaration „${teil}“ nicht erlaubt, nur eigene Eigenschaften und color-scheme: light dark`,
        );
      }
      return;
    }
    if (doppelpunkt < 0) return;
    liste.push({
      name: kuerzen(teil.slice(0, doppelpunkt)),
      wert: kuerzen(teil.slice(doppelpunkt + 1)),
      dunkel: stapel.some((kopf) => DUNKEL_MEDIA_RE.test(kopf)),
    });
  };
  for (const zeichen of ohneKommentare(css)) {
    if (zeichen === '[' || zeichen === ']') {
      fehler.add('eckige Klammern nicht erlaubt');
    } else if (zeichen === '(' || zeichen === ')') {
      klammern += zeichen === '(' ? 1 : -1;
      if (klammern < 0) {
        fehler.add('Klammern unausgeglichen');
        klammern = 0;
      }
    } else if (klammern > 0 && '{};'.includes(zeichen)) {
      fehler.add('{, } oder ; in runden Klammern nicht erlaubt');
    } else if (zeichen === '{') {
      const kopf = kuerzen(puffer).replace(LEER_RE, ' ');
      const erlaubt =
        (stapel.length === 0 && (kopf === ':root' || DUNKEL_MEDIA_RE.test(kopf))) ||
        (stapel.length === 1 && DUNKEL_MEDIA_RE.test(stapel[0]) && kopf === ':root');
      if (!erlaubt) fehler.add(`Block „${kopf}“ nicht erlaubt`);
      if (stapel.length < 2) folge.push(stapel.length === 0 ? kopf : `  ${kopf}`);
      stapel.push(kopf);
      puffer = '';
      continue;
    } else if (zeichen === '}') {
      abschliessen();
      if (stapel.length === 0) fehler.add('Klammern unausgeglichen');
      stapel.pop();
      continue;
    } else if (zeichen === ';') {
      // Außerhalb von :root beginnt ";" für den Browser einen Selektor und macht den folgenden Block ungültig.
      if (stapel.at(-1) !== ':root') fehler.add('; außerhalb von :root nicht erlaubt');
      abschliessen();
      continue;
    }
    puffer += zeichen;
  }
  abschliessen();
  if (klammern !== 0 || stapel.length !== 0) fehler.add('Klammern unausgeglichen');
  const reihenfolge = folge
    .map((kopf) => (DUNKEL_MEDIA_RE.test(kopf) ? 'dunkel' : kopf.trim()))
    .join(',');
  if (reihenfolge !== ':root' && reihenfolge !== ':root,dunkel,:root') {
    fehler.add(
      'Blöcke nur in der Reihenfolge :root, dann @media (prefers-color-scheme: dark) mit einem :root',
    );
  }
  return { liste, fehler: [...fehler] };
}

/** Deklarationen eigener Eigenschaften aus zerlegung(). */
function deklarationen(css) {
  return zerlegung(css).liste;
}

/**
 * Prüft die Form aller Farb-Deklarationen (siehe Kopfkommentar). Liefert Befunde
 * { code: 'TOKEN_DEKLARATION', name, grund }; ein leeres Ergebnis heißt: alles in Ordnung.
 */
export function checkDeklarationen(css) {
  const befunde = [];
  const melde = (name, grund) => befunde.push({ code: 'TOKEN_DEKLARATION', name, grund });
  // CSS-Escapes können Namen verschleiern (auch am Anfang, etwa \\2d-farbe-text); Backslashes sind deshalb verboten.
  // Nach CSS Syntax Level 3 nehmen nur vier Token beliebige Zeichen auf: Kommentare, Strings, url()-Token und
  // Escapes. Sie könnten Kommentare oder Blockgrenzen vortäuschen ("/*", "{", "}", ";"). Kommentare entfernt die
  // Zerlegung; Strings, url( (ohne Rücksicht auf Groß-/Kleinschreibung), Backslashes und offene Kommentare sind verboten.
  // Bis zum ersten solchen Zeichen liest der Browser dieselben Kommentare wie KOMMENTAR_RE; dieses Zeichen steht dann
  // außerhalb eines Kommentars und wird gemeldet.
  const rest = ohneKommentare(css);
  if (/url\(/i.test(rest)) melde('(Datei)', 'url() nicht erlaubt');
  if (rest.includes('\\')) melde('(Datei)', 'Backslash nicht erlaubt');
  if (/["']/.test(rest)) melde('(Datei)', 'Anführungszeichen nicht erlaubt');
  if (rest.includes('/*')) melde('(Datei)', 'nicht geschlossener Kommentar');
  // Unicode-Leerraum (U+00A0, U+FEFF …) ist für CSS kein Leerraum, sondern Teil eines Namens; außerhalb von
  // Kommentaren ist deshalb nur druckbares ASCII mit Tab und Zeilenumbruch erlaubt.
  if (/[^\t\n\r\f -~]/.test(rest))
    melde('(Datei)', 'Zeichen außerhalb von druckbarem ASCII nicht erlaubt');
  for (const grund of zerlegung(css).fehler) melde('(Datei)', grund);
  const hexAnzahl = new Map();
  const umleitungen = new Map();
  const farben = new Set();
  let mitDunkel = false;
  for (const { name, wert, dunkel } of deklarationen(css)) {
    const klein = name.toLowerCase();
    const farbName = klein.startsWith('--farbe') || klein.startsWith('--dunkel');
    if (name.includes('\\') || (farbName && !NAME_RE.test(name))) {
      melde(name, 'Schreibweise nicht erlaubt (nur a-z, 0-9 und -, keine Escapes)');
      continue;
    }
    // Jede Deklaration im Dunkel-Block schaltet die Prüfung des dunklen Schemas ein, auch ohne --dunkel-*-Werte.
    mitDunkel ||= dunkel;
    if (!farbName) continue;
    const istDunkel = name.startsWith('--dunkel-');
    mitDunkel ||= istDunkel;
    if (!istDunkel) farben.add(name);
    if (!dunkel) {
      if (!HEX_RE.test(wert)) melde(name, `Wert „${wert}“ nicht erlaubt, nur ein Hex-Wert`);
      else hexAnzahl.set(name, (hexAnzahl.get(name) ?? 0) + 1);
      continue;
    }
    const ziel = name.replace('--farbe-', '--dunkel-');
    if (istDunkel || !new RegExp(`^[vV][aA][rR]\\(\\s*${ziel}\\s*\\)$`).test(wert)) {
      melde(name, `Wert „${wert}“ im dunklen Schema nicht erlaubt, nur var(${ziel}) für --farbe-*`);
      continue;
    }
    umleitungen.set(name, (umleitungen.get(name) ?? 0) + 1);
  }
  for (const [name, anzahl] of hexAnzahl) {
    if (anzahl > 1) melde(name, 'mehr als ein Hex-Wert');
  }
  for (const name of mitDunkel ? farben : []) {
    const ziel = name.replace('--farbe-', '--dunkel-');
    if (umleitungen.get(name) !== 1) melde(name, `braucht genau eine Umleitung var(${ziel})`);
  }
  // Eine Umleitung auf ein nicht deklariertes --dunkel-x ist im Browser ungültig und bliebe sonst ungeprüft.
  for (const name of umleitungen.keys()) {
    const ziel = name.replace('--farbe-', '--dunkel-');
    if (!hexAnzahl.has(ziel))
      melde(name, `Ziel ${ziel} fehlt als Hex-Wert außerhalb des dunklen Blocks`);
  }
  return befunde;
}

/** Wandelt #rgb oder #rrggbb in Kanalwerte 0 bis 255. Ungültige Eingaben werfen einen TypeError. */
function hexZuRgb(hex) {
  const treffer = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(hex);
  if (!treffer) throw new TypeError(`Ungültige Farbe: ${hex}`);
  const ziffern = treffer[1].length === 3 ? [...treffer[1]].map((c) => c + c).join('') : treffer[1];
  return [0, 2, 4].map((i) => parseInt(ziffern.slice(i, i + 2), 16));
}

/** Linearisierung eines sRGB-Kanals nach WCAG 2.x. */
function kanal(wert) {
  const s = wert / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** Relative Leuchtdichte nach WCAG 2.x. */
function leuchtdichte(hex) {
  const [r, g, b] = hexZuRgb(hex).map(kanal);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Kontrastverhältnis zweier Farben (1 bis 21) nach WCAG 2.x; die Reihenfolge spielt keine Rolle. */
export function contrastRatio(hexA, hexB) {
  const a = leuchtdichte(hexA);
  const b = leuchtdichte(hexB);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/**
 * Prüft jedes Paar { fg, bg } gegen den Mindestwert. Liefert eine Liste von Befunden:
 * { code: 'CONTRAST_FAIL', fg, bg, ratio } bei zu geringem Kontrast und { code: 'TOKEN_UNKNOWN', name }
 * für einen Token-Namen, den tokens nicht enthält. Ein leeres Ergebnis heißt: alles in Ordnung.
 */
export function checkPairs(tokens, pairs, min = MINDESTKONTRAST) {
  const befunde = [];
  for (const { fg, bg } of pairs) {
    const unbekannt = [fg, bg].filter((name) => !tokens.has(name));
    for (const name of unbekannt) befunde.push({ code: 'TOKEN_UNKNOWN', name });
    if (unbekannt.length > 0) continue;
    const ratio = contrastRatio(tokens.get(fg), tokens.get(bg));
    if (ratio < min) befunde.push({ code: 'CONTRAST_FAIL', fg, bg, ratio });
  }
  return befunde;
}

/**
 * CLI-Lauf: liest die Tokens (helles und, falls vorhanden, dunkles Schema) (readFile, log sind für Tests austauschbar), gibt die Verhältnisse aus und
 * liefert den Exit-Code: 0 bei Erfolg, 1 bei jedem Befund oder wenn die Token-Datei fehlt.
 */
export function main({ readFile = readFileSync, log = console, file = TOKENS_DATEI } = {}) {
  let css;
  try {
    css = readFile(file, 'utf8');
  } catch (err) {
    log.error(`TOKEN_DATEI_FEHLT: ${err.message}`);
    return EXIT_FEHLER;
  }
  const schemata = [['', parseTokens(css)]];
  const dunkel = parseDunkel(css);
  if (dunkel.size > 0) schemata.push(['dunkel: ', dunkel]);
  const befunde = [];
  let geprueft = 0;
  for (const [vorsatz, tokens] of schemata) {
    for (const { fg, bg } of PAIRS) {
      if (!tokens.has(fg) || !tokens.has(bg)) continue;
      const ratio = contrastRatio(tokens.get(fg), tokens.get(bg));
      log.log(`${vorsatz}${fg} auf ${bg}: ${ratio.toFixed(2)}:1`);
    }
    for (const befund of checkPairs(tokens, PAIRS, MINDESTKONTRAST)) {
      befunde.push({ ...befund, vorsatz });
    }
    geprueft += PAIRS.length;
  }
  befunde.push(...checkDeklarationen(css).map((befund) => ({ ...befund, vorsatz: '' })));
  for (const befund of befunde) {
    if (befund.code === 'CONTRAST_FAIL') {
      log.error(
        `CONTRAST_FAIL: ${befund.vorsatz}${befund.fg} auf ${befund.bg}: ${befund.ratio.toFixed(2)}:1 (Mindestwert ${MINDESTKONTRAST}:1)`,
      );
    } else if (befund.code === 'TOKEN_DEKLARATION') {
      log.error(`TOKEN_DEKLARATION: ${befund.name}: ${befund.grund}`);
    } else {
      log.error(`TOKEN_UNKNOWN: ${befund.vorsatz}${befund.name}`);
    }
  }
  if (befunde.length > 0) {
    log.error(`Kontrastprüfung: ${befunde.length} Befund(e)`);
    return EXIT_FEHLER;
  }
  log.log(`Kontrastprüfung: alle ${geprueft} Textpaare erfüllen mindestens ${MINDESTKONTRAST}:1.`);
  return EXIT_OK;
}

if (isEntrypoint(import.meta.url)) process.exit(main());
