// Bewegung der Feldlupe im Browser. Die Lupe wandert langsam über das Bild und folgt dem Zeiger oder Finger.
// WCAG 2.2.2: Ein Knopf hält die Bewegung an und startet sie wieder. Bei prefers-reduced-motion: reduce wandert
// nichts von selbst; die Lupe folgt dann nur dem Zeiger. Die Position steht in einem konstruierten Stylesheet
// (adoptedStyleSheets), nicht in style-Attributen: Die CSP bleibt ohne 'unsafe-inline'.
/* global window, document, requestAnimationFrame, cancelAnimationFrame, IntersectionObserver, CSSStyleSheet */
import { RUHE, anteil, naehere, prozent, wanderung } from './feldlupe.mjs';

const wenigBewegung = window.matchMedia('(prefers-reduced-motion: reduce)');
// So lange bleibt die Lupe nach der letzten Zeigerbewegung beim Zeiger.
const ZEIGER_MS = 3500;
const RATE_ZEIGER = 10;
const RATE_WANDERUNG = 1.4;

function starte(element) {
  const buehne = element.closest('.buehne');
  const flaeche = element.querySelector('.lupe-flaeche');
  const knopf = buehne.querySelector('[data-lupe-knopf]');
  const blatt = new CSSStyleSheet();
  blatt.replaceSync('[data-lupe] {}');
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, blatt];
  const stil = blatt.cssRules[0].style;

  let ist = { ...RUHE };
  let zeiger = null;
  let zeigerZeit = -Infinity;
  let an = true;
  let sichtbar = false;
  let zeit = 0;
  let zuletzt = 0;
  let frame = 0;

  const laeuft = () => an && sichtbar && !wenigBewegung.matches && !document.hidden;

  const setze = () => {
    stil.setProperty('--lupe-x', prozent(ist.x));
    stil.setProperty('--lupe-y', prozent(ist.y));
  };

  const beschrifte = () => {
    knopf.hidden = wenigBewegung.matches;
    knopf.textContent = an ? 'Bewegung anhalten' : 'Bewegung starten';
  };

  const ruhe = () => {
    ist = { ...RUHE };
    setze();
    beschrifte();
  };

  const schritt = (jetzt) => {
    frame = 0;
    if (!laeuft()) {
      // Auch ohne change-Ereignis: bei reduzierter Bewegung zurück in die Ruheposition.
      if (wenigBewegung.matches) ruhe();
      return;
    }
    const dt = zuletzt ? Math.min(0.05, (jetzt - zuletzt) / 1000) : 0;
    zuletzt = jetzt;
    const folgt = zeiger !== null && jetzt - zeigerZeit < ZEIGER_MS;
    if (!folgt) zeit += dt;
    ist = naehere(ist, folgt ? zeiger : wanderung(zeit), folgt ? RATE_ZEIGER : RATE_WANDERUNG, dt);
    setze();
    frame = requestAnimationFrame(schritt);
  };

  const weiter = () => {
    cancelAnimationFrame(frame);
    zuletzt = 0;
    frame = laeuft() ? requestAnimationFrame(schritt) : 0;
  };

  const folge = (ereignis) => {
    // Auf dem Knopf soll die Lupe nicht zum Zeiger springen.
    if (ereignis.target === knopf) return;
    zeiger = anteil(ereignis.clientX, ereignis.clientY, flaeche.getBoundingClientRect());
    zeigerZeit = ereignis.timeStamp;
    // Steht die Bewegung, springt die Lupe direkt zum Zeiger (nur als Antwort auf eine Eingabe).
    if (!laeuft()) {
      ist = zeiger;
      setze();
    }
  };

  buehne.addEventListener('pointermove', folge);
  buehne.addEventListener('pointerdown', folge);
  buehne.addEventListener('pointerleave', () => {
    zeiger = null;
  });
  knopf.addEventListener('click', () => {
    an = !an;
    beschrifte();
    weiter();
  });
  new IntersectionObserver((eintraege) => {
    sichtbar = eintraege.at(-1).isIntersecting;
    weiter();
  }).observe(element);
  document.addEventListener('visibilitychange', weiter);
  wenigBewegung.addEventListener('change', () => {
    if (wenigBewegung.matches) ruhe();
    else beschrifte();
    weiter();
  });
  beschrifte();
}

document.querySelectorAll('[data-lupe]').forEach(starte);
