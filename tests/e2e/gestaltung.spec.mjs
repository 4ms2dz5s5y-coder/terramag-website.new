// Tests der Gestaltung: 360 px ohne waagerechtes Scrollen (hell und dunkel), dunkles Farbschema, Scroll-Filme
// (dekorativ, laufen nur mit dem Scrollen, Standbild bei prefers-reduced-motion: reduce und ohne JavaScript) und die
// Lupe im Titelbild der Startseite, die nach spätestens 5 Sekunden stillsteht (WCAG 2.2.2) und beim Scrollen wächst.
import { test, expect } from '@playwright/test';
import { PAGES } from './pages.mjs';

const FILME = { '/': ['pulver', 'wind', 'motor'] };

/** Bringt den Anfang eines Films oben ans Fenster. */
const zumFilm = (film) =>
  film.evaluate((el) => {
    window.scrollBy({ top: el.getBoundingClientRect().top, behavior: 'instant' });
  });
/** Scrollt die ganze Seite in Schritten durch, damit auch Bilder mit loading="lazy" laden. */
const scrolleDurch = async (page) => {
  const schritte = await page.evaluate(() =>
    Math.ceil(document.documentElement.scrollHeight / window.innerHeight),
  );
  for (let i = 0; i <= schritte; i += 1) {
    await page.evaluate((n) => window.scrollTo(0, n * window.innerHeight), i);
    await page.waitForTimeout(60);
  }
};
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

for (const [pfad, szenen] of Object.entries(FILME)) {
  test.describe(`Scroll-Filme ${pfad}`, () => {
    test('Szenen, dekorativ, und jedes Einzelbild ist da', async ({ page }) => {
      await page.goto(pfad);
      const filme = page.locator('[data-film]');
      expect(await filme.evaluateAll((els) => els.map((el) => el.dataset.film))).toEqual(szenen);
      for (const film of await filme.all()) {
        const buehne = film.locator('.film-buehne');
        await expect(buehne).toHaveAttribute('aria-hidden', 'true');
        expect((await buehne.textContent()).trim()).toBe('');
        const { film: szene, bilder } = await film.evaluate((el) => ({ ...el.dataset }));
        for (const groesse of ['gross', 'klein']) {
          for (let i = 0; i < Number(bilder); i += 1) {
            const adresse = `/film/${szene}/${groesse}/${String(i).padStart(3, '0')}.webp`;
            const antwort = await page.request.get(adresse);
            expect(antwort.status(), adresse).toBe(200);
          }
        }
      }
    });

    test.describe('mit Bewegung', () => {
      test.use({ reducedMotion: 'no-preference' });

      for (const szene of szenen) {
        test(`Film ${szene} folgt dem Scrollen und steht sonst still (WCAG 2.2.2)`, async ({
          page,
        }) => {
          await page.goto(pfad);
          const film = page.locator(`[data-film="${szene}"]`);
          const bild = () => film.evaluate((el) => Number(el.dataset.bild ?? -1));
          await zumFilm(film);
          await expect.poll(bild, { timeout: 8000 }).toBe(0);
          await page.waitForTimeout(800);
          expect(await bild()).toBe(0);
          // Ans Ende des Films: letztes Bild.
          await film.evaluate((el) => {
            const { bottom } = el.getBoundingClientRect();
            window.scrollBy({ top: bottom - window.innerHeight, behavior: 'instant' });
          });
          const letztes = await film.evaluate((el) => Number(el.dataset.bilder) - 1);
          await expect.poll(bild, { timeout: 15000 }).toBe(letztes);
          await page.waitForTimeout(500);
          expect(await bild()).toBe(letztes);
          // Weit weg (Bilder werden freigegeben) und zurück an den Anfang: wieder das erste Bild.
          await page.evaluate(() => {
            const unten = document.documentElement.scrollHeight;
            const weit = window.scrollY > unten / 2 ? 0 : unten;
            window.scrollTo({ top: weit, behavior: 'instant' });
          });
          await page.waitForTimeout(400);
          await zumFilm(film);
          await expect.poll(bild, { timeout: 8000 }).toBe(0);
        });
      }

      test('Stillstand mitten im Film: ein ganzes, scharfes Bild statt einer Überblendung', async ({
        page,
      }) => {
        await page.goto(pfad);
        const film = page.locator('[data-film]').first();
        await zumFilm(film);
        await expect(film).toHaveClass(/laeuft/, { timeout: 8000 });
        await page.waitForLoadState('networkidle');
        const anteile = new Set();
        for (let i = 0; i < 12; i += 1) {
          await page.evaluate(() => window.scrollBy({ top: 37, behavior: 'instant' }));
          await page.waitForTimeout(40);
          anteile.add(await film.evaluate((el) => el.dataset.anteil));
        }
        // Unterwegs wird überblendet, danach steht genau ein Bild.
        expect([...anteile].some((a) => a !== '0.000')).toBe(true);
        await expect.poll(() => film.evaluate((el) => el.dataset.anteil)).toBe('0.000');
        const bild = await film.evaluate((el) => el.dataset.bild);
        await page.waitForTimeout(600);
        expect(await film.evaluate((el) => el.dataset.bild)).toBe(bild);
      });

      test('reduzierte Bewegung zur Laufzeit: Standbild statt Film', async ({ page }) => {
        await page.goto(pfad);
        const film = page.locator('[data-film]').first();
        await zumFilm(film);
        await expect(film).toHaveClass(/laeuft/, { timeout: 8000 });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await expect(film.locator('canvas')).toBeHidden();
        await expect(film.locator('img')).toBeVisible();
      });
    });

    test.describe('mit reduzierter Bewegung', () => {
      test.use({ reducedMotion: 'reduce' });

      test('nur das Standbild, keine Einzelbilder', async ({ page }) => {
        const geladen = [];
        page.on('request', (r) => {
          if (r.url().includes('/film/')) geladen.push(new URL(r.url()).pathname);
        });
        await page.goto(pfad);
        await scrolleDurch(page);
        await page.waitForTimeout(400);
        const standbilder = await page
          .locator('[data-film] img')
          .evaluateAll((els) => els.map((el) => el.getAttribute('src')));
        expect([...new Set(geladen)].sort()).toEqual([...new Set(standbilder)].sort());
        await expect(page.locator('[data-film] img').first()).toBeVisible();
      });
    });

    test.describe('im Datensparmodus', () => {
      test.use({ reducedMotion: 'no-preference' });

      test('nur das Standbild, keine Einzelbilder', async ({ page }) => {
        await page.addInitScript(() => {
          Object.defineProperty(navigator, 'connection', { value: { saveData: true } });
        });
        const geladen = [];
        page.on('request', (r) => {
          if (r.url().includes('/film/')) geladen.push(new URL(r.url()).pathname);
        });
        await page.goto(pfad);
        await scrolleDurch(page);
        await page.waitForTimeout(400);
        const standbilder = await page
          .locator('[data-film] img')
          .evaluateAll((els) => els.map((el) => el.getAttribute('src')));
        expect([...new Set(geladen)].sort()).toEqual([...new Set(standbilder)].sort());
        await expect(page.locator('[data-film]').first()).not.toHaveClass(/laeuft/);
      });
    });

    test.describe('ohne JavaScript', () => {
      test.use({ javaScriptEnabled: false });

      test('Standbild und alle Kapitel sind sichtbar', async ({ page }) => {
        await page.goto(pfad);
        await expect(page.locator('[data-film] img').first()).toBeVisible();
        for (const kapitel of await page.locator('.kapitel').all()) {
          await expect(kapitel).toBeVisible();
        }
      });
    });
  });
}

