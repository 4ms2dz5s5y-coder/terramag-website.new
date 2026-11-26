import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  tokenize,
  parseSpdx,
  allowedBy,
  packageName,
  readPackages,
  parsePolicy,
  checkPackage,
  evaluate,
  parseArgs,
  main,
} from './license-check.mjs';

const SCRIPT = fileURLToPath(new URL('./license-check.mjs', import.meta.url));
const ALLOW = ['MIT', 'ISC', 'Apache-2.0'];
const POLICY = { allow: ALLOW, exceptions: [] };

function tmp() {
  return mkdtempSync(join(tmpdir(), 'license-'));
}

function write(dir, name, value) {
  const file = join(dir, name);
  writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
  return file;
}

const lockOf = (packages, lockfileVersion = 3) => ({ lockfileVersion, packages });

const erlaubt = (license) => allowedBy(parseSpdx(license), ALLOW);

test('Tokenizer erkennt Klammern, Operatoren und Kennungen', () => {
  assert.deepEqual(tokenize(' (MIT OR ISC) '), [
    { t: '(' },
    { t: 'id', v: 'MIT' },
    { t: 'id', v: 'OR' },
    { t: 'id', v: 'ISC' },
    { t: ')' },
  ]);
});

test('Tokenizer lehnt unbekannte Zeichen ab', () => {
  assert.throws(() => tokenize('MIT;'), /unerwartetes Zeichen/);
});

test('einfache Kennung und OR, AND, WITH, Klammern und Verschachtelung', () => {
  assert.equal(erlaubt('MIT'), true);
  assert.equal(erlaubt('GPL-3.0'), false);
  assert.equal(erlaubt('MIT OR GPL-3.0'), true);
  assert.equal(erlaubt('GPL-3.0 OR MIT'), true);
  assert.equal(erlaubt('GPL-3.0 OR AGPL-3.0'), false);
  assert.equal(erlaubt('MIT AND ISC'), true);
  assert.equal(erlaubt('MIT AND GPL-3.0'), false);
  assert.equal(erlaubt('MIT WITH LLVM-exception'), true);
  assert.equal(erlaubt('GPL-3.0 WITH Classpath-exception-2.0'), false);
  assert.equal(erlaubt('(GPL-3.0 OR MIT) AND ISC'), true);
  assert.equal(erlaubt('GPL-3.0 AND (GPL-2.0 OR MIT)'), false);
  assert.equal(erlaubt('(MIT)'), true);
  assert.equal(erlaubt('((GPL-3.0))'), false);
});

test('Rangfolge: WITH vor AND vor OR', () => {
  // MIT OR (GPL AND ISC) ist erfüllt, weil MIT allein genügt
  assert.equal(erlaubt('MIT OR GPL-3.0 AND ISC'), true);
  // (GPL OR MIT) AND GPL ist nicht erfüllt
  assert.equal(erlaubt('GPL-3.0 AND MIT OR GPL-2.0 AND ISC'), false);
});

test('Parser lehnt fehlerhafte Ausdrücke ab', () => {
  for (const bad of [
    '',
    'MIT OR',
    'OR MIT',
    'MIT AND',
    '(MIT',
    'MIT)',
    'MIT MIT',
    'MIT WITH',
    'MIT WITH OR',
    'MIT WITH ()',
    '()',
    'SEE LICENSE IN file',
  ]) {
    assert.throws(() => parseSpdx(bad), Error, JSON.stringify(bad));
  }
});

test('allowedBy verwendet exakten Vergleich', () => {
  assert.equal(allowedBy({ id: 'MIT' }, ['mit']), false);
});

test('packageName: einfache, gescopte und verschachtelte Schlüssel', () => {
  assert.equal(packageName('node_modules/eslint'), 'eslint');
  assert.equal(packageName('node_modules/@eslint/js'), '@eslint/js');
  assert.equal(packageName('node_modules/a/node_modules/b'), 'b');
  assert.equal(packageName('node_modules/a/node_modules/@s/b'), '@s/b');
  assert.equal(packageName('packages/workspace'), null);
  assert.equal(packageName('node_modules/'), null);
  assert.equal(packageName('node_modules/@scope'), null);
  assert.equal(packageName('node_modules/a/node_modules'), null);
  assert.equal(packageName('node_modules/@/x'), null);
});

