// Tests der Meta-Prüfung: eine vollständige Seite ist ohne Befund, eine Seite ohne description meldet
// META_MISSING: description, und leere Werte zählen als fehlend.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { metaFehler, PFLICHT } from './meta-check.mjs';

const VOLLSTAENDIG = `<!doctype html>
<html lang="de"><head>
<meta charset="utf-8" />
<title>Team | ReoMag</title>
<meta name="description" content="ReoMag, Team: Inhalt folgt.">
<link rel="canonical" href="https://terramag.eu/team/">
<link rel="icon" href="/favicon.svg" type="image/svg+xml" />
<meta property="og:type" content="website" />
<meta property="og:title" content="Team | ReoMag" />
<meta property="og:image" content="https://terramag.eu/og.png" />
</head><body></body></html>`;

const OHNE_DESCRIPTION = VOLLSTAENDIG.replace(
  '<meta name="description" content="ReoMag, Team: Inhalt folgt.">',
  '',
);

test('vollständige Seite hat keinen Befund', () => {
  assert.deepEqual(metaFehler(VOLLSTAENDIG), []);
});

test('Seite ohne description meldet META_MISSING: description', () => {
  assert.deepEqual(metaFehler(OHNE_DESCRIPTION), ['META_MISSING: description']);
});

test('leere Werte zählen als fehlend, in der Reihenfolge der Pflichtliste', () => {
  const leer = VOLLSTAENDIG.replace('<title>Team | ReoMag</title>', '<title>  </title>')
    .replace('content="ReoMag, Team: Inhalt folgt."', 'content=" "')
    .replace('href="https://terramag.eu/team/"', 'href=""')
    .replace('<meta property="og:title" content="Team | ReoMag" />', '')
    .replace('<meta property="og:image" content="https://terramag.eu/og.png" />', '')
    .replace('<meta property="og:type" content="website" />', '')
    .replace('href="/favicon.svg"', 'href=""');
  assert.deepEqual(metaFehler(leer), [
    'META_MISSING: title',
    'META_MISSING: description',
    'META_MISSING: canonical',
    'META_MISSING: og:title',
    'META_MISSING: og:image',
    'META_MISSING: og:type',
    'META_MISSING: favicon',
  ]);
});

test('ohne title oder ohne Favicon-Link wird jeweils gemeldet', () => {
  const ohne = VOLLSTAENDIG.replace('<title>Team | ReoMag</title>', '').replace(
    '<link rel="icon" href="/favicon.svg" type="image/svg+xml" />',
    '',
  );
  assert.deepEqual(metaFehler(ohne), ['META_MISSING: title', 'META_MISSING: favicon']);
});

test('die Pflichtliste umfasst alle geforderten Angaben', () => {
  assert.deepEqual(PFLICHT, [
    'title',
    'description',
    'canonical',
    'og:title',
    'og:image',
    'og:type',
    'favicon',
  ]);
});

test('ein <title> außerhalb des Kopfs (etwa in einem SVG) ersetzt keinen Seitentitel', () => {
  const html = VOLLSTAENDIG.replace('<title>Team | ReoMag</title>', '').replace(
    '<body></body>',
    '<body><svg><title>Logo</title></svg></body>',
  );
  assert.deepEqual(metaFehler(html), ['META_MISSING: title']);
});

test('ohne <head> fehlen alle Pflichtangaben', () => {
  assert.deepEqual(
    metaFehler('<html><body><title>x</title></body></html>'),
    PFLICHT.map((angabe) => `META_MISSING: ${angabe}`),
  );
});
