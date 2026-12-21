// Personendaten für Impressum, Datenschutz und Team. Sie stehen nie im Repository, sondern nur in den
// Umgebungsvariablen TM_IMPRESSUM_JSON und TM_TEAM_JSON (Cloudflare, Produktion; CONTRIBUTING, OD-15b, OD-11c).
// Nur ein Produktionsbuild (isProduction) liest sie; Vorschau- und Testbuilds zeigen nie Personendaten.
// Fehlt eine Variable, liefern die Funktionen null: Die Seite bleibt Platzhalter, und der Platzhalter-Wächter
// stoppt einen Produktionsbuild. Ist eine Variable gesetzt, aber ungültig, wirft die Funktion (fail closed):
// Lieber ein abgebrochener Build als eine Seite mit falschen oder halben Angaben.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseStrict } from './strict-json.mjs';
import { isProduction } from './placeholder-guard.mjs';

/** Freigabe der Rechtstexte durch den Product Owner (P-LEGAL-IMPRESSUM, P-LEGAL-PRIVACY). Sensibler Pfad. */
export const RECHTSTEXT_PFAD = fileURLToPath(new URL('../content/legal.json', import.meta.url));
const RECHTSTEXTE = ['impressum', 'datenschutz'];
const FREIGABE_FELDER = [
  'reviewed_by',
  'approved_at',
  'umfang',
  'externe_pruefung',
  'risikoerklaerung',
];
/** Nachweis-Verweis ins Planungs-Repository, z. B. EV-040. */
const NACHWEIS_RE = /^EV-\d{3}$/;
/**
 * Geltungsbereich einer Freigabe (OD-42). "geschuetzt" (Vorgabe, auch wenn das Feld fehlt): Ein Produktionsbuild
 * ist nur erlaubt, wenn er ausdrücklich als Build hinter Cloudflare Access gekennzeichnet ist
 * (TM_NUR_HINTER_ACCESS=1). "oeffentlich": erst nach externer Rechtsprüfung und mitgezeichneter Risikoerklärung
 * (OD-07b, OD-22b, Release-Checkliste).
 */
const UMFAENGE = ['geschuetzt', 'oeffentlich'];

const MAX_LAENGE = 200;
/** Steuerzeichen und unsichtbare Formatzeichen sind in Namen und Anschriften nie gewollt. */
const VERBOTENE_ZEICHEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

const IMPRESSUM_FELDER = ['name', 'strasse', 'plz', 'ort'];
const TEAM_FELDER = ['name', 'consent_ref'];

function text(wert, feld, wo) {
  if (typeof wert !== 'string') throw new Error(`${wo}: ${feld} muss eine Zeichenkette sein`);
  const t = wert.trim();
  if (t === '') throw new Error(`${wo}: ${feld} ist leer`);
  if (t.length > MAX_LAENGE) throw new Error(`${wo}: ${feld} ist länger als ${MAX_LAENGE} Zeichen`);
  if (VERBOTENE_ZEICHEN.test(t))
    throw new Error(`${wo}: ${feld} enthält Steuer- oder Formatzeichen`);
  return t;
}

function genauDieFelder(obj, felder, wo) {
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new Error(`${wo}: muss ein Objekt sein`);
  }
  const unbekannt = Object.keys(obj).filter((k) => !felder.includes(k));
  if (unbekannt.length > 0) throw new Error(`${wo}: unbekannte Felder ${unbekannt.join(', ')}`);
  return Object.fromEntries(felder.map((f) => [f, text(obj[f], f, wo)]));
}

/** Echtes Kalenderdatum JJJJ-MM-TT ab 2026 (keine Fantasiedaten wie 2026-13-45 oder 0000-00-00). */
function gueltigesDatum(wert) {
  if (typeof wert !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(wert)) return false;
  const d = new Date(`${wert}T00:00:00Z`);
  return d.getUTCFullYear() >= 2026 && d.toISOString().slice(0, 10) === wert;
}

function leer(roh) {
  return roh === undefined || roh === null || roh.trim() === '';
}

/**
 * Liest TM_IMPRESSUM_JSON: {"name","strasse","plz","ort"}. Die E-Mail-Adresse ist fest (kontakt@, OD-16).
 * Liefert null, wenn die Variable fehlt oder leer ist.
 */
export function leseImpressum(env = {}) {
  const roh = env.TM_IMPRESSUM_JSON;
  if (!isProduction(env) || leer(roh)) return null;
  const daten = genauDieFelder(parseStrict(roh), IMPRESSUM_FELDER, 'TM_IMPRESSUM_JSON');
  if (!/^\d{5}$/.test(daten.plz)) throw new Error('TM_IMPRESSUM_JSON: plz muss fünfstellig sein');
  return daten;
}

