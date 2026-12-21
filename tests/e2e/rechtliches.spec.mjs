// Tests der Kontaktseite und der Seiten mit Personendaten (Impressum, Datenschutz, Team). Im Test-Build fehlen
// TM_IMPRESSUM_JSON und TM_TEAM_JSON: Die Seiten zeigen dann nur den Hinweis und keine Personendaten.
import { test, expect } from '@playwright/test';
import { KONTAKT_FERTIG } from './freigabe.mjs';

const ADRESSE = 'kontakt@terramag.eu';

test('Kontakt: E-Mail-Link, Hinweis auf kein Angebot und Link zur Datenschutzerklärung', async ({
  page,
}) => {
  await page.goto('/kontakt/');
  const link = page.locator('main a[href^="mailto:"]');
  await expect(link).toHaveCount(1);
  await expect(link).toHaveAttribute(
    'href',
    `mailto:${ADRESSE}?subject=Investorenanfrage%20ReoMag`,
  );
  await expect(link).toHaveText(ADRESSE);
  await expect(page.locator('main')).toContainText('kein Angebot');
  await expect(page.locator('main a[href="/datenschutz/"]')).toHaveCount(1);
});

test('Kontakt: Adresse steht im ausgelieferten HTML nur entitäts-kodiert', async ({ request }) => {
  const html = await (await request.get('/kontakt/')).text();
  expect(html).not.toContain(ADRESSE);
});

for (const [pfad, hinweis, status] of [
  ['/kontakt/', 'Was mit Ihrer E-Mail passiert', KONTAKT_FERTIG ? 'fertig' : 'platzhalter'],
  ['/impressum/', 'werden vor der Veröffentlichung ergänzt', 'platzhalter'],
  ['/datenschutz/', 'werden vor der Veröffentlichung ergänzt', 'platzhalter'],
  ['/team/', 'Hier stellen wir bald das Team vor.', 'platzhalter'],
]) {
  test(`${pfad} ohne Produktionsdaten: Status ${status}`, async ({ page }) => {
    await page.goto(pfad);
    await expect(page.locator('main')).toContainText(hinweis);
    await expect(page.locator('body')).toHaveAttribute('data-seitenstatus', status);
  });
}

test('Datenschutz nennt Cloudflare, Gmail, zwölf Monate und keine Cookies', async ({ page }) => {
  await page.goto('/datenschutz/');
  const main = page.locator('main');
  for (const text of [
    'Cloudflare',
    'Cloudflare Access',
    'Gmail',
    'zwölf Monate',
    'Wir selbst setzen keine Cookies',
    'BayLDA',
  ]) {
    await expect(main).toContainText(text);
  }
});
