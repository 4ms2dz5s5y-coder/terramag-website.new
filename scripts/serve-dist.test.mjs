import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { readFile as fsReadFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, startFromEnv } from './serve-dist.mjs';

const PUBLIC_HEADERS = fileURLToPath(new URL('../public/_headers', import.meta.url));
const SERVE = fileURLToPath(new URL('./serve-dist.mjs', import.meta.url));

/** Legt eine Testumgebung mit dist-, Fixture- und Kopfzeilen-Datei in einem temporären Ordner an. */
function setup(
  headerText = '/*\n  X-Test: ja\n  Cache-Control: no-store\n/fonts/*\n  Cache-Control: immutable\n',
) {
  const dir = mkdtempSync(join(tmpdir(), 'serve-'));
  const root = join(dir, 'dist');
  const fixtures = join(dir, 'fixtures');
  mkdirSync(join(root, 'sub'), { recursive: true });
  mkdirSync(join(root, 'fonts'), { recursive: true });
  mkdirSync(fixtures, { recursive: true });
  writeFileSync(join(root, 'index.html'), '<!doctype html><title>Start</title>');
  writeFileSync(join(root, 'sub', 'index.html'), 'Unterseite');
  writeFileSync(join(root, 'a.css'), 'body{}');
  writeFileSync(join(root, 'b.js'), 'x');
  writeFileSync(join(root, 'c.mjs'), 'x');
  writeFileSync(join(root, 'd.svg'), '<svg/>');
  writeFileSync(join(root, 'fonts', 'f.woff2'), 'woff');
  writeFileSync(join(root, 'e.txt'), 'text');
  writeFileSync(join(root, 'f.xml'), '<x/>');
  writeFileSync(join(root, 'g.json'), '{}');
  writeFileSync(join(root, 'h.png'), 'png');
  writeFileSync(join(root, 'j.webp'), 'webp');
  writeFileSync(join(root, 'i.bin'), 'bin');
  writeFileSync(join(dir, 'secret.txt'), 'geheim');
  writeFileSync(join(fixtures, 'x.html'), '<!doctype html><p>Fixture</p>');
  const headersFile = join(dir, '_headers');
  writeFileSync(headersFile, headerText);
  return { dir, root, fixtures, headersFile };
}

/** Startet einen Server auf einem freien Port und liefert eine Anfragefunktion dazu. */
async function start(options) {
  const server = createServer(options);
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address();
  const request = async (path, method = 'GET') => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, redirect: 'manual' });
    const body = method === 'HEAD' ? '' : await res.text();
    return { status: res.status, headers: res.headers, body };
  };
  const stop = () => new Promise((done) => server.close(done));
  return { request, stop };
}

test('liefert Dateien mit den Inhaltstypen und wendet die Kopfzeilen an', async () => {
  const env = setup();
  const srv = await start({ root: env.root, fixtures: env.fixtures, headersFile: env.headersFile });
  try {
    const css = await srv.request('/a.css');
    assert.equal(css.status, 200);
    assert.equal(css.headers.get('content-type'), 'text/css; charset=utf-8');
    assert.equal(css.headers.get('x-test'), 'ja');
    assert.equal(css.headers.get('cache-control'), 'no-store');
    const font = await srv.request('/fonts/f.woff2');
    assert.equal(font.headers.get('content-type'), 'font/woff2');
    assert.equal(font.headers.get('cache-control'), 'immutable');
    for (const [name, expected] of [
      ['/b.js', 'text/javascript; charset=utf-8'],
      ['/c.mjs', 'text/javascript; charset=utf-8'],
      ['/d.svg', 'image/svg+xml'],
      ['/e.txt', 'text/plain; charset=utf-8'],
      ['/f.xml', 'application/xml; charset=utf-8'],
      ['/g.json', 'application/json; charset=utf-8'],
      ['/h.png', 'image/png'],
      ['/j.webp', 'image/webp'],
      ['/i.bin', 'application/octet-stream'],
    ]) {
      const res = await srv.request(name);
      assert.equal(res.status, 200, name);
      assert.equal(res.headers.get('content-type'), expected, name);
    }
  } finally {
    await srv.stop();
    rmSync(env.dir, { recursive: true, force: true });
  }
});

