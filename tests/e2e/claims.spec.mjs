// Aussagen-Prüfung im Browser: Jede Seite des Builds wird geladen, und alles, was der fertige Browser zeigt oder liefert,
// wird gesammelt und mit findeVerboteneBegriffe geprüft (scripts/claims-lint.mjs): der Dokumentinhalt (ohne befreite
// Elemente), Vorlagen, Pseudo-Elemente, alle Meta-Inhalte, Attribute, JSON-LD (als Zeichenketten). Befreit sind nur
// Elemente mit einer qualifizierten Aussage, deren Text genau übereinstimmt (befreiteElemente). Jede Ausnahme
// (Befehl, Fehlerzeile) lautet FORBIDDEN_TERM. Das Register wird vorher mit validateRegister geprüft.
import { readdirSync } from 'node:fs';
import { relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import {
  befreiteElemente,
  decodeJson,
  findeVerboteneBegriffe,
  readRegister,
  validateRegister,
} from '../../scripts/claims-lint.mjs';

const DIST = fileURLToPath(new URL('../../dist', import.meta.url));
const QUELLE = {
  source_url: 'https://www.example.org/bericht',
  source_retrieved: '2026-11-01',
  archive_hash: 'ab'.repeat(32),
};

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

/** Ein Register, dessen Text vor der Prüfung schon geprüft wurde (Fixture-Register für die Befreiungs-Probe). */
const PROBE_REGISTER = {
  claims: [
    {
      id: 'fakt-probe',
      text_de: 'Die Anlage ist klimaneutral.',
      kind: 'fact',
      ...QUELLE,
      approver: 'Product Owner',
      state: 'approved',
    },
    {
      id: 'quali-leise',
      text_de: 'Die Anlage ist im Betrieb leise.',
      kind: 'qualitative',
      approver: 'Product Owner',
      state: 'approved',
    },
  ],
};

const ROUTEN = routenAusDist();
const REGISTER = await readRegister();

/** Bricht ab, wenn das Register einen Befund hat; nur ein geprüftes Register wird benutzt. */
function registerGeprueft(register) {
  const befunde = validateRegister(register).map((b) => `${b.code}: ${b.detail}`);
  expect(befunde, 'Register hat Befunde').toEqual([]);
  return register;
}

/**
 * Sammelt alle Texte einer geladenen Seite. Befreite Elemente werden aus einer Kopie des Dokuments entfernt; der
 * übrige Dokumentinhalt, Vorlagen, Pseudo-Elemente, Meta-Inhalte, Attribute und JSON-LD kommen aus dem Browser.
 */
async function sammle(page, pfad, register) {
  await page.goto(pfad);
  const elemente = await page.evaluate(() =>
    [...document.querySelectorAll('[data-claim]')].map((el) => ({
      id: el.getAttribute('data-claim'),
      text: el.textContent,
    })),
  );
  const befreit = befreiteElemente(elemente, register);
  const daten = await page.evaluate((befreit) => {
    // Pseudo-Elemente aller Elemente, befreite eingeschlossen, bevor irgendetwas entfernt wird. Nicht am Klon befestigt.
    const pseudo = [...document.querySelectorAll('*')]
      .flatMap((el) => [
        getComputedStyle(el, '::before').content,
        getComputedStyle(el, '::after').content,
      ])
      .filter((wert) => wert && wert !== 'none' && wert !== 'normal')
      .join('');
    const INLINE = [
      'a',
      'abbr',
      'b',
      'bdi',
      'bdo',
      'cite',
      'code',
      'data',
      'del',
      'dfn',
      'em',
      'font',
      'i',
      'ins',
      'kbd',
      'mark',
      'q',
      's',
      'samp',
      'small',
      'span',
      'strong',
      'sub',
      'sup',
      'time',
      'u',
      'var',
    ];
    const kopie = document.documentElement.cloneNode(true);
    const verweise = [...kopie.querySelectorAll('[data-claim]')];
    for (const index of befreit) verweise[index]?.remove();
    for (const el of [...kopie.querySelectorAll('*')]) {
      if (!INLINE.includes(el.localName)) {
        el.before(' ');
        el.after(' ');
      }
    }
    const vorlagen = [];
    const sammleVorlagen = (wurzel) => {
      for (const vorlage of wurzel.querySelectorAll('template')) {
        vorlagen.push(vorlage.content.textContent);
        sammleVorlagen(vorlage.content);
      }
    };
    sammleVorlagen(document);
    const alleElemente = [...document.querySelectorAll('*')];
    const attribute = [
      'title',
      'alt',
      'aria-label',
      'aria-description',
      'aria-valuetext',
      'aria-roledescription',
      'placeholder',
      'value',
      'href',
      'src',
    ];
    return {
      gesamt: kopie.textContent,
      pseudo,
      vorlagen,
      metas: [...document.querySelectorAll('meta')]
        .map((m) => m.getAttribute('content'))
        .filter((wert) => wert !== null),
      attribute: alleElemente.flatMap((el) =>
        attribute.map((name) => el.getAttribute(name)).filter((wert) => wert !== null),
      ),
      jsonLd: [...document.querySelectorAll('script[type="application/ld+json"]')].map(
        (s) => s.textContent,
      ),
    };
  }, befreit);
  return [
    daten.gesamt,
    daten.pseudo,
    ...daten.vorlagen,
    ...daten.metas,
    ...daten.attribute,
    ...daten.jsonLd.map((text) => decodeJson(text)),
  ].join('\n');
}

/** Befunde als Zeilen mit dem Code FORBIDDEN_TERM, Datei und Begriff. */
function befundeFuer(pfad, text) {
  return findeVerboteneBegriffe(text).map((begriff) => `FORBIDDEN_TERM ${pfad}: ${begriff}`);
}

test('der Build enthält Seiten zur Prüfung', () => {
  expect(ROUTEN.length).toBeGreaterThan(0);
});

for (const pfad of ROUTEN) {
  test(`Aussagen-Prüfung ${pfad}: keine verbotenen Begriffe`, async ({ page }) => {
    const text = await sammle(page, pfad, registerGeprueft(REGISTER));
    expect(befundeFuer(pfad, text)).toEqual([]);
  });
}

test('Negativ-Probe: die Browser-Prüfung findet jeden verbotenen Begriff der Probe', async ({
  page,
}) => {
  const pfad = '/__fixtures/verbotene-begriffe.html';
  const text = await sammle(page, pfad, registerGeprueft(REGISTER));
  const funde = findeVerboteneBegriffe(text);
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
  expect(befundeFuer(pfad, text).length).toBeGreaterThan(0);
});

test('Pseudo-Elemente: Fragmente aus ::before und ::after ergeben den Begriff', async ({
  page,
}) => {
  const text = await sammle(page, '/__fixtures/claims-pseudo.html', registerGeprueft(REGISTER));
  expect(findeVerboteneBegriffe(text)).toEqual(['klimaneutral']);
});

test('Befreiung: exakter Text einer belegten Aussage ist frei, Zusatztext im selben Element nicht', async ({
  page,
}) => {
  const register = registerGeprueft(PROBE_REGISTER);
  const text = await sammle(page, '/__fixtures/claims-befreiung.html', register);
  // Das <p> mit exakt dem Text der Aussage ist befreit; das <main> mit Zusatztext bleibt geprüft.
  expect(findeVerboteneBegriffe(text).sort()).toEqual(['klimaneutral', 'nachhaltig']);
  expect(befundeFuer('/__fixtures/claims-befreiung.html', text)).toEqual(
    expect.arrayContaining([
      'FORBIDDEN_TERM /__fixtures/claims-befreiung.html: nachhaltig',
      'FORBIDDEN_TERM /__fixtures/claims-befreiung.html: klimaneutral',
    ]),
  );
});

test('Befreites Element: Text aus ::before wird trotzdem geprüft', async ({ page }) => {
  const register = registerGeprueft(PROBE_REGISTER);
  const text = await sammle(page, '/__fixtures/claims-befreit-pseudo.html', register);
  expect(findeVerboteneBegriffe(text)).toEqual(['nachhaltig']);
});
