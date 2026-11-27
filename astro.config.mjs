// Astro-Konfiguration: statische Ausgabe, keine Bild-Optimierung (sharp ist per Override ausgeschlossen).
import { defineConfig, passthroughImageService } from 'astro/config';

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
});
