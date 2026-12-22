// Tests der Navigation und der Fußzeile: Erreichbarkeit der Ziele, Markierung der aktuellen Seite,
// Seitenstatus (Platzhalter mit noindex) und Tastaturbedienung mit sichtbarem Fokus. Läuft auf Desktop- und Mobil-Größe.
import { test, expect } from '@playwright/test';

const NAV = [
  { href: '/', text: 'Home' },
  { href: '/technologie/', text: 'Technology' },
  { href: '/markt/', text: 'Market' },
  { href: '/team/', text: 'Team' },
  { href: '/kontakt/', text: 'Contact' },
];
const FUSS = [
  { href: '/impressum/', text: 'Legal notice (German)' },
  { href: '/datenschutz/', text: 'Privacy (German)' },
];
const ZIELE = [...NAV, ...FUSS].map((link) => link.href);
/**
 * Fertige Seiten im Test-Build (fester Sollwert): indexierbar, ohne noindex. Kontakt ist fertig, weil die
 * Datenschutzerklärung in content/legal.json freigegeben ist (OD-42). Team, Impressum und Datenschutz bleiben im
 * Test-Build Platzhalter, weil Personendaten nur in Produktion gelesen werden (scripts/personendaten.mjs).
 * Ändert sich die Freigabe, muss diese Liste bewusst mitgeändert werden.
 */
const FERTIG = ['/', '/technologie/', '/markt/', '/kontakt/'];

const GROESSEN = [
  ['Desktop', { width: 1280, height: 800 }],
  ['Mobil', { width: 390, height: 844 }],
];

/** Ein Fokusindikator gilt als sichtbar: Umriss (Stil, Breite > 0, nicht transparent) oder Schatten. */
function fokusSichtbar(info) {
  const transparent = info.umrissFarbe === 'transparent' || /,\s*0\)$/.test(info.umrissFarbe);
  const umriss = info.umrissStil !== 'none' && parseFloat(info.umrissBreite) > 0 && !transparent;
  return umriss || info.schatten !== 'none';
}

for (const [name, viewport] of GROESSEN) {
  test.describe(`Navigation (${name})`, () => {
    test.use({ viewport });

    for (const href of ZIELE) {
      test(`Ziel ${href} antwortet mit 200 und hat genau eine h1`, async ({ page }) => {
        const response = await page.goto(href);
        expect(response.status()).toBe(200);
        await expect(page.locator('h1')).toHaveCount(1);
      });

      if (FERTIG.includes(href)) {
        test(`Seite ${href} ist fertig und hat kein noindex`, async ({ page }) => {
          await page.goto(href);
          await expect(page.locator('body')).toHaveAttribute('data-seitenstatus', 'fertig');
          await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
        });
      } else {
        test(`Seite ${href} ist als Platzhalter mit noindex markiert`, async ({ page }) => {
          await page.goto(href);
          await expect(page.locator('body')).toHaveAttribute('data-seitenstatus', 'platzhalter');
          await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
        });
      }
    }

    for (const { href } of NAV) {
      test(`aria-current="page" steht auf dem Link zu ${href}`, async ({ page }) => {
        await page.goto(href);
        const nav = page.getByRole('navigation', { name: 'Main navigation' });
        await expect(nav.locator('a[aria-current="page"]')).toHaveCount(1);
        await expect(nav.locator('a[aria-current="page"]')).toHaveAttribute('href', href);
      });
    }

    test('Fußzeile verlinkt Impressum und Datenschutz', async ({ page }) => {
      await page.goto('/');
      const fuss = page.locator('footer');
      for (const { href, text } of FUSS) {
        await expect(fuss.getByRole('link', { name: text })).toHaveAttribute('href', href);
      }
    });

    test('Tab-Reihenfolge: Sprunglink, Logo, Navigation; jedes Ziel hat einen sichtbaren Fokus', async ({
      page,
    }) => {
      await page.goto('/');
      const reihenfolge = [];
      const erwartet = ['skip-link', 'wortmarke', ...NAV.map((link) => link.text)];
      for (let i = 0; i < erwartet.length; i += 1) {
        await page.keyboard.press('Tab');
        const info = await page.evaluate(() => {
          const el = document.activeElement;
          const stil = getComputedStyle(el);
          return {
            klasse: el.className,
            text: el.textContent.trim(),
            umrissStil: stil.outlineStyle,
            umrissBreite: stil.outlineWidth,
            umrissFarbe: stil.outlineColor,
            schatten: stil.boxShadow,
          };
        });
        const kennung =
          info.klasse === 'skip-link' || info.klasse === 'wortmarke' ? info.klasse : info.text;
        reihenfolge.push(kennung);
        expect(fokusSichtbar(info), `Fokus auf ${kennung} ist nicht sichtbar`).toBe(true);
      }
      expect(reihenfolge).toEqual(erwartet);
    });
  });
}
