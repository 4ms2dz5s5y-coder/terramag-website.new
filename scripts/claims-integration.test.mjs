// Tests der Aussagen-Integration: Der Hook astro:build:done wirft nur bei Befunden, unabhängig von der Umgebung.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { after } from 'node:test';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { claimsIntegration } from './claims-integration.mjs';

const wurzeln = [];
after(() => {
  for (const wurzel of wurzeln) rmSync(wurzel, { recursive: true, force: true });
});

const GUELTIG = { claims: [] };
const ORDNER = pathToFileURL('/projekt/dist/');

/** Führt den Hook mit der gegebenen Lintfunktion und dem gegebenen Register aus. */
function hook(lint, readRegister = async () => GUELTIG) {
  return claimsIntegration({ lint, readRegister }).hooks['astro:build:done']({ dir: ORDNER });
}

test('Integration hat den Namen und den Hook astro:build:done', () => {
  const integration = claimsIntegration({
    lint: async () => [],
    readRegister: async () => GUELTIG,
  });
  assert.equal(integration.name, 'claims');
  assert.equal(typeof integration.hooks['astro:build:done'], 'function');
});

test('ohne Befund: kein Fehler, und die Lintfunktion bekommt den Ordner und das Register', async () => {
  let aufruf = null;
  await hook(async (ordner, register) => {
    aufruf = { ordner, register };
    return [];
  });
  assert.equal(aufruf.ordner, '/projekt/dist/');
  assert.deepEqual(aufruf.register, GUELTIG);
});

test('mit Befunden: Error mit CLAIM_LINT und jeder Befund als Zeile', async () => {
  await assert.rejects(
    () =>
      hook(async () => [
        { code: 'CLAIM_UNKNOWN', detail: 'index.html: gibt-es-nicht' },
        { code: 'FORBIDDEN_TERM', detail: 'markt/index.html: „klimaneutral“ (klimaneutral)' },
      ]),
    (fehler) => {
      assert.ok(fehler instanceof Error);
      assert.match(fehler.message, /^CLAIM_LINT: 2 Befund\(e\)/);
      assert.match(fehler.message, /CLAIM_UNKNOWN: index\.html: gibt-es-nicht/);
      assert.match(fehler.message, /FORBIDDEN_TERM: markt\/index\.html/);
      return true;
    },
  );
});

test('Befunde lösen den Fehler auch ohne Produktionsumgebung aus', async () => {
  await assert.rejects(
    () => hook(async () => [{ code: 'CLAIM_SCHEMA', detail: 'claims fehlt' }]),
    /CLAIM_LINT/,
  );
});

test('ohne eigene Registerfunktion liest die Integration content/claims.json', async () => {
  let register = null;
  const integration = claimsIntegration({
    lint: async (ordner, reg) => {
      register = reg;
      return [];
    },
  });
  await integration.hooks['astro:build:done']({ dir: ORDNER });
  assert.ok(Array.isArray(register.claims));
});

test('ein Fehler beim Lesen des Registers bricht den Build ab', async () => {
  await assert.rejects(
    () =>
      hook(
        async () => [],
        async () => {
          throw new Error('CLAIM_SCHEMA: kaputt');
        },
      ),
    /CLAIM_SCHEMA: kaputt/,
  );
});

test('ohne eigene Lintfunktion prüft die Integration den echten Ordner (Textdateien und HTML-Text)', async () => {
  const wurzel = mkdtempSync(join(tmpdir(), 'claims-int-'));
  wurzeln.push(wurzel);
  writeFileSync(join(wurzel, 'robots.txt'), 'Hinweis: klimaneutral');
  const integration = claimsIntegration({ readRegister: async () => GUELTIG });
  await assert.rejects(
    () => integration.hooks['astro:build:done']({ dir: pathToFileURL(wurzel + '/') }),
    /CLAIM_LINT: 1 Befund[\s\S]*FORBIDDEN_TERM: robots\.txt/,
  );
  writeFileSync(join(wurzel, 'robots.txt'), 'Text');
  writeFileSync(join(wurzel, 'index.html'), '<html><body><p>klimaneutral</p></body></html>');
  await assert.rejects(
    () => integration.hooks['astro:build:done']({ dir: pathToFileURL(wurzel + '/') }),
    /FORBIDDEN_TERM: index\.html/,
  );
  writeFileSync(join(wurzel, 'index.html'), '<html><body><p>Text</p></body></html>');
  await integration.hooks['astro:build:done']({ dir: pathToFileURL(wurzel + '/') });
});
