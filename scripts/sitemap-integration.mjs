// Astro-Integration der Sitemap: Nach dem Build schreibt sie dist/sitemap.xml (siehe sitemap.mjs).
// Die Adresse der Seite kommt aus der Astro-Konfiguration (site). Abhängigkeiten sind austauschbar (Tests).
import { writeFile as schreibeDatei } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSitemap as baueSitemap } from './sitemap.mjs';

/** Liefert das Integrationsobjekt für astro.config.mjs. Ohne site in der Konfiguration bricht der Build ab. */
export function sitemapIntegration({
  build = baueSitemap,
  writeFile = schreibeDatei,
  readdir,
  readFile,
} = {}) {
  let site;
  return {
    name: 'sitemap',
    hooks: {
      'astro:config:done': ({ config }) => {
        site = config.site;
      },
      'astro:build:done': async ({ dir }) => {
        if (!site) throw new Error('SITEMAP: site fehlt in astro.config.mjs');
        const ordner = fileURLToPath(dir);
        const xml = await build(ordner, site, { readdir, readFile });
        await writeFile(join(ordner, 'sitemap.xml'), xml, 'utf8');
      },
    },
  };
}