test('Verzeichnisse liefern index.html, Wurzel eingeschlossen', async () => {
  const env = setup();
  const srv = await start({ root: env.root, fixtures: env.fixtures, headersFile: env.headersFile });
  try {
    const home = await srv.request('/');
    assert.equal(home.status, 200);
    assert.match(home.body, /Start/);
    assert.equal(home.headers.get('content-type'), 'text/html; charset=utf-8');
    const sub = await srv.request('/sub/');
    assert.equal(sub.body, 'Unterseite');
  } finally {
    await srv.stop();
    rmSync(env.dir, { recursive: true, force: true });
  }
});

test('fehlende Datei und Verzeichnis ohne index.html ergeben 404 mit Kopfzeilen', async () => {
  const env = setup();
  mkdirSync(join(env.root, 'leer'));
  const srv = await start({ root: env.root, fixtures: env.fixtures, headersFile: env.headersFile });
  try {
    const missing = await srv.request('/gibt-es-nicht.html');
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get('x-test'), 'ja');
    assert.equal((await srv.request('/leer/')).status, 404);
  } finally {
    await srv.stop();
    rmSync(env.dir, { recursive: true, force: true });
  }
});

test('Pfad-Traversal wird mit 403 abgewiesen und nie gelesen', async () => {
  const env = setup();
  const srv = await start({ root: env.root, fixtures: env.fixtures, headersFile: env.headersFile });
  try {
    const res = await srv.request('/..%2fsecret.txt');
    assert.equal(res.status, 403);
    assert.doesNotMatch(res.body, /geheim/);
    const fixtureTraversal = await srv.request('/__fixtures/..%2f..%2fsecret.txt');
    assert.equal(fixtureTraversal.status, 403);
  } finally {
    await srv.stop();
    rmSync(env.dir, { recursive: true, force: true });
  }
});

test('ungültige Kodierung ergibt 400, andere Methoden 405', async () => {
  const env = setup();
  const srv = await start({ root: env.root, fixtures: env.fixtures, headersFile: env.headersFile });
  try {
    const bad = await srv.request('/%E0%A4%A');
    assert.equal(bad.status, 400);
    assert.equal(bad.headers.get('x-test'), 'ja');
    const post = await srv.request('/a.css', 'POST');
    assert.equal(post.status, 405);
    assert.equal(post.headers.get('allow'), 'GET, HEAD');
  } finally {
    await srv.stop();
    rmSync(env.dir, { recursive: true, force: true });
  }
});

test('unbekannte Adresse liefert dist/404.html mit Status 404 und HTML', async () => {
  const env = setup();
  writeFileSync(join(env.root, '404.html'), '<!doctype html><h1>Seite nicht gefunden</h1>');
  const srv = await start({ root: env.root, fixtures: env.fixtures, headersFile: env.headersFile });
  try {
    const res = await srv.request('/gibt-es-nicht/');
    assert.equal(res.status, 404);
    assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.equal(res.headers.get('x-test'), 'ja');
    assert.match(res.body, /Seite nicht gefunden/);
    assert.equal((await srv.request('/gibt-es-nicht/', 'HEAD')).body, '');
  } finally {
    await srv.stop();
    rmSync(env.dir, { recursive: true, force: true });
  }
});

test('ohne dist/404.html bleibt die Textantwort 404', async () => {
  const env = setup();
  const srv = await start({ root: env.root, fixtures: env.fixtures, headersFile: env.headersFile });
  try {
    const res = await srv.request('/gibt-es-nicht/');
    assert.equal(res.status, 404);
    assert.equal(res.headers.get('content-type'), 'text/plain; charset=utf-8');
    assert.equal(res.body, 'Nicht gefunden');
  } finally {
    await srv.stop();
    rmSync(env.dir, { recursive: true, force: true });
  }
});

test('nicht lesbare dist/404.html fällt auf die Textantwort zurück', async () => {
  const env = setup();
  writeFileSync(join(env.root, '404.html'), '<h1>x</h1>');
  const readFile = (pfad) =>
    pfad.endsWith('404.html') ? Promise.reject(new Error('EACCES')) : fsReadFile(pfad);
  const srv = await start({ ...env, readFile });
  try {
    const res = await srv.request('/gibt-es-nicht/');
    assert.equal(res.status, 404);
    assert.equal(res.body, 'Nicht gefunden');
  } finally {
    await srv.stop();
    rmSync(env.dir, { recursive: true, force: true });
  }
});

test('Fixture-Adressen erhalten nie die 404.html aus dist', async () => {
  const env = setup();
  writeFileSync(join(env.root, '404.html'), '<h1>Seite nicht gefunden</h1>');
  const srv = await start({ root: env.root, fixtures: env.fixtures, headersFile: env.headersFile });
  try {
    const res = await srv.request('/__fixtures/fehlt.html');
    assert.equal(res.status, 404);
    assert.equal(res.body, 'Nicht gefunden');
  } finally {
    await srv.stop();
    rmSync(env.dir, { recursive: true, force: true });
  }
});

