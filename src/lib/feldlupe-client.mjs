// Bewegung der Lupe im Titelbild (src/components/Feldlupe.astro) im Browser. Die Rechnung steht in
// src/lib/feldlupe.mjs: kurze Wanderung, Stillstand ohne Zeiger nach spätestens 4,5 Sekunden (WCAG 2.2.2), danach
// folgt die Lupe dem Zeiger (Maus über dem Bild oder Tippen darauf). Bei prefers-reduced-motion: reduce wandert
// sie nie und springt ohne Gleiten zum Zeiger. Im Hintergrund-Tab zählt keine Zeit.
// Ändert nur die Attribute cx, cy und r der Kreise im SVG (keine Inline-Stile, CSP style-src 'self').
/* global window, document, requestAnimationFrame, cancelAnimationFrame, getComputedStyle */
import { filmFortschritt } from './film.mjs';
import { RUHE, STILLSTAND_SEKUNDEN, WANDERN_SEKUNDEN, lupenRadius, schritt } from './feldlupe.mjs';

const bewegungAus = window.matchMedia('(prefers-reduced-motion: reduce)');
const breit = window.matchMedia('(min-width: 48rem)');

function starte(feld) {
  const kreise = feld.querySelectorAll('.feldlupe-kreis');
  let zustand = { p: { ...RUHE }, ziel: null, gelaufen: 0 };
  let zuletzt = 0;
  let frame = 0;
  let wecker = 0;
  const ring = feld.querySelector('.feldlupe-ring');
  const auftakt = feld.closest('.auftakt');
  const text = auftakt?.querySelector('.buehne-text');
  let start = 0;

  const setze = () => {
    const x = `${(zustand.p.x * 100).toFixed(2)}%`;
    const y = `${(zustand.p.y * 100).toFixed(2)}%`;
    kreise.forEach((kreis) => {
      kreis.setAttribute('cx', x);
      kreis.setAttribute('cy', y);
    });
  };

  const weiter = () => {
    if (!frame) frame = requestAnimationFrame(bild);
  };

  // Sicherung bei großen Bildpausen: Ohne Zeiger steht die Lupe zur Grenze still, auch wenn kein Bild kommt.
  const halt = () => {
    wecker = 0;
    if (zustand.ziel || document.hidden) return;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    zuletzt = 0;
    zustand = {
      ...zustand,
      p: { ...RUHE },
      gelaufen: Math.max(zustand.gelaufen, STILLSTAND_SEKUNDEN),
    };
    setze();
  };
  const stelleWecker = () => {
    clearTimeout(wecker);
    wecker = 0;
    const rest = STILLSTAND_SEKUNDEN - zustand.gelaufen;
    if (!zustand.ziel && rest > 0) wecker = setTimeout(halt, rest * 1000);
  };

  const bild = (jetzt) => {
    frame = 0;
    if (document.hidden) {
      zuletzt = 0;
      return;
    }
    const roh = zuletzt ? (jetzt - zuletzt) / 1000 : 0;
    zuletzt = jetzt;
    const neu = schritt(zustand, roh, { breit: breit.matches, ruhig: bewegungAus.matches });
    zustand = { ...zustand, p: neu.p, gelaufen: neu.gelaufen };
    setze();
    if (neu.fertig) {
      zuletzt = 0;
      clearTimeout(wecker);
      wecker = 0;
      return;
    }
    stelleWecker();
    weiter();
  };

  const zeiger = (event) => {
    const r = feld.getBoundingClientRect();
    const x = (event.clientX - r.left) / r.width;
    const y = (event.clientY - r.top) / r.height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return;
    // Die selbstständige Wanderung endet, sobald der Zeiger führt.
    zustand = {
      ...zustand,
      ziel: { x, y },
      gelaufen: Math.max(zustand.gelaufen, WANDERN_SEKUNDEN),
    };
    if (bewegungAus.matches) {
      zustand = { ...zustand, p: { x, y } };
      setze();
      return;
    }
    weiter();
  };

  // Wechsel von reduzierter Bewegung oder Layout: Lupe an die Ruhestelle, ohne neue Wanderung.
  const zurueck = () => {
    zustand = {
      p: { ...RUHE },
      ziel: null,
      gelaufen: Math.max(zustand.gelaufen, WANDERN_SEKUNDEN),
    };
    setze();
  };

  // Beim Scrollen wächst die Lupe von ihrer Größe aus dem CSS bis über das ganze Bild; der Text weicht.
  const wachse = () => {
    if (!auftakt) return;
    const rahmen = auftakt.getBoundingClientRect();
    const anteil = bewegungAus.matches
      ? 0
      : filmFortschritt(rahmen.top, rahmen.height, window.innerHeight);
    if (anteil > 0 && !feld.classList.contains('waechst')) {
      start = parseFloat(getComputedStyle(ring).r);
    }
    feld.classList.toggle('waechst', anteil > 0);
    text?.classList.toggle('weg', anteil > 0.12);
    if (anteil > 0) {
      const ganz = Math.hypot(feld.clientWidth, feld.clientHeight);
      const r = lupenRadius(anteil, start, ganz);
      kreise.forEach((kreis) => kreis.setAttribute('r', r.toFixed(1)));
    }
  };
  auftakt?.classList.add('fest');
  window.addEventListener('scroll', wachse, { passive: true });
  window.addEventListener('resize', wachse);
  bewegungAus.addEventListener('change', wachse);
  wachse();

  feld.closest('.buehne-feldlupe').addEventListener('pointermove', zeiger);
  feld.addEventListener('pointerdown', zeiger);
  document.addEventListener('visibilitychange', () => {
    zuletzt = 0;
    // Im Hintergrund zählt keine Zeit; der Wecker wird beim nächsten Bild neu gestellt.
    clearTimeout(wecker);
    wecker = 0;
    if (!document.hidden) weiter();
  });
  bewegungAus.addEventListener('change', zurueck);
  breit.addEventListener('change', zurueck);

  if (!bewegungAus.matches) weiter();
}

document.querySelectorAll('[data-feldlupe]').forEach(starte);
