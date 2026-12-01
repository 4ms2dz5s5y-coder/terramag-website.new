// Kontrastprüfung der Gestaltungs-Tokens nach WCAG 2.x. Liest die Farben aus src/styles/tokens.css, prüft die
// Text-Hintergrund-Paare aus PAIRS gegen den Mindestwert und meldet die Verhältnisse. Ohne Abhängigkeiten.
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
];

// Farbeigenschaften mit Hex-Wert (#rrggbb oder #rgb); die Länge 6 steht vor 3, damit die Alternative eindeutig ist.
const TOKEN_RE = /(--farbe-[a-z0-9-]+)\s*:\s*(#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3}))\s*;/g;

/** Liest alle --farbe-*-Eigenschaften aus einem CSS-Text. Liefert eine Map von Name (mit --farbe-) auf Hex-Wert. */
export function parseTokens(css) {
  const tokens = new Map();
  for (const [, name, value] of css.matchAll(TOKEN_RE)) tokens.set(name, value);
  return tokens;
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
 * CLI-Lauf: liest die Tokens (readFile, log sind für Tests austauschbar), gibt die Verhältnisse aus und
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
  const tokens = parseTokens(css);
  for (const { fg, bg } of PAIRS) {
    if (!tokens.has(fg) || !tokens.has(bg)) continue;
    const ratio = contrastRatio(tokens.get(fg), tokens.get(bg));
    log.log(`${fg} auf ${bg}: ${ratio.toFixed(2)}:1`);
  }
  const befunde = checkPairs(tokens, PAIRS, MINDESTKONTRAST);
  for (const befund of befunde) {
    if (befund.code === 'CONTRAST_FAIL') {
      log.error(
        `CONTRAST_FAIL: ${befund.fg} auf ${befund.bg}: ${befund.ratio.toFixed(2)}:1 (Mindestwert ${MINDESTKONTRAST}:1)`,
      );
    } else {
      log.error(`TOKEN_UNKNOWN: ${befund.name}`);
    }
  }
  if (befunde.length > 0) {
    log.error(`Kontrastprüfung: ${befunde.length} Befund(e)`);
    return EXIT_FEHLER;
  }
  log.log(
    `Kontrastprüfung: alle ${PAIRS.length} Textpaare erfüllen mindestens ${MINDESTKONTRAST}:1.`,
  );
  return EXIT_OK;
}

if (isEntrypoint(import.meta.url)) process.exit(main());
