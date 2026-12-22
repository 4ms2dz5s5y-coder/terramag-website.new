// Reine Rechnung für die Lupe im Titelbild (ohne DOM, getestet in tests/feldlupe.test.mjs). Den Browser-Teil
// (Ereignisse, Bildtakt, Attribute) übernimmt src/lib/feldlupe-client.mjs.
// Ablauf: Die Lupe wandert WANDERN_SEKUNDEN lang und gleitet dann an die Ruhestelle. Ohne Zeiger steht sie
// spätestens nach STILLSTAND_SEKUNDEN still (WCAG 2.2.2 verlangt unter 5 Sekunden). Weil nur je Bild gerechnet wird,
// hält die Lupe schon mit dem letzten Bild vor der Grenze an (bei gleichmäßiger Bildrate auch bei sehr wenigen Bildern/s).
// Für unregelmäßige Bildpausen stellt src/lib/feldlupe-client.mjs zusätzlich einen Wecker auf die Grenze.
// Führt der Zeiger, folgt sie ihm und hält an, sobald sie ihn erreicht hat.

export const WANDERN_SEKUNDEN = 2.5;
export const STILLSTAND_SEKUNDEN = 4.5;
// Geschwindigkeiten der Annäherung je Sekunde (exponentiell, unabhängig von der Bildrate).
const RATE_WANDERN = 2.5;
const RATE_RUECKKEHR = 6;
const RATE_ZEIGER = 10;
// Größter Zeitschritt der Annäherung, damit nach einer Bildpause nichts überschießt.
const DT_MAX = 0.25;
const SCHWELLE = 1e-3;
// Gleiche Werte wie RUHE in src/components/Feldlupe.astro, sonst springt die Lupe beim Start.
export const RUHE = Object.freeze({ x: 0.5, y: 0.48 });

/** Bahn der Wanderung zum Zeitpunkt t (Sekunden seit dem Start), als Anteil von Breite und Höhe. */
export function bahn(t, breit) {
  if (breit) {
    return { x: 0.57 + 0.25 * Math.sin(t * 0.34 + 2.9), y: 0.5 + 0.24 * Math.sin(t * 0.53 + 3.2) };
  }
  return { x: 0.5 + 0.27 * Math.sin(t * 0.42), y: 0.48 + 0.24 * Math.sin(t * 0.67 + 1) };
}

/**
 * Ein Bild weiter. zustand: { p, ziel, gelaufen } (Lage, Zeigerziel oder null, sichtbare Laufzeit in Sekunden);
 * roh: Sekunden seit dem letzten Bild; umgebung: { breit, ruhig } (breites Layout, reduzierte Bewegung).
 * Liefert { p, gelaufen, fertig }; fertig heißt: Lupe steht, kein weiteres Bild nötig.
 */
export function schritt({ p, ziel, gelaufen }, roh, { breit, ruhig }) {
  const zeit = gelaufen + roh;
  // Das nächste Bild käme bei gleicher Bildrate erst nach der Grenze: jetzt anhalten.
  if (!ziel && (ruhig || zeit + roh >= STILLSTAND_SEKUNDEN)) {
    return { p: { ...RUHE }, gelaufen: zeit, fertig: true };
  }
  const wandert = !ziel && zeit < WANDERN_SEKUNDEN;
  let soll = RUHE;
  let rate = RATE_RUECKKEHR;
  if (ziel) {
    soll = ziel;
    rate = RATE_ZEIGER;
  } else if (wandert) {
    soll = bahn(zeit, breit);
    rate = RATE_WANDERN;
  }
  const k = 1 - Math.exp(-rate * Math.min(DT_MAX, roh));
  const neu = { x: p.x + (soll.x - p.x) * k, y: p.y + (soll.y - p.y) * k };
  if (!wandert && Math.abs(soll.x - neu.x) < SCHWELLE && Math.abs(soll.y - neu.y) < SCHWELLE) {
    return { p: { ...soll }, gelaufen: zeit, fertig: true };
  }
  return { p: neu, gelaufen: zeit, fertig: false };
}

/** Radius der Lupe beim Scrollen: von der Startgröße bis über das ganze Bild, voll bei 85 % des Wegs. */
export function lupenRadius(anteil, start, ganz) {
  const t = Math.min(1, Math.max(0, anteil / 0.85));
  return start + (ganz - start) * t * t;
}