test('readPackages übernimmt Pakete und überspringt das Wurzelpaket', () => {
  const pkgs = readPackages(
    lockOf({
      '': { name: 'x' },
      'node_modules/a': { version: '1.0.0', license: 'MIT' },
    }),
  );
  assert.deepEqual(pkgs, [{ name: 'a', version: '1.0.0', license: 'MIT' }]);
});

test('readPackages lehnt ungültige Lockfiles ab', () => {
  assert.throws(() => readPackages(null), /kein JSON-Objekt/);
  assert.throws(() => readPackages([]), /kein JSON-Objekt/);
  assert.throws(() => readPackages(lockOf({}, 2)), /lockfileVersion 2/);
  assert.throws(() => readPackages({ lockfileVersion: 3 }), /ohne "packages"/);
  assert.throws(() => readPackages(lockOf([])), /ohne "packages"/);
  assert.throws(() => readPackages(lockOf({ 'packages/x': { version: '1' } })), /nicht auswertbar/);
  assert.throws(() => readPackages(lockOf({ 'node_modules/x': null })), /Version fehlt/);
  assert.throws(() => readPackages(lockOf({ 'node_modules/x': { version: '' } })), /Version fehlt/);
});

test('parsePolicy akzeptiert gültige Richtlinien', () => {
  const ex = { package: 'p', version: '1', license: 'L', reason: 'Begründung', reviewer: 'PO' };
  assert.deepEqual(parsePolicy({ allow: ['MIT'], exceptions: [ex] }), {
    allow: ['MIT'],
    exceptions: [ex],
  });
});

test('parsePolicy lehnt ungültige Richtlinien ab', () => {
  const ex = { package: 'p', version: '1', license: 'L', reason: 'R', reviewer: 'PO' };
  const bad = [
    null,
    [],
    {},
    { allow: 'MIT', exceptions: [] },
    { allow: [], exceptions: [] },
    { allow: ['MIT', ''], exceptions: [] },
    { allow: [1], exceptions: [] },
    { allow: ['MIT'] },
    { allow: ['MIT'], exceptions: {} },
    { allow: ['MIT'], exceptions: [null] },
    { allow: ['MIT'], exceptions: [{ ...ex, reason: '' }] },
    { allow: ['MIT'], exceptions: [{ ...ex, reviewer: '' }] },
    { allow: ['MIT'], exceptions: [{ ...ex, reviewer: undefined }] },
    { allow: ['MIT'], exceptions: [{ ...ex, version: undefined }] },
    { allow: ['MIT'], exceptions: [{ ...ex, package: 3 }] },
  ];
  for (const p of bad) assert.throws(() => parsePolicy(p), Error, JSON.stringify(p));
});

test('checkPackage: fehlende Lizenz (undefined, null, leer, nur Leerzeichen)', () => {
  for (const license of [undefined, null, '', '   ']) {
    const f = checkPackage({ name: 'a', version: '1', license }, POLICY);
    assert.equal(f.code, 'LICENSE_MISSING');
  }
});

test('checkPackage: Ausnahme nur bei exakter Übereinstimmung', () => {
  const policy = {
    allow: ALLOW,
    exceptions: [{ package: 'a', version: '1.0.0', license: 'GPL-3.0', reason: 'Test' }],
  };
  assert.equal(checkPackage({ name: 'a', version: '1.0.0', license: 'GPL-3.0' }, policy), null);
  assert.equal(
    checkPackage({ name: 'a', version: '1.0.1', license: 'GPL-3.0' }, policy).code,
    'LICENSE_DENIED',
  );
  assert.equal(
    checkPackage({ name: 'b', version: '1.0.0', license: 'GPL-3.0' }, policy).code,
    'LICENSE_DENIED',
  );
  assert.equal(
    checkPackage({ name: 'a', version: '1.0.0', license: 'GPL-2.0' }, policy).code,
    'LICENSE_DENIED',
  );
});

test('checkPackage: Lizenz ohne Text ist nicht auswertbar', () => {
  const f = checkPackage({ name: 'a', version: '1', license: { type: 'MIT' } }, POLICY);
  assert.equal(f.code, 'LICENSE_UNPARSEABLE');
  assert.match(f.reason, /kein Text/);
});

