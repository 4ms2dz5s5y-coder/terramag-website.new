// Bewegung der Linien-Isometrien im Browser. Läuft nur, solange die Grafik sichtbar ist, und nie bei
// prefers-reduced-motion: reduce. Ändert nur das Attribut points der Linien (keine Inline-Stile, CSP).
/* global window, document, requestAnimationFrame, IntersectionObserver */
import { MODELLE, THETA_MAX, punkteAttribut } from './isometrie.mjs';

const bewegungAus = window.matchMedia('(prefers-reduced-motion: reduce)');

function starte(element) {
  const bauplan = MODELLE[element.dataset.isometrie];
  const linien = element.querySelectorAll('polyline');
  if (!bauplan) return;
  const pfade = bauplan();
  if (linien.length !== pfade.length) return;

  const ruhe = Number(element.dataset.ruhe) || 0;
  let t = ruhe;
  let theta = 0;
  let ziel = null;
  let sichtbar = false;
  let frame = 0;
  let zuletzt = 0;

  const laeuft = () => sichtbar && !bewegungAus.matches && !document.hidden;

  const zeichne = () => {
    pfade.forEach((pfad, i) => linien[i].setAttribute('points', punkteAttribut(pfad, theta, t)));
  };

  const schritt = (jetzt) => {
    frame = 0;
    if (!laeuft()) {
      zuletzt = 0;
      // Auch ohne change-Ereignis: bei reduzierter Bewegung den ruhenden Zustand aus dem Build zeigen.
      if (bewegungAus.matches) ruhezustand();
      return;
    }
    const dt = zuletzt ? Math.min(0.05, (jetzt - zuletzt) / 1000) : 0;
    zuletzt = jetzt;
    t += dt;
    // Ohne Zeiger pendelt die Ansicht langsam; mit Zeiger folgt sie der waagerechten Position.
    const soll = ziel ?? Math.sin((t - ruhe) * 0.22) * THETA_MAX * 0.6;
    theta += (soll - theta) * Math.min(1, dt * 3);
    zeichne();
    frame = requestAnimationFrame(schritt);
  };

  const weiter = () => {
    if (laeuft() && !frame) frame = requestAnimationFrame(schritt);
  };

  // Ruhender Zustand, wie ihn der Build als SVG ausliefert.
  const ruhezustand = () => {
    if (t === ruhe && theta === 0) return;
    t = ruhe;
    theta = 0;
    ziel = null;
    zeichne();
  };

  // Wird reduzierte Bewegung eingeschaltet, kehrt die Grafik in den ruhenden Zustand zurück.
  const umschalten = () => {
    if (bewegungAus.matches) ruhezustand();
    weiter();
  };

  element.addEventListener('pointermove', (ereignis) => {
    const rahmen = element.getBoundingClientRect();
    const x = (ereignis.clientX - rahmen.left) / rahmen.width;
    ziel = (Math.min(1, Math.max(0, x)) - 0.5) * 2 * THETA_MAX;
  });
  element.addEventListener('pointerleave', () => {
    ziel = null;
  });
  new IntersectionObserver((eintraege) => {
    sichtbar = eintraege.some((eintrag) => eintrag.isIntersecting);
    weiter();
  }).observe(element);
  bewegungAus.addEventListener('change', umschalten);
  document.addEventListener('visibilitychange', weiter);
}

document.querySelectorAll('[data-isometrie]').forEach(starte);
