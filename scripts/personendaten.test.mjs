import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leseImpressum, leseTeam, rechtstextFreigegeben } from './personendaten.mjs';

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
  assert.throws(fall([{ name: 'A', consent_ref: ' ' }]), /\[0\]: consent_ref ist leer/);
  assert.throws(
    fall([
      { name: 'A', consent_ref: 'EV-1' },
      { name: ' A', consent_ref: 'EV-2' },
    ]),
    /doppelter Name/,
  );
});

const FREI = JSON.stringify({
  impressum: { reviewed_by: 'Product Owner', approved_at: '2026-12-07' },
  datenschutz: { reviewed_by: '', approved_at: '' },
});
const PROD = { TM_PRODUCTION: '1' };

test('rechtstextFreigegeben: freigegeben nur mit Product Owner und Datum', () => {
  assert.equal(rechtstextFreigegeben('impressum', { text: FREI }), true);
  assert.equal(rechtstextFreigegeben('impressum', { text: FREI, env: PROD }), true);
  assert.equal(rechtstextFreigegeben('datenschutz', { text: FREI }), false);
  const anders = (eintrag) =>
    rechtstextFreigegeben('impressum', { text: JSON.stringify({ impressum: eintrag }) });
  assert.equal(anders({ reviewed_by: 'Agent', approved_at: '2026-12-07' }), false);
  assert.equal(anders({ reviewed_by: 'Product Owner', approved_at: '7.12.2026' }), false);
  assert.equal(anders({ reviewed_by: 'Product Owner', approved_at: 20261207 }), false);
  assert.equal(anders({ reviewed_by: 'Product Owner' }), false);
});

test('rechtstextFreigegeben: ohne Freigabe in Produktion LEGAL_UNREVIEWED', () => {
  assert.throws(
    () => rechtstextFreigegeben('datenschutz', { text: FREI, env: PROD }),
    /^Error: LEGAL_UNREVIEWED: datenschutz/,
  );
});

test('rechtstextFreigegeben: fehlerhafte Datei wirft immer (fail closed)', () => {
  const t =
    (text, seite = 'impressum') =>
    () =>
      rechtstextFreigegeben(seite, { text });
  assert.throws(t(FREI, 'team'), /unbekannter Rechtstext: team/);
  assert.throws(t('[]'), /muss ein Objekt sein/);
  assert.throws(t('null'), /muss ein Objekt sein/);
  assert.throws(t('{}'), /impressum muss ein Objekt sein/);
  assert.throws(t('{"impressum":{},"agb":{}}'), /unbekannte Einträge agb/);
  assert.throws(t('{"impressum":[]}'), /impressum muss ein Objekt sein/);
  assert.throws(
    t('{"impressum":{"reviewed_by":"Product Owner","ok":true}}'),
    /unbekannte Felder ok/,
  );
  assert.throws(t('{"impressum":{},"impressum":{}}'), /doppelter/);
});

test('rechtstextFreigegeben: liest content/legal.json aus dem Repository (beide offen)', () => {
  assert.equal(rechtstextFreigegeben('impressum'), false);
  assert.equal(rechtstextFreigegeben('datenschutz'), false);
});
