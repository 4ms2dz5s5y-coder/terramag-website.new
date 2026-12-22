// Scroll-Filme (src/components/Film.astro) und Wort-für-Wort-Aussagen: reine Rechenfunktionen ohne Browser.

const begrenze = (wert) => Math.min(1, Math.max(0, wert));

/** Fortschritt eines Films: 0, wenn sein Anfang oben am Fenster steht, 1, wenn sein Ende unten ankommt. */
export function filmFortschritt(oben, hoehe, fenster) {
  const weg = hoehe - fenster;
  return weg > 0 ? begrenze(-oben / weg) : 0;
}

/** Fortschritt einer Aussage: beginnt bei 85 % der Fensterhöhe und endet, wenn ihr Ende bei 45 % steht. */
export function aussageFortschritt(oben, hoehe, fenster) {
  const start = fenster * 0.85;
  const ende = fenster * 0.45 - hoehe;
  return begrenze((start - oben) / (start - ende));
}

/**
 * Stelle im Film (gebrochene Bildnummer) zu einem Fortschritt. Ein Takt über 1 lässt den Anfang langsamer laufen,
 * damit das Bild zum Kapitel passt; Anfang und Ende bleiben gleich.
 */
export function filmStelle(fortschritt, anzahl, takt = 1) {
  return begrenze(fortschritt) ** takt * (anzahl - 1);
}

/** Adresse eines Einzelbilds; groesse ist „gross“ (1280 px) oder „klein“ (854 px). */
export function bildAdresse(szene, groesse, nummer) {
  return `/film/${szene}/${groesse}/${String(nummer).padStart(3, '0')}.webp`;
}

/** Ladereihenfolge: erst jedes achte Bild, dann die Lücken. So ist der ganze Film früh grob abspielbar. */
export function ladeReihenfolge(anzahl) {
  const folge = [];
  for (const schritt of [8, 4, 2, 1]) {
    for (let i = 0; i < anzahl; i += schritt) if (!folge.includes(i)) folge.push(i);
  }
  return folge;
}

/**
 * Mischung für eine Stelle zwischen zwei Bildern: unteres und oberes geladenes Bild und der Anteil des oberen (0 bis 1).
 * Liegen die geladenen Bilder weiter als zwei Schritte auseinander, gilt nur das nähere: Eine Überblendung sähe dann
 * doppelt aus. null, solange kein Bild da ist.
 */
export function mischung(stelle, geladen) {
  let unten = Math.floor(stelle);
  let oben = Math.ceil(stelle);
  while (unten >= 0 && !geladen[unten]) unten -= 1;
  while (oben < geladen.length && !geladen[oben]) oben += 1;
  const hatUnten = unten >= 0;
  const hatOben = oben < geladen.length;
  if (!hatUnten && !hatOben) return null;
  if (!hatOben || unten === oben) return { unten, oben: unten, anteil: 0 };
  if (!hatUnten) return { unten: oben, oben, anteil: 0 };
  const anteil = (stelle - unten) / (oben - unten);
  if (oben - unten <= 2) return { unten, oben, anteil };
  const naeher = anteil < 0.5 ? unten : oben;
  return { unten: naeher, oben: naeher, anteil: 0 };
}

/** Weiches Nachziehen, unabhängig von der Bildrate: nach `traegheit` ms sind rund 63 % des Wegs geschafft. */
export function nachziehen(ist, soll, millisekunden, traegheit) {
  return ist + (soll - ist) * (1 - Math.exp(-millisekunden / traegheit));
}
