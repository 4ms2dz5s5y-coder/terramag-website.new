import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findUnpinned, checkDir } from './check-action-pins.mjs';

const SHA = '34e114876b0b11c390a56381ad16ebd13914f8d5';

test('gepinnte Action ist erlaubt', () => {
  assert.deepEqual(findUnpinned(`      - uses: actions/checkout@${SHA} # v4.3.1`), []);
});

test('Tag statt SHA wird gemeldet', () => {
  const p = findUnpinned('      - uses: actions/checkout@v4');
  assert.equal(p.length, 1);
  assert.equal(p[0].line, 1);
  assert.match(p[0].reason, /Commit-SHA/);
});

test('Branch-Referenz und fehlende Referenz werden gemeldet', () => {
  const text = ['- uses: actions/setup-node@main', '- uses: actions/setup-node'].join('\n');
  assert.equal(findUnpinned(text).length, 2);
});

test('verkürzte SHA wird gemeldet', () => {
  assert.equal(findUnpinned('- uses: actions/checkout@34e1148').length, 1);
});

test('Anführungszeichen werden akzeptiert', () => {
  assert.deepEqual(findUnpinned(`- uses: "actions/checkout@${SHA}"`), []);
});

test('Unterpfad einer Action mit SHA ist erlaubt', () => {
  assert.deepEqual(findUnpinned(`- uses: github/codeql-action/init@${SHA}`), []);
});

test('lokale Action ist erlaubt', () => {
  assert.deepEqual(findUnpinned('- uses: ./.github/actions/setup'), []);
});

test('Docker-Image braucht sha256-Digest', () => {
  assert.equal(findUnpinned('- uses: docker://alpine:3.20').length, 1);
  assert.deepEqual(findUnpinned(`- uses: docker://alpine@sha256:${'a'.repeat(64)}`), []);
});

test('Zeilen ohne uses werden ignoriert', () => {
  assert.deepEqual(findUnpinned('name: ci\non: push\n  run: echo uses: x@v1'), []);
});

test('checkDir prüft nur YAML-Dateien und meldet Dateiname und Zeile', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pins-'));
  try {
    writeFileSync(join(dir, 'ok.yml'), `steps:\n  - uses: actions/checkout@${SHA}\n`);
    writeFileSync(join(dir, 'bad.yaml'), 'steps:\n  - uses: actions/checkout@v4\n');
    writeFileSync(join(dir, 'notes.txt'), '- uses: actions/checkout@v4\n');
    const p = checkDir(dir);
    assert.equal(p.length, 1);
    assert.equal(p[0].line, 2);
    assert.match(p[0].file, /bad\.yaml$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fehlendes Verzeichnis ergibt keine Verstöße', () => {
  assert.deepEqual(checkDir(join(tmpdir(), 'gibt-es-nicht-' + Date.now())), []);
});

test('andere Lesefehler werden weitergereicht', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pins-'));
  const file = join(dir, 'datei');
  writeFileSync(file, '');
  try {
    assert.throws(() => checkDir(file), { code: 'ENOTDIR' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Kommandozeile: Exit-Code 1 bei Verstoß, 0 wenn sauber', async () => {
  const { spawnSync } = await import('node:child_process');
  const script = new URL('./check-action-pins.mjs', import.meta.url).pathname;
  const dir = mkdtempSync(join(tmpdir(), 'pins-cli-'));
  try {
    writeFileSync(join(dir, 'a.yml'), '- uses: actions/checkout@v4\n');
    const bad = spawnSync(process.execPath, [script, dir], { encoding: 'utf8' });
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /UNPINNED_ACTION/);
    writeFileSync(join(dir, 'a.yml'), `- uses: actions/checkout@${SHA}\n`);
    const good = spawnSync(process.execPath, [script, dir], { encoding: 'utf8' });
    assert.equal(good.status, 0);
    assert.match(good.stdout, /gepinnt/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
