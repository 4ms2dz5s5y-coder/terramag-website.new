import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseHeaders, patternToRegExp, headersFor } from './headers.mjs';

const PUBLIC_HEADERS = fileURLToPath(new URL('../public/_headers', import.meta.url));

test('parseHeaders liest Blöcke, Kopfzeilen und überspringt Kommentare und Leerzeilen', () => {
  const rules = parseHeaders(
    [
      '# Kommentar',
      '',
      '/*',
      '  X-A: eins',
      '  # eingerückter Kommentar',
      '',
      '/fonts/*',
      '  X-B: zwei',
      '',
    ].join('\r\n'),
  );
  assert.equal(rules.length, 2);
  assert.equal(rules[0].pattern, '/*');
  assert.deepEqual([...rules[0].headers], [['X-A', 'eins']]);
  assert.equal(rules[1].pattern, '/fonts/*');
  assert.deepEqual([...rules[1].headers], [['X-B', 'zwei']]);
});

test('parseHeaders behält Wert mit Doppelpunkten und Leerzeichen', () => {
  const [rule] = parseHeaders("/\n  Content-Security-Policy: default-src 'self'; a:b\n");
  assert.equal(rule.headers.get('Content-Security-Policy'), "default-src 'self'; a:b");
});

test('parseHeaders liefert einen Block ohne Kopfzeilen', () => {
  assert.deepEqual(parseHeaders('/leer\n'), [{ pattern: '/leer', headers: new Map() }]);
});

test('parseHeaders lehnt eine Kopfzeile außerhalb eines Blocks ab', () => {
  assert.throws(() => parseHeaders('  X-A: eins\n'), /außerhalb eines Blocks/);
});

test('parseHeaders lehnt eine Zeile ohne Doppelpunkt ab', () => {
  assert.throws(() => parseHeaders('/*\n  X-A eins\n'), /Zeile 2: Kopfzeile ohne ":"/);
});

test('parseHeaders lehnt eine Kopfzeile ohne Namen ab', () => {
  assert.throws(() => parseHeaders('/*\n  : eins\n'), /Zeile 2: Kopfzeile ohne Namen/);
});

test('parseHeaders liest die echte public/_headers', () => {
  const rules = parseHeaders(readFileSync(PUBLIC_HEADERS, 'utf8'));
  const all = headersFor(rules, '/fonts/inter-latin-wght-normal.woff2');
  assert.match(all['content-security-policy'], /default-src 'self'/);
  assert.equal(all['cache-control'], 'public, max-age=31536000, immutable');
  assert.equal(headersFor(rules, '/')['cache-control'], undefined);
});

test('patternToRegExp: Stern passt auf beliebige Zeichen, der Rest ist wörtlich', () => {
  assert.equal(patternToRegExp('/*').test('/'), true);
  assert.equal(patternToRegExp('/*').test('/a/b.html'), true);
  assert.equal(patternToRegExp('/fonts/*').test('/fonts/x.woff2'), true);
  assert.equal(patternToRegExp('/fonts/*').test('/fontsx'), false);
  assert.equal(patternToRegExp('/a.b').test('/aXb'), false);
  assert.equal(patternToRegExp('/a.b').test('/a.b'), true);
  assert.equal(patternToRegExp('/(x)+').test('/(x)+'), true);
  assert.equal(patternToRegExp('/index').test('/index.html'), false);
});

test('headersFor führt alle passenden Blöcke zusammen, späterer Block gewinnt', () => {
  const rules = parseHeaders(
    ['/*', '  X-Test: alt', '  X-Nur: a', '/seite', '  x-test: neu', '  X-Nur: b'].join('\n'),
  );
  assert.deepEqual(headersFor(rules, '/seite'), { 'x-test': 'neu', 'x-nur': 'b' });
  assert.deepEqual(headersFor(rules, '/anders'), { 'x-test': 'alt', 'x-nur': 'a' });
});

test('headersFor ohne passenden Block ist leer', () => {
  const rules = parseHeaders('/fonts/*\n  X-A: 1\n');
  assert.deepEqual(headersFor(rules, '/index.html'), {});
});
