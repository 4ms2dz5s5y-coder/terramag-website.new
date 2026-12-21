// Bewegung der Lupe im Titelbild (src/components/Feldlupe.astro). Die Lupe wandert nach dem Laden
// WANDERN_SEKUNDEN lang über die Magnete und gleitet dann an ihre Ruhestelle zurück; nach spätestens 5 Sekunden
// steht sie still (WCAG 2.2.2). Danach bewegt sie sich nur, wenn der Zeiger sie führt (Maus über dem Bild oder
// Tippen darauf). Bei prefers-reduced-motion: reduce wandert sie nie und springt ohne Gleiten zum Zeiger.
// Ändert nur die Attribute cx und cy der Kreise im SVG (keine Inline-Stile, CSP style-src 'self').
/* global window, document, requestAnimationFrame */

const bewegungAus = window.matchMedia('(prefers-reduced-motion: reduce)');
const breit = window.matchMedia('(min-width: 48rem)');

const WANDERN_SEKUNDEN = 2.5;
// Geschwindigkeiten der Annäherung je Sekunde (exponentiell, unabhängig von der Bildrate).
const RATE_WANDERN = 2.5;
const RATE_RUECKKEHR = 6;
const RATE_ZEIGER = 10;
const RUHE_SCHWELLE = 1e-3;
// Gleiche Werte wie RUHE in src/components/Feldlupe.astro, sonst springt die Lupe beim Start.
const RUHE = { x: 0.5, y: 0.48 };

/** Bahn der Wanderung zum Zeitpunkt t (Sekunden seit dem Start), als Anteil von Breite und Höhe. */
export function bahn(t, istBreit) {
  if (istBreit) {
    return { x: 0.57 + 0.25 * Math.sin(t * 0.34 + 2.9), y: 0.5 + 0.24 * Math.sin(t * 0.53 + 3.2) };
  }
  return { x: 0.5 + 0.27 * Math.sin(t * 0.42), y: 0.48 + 0.24 * Math.sin(t * 0.67 + 1) };
}

function starte(feld) {
  const kreise = feld.querySelectorAll('.feldlupe-kreis');
  let p = { ...RUHE };
  let ziel = null;
  let gelaufen = 0;
  let zuletzt = 0;
  let frame = 0;

  const setze = () => {
    const x = `${(p.x * 100).toFixed(2)}%`;
    const y = `${(p.y * 100).toFixed(2)}%`;
    kreise.forEach((kreis) => {
      kreis.setAttribute('cx', x);
      kreis.setAttribute('cy', y);
    });
  };

  const weiter = () => {
    if (!frame) frame = requestAnimationFrame(schritt);
  };

  const schritt = (jetzt) => {
    frame = 0;
    if (document.hidden) {
      zuletzt = 0;
      return;
    }
    // Wanduhrzeit für die Fünf-Sekunden-Grenze; die Annäherung nutzt eine gedeckelte Zeit, damit nach einer
    // langen Bildpause (Tab im Hintergrund) nichts springt.
    const roh = zuletzt ? (jetzt - zuletzt) / 1000 : 0;
    const dt = Math.min(0.05, roh);
    zuletzt = jetzt;
    gelaufen += roh;

    const wandert = ziel === null && !bewegungAus.matches && gelaufen < WANDERN_SEKUNDEN;
    let soll;
    let rate;
    if (ziel) {
      soll = ziel;
      rate = RATE_ZEIGER;
    } else if (wandert) {
      soll = bahn(gelaufen, breit.matches);
      rate = RATE_WANDERN;
    } else {
      soll = gelaufen >= WANDERN_SEKUNDEN || bewegungAus.matches ? RUHE : p;
      rate = RATE_RUECKKEHR;
    }
    const k = 1 - Math.exp(-rate * dt);
    p = { x: p.x + (soll.x - p.x) * k, y: p.y + (soll.y - p.y) * k };

    if (
      !wandert &&
      Math.abs(soll.x - p.x) < RUHE_SCHWELLE &&
      Math.abs(soll.y - p.y) < RUHE_SCHWELLE
    ) {
      p = { ...soll };
      setze();
      zuletzt = 0;
      return;
    }
    setze();
    weiter();
  };

  const zeiger = (event) => {
    const r = feld.getBoundingClientRect();
    const x = (event.clientX - r.left) / r.width;
    const y = (event.clientY - r.top) / r.height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return;
    ziel = { x, y };
    // Die selbstständige Wanderung endet, sobald der Zeiger führt.
    gelaufen = Math.max(gelaufen, WANDERN_SEKUNDEN);
    if (bewegungAus.matches) {
      p = { ...ziel };
      setze();
      return;
    }
    weiter();
  };

  feld.addEventListener('pointermove', zeiger);
  feld.addEventListener('pointerdown', zeiger);
  document.addEventListener('visibilitychange', () => {
    zuletzt = 0;
    if (!document.hidden) weiter();
  });
  bewegungAus.addEventListener('change', () => {
    ziel = null;
    p = { ...RUHE };
    setze();
  });
  breit.addEventListener('change', () => {
    ziel = null;
    p = { ...RUHE };
    setze();
  });

  if (!bewegungAus.matches) weiter();
}

document.querySelectorAll('[data-feldlupe]').forEach(starte);
