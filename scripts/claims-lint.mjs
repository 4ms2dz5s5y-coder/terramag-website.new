// Aussagen-Register und Aussagen-Prüfung im Build: Die Datei content/claims.json listet jede öffentliche Aussage mit
// Quelle und Freigabe. Der Build prüft das Register, die Verweise (data-claim="ID") in den HTML-Seiten und alle
// Textdateien im Ausgabeordner (.txt, .xml, .json, .js, .mjs, .css, .svg, .webmanifest) auf verbotene Begriffe.
// Die HTML-Seiten selbst prüft ein Browser-Test (tests/e2e/claims.spec.mjs), weil nur der Browser Titel, Attribute,
// JSON-LD und den sichtbaren Text zuverlässig liefert. Die Befunde sind typisiert (CLAIM_*, FORBIDDEN_TERM).
// Das Register ist striktes JSON (scripts/strict-json.mjs), kein YAML: JSON führt keinen Code aus.
import { readdir as lesOrdner, readFile as liesDatei } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isEntrypoint } from './coverage-lib.mjs';
import { parseStrict } from './strict-json.mjs';

/** Pfad des Registers im Repository. */
export const REGISTER_PFAD = fileURLToPath(new URL('../content/claims.json', import.meta.url));
const DIST_STANDARD = fileURLToPath(new URL('../dist/', import.meta.url));

/** Die einzige Stelle, die Aussagen freigibt (OD-36). Änderungen an content/claims.json sind dem Product Owner vorbehalten. */
export const FREIGABE_STELLE = 'Product Owner';
/** Textdateien im Ausgabeordner, die der Build als Klartext prüft. Ausnahmen gibt es nicht. */
export const TEXTDATEIEN = ['.txt', '.xml', '.json', '.js', '.mjs', '.css', '.svg', '.webmanifest'];

const BEKANNTE_SCHLUESSEL = [
  'id',
  'text_de',
  'kind',
  'source_url',
  'source_retrieved',
  'archive_hash',
  'approver',
  'state',
];
const PFLICHTSCHLUESSEL = ['id', 'text_de', 'kind', 'state'];
const QUELLENSCHLUESSEL = ['source_url', 'source_retrieved', 'archive_hash'];
const ARTEN = ['fact', 'third-party', 'qualitative'];
const ZUSTAENDE = ['approved', 'published', 'retired', 'draft', 'in_review'];
const NICHT_FREIGEGEBEN_IM_REPO = ['draft', 'in_review'];
/** Zustände, in denen eine Aussage auf Seiten erscheinen darf. */
const FREIGEGEBEN = ['approved', 'published'];
/** Arten, deren Text ein verbotenes Wort qualifizieren darf (Quelle oder Einordnung vorhanden). */
const QUALIFIZIERT_ARTEN = ['fact', 'qualitative'];
const ID_MUSTER = /^[A-Za-z0-9_-]+$/;
const SHA256_MUSTER = /^[0-9a-f]{64}$/;
const DATUM_MUSTER = /^\d{4}-\d{2}-\d{2}$/;
const VERWEIS_MUSTER = /data-claim\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;

/**
 * Faltet Text für die Begriffsprüfung: NFKD-Zerlegung, Kombinationszeichen, Format- und Unsichtbare Zeichen entfernen,
 * kleinschreiben, ß, æ und œ auflösen, alle Striche auf „-“ abbilden und Leerraum zu einzelnen Leerzeichen verdichten.
 * Danach gilt ö als o, ü als u und so weiter.
 */
export function falte(text) {
  return text
    .normalize('NFKD')
    .replace(/[\p{M}\p{Cf}\u00ad\u200b-\u200f\u2060-\u2064\ufeff]/gu, '')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/æ/g, 'ae')
    .replace(/œ/g, 'oe')
    .replace(/[\p{Pd}−]/gu, '-')
    .replace(/\s+/gu, ' ');
}

/** Endungen hinter „grün“ (Adjektiv, Komparativ, Superlativ). Die Liste ist fest, damit die Suche linear bleibt. */
const GRUEN_ENDUNGEN = 'ere|erer|eres|eren|erem|er|es|en|em|e|ste|ster|stes|sten|stem|st';

/**
 * Verbotene Begriffe (siehe CONTRIBUTING, Abschnitt „Aussagen-Register“). Die Muster laufen auf gefaltetem Text und
 * haben keine verschachtelten Quantoren; die Laufzeit wächst linear mit der Länge des Textes.
 */
