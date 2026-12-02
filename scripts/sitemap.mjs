// Sitemap ohne Abhängigkeit: Listet nach dem Build nur fertige Seiten ohne noindex (dist/**/*.html).
// Platzhalter sind noindex und fehlen daher; 404.html wird ausgeschlossen. Ordner mit index.html werden zu
// Adressen mit Schrägstrich am Ende.
import { readdir as lesOrdner, readFile as liesDatei } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { FERTIG_MARKIERUNG } from './placeholder-guard.mjs';

const NAMESPACE = 'http://www.sitemaps.org/schemas/sitemap/0.9';
const AUSGESCHLOSSEN = new Set(['404.html']);

/** Ersetzt die Zeichen, die in XML-Text verboten oder mehrdeutig sind. */
export function xmlEscape(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Ist im Dokument ein robots-Meta-Tag mit noindex? Die Reihenfolge der Attribute ist egal. */
export function hatNoindex(html) {
  return (html.match(/<meta\b[^>]*>/gi) ?? []).some(
    (tag) => /\bname\s*=\s*"robots"/i.test(tag) && /noindex/i.test(tag),
  );
}

/** Adresse einer Ausgabedatei relativ zur Wurzel, etwa "team/index.html" → "/team/". */
export function pfadZuAdresse(rel) {
  if (rel === 'index.html') return '/';
  if (rel.endsWith('/index.html')) return '/' + rel.slice(0, -'index.html'.length);
  return '/' + rel;
}

/**
 * Liefert das Sitemap-XML für alle fertigen, nicht mit noindex markierten Seiten unterhalb von distDir.
 * site ist die Produktionsadresse aus astro.config.mjs. readdir und readFile sind austauschbar (Tests).
 */
export async function buildSitemap(
  distDir,
  site,
  { readdir = lesOrdner, readFile = liesDatei } = {},
) {
  const wurzel = String(site);
  const basis = wurzel.endsWith('/') ? wurzel : wurzel + '/';
  const adressen = [];
  async function durchsuche(ordner) {
    const eintraege = await readdir(ordner, { withFileTypes: true });
    for (const eintrag of eintraege) {
      const pfad = join(ordner, eintrag.name);
      if (eintrag.isDirectory()) {
        await durchsuche(pfad);
      } else if (eintrag.isFile() && eintrag.name.endsWith('.html')) {
        const rel = relative(distDir, pfad).split(sep).join('/');
        if (AUSGESCHLOSSEN.has(rel)) continue;
        const html = await readFile(pfad, 'utf8');
        if (html.includes(FERTIG_MARKIERUNG) && !hatNoindex(html)) {
          adressen.push(new URL(pfadZuAdresse(rel).slice(1), basis).href);
        }
      }
    }
  }
  await durchsuche(distDir);
  const eintraege = adressen
    .sort()
    .map((adresse) => `  <url>\n    <loc>${xmlEscape(adresse)}</loc>\n  </url>\n`)
    .join('');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="${NAMESPACE}">\n${eintraege}</urlset>\n`;
}
