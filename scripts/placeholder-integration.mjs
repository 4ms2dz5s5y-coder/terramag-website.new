// Astro-Integration des Platzhalter-Wächters: Nach dem Build prüft sie den Ausgabeordner und bricht in
// Produktion ab (siehe placeholder-guard.mjs). Abhängigkeiten sind austauschbar, damit die Tests sie ersetzen können.
import { fileURLToPath } from 'node:url';
import { main as pruefe } from './placeholder-guard.mjs';

/**
 * Liefert das Integrationsobjekt für astro.config.mjs. Der Hook astro:build:done wirft einen Error mit
 * PLACEHOLDER_IN_PROD, wenn der Wächter 1 meldet.
 */
export function platzhalterWaechter({ main = pruefe, env = process.env, log } = {}) {
  return {
    name: 'platzhalter-waechter',
    hooks: {
      'astro:build:done': async ({ dir }) => {
        const code = await main({ argv: [fileURLToPath(dir)], env, log });
        if (code !== 0) {
          throw new Error('PLACEHOLDER_IN_PROD: Der Produktionsbuild enthält Platzhalterseiten.');
        }
      },
    },
  };
}