test('HEAD liefert Kopfzeilen ohne Inhalt', async () => {
  const env = setup();
  const srv = await start({ root: env.root, fixtures: env.fixtures, headersFile: env.headersFile });
  try {
    const res = await srv.request('/a.css', 'HEAD');
    assert.equal(res.status, 200);
    assert.equal(res.body, '');
    assert.equal(res.headers.get('content-length'), '6');
  } finally {
    await srv.stop();
    rmSync(env.dir, { recursive: true, force: true });
  }
});

test('Fixtures liegen unter /__fixtures/ und tragen dieselben Kopfzeilen', async () => {
  const env = setup();
  const srv = await start({ root: env.root, fixtures: env.fixtures, headersFile: env.headersFile });
  try {
    const res = await srv.request('/__fixtures/x.html');
    assert.equal(res.status, 200);
    assert.match(res.body, /Fixture/);
    assert.equal(res.headers.get('x-test'), 'ja');
    assert.equal((await srv.request('/__fixtures/fehlt.html')).status, 404);
  } finally {
    await srv.stop();
    rmSync(env.dir, { recursive: true, force: true });
  }
});

test('Datei zwischen stat und Lesen verschwunden ergibt 404 mit Kopfzeilen', async () => {
  const env = setup();
  const readFile = () => Promise.reject(new Error('ENOENT'));
  const srv = await start({ ...env, readFile });
  try {
    const r = await srv.request('/e.txt');
    assert.equal(r.status, 404);
    assert.equal(r.headers.get('x-test'), 'ja');
  } finally {
    await srv.stop();
  }
});

test('ein Fehler im Ablauf ergibt 500 statt eines Absturzes', async () => {
  const env = setup();
  const readFile = () => {
    throw new Error('kaputt');
  };
  const srv = await start({ ...env, readFile });
  try {
    assert.equal((await srv.request('/e.txt')).status, 500);
    assert.equal((await srv.request('/e.txt')).status, 500);
  } finally {
    await srv.stop();
  }
});

test('ohne Optionen gelten die Standardpfade (public/_headers mit CSP)', async () => {
  const srv = await start({ headersFile: PUBLIC_HEADERS });
  try {
    const res = await srv.request('/gibt-es-nicht');
    assert.equal(res.status, 404);
    assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  } finally {
    await srv.stop();
  }
});

test('createServer ohne Argumente liest die Standarddateien', () => {
  const server = createServer();
  assert.equal(typeof server.listen, 'function');
});

test('startFromEnv nutzt den Port aus der Umgebung', async () => {
  const server = startFromEnv({ PORT: '0' });
  await new Promise((done) => server.once('listening', done));
  assert.equal(server.address().address, '127.0.0.1');
  await new Promise((done) => server.close(done));
});

test('startFromEnv ohne PORT nimmt 4321', async () => {
  const server = startFromEnv({});
  await new Promise((done) => server.once('listening', done));
  assert.equal(server.address().port, 4321);
  await new Promise((done) => server.close(done));
});

/** Ein freier TCP-Port auf 127.0.0.1 (kurz belegt und sofort wieder frei gegeben). */
function freePort() {
  return new Promise((done, fail) => {
    const probe = createNetServer();
    probe.once('error', fail);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => done(port));
    });
  });
}

test('als Skript gestartet antwortet der Server auf PORT mit den Kopfzeilen', async () => {
  const port = await freePort();
  // Ohne NODE_V8_COVERAGE: Der Kindprozess soll die Abdeckungsdaten nicht überschreiben.
  const env = { ...process.env, PORT: String(port) };
  delete env.NODE_V8_COVERAGE;
  const child = spawn(process.execPath, [SERVE], { env, stdio: 'ignore' });
  try {
    let res = null;
    for (let versuch = 0; versuch < 50 && res === null; versuch++) {
      res = await fetch(`http://127.0.0.1:${port}/gibt-es-nicht`).catch(() => null);
      if (res === null) await new Promise((done) => setTimeout(done, 100));
    }
    assert.ok(res, 'Server antwortet nicht');
    assert.equal(res.status, 404);
    assert.match(res.headers.get('x-frame-options'), /DENY/);
  } finally {
    child.kill();
  }
});
