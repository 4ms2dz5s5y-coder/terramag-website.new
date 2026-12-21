// Tests der Lupen-Rechnung (src/lib/feldlupe.mjs): Bahn, Stillstand nach spätestens 4,5 s (ab 2 Bildern/s; darunter mit dem ersten Bild danach)
// (WCAG 2.2.2: unter 5 s), Zeiger, reduzierte Bewegung und Bildpausen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  RUHE,
  STILLSTAND_SEKUNDEN,
  WANDERN_SEKUNDEN,
  bahn,
  schritt,
} from '../src/lib/feldlupe.mjs';

const UMGEBUNG = { breit: true, ruhig: false };

/** Lässt die Lupe mit fester Bildrate laufen; liefert die Zeit bis zum Stillstand und den letzten Zustand. */
function laufe(fps, umgebung = UMGEBUNG, start = { p: { ...RUHE }, ziel: null, gelaufen: 0 }) {
  let zustand = start;
  let bilder = 0;
  const wege = [];
  for (;;) {
    const neu = schritt(zustand, bilder === 0 ? 0 : 1 / fps, umgebung);
    wege.push(neu.p);
    zustand = { ...zustand, p: neu.p, gelaufen: neu.gelaufen };
    bilder += 1;
    if (neu.fertig || bilder > 10000) return { zeit: zustand.gelaufen, zustand, wege };
  }
}

test('Bahn: bleibt im Bild (Anteile zwischen 0 und 1), breit und schmal', () => {
  for (let t = 0; t < 60; t += 0.1) {
    for (const breit of [true, false]) {
      const p = bahn(t, breit);
      assert.ok(p.x > 0.15 && p.x < 0.85 && p.y > 0.15 && p.y < 0.85, `${t} ${breit}`);
    }
  }
  assert.notDeepEqual(bahn(1, true), bahn(1, false));
});

test('Grenzen: Wandern endet vor dem Stillstand, Stillstand vor 5 Sekunden', () => {
  assert.ok(WANDERN_SEKUNDEN < STILLSTAND_SEKUNDEN);
  assert.ok(STILLSTAND_SEKUNDEN < 5);
});

test('ohne Zeiger: wandert sichtbar und steht bei 2 bis 240 Bildern/s spätestens nach 4,5 s an der Ruhestelle', () => {
  for (const fps of [2, 5, 7, 10, 15, 30, 60, 120, 240]) {
    const { zeit, zustand, wege } = laufe(fps);
    assert.ok(zeit <= STILLSTAND_SEKUNDEN + 1e-9, `${fps} fps: ${zeit}`);
    assert.deepEqual(zustand.p, RUHE, `${fps} fps`);
    const weitester = Math.max(...wege.map((p) => Math.hypot(p.x - RUHE.x, p.y - RUHE.y)));
    assert.ok(weitester > 0.05, `${fps} fps wandert nicht`);
  }
});

test('ohne Zeiger bei üblicher Bildrate: Stillstand durch Ankommen vor der harten Grenze', () => {
  for (const fps of [30, 60, 120]) {
    const { zeit } = laufe(fps);
    assert.ok(zeit < STILLSTAND_SEKUNDEN - 0.3, `${fps} fps: ${zeit}`);
  }
});

test('unter 2 Bildern/s: Stillstand mit dem ersten Bild nach der Grenze, nie später', () => {
  for (const fps of [0.5, 0.8, 1, 1.2]) {
    const { zeit, zustand } = laufe(fps);
    assert.ok(zeit < STILLSTAND_SEKUNDEN + 1 / fps, `${fps} fps: ${zeit}`);
    assert.deepEqual(zustand.p, RUHE);
  }
});

test('reduzierte Bewegung: kein Wandern, sofort fertig an der Ruhestelle', () => {
  const neu = schritt({ p: { x: 0.2, y: 0.2 }, ziel: null, gelaufen: 0 }, 0.016, {
    breit: true,
    ruhig: true,
  });
  assert.equal(neu.fertig, true);
  assert.deepEqual(neu.p, RUHE);
});

test('Zeiger: Lupe gleitet zum Ziel und hält dort an, auch nach der Stillstandsgrenze', () => {
  const ziel = { x: 0.8, y: 0.3 };
  for (const gelaufen of [WANDERN_SEKUNDEN, 30]) {
    const { zustand } = laufe(60, UMGEBUNG, { p: { ...RUHE }, ziel, gelaufen });
    assert.deepEqual(zustand.p, ziel);
  }
});

test('Zeiger während des Wanderns: Ziel hat Vorrang vor der Bahn', () => {
  const ziel = { x: 0.1, y: 0.9 };
  const neu = schritt({ p: { ...RUHE }, ziel, gelaufen: 0.5 }, 0.1, UMGEBUNG);
  assert.ok(neu.p.x < RUHE.x && neu.p.y > RUHE.y);
  assert.equal(neu.fertig, false);
});

test('lange Bildpause: kein Überschießen über das Ziel hinaus', () => {
  const ziel = { x: 0.9, y: 0.9 };
  const neu = schritt({ p: { x: 0.1, y: 0.1 }, ziel, gelaufen: 10 }, 30, UMGEBUNG);
  assert.ok(neu.p.x <= ziel.x && neu.p.y <= ziel.y);
  assert.ok(neu.p.x > 0.1);
});

test('erstes Bild (roh 0): keine Bewegung, Zeit läuft nicht', () => {
  const neu = schritt({ p: { ...RUHE }, ziel: null, gelaufen: 0 }, 0, UMGEBUNG);
  assert.deepEqual(neu.p, RUHE);
  assert.equal(neu.gelaufen, 0);
  assert.equal(neu.fertig, false);
});
