// Platzhalter-Wächter: Findet HTML-Dateien im Ausgabeordner, die nicht als fertig markiert sind.
// Fail closed: Eine Seite gilt als Platzhalter, solange sie nicht data-seitenstatus="fertig" trägt
// (auch eine Seite ganz ohne Markierung). In Produktion bricht der Build dann ab (PLACEHOLDER_IN_PROD).
// Produktion erkennt isProduction: TM_PRODUCTION=1 (npm run build:production) oder Cloudflare Pages
// auf dem Produktionszweig (CF_PAGES=1 und CF_PAGES_BRANCH=production, leer oder nicht gesetzt).
// Die Umgebungsvariable TM_PRODUCTION statt NODE_ENV: Astro setzt NODE_ENV bei jedem Build auf production,
// damit würde jeder Build als Produktionsbuild gelten.
import { readdir as lesOrdner, readFile as liesDatei } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isEntrypoint } from './coverage-lib.mjs';

/** Markierung einer fertigen Seite im <body> (siehe src/layouts/Base.astro). Fehlt sie, gilt die Seite als Platzhalter. */
export const FERTIG_MARKIERUNG = 'data-seitenstatus="fertig"';
const DIST_STANDARD = fileURLToPath(new URL('../dist/', import.meta.url));

/**
 * Entscheidet, ob ein Produktionsbuild vorliegt. Wahr bei TM_PRODUCTION=1, sowie bei Cloudflare Pages
 * (CF_PAGES=1), wenn der Zweig production ist oder CF_PAGES_BRANCH fehlt oder leer ist (fail closed).
 */
export function isProduction(env = {}) {
  if (env.TM_PRODUCTION === '1') return true;
  return env.CF_PAGES === '1' && (env.CF_PAGES_BRANCH === 'production' || !env.CF_PAGES_BRANCH);
}

/**
 * Liefert die relativen Pfade (mit /) aller .html-Dateien unterhalb von distDir, die nicht fertig markiert sind.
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
        if (!inhalt.includes(FERTIG_MARKIERUNG))
          funde.push(relative(distDir, pfad).split(sep).join('/'));
      }
    }
  }
  await durchsuche(distDir);
  return funde.sort();
}

/**
 * Prüft den Ausgabeordner. Rückgabe: 0 ohne Platzhalter oder ohne Produktion, sonst 1 (in Produktion).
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
  if (isProduction(env)) {
    log.error(`PLACEHOLDER_IN_PROD: ${funde.join(', ')}`);
    return 1;
  }
  log.log(`Platzhalterseiten (nicht produktiv, kein Fehler): ${funde.join(', ')}`);
  return 0;
}

// Nur wenn dieses Modul direkt als Skript läuft (etwa über "node scripts/placeholder-guard.mjs"), prüft es ./dist.
if (isEntrypoint(import.meta.url)) process.exitCode = await main({ argv: process.argv.slice(2) });
