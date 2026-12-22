// Kleiner statischer Server für ./dist (nur für Tests und lokale Prüfung, nicht für die Veröffentlichung).
// Er wendet dieselben Kopfzeilen wie Cloudflare Pages an (public/_headers) und liefert unter /__fixtures/
// die Testdateien aus tests/e2e/fixtures/ mit denselben Kopfzeilen aus. Ohne Abhängigkeiten.
import { createServer as createHttpServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseHeaders, headersFor } from './headers.mjs';
import { isEntrypoint } from './coverage-lib.mjs';

const ROOT_DEFAULT = fileURLToPath(new URL('../dist/', import.meta.url));
const FIXTURES_DEFAULT = fileURLToPath(new URL('../tests/e2e/fixtures/', import.meta.url));
const HEADERS_DEFAULT = fileURLToPath(new URL('../public/_headers', import.meta.url));
const FIXTURE_PREFIX = '/__fixtures/';
const HOST = '127.0.0.1';
const PORT_DEFAULT = '4321';
const OUTSIDE = 'outside';
const TEXT = 'text/plain; charset=utf-8';
const DEFAULT_MIME = 'application/octet-stream';

/** Inhaltstypen der Dateiendungen, die die Seite und die Fixtures verwenden. */
export const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

/** Prüft, ob der Pfad existiert und die verlangte Art hat (isFile oder isDirectory). */
async function isKind(path, kind) {
  const st = await stat(path).catch(() => null);
  return st !== null && st[kind]();
}

/**
 * Sucht die Datei zu einem relativen Pfad unterhalb von base. Liefert den absoluten Dateipfad, null bei
 * fehlender Datei oder OUTSIDE, wenn der Pfad (etwa über "..") aus base hinausführt.
 */
async function locate(base, rel) {
  const candidate = resolve(base, rel.replace(/^\/+/, ''));
  if (candidate !== base && !candidate.startsWith(base + sep)) return OUTSIDE;
  const file = (await isKind(candidate, 'isDirectory')) ? join(candidate, 'index.html') : candidate;
  return (await isKind(file, 'isFile')) ? file : null;
}

/**
 * Antwort für eine unbekannte Adresse: dist/404.html mit Status 404, wenn es die Datei gibt (wie Cloudflare Pages).
 * Fixtures und fehlende oder unlesbare 404.html ergeben die schlichte Textantwort.
 */
async function notFound(req, res, ctx, headers, fixture) {
  if (!fixture) {
    const seite = await locate(ctx.root, '/404.html');
    const body = seite ? await ctx.readFile(seite).catch(() => null) : null;
    if (body !== null) return send(req, res, 404, headers, MIME_TYPES['.html'], body);
  }
  return send(req, res, 404, headers, TEXT, Buffer.from('Nicht gefunden'));
}

function send(req, res, status, headers, type, body) {
  res.writeHead(status, { ...headers, 'content-type': type, 'content-length': body.length });
  res.end(req.method === 'HEAD' ? undefined : body);
}

async function handle(req, res, ctx) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    pathname = null;
  }
  const headers = headersFor(ctx.rules, pathname ?? '/');
  if (pathname === null) {
    return send(req, res, 400, headers, TEXT, Buffer.from('Ungültige Anfrage'));
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return send(
      req,
      res,
      405,
      { ...headers, allow: 'GET, HEAD' },
      TEXT,
      Buffer.from('Methode nicht erlaubt'),
    );
  }
  const fixture = pathname.startsWith(FIXTURE_PREFIX);
  const found = fixture
    ? await locate(ctx.fixtures, pathname.slice(FIXTURE_PREFIX.length))
    : await locate(ctx.root, pathname);
  if (found === OUTSIDE) {
    return send(req, res, 403, headers, TEXT, Buffer.from('Zugriff verweigert'));
  }
  if (found === null) return notFound(req, res, ctx, headers, fixture);
  // Datei zwischen stat und readFile entfernt: wie fehlend behandeln.
  const body = await ctx.readFile(found).catch(() => null);
  if (body === null) return notFound(req, res, ctx, headers, fixture);
  return send(
    req,
    res,
    200,
    headers,
    MIME_TYPES[extname(found).toLowerCase()] ?? DEFAULT_MIME,
    body,
  );
}

/**
 * Erzeugt den Server (noch nicht gestartet). Optionen: root (Standard ./dist), fixtures (Standard
 * tests/e2e/fixtures), headersFile (Standard public/_headers), readFile (Standard fs.promises.readFile; für Tests
 * der Fehlerpfade). Die Kopfzeilen werden beim Erzeugen gelesen.
 */
export function createServer(options = {}) {
  const {
    root = ROOT_DEFAULT,
    fixtures = FIXTURES_DEFAULT,
    headersFile = HEADERS_DEFAULT,
    readFile: read = readFile,
  } = options;
  const ctx = {
    root: resolve(root),
    fixtures: resolve(fixtures),
    rules: parseHeaders(readFileSync(headersFile, 'utf8')),
    readFile: read,
  };
  return createHttpServer((req, res) => {
    handle(req, res, ctx).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
}

/** Startet einen Server auf 127.0.0.1; Port aus env.PORT (Standard 4321). */
export function startFromEnv(env = process.env) {
  const server = createServer();
  server.listen(Number(env.PORT ?? PORT_DEFAULT), HOST);
  return server;
}

// Nur wenn dieses Modul direkt als Skript läuft (etwa über "node scripts/serve-dist.mjs"), startet es den Server.
export const entryServer = isEntrypoint(import.meta.url) ? startFromEnv() : null;
