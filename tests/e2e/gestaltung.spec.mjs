// Tests der Gestaltung: 360 px ohne waagerechtes Scrollen (hell und dunkel), dunkles Farbschema, dekorative
// Isometrien (aria-hidden, ohne Schrift) und ihre Bewegung, die bei prefers-reduced-motion: reduce ausbleibt
// und sonst nach spätestens 5 Sekunden stillsteht (WCAG 2.2.2).
import { test, expect } from '@playwright/test';
import { PAGES } from './pages.mjs';

const GRAFIKEN = { '/': 'rotor', '/technologie/': 'zerfall', '/markt/': 'turbine' };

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

for (const [pfad, konzept] of Object.entries(GRAFIKEN)) {
  test.describe(`Isometrie ${pfad}`, () => {
    test('genau eine Grafik, dekorativ, ohne Schrift', async ({ page }) => {
      await page.goto(pfad);
      const grafik = page.locator('[data-isometrie]');
      await expect(grafik).toHaveCount(1);
      await expect(grafik).toHaveAttribute('data-isometrie', konzept);
      await expect(grafik).toHaveAttribute('aria-hidden', 'true');
      expect(await grafik.locator('text, foreignObject').count()).toBe(0);
      expect((await grafik.textContent()).trim()).toBe('');
    });

    test.describe('mit Bewegung', () => {
      test.use({ reducedMotion: 'no-preference' });

      test('die Linien bewegen sich', async ({ page }) => {
        await page.goto(pfad);
        const linie = page.locator('[data-isometrie] polyline').first();
        const vorher = await linie.getAttribute('points');
        await expect.poll(() => linie.getAttribute('points'), { timeout: 3000 }).not.toBe(vorher);
      });

      test('nach dem Einblenden sind alle Linien vollständig sichtbar (nicht zerstückelt)', async ({
        page,
      }) => {
        await page.goto(pfad);
        const linien = page.locator('[data-isometrie] polyline:not(.iso-gestrichelt)');
        const stil = () =>
          linien.evaluateAll((ls) =>
            ls.map((l) => {
              const s = getComputedStyle(l);
              return `${s.strokeDasharray}|${s.opacity}`;
            }),
          );
        await expect
          .poll(async () => [...new Set(await stil())], { timeout: 4000 })
          .toEqual(['none|1']);
      });

      test('die selbstständige Bewegung steht nach spätestens 5 Sekunden still (WCAG 2.2.2)', async ({
        page,
        request,
      }) => {
        const html = await (await request.get(pfad)).text();
        // Ruhezustand aller Linien, wie ihn der Build ausliefert.
        const ruhe = [...html.matchAll(/<polyline[^>]*\spoints="([^"]+)"/g)].map((m) => m[1]);
        await page.goto(pfad);
        const linien = page.locator('[data-isometrie] polyline');
        const lesen = () => linien.evaluateAll((ls) => ls.map((l) => l.getAttribute('points')));
        expect(ruhe).toHaveLength(await linien.count());
        // Ab dem Beginn der Bewegung messen, nicht ab dem Laden.
        await expect.poll(lesen, { timeout: 3000 }).not.toEqual(ruhe);
        const beginn = Date.now();
        // Spätestens 5 Sekunden nach Beginn: alle Linien im Ruhezustand aus dem Build.
        await expect.poll(lesen, { timeout: 5000, intervals: [100] }).toEqual(ruhe);
        expect(Date.now() - beginn).toBeLessThan(5000);
        await page.waitForTimeout(1000);
        expect(await lesen()).toEqual(ruhe);
      });

      test('nach dem Stillstand folgt die Grafik weiter dem Zeiger', async ({ page, request }) => {
        const html = await (await request.get(pfad)).text();
        const ruhe = html.match(/<polyline[^>]*\spoints="([^"]+)"/)[1];
        await page.goto(pfad);
        const grafik = page.locator('[data-isometrie]');
        const linie = grafik.locator('polyline').first();
        await expect.poll(() => linie.getAttribute('points'), { timeout: 3000 }).not.toBe(ruhe);
        await expect.poll(() => linie.getAttribute('points'), { timeout: 6000 }).toBe(ruhe);
        const rahmen = await grafik.boundingBox();
        await page.mouse.move(rahmen.x + rahmen.width * 0.95, rahmen.y + rahmen.height / 2);
        await expect.poll(() => linie.getAttribute('points'), { timeout: 3000 }).not.toBe(ruhe);
      });

      test('reduzierte Bewegung zur Laufzeit: zurück in den Ruhezustand aus dem Build', async ({
        page,
        request,
      }) => {
        const html = await (await request.get(pfad)).text();
        await page.goto(pfad);
        const linie = page.locator('[data-isometrie] polyline').first();
        // Ruhezustand: das erste points-Attribut im HTML aus dem Build.
        const ruhe = html.match(/<polyline[^>]*\spoints="([^"]+)"/)[1];
        await expect.poll(() => linie.getAttribute('points'), { timeout: 3000 }).not.toBe(ruhe);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await expect.poll(() => linie.getAttribute('points'), { timeout: 3000 }).toBe(ruhe);
        await page.waitForTimeout(400);
        expect(await linie.getAttribute('points')).toBe(ruhe);
      });
    });

    test.describe('mit reduzierter Bewegung', () => {
      test.use({ reducedMotion: 'reduce' });

      test('die Linien bleiben im Ruhezustand aus dem Build', async ({ page, request }) => {
        const html = await (await request.get(pfad)).text();
        await page.goto(pfad);
        const punkte = await page
          .locator('[data-isometrie] polyline')
          .evaluateAll((linien) => linien.map((l) => l.getAttribute('points')));
        await page.waitForTimeout(600);
        const spaeter = await page
          .locator('[data-isometrie] polyline')
          .evaluateAll((linien) => linien.map((l) => l.getAttribute('points')));
        expect(spaeter).toEqual(punkte);
        expect(html).toContain(`points="${punkte[0]}"`);
      });
    });
  });
}
