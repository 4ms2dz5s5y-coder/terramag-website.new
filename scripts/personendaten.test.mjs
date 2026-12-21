import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leseImpressum, leseTeam, rechtsseite, rechtstextFreigegeben } from './personendaten.mjs';

// Nur erfundene Testdaten (keine echten Personen, CONTRIBUTING).
const PROD = { TM_PRODUCTION: '1' };
const PROD_ACCESS = { ...PROD, TM_NUR_HINTER_ACCESS: '1' };
const IMPRESSUM = {
  name: 'Testperson Eins',
  strasse: 'Testanschrift A',
  plz: '00000',
  ort: 'Testort',
};

test('leseImpressum: fehlende oder leere Variable ergibt null', () => {
  assert.equal(leseImpressum(), null);
  assert.equal(leseImpressum({}), null);
  assert.equal(leseImpressum(PROD), null);
  assert.equal(leseImpressum({ ...PROD, TM_IMPRESSUM_JSON: '' }), null);
  assert.equal(leseImpressum({ ...PROD, TM_IMPRESSUM_JSON: '   ' }), null);
});

test('leseImpressum: gültige Daten werden getrimmt zurückgegeben', () => {
  const roh = JSON.stringify({ ...IMPRESSUM, name: '  Testperson Eins ' });
  assert.deepEqual(leseImpressum({ ...PROD, TM_IMPRESSUM_JSON: roh }), IMPRESSUM);
});

test('leseImpressum: ungültige Daten werfen (fail closed)', () => {
  const fall = (obj) => () => leseImpressum({ ...PROD, TM_IMPRESSUM_JSON: JSON.stringify(obj) });
  assert.throws(() => leseImpressum({ ...PROD, TM_IMPRESSUM_JSON: '{' }), SyntaxError);
  assert.throws(
    () => leseImpressum({ ...PROD, TM_IMPRESSUM_JSON: '{"name":"a","name":"b"}' }),
    /doppelter/,
  );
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
  assert.equal(leseTeam({ ...PROD, TM_TEAM_JSON: ' ' }), null);
});

test('leseTeam: gültige Liste mit Einwilligungsverweis', () => {
  const team = [
    { name: 'Testperson Eins', consent_ref: 'EV-900' },
    { name: 'Testperson Zwei', consent_ref: 'EV-901' },
  ];
  assert.deepEqual(leseTeam({ ...PROD, TM_TEAM_JSON: JSON.stringify(team) }), team);
});

