// Tests der Astro-Integration: Der Hook astro:build:done wirft nur in Produktion bei Platzhalterseiten.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { platzhalterWaechter } from './placeholder-integration.mjs';

const wurzeln = [];
/** Legt einen Ausgabeordner mit den angegebenen Dateien an und liefert seine URL. */
function ausgabe(dateien) {
  const wurzel = mkdtempSync(join(tmpdir(), 'platzhalter-int-'));
  wurzeln.push(wurzel);
  for (const [pfad, inhalt] of Object.entries(dateien)) {
    const ziel = join(wurzel, pfad);
    mkdirSync(join(ziel, '..'), { recursive: true });
    writeFileSync(ziel, inhalt);
  }
  return pathToFileURL(wurzel + '/');
}
const FERTIG = '<html><body data-seitenstatus="fertig"></body></html>';
const PLATZHALTER = '<html><body data-seitenstatus="platzhalter"></body></html>';
const STUMM = { log() {}, error() {} };

/** Führt den Hook mit einem Ausgabeordner und den angegebenen Umgebungsvariablen aus. */
function hook(dir, env) {
  const integration = platzhalterWaechter({ env, log: STUMM });
  return integration.hooks['astro:build:done']({ dir });
}

after(() => {
  for (const wurzel of wurzeln) rmSync(wurzel, { recursive: true, force: true });
});

test('Integration hat den Namen und den Hook astro:build:done', () => {
  const integration = platzhalterWaechter({ env: {}, log: STUMM });
  assert.equal(integration.name, 'platzhalter-waechter');
  assert.equal(typeof integration.hooks['astro:build:done'], 'function');
});

test('Produktion mit TM_PRODUCTION=1 und Platzhalter: Error mit PLACEHOLDER_IN_PROD', async () => {
  const dir = ausgabe({ 'index.html': PLATZHALTER });
  await assert.rejects(() => hook(dir, { TM_PRODUCTION: '1' }), /PLACEHOLDER_IN_PROD/);
});

test('Produktion auf Cloudflare Pages (production) und Platzhalter: Error', async () => {
  const dir = ausgabe({ 'index.html': PLATZHALTER });
  await assert.rejects(
    () => hook(dir, { CF_PAGES: '1', CF_PAGES_BRANCH: 'production' }),
    /PLACEHOLDER_IN_PROD/,
  );
});

test('kein Produktionsbuild mit Platzhalter: kein Fehler', async () => {
  const dir = ausgabe({ 'index.html': PLATZHALTER });
  await hook(dir, {});
});

test('Vorschau auf Cloudflare Pages mit Platzhalter: kein Fehler', async () => {
  const dir = ausgabe({ 'index.html': PLATZHALTER });
  await hook(dir, { CF_PAGES: '1', CF_PAGES_BRANCH: 'preview-x' });
});

test('Produktion ohne Platzhalter: kein Fehler', async () => {
  const dir = ausgabe({ 'index.html': FERTIG });
  await hook(dir, { TM_PRODUCTION: '1' });
});