test.describe('Aussage /', () => {
  test.use({ reducedMotion: 'no-preference' });

  test('Wörter werden beim Scrollen hell, der Text bleibt vollständig', async ({ page }) => {
    await page.goto('/');
    const aussage = page.locator('[data-aussage]');
    await expect(aussage).toHaveText(
      'A worn-out magnet still holds the metals it was made with. We want to bring them back into new magnets.',
    );
    await expect(aussage.locator('.an')).toHaveCount(0);
    await aussage.evaluate((el) => {
      const { bottom } = el.getBoundingClientRect();
      window.scrollBy({ top: bottom - window.innerHeight * 0.3, behavior: 'instant' });
    });
    await expect(aussage.locator('.wort:not(.an)')).toHaveCount(0);
  });
});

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
    await expect(feld.locator('image')).toHaveCount(3);
    expect(await feld.locator('text, foreignObject').count()).toBe(0);
    for (const bild of await feld.locator('image').all()) {
      const antwort = await page.request.get(await bild.getAttribute('href'));
      expect(antwort.status()).toBe(200);
      expect(antwort.headers()['content-type']).toBe('image/webp');
    }
    // Die Größe der Lupe kommt aus dem CSS (Eigenschaft r), nicht aus dem Startwert im Attribut.
    const r = await feld.locator('.feldlupe-ring').evaluate((k) => getComputedStyle(k).r);
    expect(r).not.toBe('120px');
    await expect(page.locator('.feldlupe-hinweis')).toContainText('AI-generated');
    await expect(page.locator('h1')).toHaveText('The power is still there.');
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

  test.describe('beim Scrollen', () => {
    test.use({ reducedMotion: 'no-preference' });

    test('die Lupe wächst über das ganze Bild und geht wieder zurück', async ({ page }) => {
      await page.goto('/');
      const feld = page.locator('[data-feldlupe]');
      const radius = () =>
        feld.locator('.feldlupe-ring').evaluate((k) => parseFloat(getComputedStyle(k).r));
      const start = await radius();
      await page.locator('.auftakt').evaluate((el) => {
        const { bottom } = el.getBoundingClientRect();
        window.scrollBy({ top: bottom - window.innerHeight, behavior: 'instant' });
      });
      const ganz = await feld.evaluate((el) => Math.hypot(el.clientWidth, el.clientHeight));
      await expect.poll(radius).toBeGreaterThan(ganz * 0.99);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      await expect.poll(radius).toBe(start);
    });
  });
});
