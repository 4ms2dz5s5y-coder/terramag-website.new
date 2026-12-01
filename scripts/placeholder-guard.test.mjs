// Tests des Platzhalter-Wächters: echte Ordner in einem temporären Verzeichnis und austauschbare Dateifunktionen.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findPlaceholders, main, MARKIERUNG } from './placeholder-guard.mjs';

const wurzeln = [];
/** Legt einen Ordner mit den angegebenen Dateien (relativer Pfad -> Inhalt) an. */
function ordner(dateien) {
  const wurzel = mkdtempSync(join(tmpdir(), 'platzhalter-'));
  wurzeln.push(wurzel);
  for (const [pfad, inhalt] of Object.entries(dateien)) {
    const ziel = join(wurzel, pfad);
    mkdirSync(join(ziel, '..'), { recursive: true });
    writeFileSync(ziel, inhalt);
  }
  return wurzel;
}
const PLATZHALTER = `<html><body ${MARKIERUNG}></body></html>`;
const ECHT = '<html><body><h1>Seite</h1></body></html>';

/** Protokoll, das Meldungen sammelt statt sie auszugeben. */
function protokoll() {
  const zeilen = [];
  return {
    zeilen,
    log: (text) => zeilen.push(['log', text]),
    error: (text) => zeilen.push(['error', text]),
  };
}

after(() => {
  for (const wurzel of wurzeln) rmSync(wurzel, { recursive: true, force: true });
});

test('findPlaceholders: Seite mit Markierung wird gefunden, ohne Markierung nicht', async () => {
  const dir = ordner({ 'a.html': PLATZHALTER, 'b.html': ECHT });
  assert.deepEqual(await findPlaceholders(dir), ['a.html']);
});

test('findPlaceholders: ohne Platzhalter ist das Ergebnis leer', async () => {
  const dir = ordner({ 'a.html': ECHT });
  assert.deepEqual(await findPlaceholders(dir), []);
});

test('findPlaceholders: Unterordner werden durchsucht, Pfade mit /', async () => {
  const dir = ordner({ 'sub/tief/x.html': PLATZHALTER, 'sub/y.html': ECHT });
  assert.deepEqual(await findPlaceholders(dir), ['sub/tief/x.html']);
});

test('findPlaceholders: Dateien ohne .html-Endung werden ignoriert', async () => {
  const dir = ordner({ 'x.txt': PLATZHALTER, 'x.htm': PLATZHALTER, 'sub/y.json': PLATZHALTER });
  assert.deepEqual(await findPlaceholders(dir), []);
});

test('findPlaceholders: Einträge, die weder Ordner noch Datei sind, werden übersprungen', async () => {
  const eintraege = {
    '/d': [
      { name: 'verweis.html', isDirectory: () => false, isFile: () => false },
      { name: 'a.html', isDirectory: () => false, isFile: () => true },
    ],
  };
  const readdir = async () => eintraege['/d'];
  const readFile = async () => PLATZHALTER;
  assert.deepEqual(await findPlaceholders('/d', { readdir, readFile }), ['a.html']);
});

test('findPlaceholders: Ordner und Dateifunktionen sind austauschbar', async () => {
  const gelesen = [];
  const readdir = async (pfad) =>
    pfad === '/welt'
      ? [{ name: 'sub', isDirectory: () => true, isFile: () => false }]
      : [{ name: 'p.html', isDirectory: () => false, isFile: () => true }];
  const readFile = async (pfad, kodierung) => {
    gelesen.push([pfad, kodierung]);
    return PLATZHALTER;
  };
  assert.deepEqual(await findPlaceholders('/welt', { readdir, readFile }), ['sub/p.html']);
  assert.deepEqual(gelesen, [['/welt/sub/p.html', 'utf8']]);
});

test('main: Platzhalter mit TM_PRODUCTION=1 ergibt 1 und PLACEHOLDER_IN_PROD', async () => {
  const dir = ordner({ 'a.html': PLATZHALTER, 'sub/b.html': PLATZHALTER });
  const prot = protokoll();
  const code = await main({ argv: [dir], env: { TM_PRODUCTION: '1' }, log: prot });
  assert.equal(code, 1);
  assert.deepEqual(prot.zeilen, [['error', 'PLACEHOLDER_IN_PROD: a.html, sub/b.html']]);
});

test('main: Platzhalter ohne TM_PRODUCTION ergibt 0 mit Hinweis', async () => {
  const dir = ordner({ 'a.html': PLATZHALTER });
  const prot = protokoll();
  const code = await main({ argv: [dir], env: {}, log: prot });
  assert.equal(code, 0);
  assert.equal(prot.zeilen.length, 1);
  assert.equal(prot.zeilen[0][0], 'log');
  assert.match(prot.zeilen[0][1], /a\.html/);
});

test('main: TM_PRODUCTION mit einem anderen Wert als 1 gilt nicht als Produktion', async () => {
  const dir = ordner({ 'a.html': PLATZHALTER });
  const prot = protokoll();
  assert.equal(await main({ argv: [dir], env: { TM_PRODUCTION: 'true' }, log: prot }), 0);
});

test('main: ohne Platzhalter ist die Ausgabe leer, auch mit TM_PRODUCTION=1', async () => {
  const dir = ordner({ 'a.html': ECHT });
  const prot = protokoll();
  assert.equal(await main({ argv: [dir], env: { TM_PRODUCTION: '1' }, log: prot }), 0);
  assert.deepEqual(prot.zeilen, []);
});

test('main: ohne argv wird der Standardordner geprüft, der Ordner aus distDir', async () => {
  const dir = ordner({ 'a.html': PLATZHALTER });
  const prot = protokoll();
  assert.equal(await main({ distDir: dir, env: { TM_PRODUCTION: '1' }, log: prot }), 1);
});

test('main: der Standardordner ./dist wird ohne Angabe verwendet', async () => {
  const readdir = async (pfad) => {
    assert.match(pfad, /dist\/?$/);
    return [];
  };
  assert.equal(await main({ readdir, env: {} }), 0);
});

test('main: ohne log und env greift der Standard (console, process.env)', async () => {
  const readdir = async () => [];
  assert.equal(await main({ readdir }), 0);
});

test('als Skript gestartet: Exit 1 und PLACEHOLDER_IN_PROD mit TM_PRODUCTION=1', () => {
  const dir = ordner({ 'a.html': PLATZHALTER });
  const skript = fileURLToPath(new URL('./placeholder-guard.mjs', import.meta.url));
  // Ohne NODE_V8_COVERAGE: Der Kindprozess soll die Abdeckungsdaten nicht überschreiben.
  const env = { ...process.env, TM_PRODUCTION: '1' };
  delete env.NODE_V8_COVERAGE;
  const lauf = spawnSync(process.execPath, [skript, dir], { env, encoding: 'utf8' });
  assert.equal(lauf.status, 1);
  assert.match(lauf.stderr, /PLACEHOLDER_IN_PROD: a\.html/);
});
