// Prüft public/_headers gegen die Vorgaben der Architektur (§9). Die Erwartungen stehen hier fest,
// unabhängig von der Datei: Eine Abschwächung in public/_headers macht diesen Test rot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { headersFor, parseHeaders } from './headers.mjs';

const RULES = parseHeaders(readFileSync(new URL('../public/_headers', import.meta.url), 'utf8'));

const CSP =
  "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; font-src 'self'; " +
  "object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";

const PFLICHT = {
  'content-security-policy': CSP,
  'strict-transport-security': 'max-age=31536000',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
};

/**
 * Alle Funktionen, die Chromium 1243 (Playwright 1.65.0) kennt, gelesen mit document.featurePolicy.features().
 * Die Architektur verlangt: alles aus. Neue Funktionen späterer Browser meldet der E2E-Test (allowedFeatures).
 */
const AUS = JSON.parse(
  readFileSync(new URL('./permissions-policy-features.json', import.meta.url), 'utf8'),
);

const lower = (headers) =>
  Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));

for (const path of [
  '/',
  '/unterseite/',
  '/gibt-es-nicht',
  '/fonts/inter-latin-wght-normal.woff2',
]) {
  test(`_headers: Pflicht-Kopfzeilen für ${path}`, () => {
    const actual = lower(headersFor(RULES, path));
    for (const [name, value] of Object.entries(PFLICHT)) assert.equal(actual[name], value, name);
    const entries = (actual['permissions-policy'] ?? '').split(',').map((p) => p.trim());
    const values = new Map(
      entries.map((e) => [e.slice(0, e.indexOf('=')), e.slice(e.indexOf('=') + 1)]),
    );
    for (const [feature, value] of values)
      assert.equal(value, '()', `Permissions-Policy erlaubt ${feature}`);
    for (const feature of AUS)
      assert.equal(values.get(feature), '()', `Permissions-Policy: ${feature} fehlt`);
  });
}

test('_headers: Schriften werden nicht als unveränderlich zwischengespeichert', () => {
  const actual = lower(headersFor(RULES, '/fonts/x.woff2'));
  assert.ok(!/immutable/.test(actual['cache-control'] ?? ''), 'immutable gilt auch für 404');
});