/**
 * Liest TM_TEAM_JSON: [{"name","consent_ref"}, ...]. Jede Person braucht einen Verweis auf ihre schriftliche
 * Einwilligung (consent_ref, Nachweis im Planungs-Repository). Liefert null, wenn die Variable fehlt oder leer ist.
 */
export function leseTeam(env = {}) {
  const roh = env.TM_TEAM_JSON;
  if (!isProduction(env) || leer(roh)) return null;
  const liste = parseStrict(roh);
  if (!Array.isArray(liste) || liste.length === 0) {
    throw new Error('TM_TEAM_JSON: muss eine nicht leere Liste sein');
  }
  const team = liste.map((p, i) => genauDieFelder(p, TEAM_FELDER, `TM_TEAM_JSON[${i}]`));
  const namen = new Set(team.map((p) => p.name));
  if (namen.size !== team.length) throw new Error('TM_TEAM_JSON: doppelter Name');
  return team;
}

/**
 * Prüft die Freigabe eines Rechtstexts in content/legal.json: reviewed_by "Product Owner" und approved_at als
 * Datum JJJJ-MM-TT. Ohne Freigabe liefert die Funktion false (die Seite bleibt Platzhalter); in einem
 * Produktionsbuild wirft sie LEGAL_UNREVIEWED. Eine fehlerhafte Datei wirft immer (fail closed).
 */
export function rechtstextFreigegeben(seite, { env = {}, text } = {}) {
  if (!RECHTSTEXTE.includes(seite)) throw new Error(`unbekannter Rechtstext: ${seite}`);
  const alle = parseStrict(text ?? readFileSync(RECHTSTEXT_PFAD, 'utf8'));
  if (alle === null || typeof alle !== 'object' || Array.isArray(alle)) {
    throw new Error('content/legal.json: muss ein Objekt sein');
  }
  const fremd = Object.keys(alle).filter((k) => !RECHTSTEXTE.includes(k));
  if (fremd.length > 0)
    throw new Error(`content/legal.json: unbekannte Einträge ${fremd.join(', ')}`);
  const eintrag = alle[seite];
  if (eintrag === null || typeof eintrag !== 'object' || Array.isArray(eintrag)) {
    throw new Error(`content/legal.json: ${seite} muss ein Objekt sein`);
  }
  const unbekannt = Object.keys(eintrag).filter((k) => !FREIGABE_FELDER.includes(k));
  if (unbekannt.length > 0) {
    throw new Error(`content/legal.json: ${seite}: unbekannte Felder ${unbekannt.join(', ')}`);
  }
  const umfang = eintrag.umfang ?? 'geschuetzt';
  if (!UMFAENGE.includes(umfang)) {
    throw new Error(`content/legal.json: ${seite}: umfang muss geschuetzt oder oeffentlich sein`);
  }
  if (umfang === 'oeffentlich') {
    for (const feld of ['externe_pruefung', 'risikoerklaerung']) {
      if (typeof eintrag[feld] !== 'string' || !NACHWEIS_RE.test(eintrag[feld])) {
        throw new Error(
          `content/legal.json: ${seite}: umfang oeffentlich verlangt ${feld} als Nachweis (EV-…), OD-42`,
        );
      }
    }
  }
  const frei = eintrag.reviewed_by === 'Product Owner' && gueltigesDatum(eintrag.approved_at);
  if (!frei && isProduction(env)) {
    throw new Error(
      `LEGAL_UNREVIEWED: ${seite} ist nicht vom Product Owner freigegeben (content/legal.json)`,
    );
  }
  if (frei && umfang === 'geschuetzt' && isProduction(env) && env.TM_NUR_HINTER_ACCESS !== '1') {
    throw new Error(
      `LEGAL_SCOPE: ${seite} ist nur für den Build hinter Cloudflare Access freigegeben (umfang geschuetzt, OD-42); TM_NUR_HINTER_ACCESS=1 fehlt`,
    );
  }
  return frei;
}

/**
 * Inhalt und Status einer Rechtsseite in einem Schritt, damit die Seiten die Freigabe nicht umgehen können:
 * impressum und datenschutz brauchen die Freigabe ihres Texts und die Personendaten (nur Produktion), kontakt
 * enthält Datenschutzhinweise und braucht deshalb die Freigabe der Datenschutzerklärung. Ohne Freigabe:
 * { daten: null, fertig: false }, in Produktion LEGAL_UNREVIEWED.
 */
export function rechtsseite(seite, { env = {}, text } = {}) {
  const text_ = seite === 'kontakt' ? 'datenschutz' : seite;
  const frei = rechtstextFreigegeben(text_, { env, text });
  if (seite === 'kontakt') return { daten: null, fertig: frei };
  const daten = frei ? leseImpressum(env) : null;
  return { daten, fertig: daten !== null };
}
