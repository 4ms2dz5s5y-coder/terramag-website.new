// Bewegung der Linien-Isometrien im Browser. Läuft nur, solange die Grafik sichtbar ist, und nie bei
// prefers-reduced-motion: reduce. Die selbstständige Bewegung endet nach BEWEGUNG_SEKUNDEN; danach gleitet die
// Grafik in den ruhenden Zustand aus dem Build zurück und steht still (WCAG 2.2.2, unter 5 Sekunden). Danach
// bewegt sich die Grafik nur noch, solange der Zeiger sie führt. Ändert nur das Attribut points der Linien (keine Inline-Stile, CSP).
/* global window, document, requestAnimationFrame, IntersectionObserver */
import { MODELLE, THETA_MAX, punkteAttribut } from './isometrie.mjs';

const bewegungAus = window.matchMedia('(prefers-reduced-motion: reduce)');
const BEWEGUNG_SEKUNDEN = 2.5;
// Das Zurückgleiten beschleunigt über diese Zeit, damit der Übergang nicht ruckt.
const ANLAUF_SEKUNDEN = 0.5;
const RUHE_SCHWELLE = 1e-3;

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
  let gelaufen = 0;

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
    // Wanduhrzeit seit dem letzten Bild: zählt für die Grenze von BEWEGUNG_SEKUNDEN und das Zurückgleiten,
    // damit der Stillstand auch bei niedriger Bildrate rechtzeitig kommt. Für das Pendeln wird sie gekappt.
    const roh = zuletzt ? (jetzt - zuletzt) / 1000 : 0;
    const dt = Math.min(0.05, roh);
    zuletzt = jetzt;
    gelaufen += roh;
    const frei = gelaufen < BEWEGUNG_SEKUNDEN;
    // Nach dem Ende gleitet auch die Zeit zurück auf den ruhenden Zustand, damit kein Zwischenbild stehen bleibt.
    const anlauf = frei ? 0 : Math.min(1, (gelaufen - BEWEGUNG_SEKUNDEN) / ANLAUF_SEKUNDEN);
    const rueck = Math.min(1, roh * 6 * anlauf);
    t = frei ? t + dt : t + (ruhe - t) * rueck;
    // Ohne Zeiger pendelt die Ansicht anfangs langsam und kehrt danach zur Mitte zurück; mit Zeiger folgt sie
    // der waagerechten Position.
    const soll = ziel ?? (frei ? Math.sin((t - ruhe) * 0.22) * THETA_MAX * 0.6 : 0);
    theta += (soll - theta) * (frei || ziel !== null ? Math.min(1, dt * 6) : rueck);
    if (!frei && Math.abs(theta - soll) < RUHE_SCHWELLE && Math.abs(t - ruhe) < RUHE_SCHWELLE) {
      // Am Ziel: anhalten. Eine neue Zeigerbewegung startet die Schleife wieder (weiter()).
      t = ruhe;
      theta = soll;
      zeichne();
      zuletzt = 0;
      return;
    }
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
    weiter();
  });
  element.addEventListener('pointerleave', () => {
    ziel = null;
    weiter();
  });
  new IntersectionObserver((eintraege) => {
    sichtbar = eintraege.some((eintrag) => eintrag.isIntersecting);
    weiter();
  }).observe(element);
  bewegungAus.addEventListener('change', umschalten);
  document.addEventListener('visibilitychange', weiter);
}

document.querySelectorAll('[data-isometrie]').forEach(starte);
