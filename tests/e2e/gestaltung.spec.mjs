// Tests der Gestaltung: 360 px ohne waagerechtes Scrollen (hell und dunkel), dunkles Farbschema, dekorative
// Bühnenbilder mit Feldlupe (aria-hidden, ohne Schrift) und ihre Bewegung, die sich per Knopf anhalten lässt
// (WCAG 2.2.2) und bei prefers-reduced-motion: reduce ausbleibt.
import { test, expect } from '@playwright/test';
import { PAGES } from './pages.mjs';

const LUPEN = { '/': 'magnete', '/technologie/': 'gefuege', '/markt/': 'motor' };

for (const colorScheme of ['light', 'dark']) {
  test.describe(`Schmale Ansicht 360 px (${colorScheme})`, () => {
    test.use({ viewport: { width: 360, height: 780 }, colorScheme });

    for (const pfad of [...PAGES, '/gibt-es-nicht']) {
      test(`${pfad}: kein waagerechtes Scrollen`, async ({ page }) => {
        await page.goto(pfad);
        const ueberstand = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(ueberstand).toBeLessThanOrEqual(0);
      });
    }
  });
}

test.describe('Dunkles Farbschema', () => {
  test.use({ colorScheme: 'dark' });

  test('Hintergrund ist dunkel, Text hell, Logo in der dunklen Fassung', async ({ page }) => {
    await page.goto('/');
    const farben = await page.evaluate(() => {
      const kanal = (farbe) => farbe.match(/\d+/g).slice(0, 3).map(Number);
      const stil = getComputedStyle(document.body);
      return { hintergrund: kanal(stil.backgroundColor), text: kanal(stil.color) };
    });
    expect(Math.max(...farben.hintergrund)).toBeLessThan(60);
    expect(Math.min(...farben.text)).toBeGreaterThan(200);
    const logo = await page.locator('.wortmarke img').evaluate((img) => img.currentSrc);
    expect(new URL(logo).pathname).toBe('/logo-dunkel.svg');
  });
});

/** Position der Lupe (Anteile der Bildfläche als CSS-Prozentwerte). */
const position = (page) =>
  page.locator('[data-lupe]').evaluate((el) => {
    const stil = getComputedStyle(el);
    return `${stil.getPropertyValue('--lupe-x').trim()} ${stil.getPropertyValue('--lupe-y').trim()}`;
  });
const RUHE = '68.6% 46.6%';
const KNOPF = '[data-lupe-knopf]';

for (const [pfad, motiv] of Object.entries(LUPEN)) {
  test.describe(`Feldlupe ${pfad}`, () => {
    test('genau eine Lupe, dekorativ, ohne Schrift, alle Bilder geladen', async ({ page }) => {
      await page.goto(pfad);
      const lupe = page.locator('[data-lupe]');
      await expect(lupe).toHaveCount(1);
      await expect(lupe).toHaveAttribute('data-lupe', motiv);
      await expect(lupe).toHaveAttribute('aria-hidden', 'true');
      expect((await lupe.textContent()).trim()).toBe('');
      const breiten = await lupe
        .locator('img')
        .evaluateAll((bilder) =>
          Promise.all(bilder.map((bild) => bild.decode().then(() => bild.naturalWidth))),
        );
      expect(breiten).toEqual([1920, 1920]);
    });

    test.describe('mit Bewegung', () => {
      test.use({ reducedMotion: 'no-preference' });

      test('die Lupe wandert, der Knopf hält sie an und startet sie wieder (WCAG 2.2.2)', async ({
        page,
      }) => {
        await page.goto(pfad);
        await expect.poll(() => position(page), { timeout: 3000 }).not.toBe(RUHE);
        const knopf = page.locator(KNOPF);
        await expect(knopf).toHaveText('Bewegung anhalten');
        // Tastatur statt Maus: Der Zeiger würde die Lupe führen.
        await knopf.focus();
        await page.keyboard.press('Enter');
        await expect(knopf).toHaveText('Bewegung starten');
        const angehalten = await position(page);
        await page.waitForTimeout(600);
        expect(await position(page)).toBe(angehalten);
        await page.keyboard.press('Enter');
        await expect(knopf).toHaveText('Bewegung anhalten');
        await expect.poll(() => position(page), { timeout: 3000 }).not.toBe(angehalten);
      });

      test('die Lupe folgt dem Zeiger', async ({ page }) => {
        await page.goto(pfad);
        const rahmen = await page.locator('.lupe-flaeche').boundingBox();
        const buehne = await page.locator('.buehne').boundingBox();
        const x = rahmen.x + rahmen.width * 0.85;
        const y = buehne.y + buehne.height * 0.3;
        await page.mouse.move(x, y);
        const soll = ((x - rahmen.x) / rahmen.width) * 100;
        await expect
          .poll(async () => Math.abs(parseFloat(await position(page)) - soll), { timeout: 3000 })
          .toBeLessThan(1);
      });

      test('reduzierte Bewegung zur Laufzeit: zurück in die Ruheposition, ohne Knopf', async ({
        page,
      }) => {
        await page.goto(pfad);
        await expect.poll(() => position(page), { timeout: 3000 }).not.toBe(RUHE);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await expect
          .poll(async () => (await position(page)).split(' ').map(parseFloat), { timeout: 3000 })
          .toEqual([68.6, 46.6]);
        await expect(page.locator(KNOPF)).toBeHidden();
      });
    });

    test.describe('mit reduzierter Bewegung', () => {
      test.use({ reducedMotion: 'reduce' });

      test('die Lupe bleibt in der Ruheposition', async ({ page }) => {
        await page.goto(pfad);
        await page.waitForTimeout(600);
        expect(await position(page)).toBe(RUHE);
        await expect(page.locator(KNOPF)).toBeHidden();
      });
    });

    test.describe('ohne JavaScript', () => {
      test.use({ javaScriptEnabled: false });

      test('Bild und Überschrift sind da, der Knopf fehlt', async ({ page }) => {
        await page.goto(pfad);
        await expect(page.locator('h1')).toBeVisible();
        await expect(page.locator('.lupe-blick')).toBeVisible();
        await expect(page.locator(KNOPF)).toBeHidden();
      });
    });
  });
}
