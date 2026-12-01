// Platzhalter-Wächter: Findet HTML-Dateien mit der Markierung data-platzhalter="true" im Ausgabeordner.
// Mit TM_PRODUCTION=1 (npm run build:production) bricht er den Build ab (PLACEHOLDER_IN_PROD).
// Die Umgebungsvariable TM_PRODUCTION statt NODE_ENV: Astro setzt NODE_ENV bei jedem Build auf production,
// damit würde jeder Build als Produktionsbuild gelten.
import { readdir as lesOrdner, readFile as liesDatei } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isEntrypoint } from './coverage-lib.mjs';

/** Markierung, die jede Platzhalterseite im <body> trägt (siehe src/layouts/Base.astro). */
export const MARKIERUNG = 'data-platzhalter="true"';
const DIST_STANDARD = fileURLToPath(new URL('../dist/', import.meta.url));

/**
 * Liefert die relativen Pfade (mit /) aller .html-Dateien unterhalb von distDir, die die Markierung enthalten.
 * readdir und readFile sind austauschbar, damit die Tests ohne Dateisystem auskommen.
 */
export async function findPlaceholders(
  distDir,
  { readdir = lesOrdner, readFile = liesDatei } = {},
) {
  const funde = [];
  async function durchsuche(ordner) {
    const eintraege = await readdir(ordner, { withFileTypes: true });
    for (const eintrag of eintraege) {
      const pfad = join(ordner, eintrag.name);
      if (eintrag.isDirectory()) {
        await durchsuche(pfad);
      } else if (eintrag.isFile() && eintrag.name.endsWith('.html')) {
        const inhalt = await readFile(pfad, 'utf8');
        if (inhalt.includes(MARKIERUNG)) funde.push(relative(distDir, pfad).split(sep).join('/'));
      }
    }
  }
  await durchsuche(distDir);
  return funde.sort();
}

/**
 * Prüft den Ausgabeordner. Rückgabe: 0 ohne Platzhalter oder ohne TM_PRODUCTION=1, sonst 1 (mit TM_PRODUCTION=1).
 * argv[0] überschreibt den Ordner; Standard ist ./dist.
 */
export async function main({
  argv = [],
  env = process.env,
  distDir = DIST_STANDARD,
  readdir,
  readFile,
  log = console,
} = {}) {
  const ordner = argv[0] ?? distDir;
  const funde = await findPlaceholders(ordner, { readdir, readFile });
  if (funde.length === 0) return 0;
  if (env.TM_PRODUCTION === '1') {
    log.error(`PLACEHOLDER_IN_PROD: ${funde.join(', ')}`);
    return 1;
  }
  log.log(`Platzhalterseiten (nicht produktiv, kein Fehler): ${funde.join(', ')}`);
  return 0;
}

// Nur wenn dieses Modul direkt als Skript läuft (etwa über "node scripts/placeholder-guard.mjs"), prüft es ./dist.
if (isEntrypoint(import.meta.url)) process.exitCode = await main({ argv: process.argv.slice(2) });
