// Scroll-Filme und Aussagen im Browser. Der Film läuft nur mit dem Scrollen: Er bewegt sich nie von selbst
// (WCAG 2.2.2 ist damit erfüllt). Bei prefers-reduced-motion: reduce, im Datensparmodus und ohne JavaScript bleibt
// das Standbild stehen; die Texte sind immer da. Zeichnet auf ein <canvas>, setzt keine Inline-Stile (CSP).
/* global window, document, navigator, Image, IntersectionObserver, requestAnimationFrame */
import {
  aussageFortschritt,
  bildAdresse,
  bildNummer,
  filmFortschritt,
  ladeReihenfolge,
  naechstesBild,
} from './film.mjs';

const wenigBewegung = window.matchMedia('(prefers-reduced-motion: reduce)');
const breit = window.matchMedia('(min-width: 60rem)');
const sparsam = navigator.connection?.saveData === true;
const GLEICHZEITIG = 6;

function starteFilm(film) {
  const { film: szene } = film.dataset;
  const anzahl = Number(film.dataset.bilder);
  const flaeche = film.querySelector('canvas');
  const stift = flaeche.getContext('2d');
  const geladen = new Array(anzahl);
  let gestartet = false;
  let sichtbar = false;
  let ist = 0;
  let gezeigt = -1;
  let frame = 0;

  const ziel = () => {
    const rahmen = film.getBoundingClientRect();
    return filmFortschritt(rahmen.top, rahmen.height, window.innerHeight);
  };

  const zeichne = () => {
    const nummer = naechstesBild(bildNummer(ist, anzahl), geladen);
    if (nummer < 0 || nummer === gezeigt) return;
    stift.drawImage(geladen[nummer], 0, 0, flaeche.width, flaeche.height);
    gezeigt = nummer;
    film.dataset.bild = String(nummer);
    film.classList.add('laeuft');
  };

  // Der Film zieht der Scrollposition weich nach und hält an, sobald er sie erreicht hat.
  const schritt = () => {
    frame = 0;
    if (wenigBewegung.matches || !sichtbar) return;
    const soll = ziel();
    ist += (soll - ist) * 0.22;
    if (Math.abs(soll - ist) < 0.0015) ist = soll;
    zeichne();
    if (ist !== soll) frame = requestAnimationFrame(schritt);
  };
  const weiter = () => {
    if (!frame) frame = requestAnimationFrame(schritt);
  };

  const lade = () => {
    if (gestartet || sparsam || wenigBewegung.matches) return;
    gestartet = true;
    const groesse = breit.matches ? 'gross' : 'klein';
    const offen = ladeReihenfolge(anzahl);
    const naechstes = () => {
      const nummer = offen.shift();
      if (nummer === undefined) return;
      const bild = new Image();
      bild.onload = () => {
        geladen[nummer] = bild;
        weiter();
        naechstes();
      };
      bild.onerror = naechstes;
      bild.src = bildAdresse(szene, groesse, nummer);
    };
    for (let i = 0; i < GLEICHZEITIG; i += 1) naechstes();
  };

  new IntersectionObserver(
    (eintraege) => {
      if (eintraege.at(-1).isIntersecting) lade();
    },
    { rootMargin: '150% 0px' },
  ).observe(film);
  new IntersectionObserver((eintraege) => {
    sichtbar = eintraege.at(-1).isIntersecting;
    if (sichtbar) weiter();
  }).observe(film);
  window.addEventListener('scroll', weiter, { passive: true });
  window.addEventListener('resize', weiter);
  wenigBewegung.addEventListener('change', () => {
    if (wenigBewegung.matches) {
      film.classList.remove('laeuft');
      gezeigt = -1;
    } else {
      lade();
      weiter();
    }
  });
}

function starteAussage(aussage) {
  const worte = aussage.textContent.trim().split(/\s+/);
  aussage.replaceChildren(
    ...worte.flatMap((wort, i) => {
      const span = document.createElement('span');
      span.className = 'wort';
      span.textContent = wort;
      return i ? [' ', span] : [span];
    }),
  );
  const spans = [...aussage.children];
  const setze = () => {
    const rahmen = aussage.getBoundingClientRect();
    const anteil = wenigBewegung.matches
      ? 1
      : aussageFortschritt(rahmen.top, rahmen.height, window.innerHeight);
    const an = Math.round(anteil * spans.length);
    spans.forEach((span, i) => span.classList.toggle('an', i < an));
  };
  window.addEventListener('scroll', setze, { passive: true });
  window.addEventListener('resize', setze);
  wenigBewegung.addEventListener('change', setze);
  setze();
}

document.querySelectorAll('[data-film]').forEach(starteFilm);
document.querySelectorAll('[data-aussage]').forEach(starteAussage);