const BEGRIFFE = [
  { name: 'klimaneutral', muster: /klimaneutral/gu },
  { name: 'co2-neutral', muster: /co2[- ]?neutral/gu },
  { name: 'umweltfreundlich', muster: /umweltfreundlich/gu },
  { name: 'nachhaltig', muster: /nachhaltig/gu },
  { name: 'ökologisch', muster: /okologisch|oekologisch/gu },
  { name: 'emissionsfrei', muster: /emissionsfrei/gu },
  { name: 'netto-null', muster: /netto[- ]?null/gu },
  {
    name: '100 % recycelbar',
    muster: /(?:100[- ]?(?:%|prozent(?:ig)?) ?|vollstandig[- ]?)recyc(?:el|le)bar/gu,
  },
  {
    name: 'grün',
    muster: new RegExp(
      `(?<![\\p{L}\\p{N}])[\\p{L}\\p{N}]*gru(?:e)?n(?:${GRUEN_ENDUNGEN})?(?![\\p{L}\\p{N}])`,
      'gu',
    ),
  },
];

/**
 * Liefert die gefundenen verbotenen Begriffe (je Treffer ein Eintrag mit dem Namen aus der Liste), leer heißt ohne Befund.
 * Der Text wird vorher mit falte() gefaltet, Rohtext ist also erlaubt.
 */
export function findeVerboteneBegriffe(text) {
  const gefaltet = falte(text);
  const funde = [];
  for (const { name, muster } of BEGRIFFE) {
    const anzahl = gefaltet.match(muster)?.length ?? 0;
    for (let i = 0; i < anzahl; i++) funde.push(name);
  }
  return funde;
}

/**
 * IDs der Aussagen, die im sichtbaren Text einer Seite verbotene Begriffe qualifizieren: freigegeben und von der Art
 * fact oder qualitative. Der Browser-Test nutzt diese Liste.
 */
export function qualifizierteIds(register) {
  return listeAussagen(register)
    .filter(
      (aussage) =>
        aussage && FREIGEGEBEN.includes(aussage.state) && QUALIFIZIERT_ARTEN.includes(aussage.kind),
    )
    .map((aussage) => aussage.id);
}

/** Prüft, ob ein Wert ein einfaches Objekt ist (kein Array, kein null). */
function istObjekt(wert) {
  return typeof wert === 'object' && wert !== null && !Array.isArray(wert);
}

/** Liefert die Aussagen eines Registers; ungültige Eingaben ergeben eine leere Liste. */
function listeAussagen(register) {
  return Array.isArray(register?.claims) ? register.claims : [];
}

/** Sucht eine Aussage nach ID; unbekannte IDs liefern undefined. */
function findeAussage(register, id) {
  return listeAussagen(register).find((aussage) => aussage && aussage.id === id);
}

/** Wahr nur für eine https-Adresse. */
function istHttps(text) {
  try {
    return new URL(text).protocol === 'https:';
  } catch {
    return false;
  }
}

/** Wahr für ein echtes Kalenderdatum im Format YYYY-MM-DD (30. Februar ist falsch). */
function istDatum(text) {
  if (!DATUM_MUSTER.test(text)) return false;
  const datum = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(datum.getTime()) && datum.toISOString().slice(0, 10) === text;
}

/** Wahr, wenn alle drei Quellenangaben vorhanden und gültig sind. */
function quelleGueltig(aussage) {
  return (
    typeof aussage.source_url === 'string' &&
    istHttps(aussage.source_url) &&
    typeof aussage.source_retrieved === 'string' &&
    istDatum(aussage.source_retrieved) &&
    typeof aussage.archive_hash === 'string' &&
    SHA256_MUSTER.test(aussage.archive_hash)
  );
}

