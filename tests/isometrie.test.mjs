// Tests der Linien-Isometrien (src/lib/isometrie.mjs): Modelle, Projektion, Bewegung und Sichtfenster.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MODELLE,
  THETA_MAX,
  bewege,
  projiziere,
  punkteAttribut,
  sichtfenster,
} from '../src/lib/isometrie.mjs';

test('Modelle: drei Konzepte, jedes mit Linienzügen aus endlichen 3D-Punkten', () => {
  assert.deepEqual(Object.keys(MODELLE).sort(), ['rotor', 'turbine', 'zerfall']);
  for (const [name, bauplan] of Object.entries(MODELLE)) {
    const pfade = bauplan();
    assert.ok(pfade.length > 10, name);
    for (const pfad of pfade) {
      assert.ok(pfad.p.length >= 2, name);
      for (const punkt of pfad.p) {
        assert.equal(punkt.length, 3);
        assert.ok(punkt.every(Number.isFinite), name);
      }
    }
  }
});

test('Modelle: gleiche Reihenfolge bei jedem Aufruf (Build und Browser müssen übereinstimmen)', () => {
  for (const bauplan of Object.values(MODELLE)) {
    assert.deepEqual(bauplan(), bauplan());
  }
});

test('projiziere: isometrische Achsen ohne Drehung', () => {
  const [u, v] = projiziere([0, 0, 10], 0);
  assert.equal(u, 0);
  assert.equal(v, -10);
  const [ux, vx] = projiziere([1, 0, 0], 0);
  assert.ok(Math.abs(ux - Math.cos(Math.PI / 6)) < 1e-12);
  assert.ok(Math.abs(vx - 0.5) < 1e-12);
});

test('bewege: ohne Bewegung unverändert; hub, spreizung und drehung verändern den Punkt', () => {
  const p = [1, 2, 3];
  assert.equal(bewege(p, undefined, 5), p);
  assert.equal(bewege(p, { art: 'unbekannt' }, 5), p);
  assert.notDeepEqual(bewege(p, { art: 'hub', hoehe: 4, phase: 0 }, 1), p);
  assert.notDeepEqual(
    bewege(p, { art: 'spreizung', zentrum: [1, 1, 1], faktor: 0.5, phase: 0 }, 2),
    p,
  );
  const gedreht = bewege([5, 0, 10], { art: 'drehung', zentrum: [5, 0, 0] }, 1);
  assert.equal(gedreht[0], 5);
  // Drehung um die x-Achse erhält den Abstand zur Nabe.
  assert.ok(Math.abs(Math.hypot(gedreht[1], gedreht[2]) - 10) < 1e-9);
});

test('punkteAttribut: Paare mit einer Nachkommastelle', () => {
  const attr = punkteAttribut(
    {
      p: [
        [0, 0, 0],
        [1, 0, 0],
      ],
    },
    0,
    0,
  );
  assert.match(attr, /^-?\d+\.\d,-?\d+\.\d -?\d+\.\d,-?\d+\.\d$/);
});

test('sichtfenster: umschließt alle Drehwinkel bis THETA_MAX und alle Bewegungszustände', () => {
  for (const [name, bauplan] of Object.entries(MODELLE)) {
    const pfade = bauplan();
    const [x, y, breite, hoehe] = sichtfenster(pfade);
    assert.ok(breite > 0 && hoehe > 0, name);
    assert.ok(Math.abs(x + breite / 2) < 0.2, `${name}: waagerecht mittig`);
    // Stichproben zwischen den Abtastpunkten des Sichtfensters (andere Winkel und Zeiten).
    for (const theta of [-THETA_MAX, -0.13, 0.07, 0.31, THETA_MAX]) {
      for (const t of [0.1, 1.7, 3.33, 7.9, 12.4, 19.95]) {
        for (const pfad of pfade) {
          for (const punkt of pfad.p) {
            const [u, v] = projiziere(bewege(punkt, pfad.bewegung, t), theta);
            assert.ok(u >= x && u <= x + breite, `${name}: u ${u} außerhalb`);
            assert.ok(v >= y && v <= y + hoehe, `${name}: v ${v} außerhalb`);
          }
        }
      }
    }
  }
});
