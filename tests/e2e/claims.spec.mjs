// Aussagen-Prüfung im Browser: Jede Seite des Builds wird geladen, und alles, was ein Besucher oder eine Suchmaschine
// liest (Titel, Meta-Angaben, Attribute, JSON-LD und der sichtbare Text), wird gefaltet und auf verbotene Begriffe
// geprüft (scripts/claims-lint.mjs). Im sichtbaren Text fallen Aussagen heraus, die freigegeben und vom Typ fact oder
// qualitative sind. Die Negativ-Probe beweist, dass die Prüfung jeden verbotenen Begriff der Probe findet.
import { readdirSync } from 'node:fs';
import { relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import {
  findeVerboteneBegriffe,
  qualifizierteIds,
  readRegister,
} from '../../scripts/claims-lint.mjs';

const DIST = fileURLToPath(new URL('../../dist', import.meta.url));

/** Alle Seiten des Builds (wie in meta.spec.mjs): index.html wird zur Ordner-Adresse. */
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
const REGISTER = await readRegister();
/** IDs der Aussagen, die im sichtbaren Text ein verbotenes Wort qualifizieren dürfen. */
const QUALIFIZIERT = qualifizierteIds(REGISTER);

/**
 * Sammelt die Texte einer geladenen Seite. Der sichtbare Text stammt aus einer Kopie des body, in der die
 * qualifizierten Aussagen entfernt sind; die Kopie hängt kurz außerhalb des Bildschirms, damit innerText rendert.
 */
async function sammle(page, pfad, qualifiziert) {
  await page.goto(pfad);
  return page.evaluate((ids) => {
    const attribute = ['title', 'alt', 'aria-label', 'placeholder', 'value'];
    const werte = [...document.querySelectorAll('*')].flatMap((el) =>
      attribute.map((name) => el.getAttribute(name)).filter((wert) => wert !== null),
    );
    const metas = [...document.querySelectorAll('meta[name], meta[property]')].map(
      (m) => m.content,
    );
    const jsonLd = [...document.querySelectorAll('script[type="application/ld+json"]')].map(
      (s) => s.textContent,
    );
    const kopie = document.body.cloneNode(true);
    for (const el of [...kopie.querySelectorAll('[data-claim]')]) {
      if (ids.includes(el.getAttribute('data-claim'))) el.remove();
    }
    kopie.style.position = 'absolute';
    kopie.style.left = '-10000px';
    kopie.style.top = '0';
    kopie.style.width = '1000px';
    document.body.appendChild(kopie);
    const sichtbar = kopie.innerText;
    kopie.remove();
    return { titel: document.title, metas, werte, jsonLd, sichtbar };
  }, qualifiziert);
}

/** Fügt alle gesammelten Texte zu einem Text zusammen; Zeilenumbrüche verhindern Wörter über Grenzen hinweg. */
function alsText(seite) {
  return [seite.titel, ...seite.metas, ...seite.werte, ...seite.jsonLd, seite.sichtbar].join('\n');
}

test('der Build enthält Seiten zur Prüfung', () => {
  expect(ROUTEN.length).toBeGreaterThan(0);
});

for (const pfad of ROUTEN) {
  test(`Aussagen-Prüfung ${pfad}: keine verbotenen Begriffe`, async ({ page }) => {
    const seite = await sammle(page, pfad, QUALIFIZIERT);
    expect(findeVerboteneBegriffe(alsText(seite))).toEqual([]);
  });
}

test('Negativ-Probe: die Browser-Prüfung findet jeden verbotenen Begriff der Probe', async ({
  page,
}) => {
  const seite = await sammle(page, '/__fixtures/verbotene-begriffe.html', QUALIFIZIERT);
  const funde = findeVerboteneBegriffe(alsText(seite));
  expect(funde).toEqual(
    expect.arrayContaining([
      'klimaneutral',
      'emissionsfrei',
      'netto-null',
      'nachhaltig',
      'grün',
      'co2-neutral',
      'umweltfreundlich',
      'ökologisch',
    ]),
  );
});
