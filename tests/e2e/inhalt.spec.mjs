// Tests der fertigen Seiten (Start, Technologie, Markt): Jede Seite enthält genau die erwarteten Aussagen aus dem
// Register, der Text jeder Aussage entspricht text_de, und jede Aussage hat einen Quellenlink mit der source_url aus
// dem Register (ohne target, mit rel="noopener", zugänglicher Name „Quelle: <Host>“). Qualitative Aussagen haben laut
// Register keine Quelle (Freigabe durch den Product Owner mit Nachweis im Planungs-Repository) und keinen Quellenlink.
import { test, expect } from '@playwright/test';
import { readRegister } from '../../scripts/claims-lint.mjs';

const REGISTER = await readRegister();
const AUSSAGEN = Object.fromEntries(REGISTER.claims.map((a) => [a.id, a]));

/** Erwartete Aussagen je fertiger Seite (aus den freigegebenen Entwürfen). */
const SEITEN = {
  '/': ['C-UNT-01', 'C-MKT-01', 'C-MKT-02', 'C-MKT-04'],
  '/technologie/': ['C-MKT-03', 'C-MKT-05'],
  '/markt/': ['C-MKT-01', 'C-MKT-02', 'C-MKT-03', 'C-MKT-04'],
};

for (const [pfad, erwartet] of Object.entries(SEITEN)) {
  test.describe(`Inhalt ${pfad}`, () => {
    test('enthält genau die erwarteten Aussagen aus dem Register', async ({ page }) => {
      await page.goto(pfad);
      const ids = await page
        .locator('[data-claim]')
        .evaluateAll((els) => els.map((el) => el.getAttribute('data-claim')));
      expect(ids.sort()).toEqual([...erwartet].sort());
    });

    test('jede Aussage zeigt ihren Text aus dem Register und einen Quellenlink', async ({
      page,
    }) => {
      await page.goto(pfad);
      const funde = await page.locator('[data-claim]').evaluateAll((els) =>
        els.map((el) => {
          const link = el.nextElementSibling;
          const istQuelle = link?.matches('a.quelle') ?? false;
          return {
            id: el.getAttribute('data-claim'),
            text: el.textContent,
            href: istQuelle ? link.getAttribute('href') : null,
            rel: istQuelle ? link.getAttribute('rel') : null,
            target: istQuelle ? link.getAttribute('target') : null,
            name: istQuelle ? link.getAttribute('aria-label') : null,
            linktext: istQuelle ? link.textContent : null,
          };
        }),
      );
      for (const { id, text, href, rel, target, name, linktext } of funde) {
        const aussage = AUSSAGEN[id];
        expect(text, id).toBe(aussage.text_de);
        if (aussage.kind === 'qualitative') {
          expect(aussage.source_url, id).toBeUndefined();
          expect(href, `qualitative Aussage ${id} ohne Quellenlink`).toBeNull();
          expect(aussage.approver, id).toBe('Product Owner');
          continue;
        }
        expect(href, `Quellenlink fehlt bei ${id}`).toBe(aussage.source_url);
        expect(rel, id).toBe('noopener');
        expect(target, id).toBeNull();
        expect(linktext, id).toBe('(Quelle)');
        // Zugänglicher Name enthält den sichtbaren Text „Quelle“ am Anfang (WCAG 2.5.3) und den Host der Quelle.
        expect(name, id).toMatch(/^Quelle: /);
        expect(name, id).toBe(`Quelle: ${new URL(aussage.source_url).hostname}`);
      }
    });
  });
}