test('leseTeam: ungültige Daten werfen (fail closed)', () => {
  const fall = (wert) => () => leseTeam({ ...PROD, TM_TEAM_JSON: JSON.stringify(wert) });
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

test('rechtstextFreigegeben: freigegeben nur mit Product Owner und Datum', () => {
  assert.equal(rechtstextFreigegeben('impressum', { text: FREI }), true);
  assert.equal(rechtstextFreigegeben('impressum', { text: FREI, env: PROD_ACCESS }), true);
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

test('rechtstextFreigegeben: content/legal.json im Repository ist freigegeben (OD-42, EV-031)', () => {
  // Fester Sollwert: Eine Änderung der Freigabe muss diesen Test und die Browser-Tests bewusst mitändern.
  assert.equal(rechtstextFreigegeben('impressum'), true);
  assert.equal(rechtstextFreigegeben('datenschutz'), true);
});

test('Personendaten nur in Produktion: Vorschau und Test ignorieren gesetzte Variablen', () => {
  const roh = JSON.stringify(IMPRESSUM);
  assert.equal(leseImpressum({ TM_IMPRESSUM_JSON: roh }), null);
  assert.equal(
    leseImpressum({ TM_IMPRESSUM_JSON: roh, CF_PAGES: '1', CF_PAGES_BRANCH: 'main' }),
    null,
  );
  assert.equal(leseTeam({ TM_TEAM_JSON: '[{"name":"A","consent_ref":"EV-1"}]' }), null);
  // Selbst ungültige Werte werden außerhalb der Produktion nicht gelesen.
  assert.equal(leseImpressum({ TM_IMPRESSUM_JSON: '{' }), null);
});

test('rechtstextFreigegeben: approved_at muss ein echtes Datum ab 2026 sein', () => {
  const mit = (approved_at) =>
    rechtstextFreigegeben('impressum', {
      text: JSON.stringify({ impressum: { reviewed_by: 'Product Owner', approved_at } }),
    });
  assert.equal(mit('2026-12-07'), true);
  assert.equal(mit('2026-13-45'), false);
  assert.equal(mit('2026-02-30'), false);
  assert.equal(mit('0000-00-00'), false);
  assert.equal(mit('2025-12-31'), false);
});

test('rechtsseite: Daten und fertig nur mit Freigabe und in Produktion', () => {
  const env = { ...PROD_ACCESS, TM_IMPRESSUM_JSON: JSON.stringify(IMPRESSUM) };
  const beide = JSON.stringify({
    impressum: { reviewed_by: 'Product Owner', approved_at: '2026-12-07' },
    datenschutz: { reviewed_by: 'Product Owner', approved_at: '2026-12-07' },
  });
  assert.deepEqual(rechtsseite('impressum', { env, text: beide }), {
    daten: IMPRESSUM,
    fertig: true,
  });
  assert.deepEqual(rechtsseite('kontakt', { env, text: beide }), { daten: null, fertig: true });
  // Vorschau: freigegeben, aber keine Personendaten, also Platzhalter.
  assert.deepEqual(rechtsseite('datenschutz', { env: { TM_IMPRESSUM_JSON: '{}' }, text: beide }), {
    daten: null,
    fertig: false,
  });
  // Ohne Freigabe außerhalb der Produktion: Platzhalter; in Produktion LEGAL_UNREVIEWED.
  assert.deepEqual(rechtsseite('kontakt', { text: FREI }), { daten: null, fertig: false });
  assert.deepEqual(rechtsseite('datenschutz', { text: FREI }), { daten: null, fertig: false });
  assert.throws(() => rechtsseite('kontakt', { env, text: FREI }), /LEGAL_UNREVIEWED: datenschutz/);
  assert.throws(() => rechtsseite('agb', { text: beide }), /unbekannter Rechtstext: agb/);
});

test('rechtstextFreigegeben: Geltungsbereich geschuetzt verlangt den Build hinter Access (OD-42)', () => {
  const mit = (umfang) =>
    JSON.stringify({
      impressum: {
        reviewed_by: 'Product Owner',
        approved_at: '2026-12-21',
        ...(umfang && { umfang }),
      },
    });
  // Ohne Feld gilt geschuetzt.
  for (const text of [mit(undefined), mit('geschuetzt')]) {
    assert.equal(rechtstextFreigegeben('impressum', { text }), true);
    assert.equal(rechtstextFreigegeben('impressum', { text, env: PROD_ACCESS }), true);
    assert.throws(
      () => rechtstextFreigegeben('impressum', { text, env: PROD }),
      /^Error: LEGAL_SCOPE: impressum/,
    );
    assert.throws(
      () =>
        rechtstextFreigegeben('impressum', { text, env: { ...PROD, TM_NUR_HINTER_ACCESS: 'ja' } }),
      /LEGAL_SCOPE/,
    );
  }
  // oeffentlich nur mit beiden Nachweisen (externe Prüfung, Risikoerklärung).
  assert.throws(
    () => rechtstextFreigegeben('impressum', { text: mit('oeffentlich'), env: PROD }),
    /umfang oeffentlich verlangt externe_pruefung/,
  );
  const oeffentlich = (extra) =>
    JSON.stringify({
      impressum: {
        reviewed_by: 'Product Owner',
        approved_at: '2026-12-21',
        umfang: 'oeffentlich',
        ...extra,
      },
    });
  assert.throws(
    () => rechtstextFreigegeben('impressum', { text: oeffentlich({ externe_pruefung: 'EV-040' }) }),
    /verlangt risikoerklaerung/,
  );
  assert.throws(
    () =>
      rechtstextFreigegeben('impressum', {
        text: oeffentlich({ externe_pruefung: 'ja', risikoerklaerung: 'EV-041' }),
      }),
    /verlangt externe_pruefung/,
  );
  assert.equal(
    rechtstextFreigegeben('impressum', {
      text: oeffentlich({ externe_pruefung: 'EV-040', risikoerklaerung: 'EV-041' }),
      env: PROD,
    }),
    true,
  );
  assert.throws(
    () => rechtstextFreigegeben('impressum', { text: mit('alle') }),
    /umfang muss geschuetzt oder oeffentlich sein/,
  );
  // Ohne Freigabe bleibt LEGAL_UNREVIEWED vorrangig.
  const offen = JSON.stringify({
    impressum: { reviewed_by: '', approved_at: '', umfang: 'geschuetzt' },
  });
  assert.throws(
    () => rechtstextFreigegeben('impressum', { text: offen, env: PROD_ACCESS }),
    /LEGAL_UNREVIEWED/,
  );
});

test('content/legal.json im Repository: Freigabe nur für den geschützten Build (OD-42)', () => {
  assert.throws(() => rechtstextFreigegeben('impressum', { env: PROD }), /LEGAL_SCOPE/);
  assert.equal(rechtstextFreigegeben('impressum', { env: PROD_ACCESS }), true);
  assert.equal(rechtstextFreigegeben('datenschutz', { env: PROD_ACCESS }), true);
});
