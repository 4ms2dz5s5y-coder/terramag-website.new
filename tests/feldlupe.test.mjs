// Tests der Rechenfunktionen der Feldlupe (src/lib/feldlupe.mjs) und der Übereinstimmung mit global.css.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RUHE, anteil, naehere, prozent, wanderung } from '../src/lib/feldlupe.mjs';

test('wanderung: bleibt im rechten Bildteil und beginnt nahe der Ruheposition', () => {
  for (let t = 0; t < 600; t += 0.5) {
    const { x, y } = wanderung(t);
    assert.ok(x > 0.55 && x < 0.9, `x ${x}`);
    assert.ok(y > 0.25 && y < 0.75, `y ${y}`);
  }
  const start = wanderung(0);
  assert.ok(Math.hypot(start.x - RUHE.x, start.y - RUHE.y) < 0.02);
});

test('anteil: rechnet in Bildanteile um und begrenzt auf 0 bis 1', () => {
  const rahmen = { left: 100, top: 50, width: 200, height: 100 };
  assert.deepEqual(anteil(200, 100, rahmen), { x: 0.5, y: 0.5 });
  assert.deepEqual(anteil(0, 900, rahmen), { x: 0, y: 1 });
});

test('naehere: unabhängig von der Bildrate', () => {
  const ziel = { x: 1, y: 0 };
  const einmal = naehere({ x: 0, y: 1 }, ziel, 5, 0.1);
  let zweimal = naehere({ x: 0, y: 1 }, ziel, 5, 0.05);
  zweimal = naehere(zweimal, ziel, 5, 0.05);
  assert.ok(Math.abs(einmal.x - zweimal.x) < 1e-12);
  assert.ok(Math.abs(einmal.y - zweimal.y) < 1e-12);
  assert.deepEqual(naehere(ziel, ziel, 5, 0.1), ziel);
});

test('prozent: zwei Nachkommastellen', () => {
  assert.equal(prozent(0.12345), '12.35%');
});

test('RUHE stimmt mit den Vorgaben in global.css überein', () => {
  const css = readFileSync(new URL('../src/styles/global.css', import.meta.url), 'utf8');
  assert.equal(parseFloat(css.match(/--lupe-x:\s*([\d.]+)%/)[1]), 68.6);
  assert.equal(parseFloat(css.match(/--lupe-y:\s*([\d.]+)%/)[1]), 46.6);
  assert.deepEqual(RUHE, { x: 0.686, y: 0.466 });
});
