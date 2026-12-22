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

/** Nummer des Einzelbilds zu einem Fortschritt. */
export function bildNummer(fortschritt, anzahl) {
  return Math.round(begrenze(fortschritt) * (anzahl - 1));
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

/** Nächstes schon geladenes Bild zu einer Nummer; -1, wenn noch keines da ist. */
export function naechstesBild(nummer, geladen) {
  for (let abstand = 0; abstand < geladen.length; abstand += 1) {
    if (geladen[nummer - abstand]) return nummer - abstand;
    if (geladen[nummer + abstand]) return nummer + abstand;
  }
  return -1;
}
