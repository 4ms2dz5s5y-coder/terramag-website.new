// Tests der Sitemap-Integration: schreibt dist/sitemap.xml nach dem Build, nutzt site aus der Konfiguration
// und bricht ohne site ab. Der Schreibweg läuft einmal mit echtem Dateisystem.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { sitemapIntegration } from './sitemap-integration.mjs';

const wurzeln = [];
after(() => {
  for (const wurzel of wurzeln) rmSync(wurzel, { recursive: true, force: true });
});

/** Ein Ausgabeordner mit einer fertigen Seite, als Datei-URL (wie Astro sie übergibt). */
function ausgabe() {
  const wurzel = mkdtempSync(join(tmpdir(), 'sitemap-int-'));
  wurzeln.push(wurzel);
  mkdirSync(join(wurzel, 'team'));
  writeFileSync(
    join(wurzel, 'index.html'),
    '<html><body data-seitenstatus="fertig"></body></html>',
  );
  writeFileSync(
    join(wurzel, 'team', 'index.html'),
    '<html><body data-seitenstatus="fertig"></body></html>',
  );
  return { wurzel, dir: pathToFileURL(wurzel + '/') };
}

test('Integration hat den Namen und beide Hooks', () => {
  const integration = sitemapIntegration();
  assert.equal(integration.name, 'sitemap');
  assert.equal(typeof integration.hooks['astro:config:done'], 'function');
  assert.equal(typeof integration.hooks['astro:build:done'], 'function');
});

test('schreibt dist/sitemap.xml mit der site aus der Konfiguration', async () => {
  const { wurzel, dir } = ausgabe();
  const integration = sitemapIntegration();
  integration.hooks['astro:config:done']({ config: { site: 'https://terramag.eu' } });
  await integration.hooks['astro:build:done']({ dir });
  const xml = readFileSync(join(wurzel, 'sitemap.xml'), 'utf8');
  assert.match(xml, /<loc>https:\/\/terramag\.eu\/<\/loc>/);
  assert.match(xml, /<loc>https:\/\/terramag\.eu\/team\/<\/loc>/);
});

test('site als URL-Objekt funktioniert ebenso', async () => {
  const { wurzel, dir } = ausgabe();
  const integration = sitemapIntegration();
  integration.hooks['astro:config:done']({ config: { site: new URL('https://terramag.eu') } });
  await integration.hooks['astro:build:done']({ dir });
  assert.match(readFileSync(join(wurzel, 'sitemap.xml'), 'utf8'), /https:\/\/terramag\.eu\/team\//);
});

test('ohne site in der Konfiguration bricht der Build ab', async () => {
  const { dir } = ausgabe();
  const integration = sitemapIntegration();
  await assert.rejects(() => integration.hooks['astro:build:done']({ dir }), /SITEMAP: site fehlt/);
});

test('Bau und Schreiben sind austauschbar (Abhängigkeiten)', async () => {
  const geschrieben = [];
  const integration = sitemapIntegration({
    build: async (ordner, site) => `<x ordner="${ordner}" site="${site}"/>`,
    writeFile: async (pfad, inhalt, kodierung) => geschrieben.push([pfad, inhalt, kodierung]),
  });
  integration.hooks['astro:config:done']({ config: { site: 'https://beispiel.test' } });
  await integration.hooks['astro:build:done']({ dir: pathToFileURL('/tmp/ausgabe/') });
  assert.deepEqual(geschrieben, [
    [
      '/tmp/ausgabe/sitemap.xml',
      '<x ordner="/tmp/ausgabe/" site="https://beispiel.test"/>',
      'utf8',
    ],
  ]);
});
