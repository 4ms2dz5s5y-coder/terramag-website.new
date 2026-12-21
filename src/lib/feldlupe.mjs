// Feldlupe: reine Rechenfunktionen für die Lupe auf den Bühnenbildern (src/components/Feldlupe.astro).
// Positionen sind Anteile der Bildfläche (0 bis 1), unabhängig von Fenstergröße und Zuschnitt.

/** Ruheposition der Lupe: ohne JavaScript, bei reduzierter Bewegung und als Startpunkt (gleich in global.css). */
export const RUHE = Object.freeze({ x: 0.686, y: 0.466 });

const MITTE = { x: 0.73, y: 0.5 };
const WEITE = { x: 0.15, y: 0.23 };
const TEMPO = { x: 0.34, y: 0.53 };
// Phasen so gewählt, dass die Wanderung nahe der Ruheposition beginnt.
const PHASE = { x: 3.44, y: 3.29 };

/** Position der wandernden Lupe nach t Sekunden: eine langsame, sich nicht schnell wiederholende Schleife. */
export function wanderung(t) {
  return {
    x: MITTE.x + WEITE.x * Math.sin(t * TEMPO.x + PHASE.x),
    y: MITTE.y + WEITE.y * Math.sin(t * TEMPO.y + PHASE.y),
  };
}

/** Rechnet eine Zeigerposition in Anteile der Bildfläche um, begrenzt auf 0 bis 1. */
export function anteil(clientX, clientY, rahmen) {
  const grenze = (wert) => Math.min(1, Math.max(0, wert));
  return {
    x: grenze((clientX - rahmen.left) / rahmen.width),
    y: grenze((clientY - rahmen.top) / rahmen.height),
  };
}

/** Nähert ist an ziel an. rate: Anteil je Sekunde (größer ist schneller), unabhängig von der Bildrate. */
export function naehere(ist, ziel, rate, dt) {
  const k = 1 - Math.exp(-rate * dt);
  return { x: ist.x + (ziel.x - ist.x) * k, y: ist.y + (ziel.y - ist.y) * k };
}

/** Anteil als CSS-Prozentwert mit zwei Nachkommastellen. */
export function prozent(wert) {
  return `${(wert * 100).toFixed(2)}%`;
}
