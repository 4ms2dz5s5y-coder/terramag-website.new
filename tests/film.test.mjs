// Tests der Rechnung für Scroll-Filme und Aussagen (src/lib/film.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  aussageFortschritt,
  bildAdresse,
  bildNummer,
  filmFortschritt,
  ladeReihenfolge,
  naechstesBild,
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

test('Bildnummer und Adresse', () => {
  assert.equal(bildNummer(0, 64), 0);
  assert.equal(bildNummer(1, 64), 63);
  assert.equal(bildNummer(2, 64), 63);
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

test('Nächstes geladenes Bild, auch bei Lücken; -1 ohne Bild', () => {
  const geladen = new Array(10);
  assert.equal(naechstesBild(4, geladen), -1);
  geladen[8] = {};
  assert.equal(naechstesBild(4, geladen), 8);
  geladen[2] = {};
  assert.equal(naechstesBild(4, geladen), 2);
  geladen[4] = {};
  assert.equal(naechstesBild(4, geladen), 4);
});
