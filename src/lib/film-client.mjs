// Scroll-Filme und Aussagen im Browser. Der Film läuft nur mit dem Scrollen: Er bewegt sich nie von selbst
// (WCAG 2.2.2 ist damit erfüllt). Bei prefers-reduced-motion: reduce, im Datensparmodus und ohne JavaScript bleibt
// das Standbild stehen; die Texte sind immer da. Zeichnet auf ein <canvas>, setzt keine Inline-Stile (CSP).
/* global window, document, performance, Image, IntersectionObserver, requestAnimationFrame */
import {
  aussageFortschritt,
  bildAdresse,
  filmFortschritt,
  filmStelle,
  ladeReihenfolge,
  mischung,
  nachziehen,
} from './film.mjs';

const wenigBewegung = window.matchMedia('(prefers-reduced-motion: reduce)');
const breit = window.matchMedia('(min-width: 60rem)');
const sparsam = navigator.connection?.saveData === true;
const GLEICHZEITIG = 6;
// Trägheit des Nachziehens und Pause nach dem letzten Scrollen, ab der der Film auf ein ganzes, scharfes Bild gleitet.
const TRAEGHEIT_MS = 130;
const RUHE_MS = 140;
const VORAUS = 5;

function starteFilm(film) {
  const { film: szene } = film.dataset;
  const anzahl = Number(film.dataset.bilder);
  const takt = Number(film.dataset.takt);
  const flaeche = film.querySelector('canvas');
  const stift = flaeche.getContext('2d');
  const geladen = new Array(anzahl);
  let gestartet = false;
  let runde = 0;
  let sichtbar = false;
  // Gezeigte Stelle als gebrochene Bildnummer.
  let ist = 0;
  let gezeigt = '';
  let frame = 0;
  let zuletzt = 0;
  let gescrollt = 0;

  const ziel = () => {
    const rahmen = film.getBoundingClientRect();
    const anteil = filmFortschritt(rahmen.top, rahmen.height, window.innerHeight);
    return filmStelle(anteil, anzahl, takt);
  };

  // Zwischen zwei Bildern wird überblendet; so läuft der Film auch bei langsamem Scrollen ohne Stufen.
  const zeichne = () => {
    const mix = mischung(ist, geladen);
    if (!mix) return;
    const kennung = `${mix.unten}|${mix.oben}|${mix.anteil.toFixed(3)}`;
    if (kennung === gezeigt) return;
    stift.globalAlpha = 1;
    stift.drawImage(geladen[mix.unten], 0, 0, flaeche.width, flaeche.height);
    if (mix.anteil > 0) {
      stift.globalAlpha = mix.anteil;
      stift.drawImage(geladen[mix.oben], 0, 0, flaeche.width, flaeche.height);
    }
    gezeigt = kennung;
    film.dataset.bild = String(mix.anteil < 0.5 ? mix.unten : mix.oben);
    film.dataset.anteil = mix.anteil.toFixed(3);
    film.classList.add('laeuft');
    // Nachbarn schon entpacken, damit das nächste Bild ohne Stocken kommt.
    for (let i = 1; i <= VORAUS; i += 1) {
      geladen[mix.unten - i]?.decode().catch(() => {});
      geladen[mix.oben + i]?.decode().catch(() => {});
    }
  };

  // Der Film zieht der Scrollposition weich nach. Ruht das Scrollen, gleitet er auf das nächste ganze Bild und steht.
  const schritt = (jetzt) => {
    frame = 0;
    if (wenigBewegung.matches || !sichtbar) {
      zuletzt = 0;
      return;
    }
    const dauer = zuletzt ? Math.min(100, jetzt - zuletzt) : 16;
    zuletzt = jetzt;
    const ruht = performance.now() - gescrollt > RUHE_MS;
    const roh = ziel();
    const soll = ruht ? Math.round(roh) : roh;
    ist = nachziehen(ist, soll, dauer, TRAEGHEIT_MS);
    if (Math.abs(soll - ist) < 0.01) ist = soll;
    zeichne();
    if (ist !== soll || !ruht) frame = requestAnimationFrame(schritt);
    else zuletzt = 0;
  };
  const weiter = () => {
    if (!frame) frame = requestAnimationFrame(schritt);
  };
  const beimScrollen = () => {
    gescrollt = performance.now();
    if (sichtbar) weiter();
  };

  const lade = () => {
    if (gestartet || sparsam || wenigBewegung.matches) return;
    gestartet = true;
    runde += 1;
    const meine = runde;
    const groesse = breit.matches ? 'gross' : 'klein';
    const offen = ladeReihenfolge(anzahl);
    const naechstes = () => {
      const nummer = meine === runde ? offen.shift() : undefined;
      if (nummer === undefined) return;
      const bild = new Image();
      bild.onload = () => {
        if (meine !== runde) return;
        geladen[nummer] = bild;
        weiter();
        naechstes();
      };
      bild.onerror = naechstes;
      bild.src = bildAdresse(szene, groesse, nummer);
    };
    for (let i = 0; i < GLEICHZEITIG; i += 1) naechstes();
  };

  // Weit entfernte Filme geben ihre Bilder frei: Alle drei Filme zugleich wären für manche Handys zu viel Speicher.
  // Beim Zurückscrollen kommen die Bilder aus dem Zwischenspeicher des Browsers.
  const entlade = () => {
    if (!gestartet) return;
    runde += 1;
    gestartet = false;
    geladen.fill(undefined);
  };

  new IntersectionObserver(
    (eintraege) => {
      if (eintraege.at(-1).isIntersecting) lade();
    },
    { rootMargin: '150% 0px' },
  ).observe(film);
  new IntersectionObserver(
    (eintraege) => {
      if (!eintraege.at(-1).isIntersecting) entlade();
    },
    { rootMargin: '400% 0px' },
  ).observe(film);
  new IntersectionObserver((eintraege) => {
    sichtbar = eintraege.at(-1).isIntersecting;
    if (sichtbar) weiter();
  }).observe(film);
  window.addEventListener('scroll', beimScrollen, { passive: true });
  window.addEventListener('resize', weiter);
  wenigBewegung.addEventListener('change', () => {
    if (wenigBewegung.matches) {
      film.classList.remove('laeuft');
      gezeigt = '';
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
