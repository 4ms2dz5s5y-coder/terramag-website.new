// Tests der Gestaltung: 360 px ohne waagerechtes Scrollen (hell und dunkel), dunkles Farbschema, dekorative
// Isometrien (aria-hidden, ohne Schrift) und ihre Bewegung, die bei prefers-reduced-motion: reduce ausbleibt
// und sonst nach spätestens 5 Sekunden stillsteht (WCAG 2.2.2). Dasselbe gilt für die Lupe im Titelbild der
// Startseite (Feldlupe).
import { test, expect } from '@playwright/test';
import { PAGES } from './pages.mjs';

const GRAFIKEN = { '/technologie/': 'zerfall', '/markt/': 'turbine' };
// Ruhestelle der Lupe in Prozent (src/components/Feldlupe.astro und src/lib/feldlupe.mjs).
const LUPE_RUHE = { x: 50, y: 48 };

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

test.describe('Titelbild Feldlupe /', () => {
  // Lage beider Kreise (Ausschnitt und Rand); sie müssen immer übereinstimmen.
  const lage = (page) =>
    page.locator('[data-feldlupe] .feldlupe-kreis').evaluateAll((kreise) => {
      const werte = kreise.map((k) => `${k.getAttribute('cx')}|${k.getAttribute('cy')}`);
      if (new Set(werte).size !== 1) return { x: NaN, y: NaN };
      const [x, y] = werte[0].split('|').map(parseFloat);
      return { x, y };
    });
  const inRuhe = (p) => Math.abs(p.x - LUPE_RUHE.x) < 0.05 && Math.abs(p.y - LUPE_RUHE.y) < 0.05;

  test('genau ein Titelbild, dekorativ, mit erklärendem Hinweis im Text', async ({ page }) => {
    await page.goto('/');
    const feld = page.locator('[data-feldlupe]');
    await expect(feld).toHaveCount(1);
    await expect(feld).toHaveAttribute('aria-hidden', 'true');
    await expect(feld.locator('image')).toHaveCount(2);
    expect(await feld.locator('text, foreignObject').count()).toBe(0);
    for (const bild of await feld.locator('image').all()) {
      const antwort = await page.request.get(await bild.getAttribute('href'));
      expect(antwort.status()).toBe(200);
      expect(antwort.headers()['content-type']).toBe('image/webp');
    }
    // Die Größe der Lupe kommt aus dem CSS (Eigenschaft r), nicht aus dem Startwert im Attribut.
    const r = await feld.locator('.feldlupe-ring').evaluate((k) => getComputedStyle(k).r);
    expect(r).not.toBe('120px');
    await expect(page.locator('.feldlupe-hinweis')).toContainText(
      'Beide Bilder sind KI-Illustrationen',
    );
    await expect(page.locator('h1')).toHaveText('Die Kraft ist noch da.');
  });

  test.describe('mit Bewegung', () => {
    test.use({ reducedMotion: 'no-preference' });

    test('die Lupe wandert und steht nach spätestens 5 Sekunden an der Ruhestelle still (WCAG 2.2.2)', async ({
      page,
    }) => {
      // Streng gemessen: ab dem Aufruf der Seite, also vor dem Beginn der Bewegung (Ladezeit zählt mit).
      const beginn = Date.now();
      await page.goto('/');
      await expect
        .poll(async () => inRuhe(await lage(page)), { timeout: 3000, intervals: [50] })
        .toBe(false);
      await expect
        .poll(async () => inRuhe(await lage(page)), { timeout: 5000, intervals: [50] })
        .toBe(true);
      expect(Date.now() - beginn).toBeLessThan(5000);
      const ruhe = await lage(page);
      await page.waitForTimeout(1000);
      expect(await lage(page)).toEqual(ruhe);
    });

    test('nach dem Stillstand folgt die Lupe dem Zeiger', async ({ page }) => {
      await page.goto('/');
      await expect
        .poll(async () => inRuhe(await lage(page)), { timeout: 3000, intervals: [50] })
        .toBe(false);
      await expect.poll(async () => inRuhe(await lage(page)), { timeout: 6000 }).toBe(true);
      const rahmen = await page.locator('[data-feldlupe]').boundingBox();
      await page.mouse.move(rahmen.x + rahmen.width * 0.8, rahmen.y + rahmen.height * 0.3);
      await expect
        .poll(
          async () => {
            const p = await lage(page);
            return Math.abs(p.x - 80) < 1 && Math.abs(p.y - 30) < 1;
          },
          { timeout: 3000 },
        )
        .toBe(true);
    });
    test('Wechsel des Layouts: Lupe an der Ruhestelle, keine neue Wanderung', async ({ page }) => {
      await page.goto('/');
      await expect.poll(async () => inRuhe(await lage(page)), { timeout: 6000 }).toBe(false);
      await expect.poll(async () => inRuhe(await lage(page)), { timeout: 6000 }).toBe(true);
      const rahmen = await page.locator('[data-feldlupe]').boundingBox();
      await page.mouse.move(rahmen.x + rahmen.width * 0.8, rahmen.y + rahmen.height * 0.3);
      await expect.poll(async () => inRuhe(await lage(page)), { timeout: 3000 }).toBe(false);
      const breite = page.viewportSize().width;
      await page.setViewportSize({ width: breite >= 768 ? 600 : 1000, height: 900 });
      await expect.poll(async () => inRuhe(await lage(page)), { timeout: 2000 }).toBe(true);
      const ruhe = await lage(page);
      await page.waitForTimeout(1000);
      expect(await lage(page)).toEqual(ruhe);
    });

    test('Tab im Hintergrund: keine Bewegung, danach Stillstand an der Ruhestelle', async ({
      page,
    }) => {
      await page.goto('/');
      await expect
        .poll(async () => inRuhe(await lage(page)), { timeout: 3000, intervals: [50] })
        .toBe(false);
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await page.waitForTimeout(200);
      const versteckt = await lage(page);
      await page.waitForTimeout(800);
      expect(await lage(page)).toEqual(versteckt);
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await expect.poll(async () => inRuhe(await lage(page)), { timeout: 5000 }).toBe(true);
    });
  });

  test.describe('mit reduzierter Bewegung', () => {
    test.use({ reducedMotion: 'reduce' });

    test('die Lupe wandert nicht und springt ohne Gleiten zum Zeiger', async ({ page }) => {
      await page.goto('/');
      await page.waitForTimeout(1500);
      expect(inRuhe(await lage(page))).toBe(true);
      const rahmen = await page.locator('[data-feldlupe]').boundingBox();
      await page.mouse.move(rahmen.x + rahmen.width * 0.25, rahmen.y + rahmen.height * 0.75);
      const p = await lage(page);
      expect(Math.abs(p.x - 25)).toBeLessThan(1);
      expect(Math.abs(p.y - 75)).toBeLessThan(1);
    });
  });
});