test('checkPackage: unlesbarer Ausdruck und verbotene Lizenz', () => {
  const unparse = checkPackage({ name: 'a', version: '1', license: 'MIT OR' }, POLICY);
  assert.equal(unparse.code, 'LICENSE_UNPARSEABLE');
  assert.match(unparse.reason, /endet unerwartet/);
  assert.equal(checkPackage({ name: 'a', version: '1', license: 'MIT' }, POLICY), null);
  const denied = checkPackage({ name: 'a', version: '1', license: 'GPL-3.0' }, POLICY);
  assert.equal(denied.code, 'LICENSE_DENIED');
  assert.equal(denied.package, 'a');
  assert.equal(denied.version, '1');
});

test('evaluate sammelt nur Verstöße', () => {
  const failures = evaluate(
    lockOf({
      'node_modules/ok': { version: '1', license: 'MIT' },
      'node_modules/a/node_modules/bad': { version: '2', license: 'GPL-3.0' },
      'node_modules/none': { version: '3' },
      'node_modules/weird': { version: '4', license: 'MIT OR' },
    }),
    POLICY,
  );
  assert.deepEqual(
    failures.map((f) => f.code),
    ['LICENSE_DENIED', 'LICENSE_MISSING', 'LICENSE_UNPARSEABLE'],
  );
  assert.equal(failures[0].package, 'bad');
});

test('parseArgs: Standardwerte, Optionen und Fehler', () => {
  assert.deepEqual(parseArgs([]), {
    lock: 'package-lock.json',
    policy: 'license-policy.json',
  });
  assert.deepEqual(parseArgs(['--lock', 'a.json', '--policy', 'b.json']), {
    lock: 'a.json',
    policy: 'b.json',
  });
  assert.throws(() => parseArgs(['--x']), /unbekannte Option/);
  assert.throws(() => parseArgs(['--lock']), /braucht einen Dateinamen/);
  assert.throws(() => parseArgs(['--lock', '--policy', 'b']), /braucht einen Dateinamen/);
});

test('main: sauberer Lauf liefert Exit 0', (t) => {
  const dir = tmp();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const lock = write(
    dir,
    'lock.json',
    lockOf({ 'node_modules/a': { version: '1', license: 'MIT' } }),
  );
  const policy = write(dir, 'policy.json', POLICY);
  const log = mock.method(console, 'log', () => {});
  mock.method(console, 'error', () => {});
  assert.equal(main(['--lock', lock, '--policy', policy]), 0);
  assert.equal(log.mock.callCount(), 1);
});

test('main: Verstöße liefern Exit 1 und Meldungen mit Code', (t) => {
  const dir = tmp();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const lock = write(
    dir,
    'lock.json',
    lockOf({
      'node_modules/a': { version: '1', license: 'GPL-3.0' },
      'node_modules/b': { version: '1' },
      'node_modules/c': { version: '1', license: 'MIT OR' },
    }),
  );
  const policy = write(dir, 'policy.json', POLICY);
  const err = mock.method(console, 'error', () => {});
  assert.equal(main(['--lock', lock, '--policy', policy]), 1);
  const lines = err.mock.calls.map((c) => c.arguments[0]);
  assert.ok(lines.some((l) => l.startsWith('LICENSE_DENIED: a@1')));
  assert.ok(lines.some((l) => l.startsWith('LICENSE_MISSING: b@1')));
  assert.ok(lines.some((l) => l.startsWith('LICENSE_UNPARSEABLE: c@1')));
  assert.ok(lines.some((l) => l.includes('3 Verstoß/Verstöße bei 3 Paketen')));
});

test('main: Ausnahme macht einen Verstoß zu einem sauberen Lauf', (t) => {
  const dir = tmp();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const lock = write(
    dir,
    'lock.json',
    lockOf({ 'node_modules/a': { version: '1', license: 'GPL-3.0' } }),
  );
  const policy = write(dir, 'policy.json', {
    allow: ALLOW,
    exceptions: [
      { package: 'a', version: '1', license: 'GPL-3.0', reason: 'Test', reviewer: 'PO' },
    ],
  });
  mock.method(console, 'log', () => {});
  assert.equal(main(['--lock', lock, '--policy', policy]), 0);
});