/** Prüft eine einzelne Aussage und hängt die Befunde an. */
function pruefeAussage(aussage, nummer, ids, befunde) {
  const schema = (detail) => befunde.push({ code: 'CLAIM_SCHEMA', detail: `${nummer}: ${detail}` });
  if (!istObjekt(aussage)) {
    schema('Eintrag ist kein Objekt');
    return;
  }
  for (const schluessel of Object.keys(aussage)) {
    if (!BEKANNTE_SCHLUESSEL.includes(schluessel)) schema(`unbekannter Schlüssel ${schluessel}`);
  }
  for (const schluessel of PFLICHTSCHLUESSEL) {
    if (!(schluessel in aussage)) schema(`Pflichtschlüssel ${schluessel} fehlt`);
  }

  const id = aussage.id;
  const kennung = typeof id === 'string' ? id : `Nummer ${nummer}`;
  if (typeof id !== 'string' || !ID_MUSTER.test(id)) {
    schema('id ist keine gültige Zeichenkette');
  } else if (ids.has(id)) {
    schema(`doppelte id ${id}`);
  } else {
    ids.add(id);
  }
  if (typeof aussage.text_de !== 'string' || aussage.text_de.trim() === '') {
    schema(`${kennung}: text_de fehlt oder ist leer`);
  }
  if (!ARTEN.includes(aussage.kind)) schema(`${kennung}: unbekannte kind`);
  if (!ZUSTAENDE.includes(aussage.state)) schema(`${kennung}: unbekannter state`);
  if ('approver' in aussage && typeof aussage.approver !== 'string') {
    schema(`${kennung}: approver ist keine Zeichenkette`);
  }
  for (const schluessel of QUELLENSCHLUESSEL) {
    if (schluessel in aussage && typeof aussage[schluessel] !== 'string') {
      schema(`${kennung}: ${schluessel} ist keine Zeichenkette`);
    }
  }

  if (NICHT_FREIGEGEBEN_IM_REPO.includes(aussage.state)) {
    befunde.push({
      code: 'CLAIM_UNAPPROVED',
      detail: `${kennung}: Zustand ${aussage.state} gehört nicht in das öffentliche Register`,
    });
  }
  if (FREIGEGEBEN.includes(aussage.state) && aussage.approver !== FREIGABE_STELLE) {
    befunde.push({
      code: 'CLAIM_UNAPPROVED',
      detail: `${kennung}: freigegeben ohne Freigabe durch „${FREIGABE_STELLE}“`,
    });
  }

  if (aussage.kind === 'fact' || aussage.kind === 'third-party') {
    if (!quelleGueltig(aussage)) {
      befunde.push({
        code: 'CLAIM_NO_SOURCE',
        detail: `${kennung}: ${aussage.kind}-Aussage braucht https-source_url, source_retrieved und archive_hash`,
      });
    }
  } else if (QUELLENSCHLUESSEL.some((k) => k in aussage) && !quelleGueltig(aussage)) {
    schema(`${kennung}: Quellenangabe unvollständig oder ungültig`);
  }
}

/**
 * Prüft das geparste Register. Rückgabe: Liste aus { code, detail }; leer heißt gültig.
 * Doppelte Schlüssel und Syntaxfehler erkennt parseStrict schon beim Lesen (siehe readRegister).
 */
export function validateRegister(obj) {
  if (!istObjekt(obj)) return [{ code: 'CLAIM_SCHEMA', detail: 'Wurzel ist kein Objekt' }];
  const befunde = [];
  for (const schluessel of Object.keys(obj)) {
    if (schluessel !== 'claims') {
      befunde.push({ code: 'CLAIM_SCHEMA', detail: `unbekannter Wurzelschlüssel ${schluessel}` });
    }
  }
  if (!Array.isArray(obj.claims)) {
    befunde.push({ code: 'CLAIM_SCHEMA', detail: 'claims fehlt oder ist keine Liste' });
    return befunde;
  }
  const ids = new Set();
  obj.claims.forEach((aussage, nummer) => pruefeAussage(aussage, nummer, ids, befunde));
  return befunde;
}

/**
 * Liefert die IDs aller Verweise (data-claim="ID") in einer HTML-Seite. Die Suche ist eine einfache Zeichenkettenprüfung:
 * Ein falscher Treffer kann nur einen falschen Fehler auslösen, nie einen echten Verweis verbergen.
 */
export function findClaimRefs(html) {
  const refs = [];
  for (const treffer of html.matchAll(VERWEIS_MUSTER)) {
    refs.push(treffer[1] ?? treffer[2] ?? treffer[3]);
  }
  return refs;
}

/**
 * Prüft die Verweise einer Seite gegen das Register. Unbekannte IDs: CLAIM_UNKNOWN. Nicht freigegebene
 * Aussagen (draft, in_review, retired, ...): CLAIM_UNAPPROVED. Jede ID wird nur einmal gemeldet.
 */
