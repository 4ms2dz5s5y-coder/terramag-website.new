// Astro-Konfiguration: statische Ausgabe, keine Bild-Optimierung (sharp ist per Override ausgeschlossen).
import { defineConfig, passthroughImageService } from 'astro/config';
import { fileURLToPath } from 'node:url';
import { main as platzhalterPruefung } from './scripts/placeholder-guard.mjs';

// Platzhalter-Wächter: Nach dem Build prüft er, ob Seiten mit data-platzhalter="true" im Ausgabeordner liegen.
// Mit TM_PRODUCTION=1 (npm run build:production) schlägt der Build dann fehl. Die Umgebungsvariable TM_PRODUCTION
// statt NODE_ENV: Astro setzt NODE_ENV bei jedem Build auf production.
const platzhalterWaechter = {
  name: 'platzhalter-waechter',
  hooks: {
    'astro:build:done': async ({ dir }) => {
      const code = await platzhalterPruefung({
        argv: [fileURLToPath(dir)],
        env: process.env,
      });
      if (code !== 0) {
        throw new Error('PLACEHOLDER_IN_PROD: Der Produktionsbuild enthält Platzhalterseiten.');
      }
    },
  },
};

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
    },
  },
  devToolbar: {
    enabled: false,
  },
  compressHTML: true,
  integrations: [platzhalterWaechter],
});