test('main: Eingabefehler liefern Exit 2', (t) => {
  const dir = tmp();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const good = write(dir, 'good.json', lockOf({}));
  const policy = write(dir, 'policy.json', POLICY);
  const broken = write(dir, 'broken.json', '{ kaputt');
  const wrongVersion = write(dir, 'v2.json', lockOf({}, 2));
  mock.method(console, 'error', () => {});
  assert.equal(main(['--bogus']), 2);
  assert.equal(main(['--lock', join(dir, 'fehlt.json'), '--policy', policy]), 2);
  assert.equal(main(['--lock', broken, '--policy', policy]), 2);
  assert.equal(main(['--lock', wrongVersion, '--policy', policy]), 2);
  assert.equal(main(['--lock', good, '--policy', write(dir, 'p.json', { allow: [] })]), 2);
});

test('link: true Einträge werden nicht übersprungen: verbotene Lizenz wird gemeldet', () => {
  const lock = lockOf({
    'node_modules/lokal': { link: true, version: '1.0.0', license: 'GPL-3.0' },
    'node_modules/erlaubt': { link: true, version: '1.0.0', license: 'MIT' },
  });
  assert.deepEqual(
    readPackages(lock).map((p) => p.name),
    ['lokal', 'erlaubt'],
  );
  const failures = evaluate(lock, POLICY);
  assert.equal(failures.length, 1);
  assert.equal(failures[0].code, 'LICENSE_DENIED');
  assert.equal(failures[0].package, 'lokal');
});

test('link: true Einträge ohne Version sind ein Eingabefehler (fail closed)', () => {
  assert.throws(
    () => readPackages(lockOf({ 'node_modules/lokal': { link: true, resolved: 'x' } })),
    /Version fehlt/,
  );
});

test('readPackages bleibt bei anderen Nicht-node_modules-Schlüsseln fail closed', () => {
  assert.throws(
    () => readPackages(lockOf({ 'packages/workspace': { version: '1', license: 'MIT' } })),
    /nicht auswertbar/,
  );
  assert.throws(
    () => readPackages(lockOf({ 'packages/workspace': { link: false, version: '1' } })),
    /nicht auswertbar/,
  );
});

test('Lizenz als Objekt oder Liste ist LICENSE_UNPARSEABLE, nie erlaubt', () => {
  for (const license of [{ type: 'MIT' }, ['MIT'], 42, true]) {
    const f = checkPackage({ name: 'a', version: '1', license }, POLICY);
    assert.equal(f.code, 'LICENSE_UNPARSEABLE', JSON.stringify(license));
    assert.match(f.reason, /kein Text/);
  }
});

test('Lizenz-Vorrang: AND vor OR, mit allow = [MIT, ISC]', () => {
  const erlaubtNur = (license) => allowedBy(parseSpdx(license), ['MIT', 'ISC']);
  // OR bindet schwächer als AND: "ISC OR (MIT AND GPL)" ist erfüllt, weil ISC genügt.
  assert.equal(erlaubtNur('ISC OR MIT AND GPL-3.0'), true);
  assert.equal(erlaubtNur('MIT AND GPL-3.0 OR ISC'), true);
  assert.equal(erlaubtNur('GPL-3.0 OR MIT AND GPL-2.0'), false);
  // Klammern erzwingen OR vor AND: (ISC OR MIT) AND GPL verlangt auch GPL.
  assert.equal(erlaubtNur('(ISC OR MIT) AND GPL-3.0'), false);
});

test('WITH-Ausnahme wird nicht bewertet: allein die Basislizenz zählt', () => {
  assert.equal(erlaubt('MIT WITH GPL-3.0-linking-exception'), true);
  assert.equal(erlaubt('GPL-3.0 WITH LLVM-exception'), false);
});

test('CLI: Exit-Codes über den Prozess', (t) => {
  const dir = tmp();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const policy = write(dir, 'policy.json', POLICY);
  const ok = write(dir, 'ok.json', lockOf({ 'node_modules/a': { version: '1', license: 'MIT' } }));
  const denied = write(
    dir,
    'denied.json',
    lockOf({ 'node_modules/a': { version: '1', license: 'GPL-3.0' } }),
  );
  const run = (args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  assert.equal(run(['--lock', ok, '--policy', policy]).status, 0);
  assert.equal(run(['--lock', denied, '--policy', policy]).status, 1);
  assert.equal(run(['--lock', join(dir, 'fehlt.json'), '--policy', policy]).status, 2);
  assert.equal(run(['--nope']).status, 2);
});
