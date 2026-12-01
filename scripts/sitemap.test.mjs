// Tests der Sitemap: nur fertige Seiten ohne noindex, Ordner mit Schrägstrich, 404.html ausgeschlossen,
// XML-Escaping und gültiger Kopf mit urlset-Namensraum.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSitemap, hatNoindex, pfadZuAdresse, xmlEscape } from './sitemap.mjs';

const SITE = 'https://terramag.eu';
const FERTIG = '<html><body data-seitenstatus="fertig"><p>Inhalt</p></body></html>';
const PLATZHALTER = '<html><body data-seitenstatus="platzhalter"></body></html>';
const FERTIG_NOINDEX =
  '<html><head><meta name="robots" content="noindex"></head><body data-seitenstatus="fertig"></body></html>';

const wurzeln = [];
/** Legt einen Ausgabeordner mit den angegebenen Dateien an und liefert seinen Pfad. */
function ausgabe(dateien) {
  const wurzel = mkdtempSync(join(tmpdir(), 'sitemap-'));
  wurzeln.push(wurzel);
  for (const [pfad, inhalt] of Object.entries(dateien)) {
    const ziel = join(wurzel, pfad);
    mkdirSync(join(ziel, '..'), { recursive: true });
    writeFileSync(ziel, inhalt);
  }
  return wurzel;
}

after(() => {
  for (const wurzel of wurzeln) rmSync(wurzel, { recursive: true, force: true });
});

/** Die Fixture-Seite aus der Aufgabe: fertig, Platzhalter, fertig mit noindex, verschachtelt, 404 und ein "&". */
const FIXTURE = {
  'index.html': FERTIG,
  'markt/index.html': PLATZHALTER,
  'geheim/index.html': FERTIG_NOINDEX,
  'team/index.html': FERTIG,
  'team/mitglied/index.html': FERTIG,
  '404.html': FERTIG,
  'a&b/index.html': FERTIG,
};

test('listet nur fertige Seiten ohne noindex, sortiert und mit Schrägstrich', async () => {
  const dist = ausgabe(FIXTURE);
  const xml = await buildSitemap(dist, SITE);
  const locs = [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]);
  assert.deepEqual(locs, [
    'https://terramag.eu/',
    'https://terramag.eu/a&amp;b/',
    'https://terramag.eu/team/',
    'https://terramag.eu/team/mitglied/',
  ]);
});

test('Platzhalter, noindex und 404.html fehlen im XML', async () => {
  const dist = ausgabe(FIXTURE);
  const xml = await buildSitemap(dist, SITE);
  assert.doesNotMatch(xml, /markt/);
  assert.doesNotMatch(xml, /geheim/);
  assert.doesNotMatch(xml, /404/);
});

test('ohne fertige Seiten entsteht ein gültiges, leeres urlset', async () => {
  const dist = ausgabe({ 'index.html': PLATZHALTER });
  const xml = await buildSitemap(dist, SITE);
  assert.equal(
    xml,
    '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n</urlset>\n',
  );
});

test('Kopf ist XML mit dem urlset-Namensraum der Sitemaps', async () => {
  const dist = ausgabe(FIXTURE);
  const xml = await buildSitemap(dist, SITE);
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n/);
  assert.match(xml, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.match(xml, /<\/urlset>\n$/);
});

test('Adressen werden XML-escaped', async () => {
  const dist = ausgabe(FIXTURE);
  const xml = await buildSitemap(dist, SITE);
  assert.match(xml, /<loc>https:\/\/terramag\.eu\/a&amp;b\/<\/loc>/);
  assert.doesNotMatch(xml, /a&b/);
});

test('die Basisadresse darf einen Schrägstrich am Ende haben', async () => {
  const dist = ausgabe({ 'index.html': FERTIG });
  const xml = await buildSitemap(dist, `${SITE}/`);
  assert.match(xml, /<loc>https:\/\/terramag\.eu\/<\/loc>/);
});

test('mit injizierten readdir und readFile ohne Dateisystem', async () => {
  const baum = {
    '/d': [
      { name: 'index.html', dir: false },
      { name: 'x', dir: true },
      { name: 'readme.txt', dir: false },
    ],
    '/d/x': [{ name: 'index.html', dir: false }],
  };
  const inhalte = { '/d/index.html': FERTIG, '/d/x/index.html': FERTIG };
  const readdir = async (pfad) =>
    baum[pfad].map((e) => ({
      name: e.name,
      isDirectory: () => e.dir,
      isFile: () => !e.dir,
    }));
  const readFile = async (pfad) => inhalte[pfad];
  const xml = await buildSitemap('/d', SITE, { readdir, readFile });
  assert.deepEqual(
    [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]),
    ['https://terramag.eu/', 'https://terramag.eu/x/'],
  );
});

test('hatNoindex erkennt robots-Meta unabhängig von der Attributreihenfolge', () => {
  assert.equal(hatNoindex('<meta content="noindex" name="robots">'), true);
  assert.equal(hatNoindex('<meta name="robots" content="index, follow">'), false);
  assert.equal(hatNoindex('<meta name="description" content="noindex">'), false);
  assert.equal(hatNoindex('<p>noindex</p>'), false);
});

test('pfadZuAdresse bildet Ordner auf Adressen mit Schrägstrich ab', () => {
  assert.equal(pfadZuAdresse('index.html'), '/');
  assert.equal(pfadZuAdresse('team/index.html'), '/team/');
  assert.equal(pfadZuAdresse('seite.html'), '/seite.html');
});

test('xmlEscape ersetzt alle fünf Sonderzeichen', () => {
  assert.equal(xmlEscape(`&<>"'`), '&amp;&lt;&gt;&quot;&apos;');
  assert.equal(xmlEscape('plain'), 'plain');
});
