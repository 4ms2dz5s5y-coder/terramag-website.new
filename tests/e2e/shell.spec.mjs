// Tests des Seitengerüsts: Kopfzeilen, Content-Security-Policy, Herkunft der Anfragen, Sprache, Tastaturbedienung,
// Verbot von Inline-Stilen und Inline-Skripten sowie Barrierefreiheit (axe). Negativ-Proben beweisen die Prüfer.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { parseHeaders, headersFor } from '../../scripts/headers.mjs';
import { PAGES } from './pages.mjs';

// Die Seitenliste steht in pages.mjs; sie wird hier nur bezogen, damit die Meta-Prüfung dieselbe Liste nutzt.
export { PAGES } from './pages.mjs';

// Nur die Rechtsseiten sind deutsch.
const DEUTSCH = ['/impressum/', '/datenschutz/'];

const RULES = parseHeaders(
  readFileSync(fileURLToPath(new URL('../../public/_headers', import.meta.url)), 'utf8'),
);

/**
 * Hängt die Prüfer an die Seite: CSP-Verletzungen (über window.__csp), Konsolenfehler und
 * Anfragen an andere Herkünfte. Liefert eine Funktion, die die Ergebnisse liest.
 */
async function instrument(page) {
  const requests = [];
  const consoleErrors = [];
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      window.__csp.push(`${event.violatedDirective} ${event.blockedURI || 'inline'}`);
    });
  });
  page.on('request', (request) => requests.push(request.url()));
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => consoleErrors.push(error.message));
  return async () => ({
    csp: await page.evaluate(() => window.__csp),
    consoleErrors,
    requests,
  });
}

for (const path of PAGES) {
  test.describe(`Seitengerüst ${path}`, () => {
    test('Sicherheits-Kopfzeilen entsprechen public/_headers', async ({ page }) => {
      const response = await page.goto(path);
      expect(response, 'Antwort fehlt').not.toBeNull();
      const actual = response.headers();
      for (const [name, value] of Object.entries(headersFor(RULES, path))) {
        expect(actual[name], name).toBe(value);
      }
    });

    test('keine CSP-Verletzung und keine Konsolenfehler', async ({ page }) => {
      const read = await instrument(page);
      await page.goto(path);
      await page.waitForLoadState('load');
      const { csp, consoleErrors } = await read();
      expect(csp.map((v) => `CSP_VIOLATION ${v}`)).toEqual([]);
      expect(consoleErrors).toEqual([]);
    });

    test('nur Anfragen an die eigene Herkunft', async ({ page, baseURL }) => {
      const read = await instrument(page);
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      const { requests } = await read();
      const origin = new URL(baseURL).origin;
      const externals = requests.filter((url) => new URL(url).origin !== origin);
      expect(externals.map((url) => `EXTERNAL_REQUEST ${url}`)).toEqual([]);
    });

    test('keine Cookies', async ({ page, context }) => {
      const response = await page.goto(path);
      await page.waitForLoadState('networkidle');
      expect(response.headers()['set-cookie']).toBeUndefined();
      expect(await page.evaluate(() => document.cookie)).toBe('');
      expect(await context.cookies()).toEqual([]);
    });

    test('Permissions-Policy: keine Funktion erlaubt', async ({ page }) => {
      await page.goto(path);
      const allowed = await page.evaluate(() => document.featurePolicy.allowedFeatures());
      expect(allowed).toEqual([]);
    });

    test('Sprache ist Deutsch', async ({ page }) => {
      await page.goto(path);
      const sprache = DEUTSCH.includes(path) ? 'de' : 'en';
      await expect(page.locator('html')).toHaveAttribute('lang', sprache);
    });

    test('der erste Tab-Druck fokussiert den Sprunglink zu #inhalt', async ({ page }) => {
      await page.goto(path);
      await expect(page.locator('#inhalt')).toHaveCount(1);
      await page.keyboard.press('Tab');
      const focused = await page.evaluate(() => {
        const el = document.activeElement;
        return { className: el.className, href: el.getAttribute('href') };
      });
      expect(focused).toEqual({ className: 'skip-link', href: '#inhalt' });
    });

    test('keine style-Attribute, kein <style>, kein Inline-<script>', async ({ page }) => {
      await page.goto(path);
      const offenders = await page.evaluate(() => ({
        styleAttribut: document.querySelectorAll('[style]').length,
        styleElement: document.querySelectorAll('style').length,
        inlineScript: [...document.querySelectorAll('script')].filter((s) => !s.hasAttribute('src'))
          .length,
      }));
      expect(offenders).toEqual({ styleAttribut: 0, styleElement: 0, inlineScript: 0 });
    });

    test('axe: keine kritischen oder schweren Verstöße', async ({ page }) => {
      await page.goto(path);
      const results = await new AxeBuilder({ page }).analyze();
      const schwer = results.violations.filter((v) => ['critical', 'serious'].includes(v.impact));
      expect(schwer.map((v) => `${v.id} (${v.impact})`)).toEqual([]);
    });
  });
}

test('Kopfzeilen gelten auch für 404 und Schriften', async ({ request }) => {
  for (const path of ['/gibt-es-nicht', '/fonts/inter-latin-wght-normal.woff2']) {
    const response = await request.get(path);
    const actual = response.headers();
    for (const [name, value] of Object.entries(headersFor(RULES, path))) {
      expect(actual[name], `${path} ${name}`).toBe(value);
    }
  }
});

test('dist enthält keine Source-Maps', () => {
  const dist = fileURLToPath(new URL('../../dist', import.meta.url));
  const maps = readdirSync(dist, { recursive: true }).filter((f) => String(f).endsWith('.map'));
  expect(maps).toEqual([]);
});

test.describe('Negativ-Proben (Prüfer müssen anschlagen)', () => {
  test('Inline-<style> wird als CSP-Verletzung erkannt', async ({ page }) => {
    const read = await instrument(page);
    await page.goto('/__fixtures/inline-style.html');
    await page.waitForLoadState('load');
    const { csp } = await read();
    expect(csp.length).toBeGreaterThan(0);
    expect(csp.map((v) => `CSP_VIOLATION ${v}`)[0]).toMatch(/^CSP_VIOLATION style-src/);
  });

  test.describe('externe Schrift', () => {
    test.use({ bypassCSP: true });

    test('externe Anfrage wird als EXTERNAL_REQUEST erkannt', async ({ page, baseURL }) => {
      const origin = new URL(baseURL).origin;
      await page.route('**/*', (route) => {
        const url = new URL(route.request().url());
        if (url.origin === origin) return route.continue();
        return route.abort();
      });
      const read = await instrument(page);
      await page.goto('/__fixtures/external-font.html');
      await page.waitForLoadState('domcontentloaded');
      const { requests } = await read();
      const externals = requests.filter((url) => new URL(url).origin !== origin);
      expect(externals).toContain('https://fonts.example.invalid/x.css');
    });
  });
});
