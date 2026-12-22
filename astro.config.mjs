// Astro-Konfiguration: statische Ausgabe, keine Bild-Optimierung (sharp ist per Override ausgeschlossen).
import { defineConfig, passthroughImageService } from 'astro/config';
import { platzhalterWaechter } from './scripts/placeholder-integration.mjs';
import { sitemapIntegration } from './scripts/sitemap-integration.mjs';
import { claimsIntegration } from './scripts/claims-integration.mjs';

// Platzhalter-Wächter (scripts/placeholder-integration.mjs): Nach dem Build bricht er in Produktion ab, solange
// Seiten nicht als fertig markiert sind. Produktion: TM_PRODUCTION=1 oder Cloudflare Pages auf dem Zweig production.
// Sitemap (scripts/sitemap-integration.mjs): schreibt nach dem Build dist/sitemap.xml mit den fertigen Seiten ohne noindex.
// Aussagen (scripts/claims-integration.mjs): prüft nach jedem Build das Register content/claims.json, die Verweise und die Textdateien; Befunde brechen ab (Seiten: Browser-Test).

export default defineConfig({
  output: 'static',
  site: 'https://terramag.eu',
  build: {
    // Keine Inline-Styles: Alle CSS-Dateien bleiben externe Dateien, damit die CSP ohne 'unsafe-inline' gilt.
    inlineStylesheets: 'never',
    format: 'directory',
  },
  i18n: {
    defaultLocale: 'de',
    locales: ['de', 'en'],
    routing: { prefixDefaultLocale: false },
  },
  image: {
    service: passthroughImageService(),
  },
  vite: {
    build: {
      sourcemap: false,
      // Keine Inline-Skripte und keine data-URIs: Vite würde kleine Skripte sonst ins HTML schreiben, was die
      // CSP (script-src 'self') blockiert.
      assetsInlineLimit: 0,
    },
  },
  devToolbar: {
    enabled: false,
  },
  compressHTML: true,
  integrations: [platzhalterWaechter(), sitemapIntegration(), claimsIntegration()],
});