export function checkRefs(refs, register) {
  const befunde = [];
  for (const id of new Set(refs)) {
    const aussage = findeAussage(register, id);
    if (!aussage) {
      befunde.push({ code: 'CLAIM_UNKNOWN', detail: id });
    } else if (!FREIGEGEBEN.includes(aussage.state)) {
      befunde.push({ code: 'CLAIM_UNAPPROVED', detail: `${id} (Zustand ${aussage.state})` });
    }
  }
  return befunde;
}

/** Liefert alle Dateien unterhalb von distDir als { pfad, rel, name } (rel mit /), sortiert. */
async function findeDateien(distDir, readdir) {
  const funde = [];
  async function durchsuche(ordner, rel) {
    for (const eintrag of await readdir(ordner, { withFileTypes: true })) {
      const pfad = join(ordner, eintrag.name);
      const relativ = rel === '' ? eintrag.name : `${rel}/${eintrag.name}`;
      if (eintrag.isDirectory()) {
        await durchsuche(pfad, relativ);
      } else if (eintrag.isFile()) {
        funde.push({ pfad, rel: relativ, name: eintrag.name });
      }
    }
  }
  await durchsuche(distDir, '');
  return funde.sort((a, b) => a.rel.localeCompare(b.rel));
}

/**
 * Prüft das Register, die Verweise aller HTML-Seiten und alle Textdateien unterhalb von distDir. Rückgabe: Liste aus
 * { code, detail }; leer heißt ohne Befund. Die Details nennen die Datei (relativ zu dist). readdir und readFile sind
 * austauschbar (Tests).
 */
export async function lintDist(
  distDir,
  register,
  { readdir = lesOrdner, readFile = liesDatei } = {},
) {
  const befunde = validateRegister(register);
  for (const { pfad, rel, name } of await findeDateien(distDir, readdir)) {
    const endung = extname(name);
    if (endung === '.html') {
      const html = await readFile(pfad, 'utf8');
      for (const befund of checkRefs(findClaimRefs(html), register)) {
        befunde.push({ code: befund.code, detail: `${rel}: ${befund.detail}` });
      }
    } else if (TEXTDATEIEN.includes(endung)) {
      const text = await readFile(pfad, 'utf8');
      for (const begriff of findeVerboteneBegriffe(text)) {
        befunde.push({ code: 'FORBIDDEN_TERM', detail: `${rel}: „${begriff}“` });
      }
    }
  }
  return befunde;
}

/**
 * Parst den Text des Registers. Syntaxfehler und doppelte Schlüssel werden als CLAIM_SCHEMA-Error geworfen.
 */
export function parseRegister(text) {
  try {
    return parseStrict(text);
  } catch (fehler) {
    throw new Error(`CLAIM_SCHEMA: ${fehler.message}`, { cause: fehler });
  }
}

/** Liest das Register von path. Fehlt die Datei oder ist sie ungültig, wirft die Funktion einen Error. */
export async function readRegister(path = REGISTER_PFAD, { readFile = liesDatei } = {}) {
  return parseRegister(await readFile(path, 'utf8'));
}

/**
 * Kommandozeilen-Einstieg. argv[0] überschreibt den Ordner (Standard: ./dist). Rückgabe: 0 ohne Befund, sonst 1.
 */
export async function main({
  argv = [],
  distDir = DIST_STANDARD,
  registerPfad = REGISTER_PFAD,
  readdir,
  readFile,
  log = console,
} = {}) {
  let register;
  try {
    register = await readRegister(registerPfad, { readFile });
  } catch (fehler) {
    log.error(fehler.message);
    return 1;
  }
  const befunde = await lintDist(argv[0] ?? distDir, register, { readdir, readFile });
  if (befunde.length > 0) {
    for (const { code, detail } of befunde) log.error(`${code}: ${detail}`);
    return 1;
  }
  const anzahl = listeAussagen(register).length;
  log.log(`Aussagen-Register: ${anzahl} Einträge, keine Befunde.`);
  return 0;
}

// Nur wenn dieses Modul direkt als Skript läuft (etwa über "node scripts/claims-lint.mjs"), prüft es ./dist.
if (isEntrypoint(import.meta.url)) process.exitCode = await main({ argv: process.argv.slice(2) });
