import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leseImpressum, leseTeam } from './personendaten.mjs';

// Nur erfundene Testdaten (keine echten Personen, CONTRIBUTING).
const IMPRESSUM = {
  name: 'Testperson Eins',
  strasse: 'Testanschrift A',
  plz: '00000',
  ort: 'Testort',
};

test('leseImpressum: fehlende oder leere Variable ergibt null', () => {
  assert.equal(leseImpressum(), null);
  assert.equal(leseImpressum({}), null);
  assert.equal(leseImpressum({ TM_IMPRESSUM_JSON: '' }), null);
  assert.equal(leseImpressum({ TM_IMPRESSUM_JSON: '   ' }), null);
});

test('leseImpressum: gültige Daten werden getrimmt zurückgegeben', () => {
  const roh = JSON.stringify({ ...IMPRESSUM, name: '  Testperson Eins ' });
  assert.deepEqual(leseImpressum({ TM_IMPRESSUM_JSON: roh }), IMPRESSUM);
});

test('leseImpressum: ungültige Daten werfen (fail closed)', () => {
  const fall = (obj) => () => leseImpressum({ TM_IMPRESSUM_JSON: JSON.stringify(obj) });
  assert.throws(() => leseImpressum({ TM_IMPRESSUM_JSON: '{' }), SyntaxError);
  assert.throws(() => leseImpressum({ TM_IMPRESSUM_JSON: '{"name":"a","name":"b"}' }), /doppelter/);
  assert.throws(fall([]), /Objekt/);
  assert.throws(fall(null), /Objekt/);
  assert.throws(fall('x'), /Objekt/);
  assert.throws(fall({ ...IMPRESSUM, telefon: '1' }), /unbekannte Felder telefon/);
  assert.throws(fall({ ...IMPRESSUM, ort: undefined }), /ort muss eine Zeichenkette/);
  assert.throws(fall({ ...IMPRESSUM, ort: 5 }), /ort muss eine Zeichenkette/);
  assert.throws(fall({ ...IMPRESSUM, strasse: '  ' }), /strasse ist leer/);
  assert.throws(fall({ ...IMPRESSUM, name: 'x'.repeat(201) }), /länger als 200/);
  assert.throws(fall({ ...IMPRESSUM, name: 'Test\u200bperson' }), /Formatzeichen/);
  assert.throws(fall({ ...IMPRESSUM, name: 'Test\nperson' }), /Steuer/);
  assert.throws(fall({ ...IMPRESSUM, plz: '1234' }), /fünfstellig/);
  assert.throws(fall({ ...IMPRESSUM, plz: '1234a' }), /fünfstellig/);
});

test('leseTeam: fehlende oder leere Variable ergibt null', () => {
  assert.equal(leseTeam(), null);
  assert.equal(leseTeam({ TM_TEAM_JSON: ' ' }), null);
});

test('leseTeam: gültige Liste mit Einwilligungsverweis', () => {
  const team = [
    { name: 'Testperson Eins', consent_ref: 'EV-900' },
    { name: 'Testperson Zwei', consent_ref: 'EV-901' },
  ];
  assert.deepEqual(leseTeam({ TM_TEAM_JSON: JSON.stringify(team) }), team);
});

test('leseTeam: ungültige Daten werfen (fail closed)', () => {
  const fall = (wert) => () => leseTeam({ TM_TEAM_JSON: JSON.stringify(wert) });
  assert.throws(fall({}), /nicht leere Liste/);
  assert.throws(fall([]), /nicht leere Liste/);
  assert.throws(fall([{ name: 'Testperson Eins' }]), /\[0\]: consent_ref muss/);
  assert.throws(fall([{ name: 'A', consent_ref: 'EV-1', rolle: 'x' }]), /unbekannte Felder rolle/);
  assert.throws(fall(['A']), /\[0\]: muss ein Objekt/);
  assert.throws(
    fall([
      { name: 'A', consent_ref: 'EV-1' },
      { name: ' A', consent_ref: 'EV-2' },
    ]),
    /doppelter Name/,
  );
});
