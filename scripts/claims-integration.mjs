// Astro-Integration der Aussagen-Prüfung: Nach jedem Build (nicht nur in Produktion) prüft sie das Register, die
// Verweise der HTML-Seiten und die Textdateien im Ausgabeordner (siehe claims-lint.mjs). Die Seiten selbst prüft
// der Browser-Test (tests/e2e/claims.spec.mjs). Befunde brechen den Build ab. Abhängigkeiten sind austauschbar.
import { fileURLToPath } from 'node:url';
import { lintDist as pruefeDist, readRegister as ladeRegister } from './claims-lint.mjs';

/**
 * Liefert das Integrationsobjekt für astro.config.mjs. Der Hook astro:build:done wirft einen Error, der alle
 * Befunde auflistet (Code und Datei), sobald es welche gibt.
 */
export function claimsIntegration({ lint = pruefeDist, readRegister = ladeRegister } = {}) {
  return {
    name: 'claims',
    hooks: {
      'astro:build:done': async ({ dir }) => {
        const register = await readRegister();
        const befunde = await lint(fileURLToPath(dir), register);
        if (befunde.length > 0) {
          const liste = befunde.map(({ code, detail }) => `  ${code}: ${detail}`).join('\n');
          throw new Error(
            `CLAIM_LINT: ${befunde.length} Befund(e) im Aussagen-Register:\n${liste}`,
          );
        }
      },
    },
  };
}
