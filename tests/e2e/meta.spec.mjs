// Meta-Prüfung: Jede Seite (und die 404-Seite) hat Titel, Beschreibung, kanonische Adresse, Open-Graph-Angaben
// und Favicon. Dazu: unbekannte Adressen ergeben 404 mit Hinweis, robots.txt und sitemap.xml sind erreichbar.
// Die Negativ-Probe beweist, dass metaFehler eine fehlende description als META_MISSING meldet.
import { readdirSync } from 'node:fs';
import { relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { PAGES } from './pages.mjs';
import { metaFehler } from '../../scripts/meta-check.mjs';

const BASIS = 'https://terramag.eu';
const DIST = fileURLToPath(new URL('../../dist', import.meta.url));

/**
 * Alle Seiten des Builds, nicht nur die Liste in pages.mjs: Eine neue Seite ohne Beschreibung fällt so auch dann
 * auf, wenn sie niemand in die Liste einträgt. index.html wird zur Ordner-Adresse, andere Dateien bleiben.
 */
function routenAusDist() {
  return readdirSync(DIST, { recursive: true })
    .filter((datei) => datei.endsWith('.html'))
    .map((datei) => {
      const pfad = '/' + relative(DIST, `${DIST}${sep}${datei}`).split(sep).join('/');
      return pfad.endsWith('/index.html') ? pfad.slice(0, -'index.html'.length) : pfad;
    })
    .sort();
}

const ROUTEN = routenAusDist();

test('der Build enthält alle Seiten aus pages.mjs und die 404-Seite', () => {
  expect(ROUTEN).toEqual(expect.arrayContaining([...PAGES, '/404.html']));
});
// Die 404-Seite ist die Route von src/pages/404.astro (/404/); ihre kanonische Adresse folgt Astro, nicht der Datei.
const KANONISCH = { '/404.html': '/404/' };

for (const path of ROUTEN) {
  test.describe(`Meta ${path}`, () => {
    test('Pflichtangaben sind vorhanden', async ({ request }) => {
      const response = await request.get(path);
      expect(metaFehler(await response.text())).toEqual([]);
    });

    test('Werte: Titel, Beschreibung, kanonische Adresse, Open Graph und Favicon', async ({
      page,
    }) => {
      await page.goto(path);
      const head = await page.evaluate(() => {
        const meta = (name) => document.querySelector(`meta[name="${name}"]`)?.content ?? '';
        const og = (name) => document.querySelector(`meta[property="${name}"]`)?.content ?? '';
        return {
          title: document.title,
          description: meta('description'),
          canonical: document.querySelector('link[rel="canonical"]')?.href ?? '',
          ogTitle: og('og:title'),
          ogImage: og('og:image'),
          ogType: og('og:type'),
          favicon: document.querySelector('link[rel="icon"]')?.getAttribute('href') ?? '',
        };
      });
      expect(head.title.trim()).not.toBe('');
      expect(head.description.trim()).not.toBe('');
      expect(head.canonical).toBe(BASIS + (KANONISCH[path] ?? path));
      expect(head.ogTitle.trim()).not.toBe('');
      expect(head.ogImage).toMatch(/^https:\/\//);
      expect(head.ogType).not.toBe('');
      expect(head.favicon).toBe('/favicon.svg');
    });
  });
}

test('unbekannte Adresse: 404 mit Überschrift und Link zur Startseite', async ({ page }) => {
  const response = await page.goto('/gibt-es-nicht/');
  expect(response.status()).toBe(404);
  await expect(page.locator('h1')).toHaveText('Nothing here.');
  await expect(page.getByRole('link', { name: 'Back to the home page' })).toHaveAttribute(
    'href',
    '/',
  );
});

test('robots.txt ist erreichbar und nennt die Sitemap', async ({ request }) => {
  const response = await request.get('/robots.txt');
  expect(response.status()).toBe(200);
  expect(await response.text()).toContain('Sitemap: https://terramag.eu/sitemap.xml');
});

test('sitemap.xml ist erreichbar und XML', async ({ request }) => {
  const response = await request.get('/sitemap.xml');
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toMatch(/xml/);
  expect(await response.text()).toMatch(/^<\?xml/);
});

test('sitemap.xml listet genau die vier fertigen Seiten', async ({ request }) => {
  const response = await request.get('/sitemap.xml');
  const adressen = [...(await response.text()).matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]);
  expect(adressen.sort()).toEqual(
    [`${BASIS}/`, `${BASIS}/kontakt/`, `${BASIS}/markt/`, `${BASIS}/technologie/`].sort(),
  );
});

test('Negativ-Probe: fehlende description ergibt META_MISSING', async ({ request }) => {
  const response = await request.get('/__fixtures/meta-ohne-beschreibung.html');
  expect(metaFehler(await response.text())).toEqual(['META_MISSING: description']);
});
