// Tests der Navigation und der Fußzeile: Erreichbarkeit der Ziele, Markierung der aktuellen Seite und
// Tastaturbedienung mit sichtbarem Fokus. Läuft auf Desktop- und Mobil-Größe.
import { test, expect } from '@playwright/test';

const NAV = [
  { href: '/', text: 'Start' },
  { href: '/technologie/', text: 'Technologie' },
  { href: '/markt/', text: 'Markt' },
  { href: '/team/', text: 'Team' },
  { href: '/kontakt/', text: 'Kontakt' },
];
const FUSS = [
  { href: '/impressum/', text: 'Impressum' },
  { href: '/datenschutz/', text: 'Datenschutz' },
];
const ZIELE = [...NAV, ...FUSS].map((link) => link.href);

const GROESSEN = [
  ['Desktop', { width: 1280, height: 800 }],
  ['Mobil', { width: 390, height: 844 }],
];

for (const [name, viewport] of GROESSEN) {
  test.describe(`Navigation (${name})`, () => {
    test.use({ viewport });

    for (const href of ZIELE) {
      test(`Ziel ${href} antwortet mit 200 und hat genau eine h1`, async ({ page }) => {
        const response = await page.goto(href);
        expect(response.status()).toBe(200);
        await expect(page.locator('h1')).toHaveCount(1);
      });
    }

    for (const { href } of NAV) {
      test(`aria-current="page" steht auf dem Link zu ${href}`, async ({ page }) => {
        await page.goto(href);
        const nav = page.getByRole('navigation', { name: 'Hauptnavigation' });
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
  });
}

test.describe('Tastatur (Desktop)', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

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
          rahmen: stil.outlineStyle,
          schatten: stil.boxShadow,
        };
      });
      const kennung =
        info.klasse === 'skip-link' || info.klasse === 'wortmarke' ? info.klasse : info.text;
      reihenfolge.push(kennung);
      const sichtbar = info.rahmen !== 'none' || info.schatten !== 'none';
      expect(sichtbar, `Fokus auf ${kennung} ist nicht sichtbar`).toBe(true);
    }
    expect(reihenfolge).toEqual(erwartet);
  });
});
