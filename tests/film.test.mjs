// Tests der Rechnung für Scroll-Filme und Aussagen (src/lib/film.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  aussageFortschritt,
  bildAdresse,
  filmFortschritt,
  filmStelle,
  ladeReihenfolge,
  mischung,
  nachziehen,
} from '../src/lib/film.mjs';

test('Film: 0 am Anfang, 1 am Ende, begrenzt; ohne Weg immer 0', () => {
  assert.equal(filmFortschritt(300, 4000, 800), 0);
  assert.equal(filmFortschritt(0, 4000, 800), 0);
  assert.equal(filmFortschritt(-1600, 4000, 800), 0.5);
  assert.equal(filmFortschritt(-3200, 4000, 800), 1);
  assert.equal(filmFortschritt(-9000, 4000, 800), 1);
  assert.equal(filmFortschritt(-100, 800, 800), 0);
});

test('Aussage: 0 unten im Fenster, 1 wenn ihr Ende bei 45 % steht', () => {
  assert.equal(aussageFortschritt(850, 200, 1000), 0);
  assert.equal(aussageFortschritt(250, 200, 1000), 1);
  assert.equal(aussageFortschritt(550, 200, 1000), 0.5);
  assert.equal(aussageFortschritt(-500, 200, 1000), 1);
});

test('Stelle im Film und Adresse', () => {
  assert.equal(filmStelle(0, 64), 0);
  assert.equal(filmStelle(0.5, 65), 32);
  assert.equal(filmStelle(2, 64), 63);
  assert.equal(filmStelle(0.5, 65, 2), 16);
  assert.equal(filmStelle(1, 65, 2), 64);
  assert.equal(bildAdresse('wind', 'klein', 7), '/film/wind/klein/007.webp');
});

test('Ladereihenfolge: jedes Bild genau einmal, zuerst jedes achte', () => {
  const folge = ladeReihenfolge(52);
  assert.deepEqual(folge.slice(0, 7), [0, 8, 16, 24, 32, 40, 48]);
  assert.deepEqual(
    [...folge].sort((a, b) => a - b),
    Array.from({ length: 52 }, (_, i) => i),
  );
});

test('Mischung: überblendet Nachbarn, trifft ganze Bilder genau', () => {
  const alle = Array.from({ length: 10 }, () => ({}));
  assert.deepEqual(mischung(4, alle), { unten: 4, oben: 4, anteil: 0 });
  assert.deepEqual(mischung(4.25, alle), { unten: 4, oben: 5, anteil: 0.25 });
  assert.deepEqual(mischung(9, alle), { unten: 9, oben: 9, anteil: 0 });
});

test('Mischung mit Lücken: kleine Lücke überblendet, große zeigt das nähere Bild', () => {
  const geladen = new Array(20);
  assert.equal(mischung(4, geladen), null);
  geladen[8] = {};
  assert.deepEqual(mischung(4.5, geladen), { unten: 8, oben: 8, anteil: 0 });
  assert.deepEqual(mischung(12, geladen), { unten: 8, oben: 8, anteil: 0 });
  geladen[10] = {};
  assert.deepEqual(mischung(9, geladen), { unten: 8, oben: 10, anteil: 0.5 });
  geladen[16] = {};
  assert.deepEqual(mischung(12, geladen), { unten: 10, oben: 10, anteil: 0 });
  assert.deepEqual(mischung(15, geladen), { unten: 16, oben: 16, anteil: 0 });
});

test('Nachziehen: gleiche Strecke, egal ob in einem oder in vielen Schritten', () => {
  const einmal = nachziehen(0, 1, 100, 130);
  let viele = 0;
  for (let i = 0; i < 10; i += 1) viele = nachziehen(viele, 1, 10, 130);
  assert.ok(Math.abs(einmal - viele) < 1e-9);
  assert.ok(einmal > 0 && einmal < 1);
  assert.equal(nachziehen(0.5, 0.5, 16, 130), 0.5);
});
