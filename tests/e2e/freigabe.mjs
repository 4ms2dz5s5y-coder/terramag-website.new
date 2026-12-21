// Seitenstatus im Test-Build aus der Freigabe in content/legal.json ableiten, damit die Tests nach der Freigabe
// der Rechtstexte durch den Product Owner nicht ohne Codeänderung brechen (L2-11). Im Test-Build fehlen die
// Personendaten: Impressum, Datenschutz und Team bleiben Platzhalter; Kontakt ist fertig, sobald die
// Datenschutzerklärung freigegeben ist (scripts/personendaten.mjs, rechtsseite).
import { rechtstextFreigegeben } from '../../scripts/personendaten.mjs';

export const KONTAKT_FERTIG = rechtstextFreigegeben('datenschutz');

/** Fertige Seiten im Test-Build: indexierbar, ohne noindex, in der Sitemap. */
export const FERTIGE_SEITEN = [
  '/',
  '/technologie/',
  '/markt/',
  ...(KONTAKT_FERTIG ? ['/kontakt/'] : []),
];
