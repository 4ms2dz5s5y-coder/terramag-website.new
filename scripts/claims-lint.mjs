// Aussagen-Register und Aussagen-Prüfung: Die Datei content/claims.json listet jede öffentliche Aussage mit Quelle und
// Freigabe. Nach dem Build prüft dieses Modul die HTML-Seiten im Ausgabeordner: Jeder Verweis (data-claim="ID") muss auf
// eine freigegebene Aussage zeigen, und verbotene Begriffe dürfen nur innerhalb einer qualifizierten Aussage stehen.
// Die Prüfung läuft als Astro-Integration (scripts/claims-integration.mjs); Fehler sind typisiert (CLAIM_*, FORBIDDEN_TERM).
// Das Register ist striktes JSON (scripts/strict-json.mjs), kein YAML: JSON führt keinen Code aus und braucht keine Abhängigkeit.
import { readdir as lesOrdner, readFile as liesDatei } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isEntrypoint } from './coverage-lib.mjs';
import { parseStrict } from './strict-json.mjs';

/** Pfad des Registers im Repository. */
export const REGISTER_PFAD = fileURLToPath(new URL('../content/claims.json', import.meta.url));
const DIST_STANDARD = fileURLToPath(new URL('../dist/', import.meta.url));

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

/**
 * Zwischen den Buchstaben eines Begriffs darf ein Abstand stehen: Zeilenumbrüche (<br>) und Blockgrenzen (Tags wie <p>)
 * erzeugen einen Abstand im Text, damit „Nach<br>haltig“ wie „nachhaltig“ gefunden wird.
 */
function lose(wort) {
  return [...wort].join('\\s*');
}

/**
 * Verbotene Begriffe (siehe CONTRIBUTING, Abschnitt „Aussagen-Register“). Wortstämme gelten auch in
 * Zusammensetzungen; „grün“ nur als Adjektiv in seinen Beugungen, damit „Grünfläche“ nicht gemeldet wird.
 */
export const VERBOTENE_BEGRIFFE = [
  { name: 'klimaneutral', muster: new RegExp(lose('klimaneutral'), 'giu') },
  {
    name: 'CO2-neutral',
    muster: new RegExp(`${lose('co')}\\s*[2²₂]\\s*-?\\s*${lose('neutral')}`, 'giu'),
  },
  { name: 'umweltfreundlich', muster: new RegExp(lose('umweltfreundlich'), 'giu') },
  {
    name: 'grün',
    muster: new RegExp(`(?<!\\p{L})${lose('grün')}(?:e|er|es|en|em)?(?!\\p{L})`, 'giu'),
  },
  { name: 'nachhaltig', muster: new RegExp(lose('nachhaltig'), 'giu') },
  { name: 'ökologisch', muster: new RegExp(`${lose('ökologisch')}|${lose('oekologisch')}`, 'giu') },
  { name: 'emissionsfrei', muster: new RegExp(lose('emissionsfrei'), 'giu') },
  {
    name: '100 % recycelbar',
    muster: new RegExp(
      `100\\s*(?:%|${lose('prozent')})\\s*(?:${lose('recycelbar')}|${lose('recyclebar')})`,
      'giu',
    ),
  },
  { name: 'Netto-Null', muster: new RegExp(`${lose('netto')}[\\s-]?${lose('null')}`, 'giu') },
];

/** Benannte Entitäten, die in Seiten vorkommen. Unbekannte bleiben stehen und treffen dann kein Wort. */
const BENANNTE_ENTITAETEN = new Map(
  Object.entries({
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: '\u00a0',
    shy: '\u00ad',
    auml: 'ä',
    Auml: 'Ä',
    ouml: 'ö',
    Ouml: 'Ö',
    uuml: 'ü',
    Uuml: 'Ü',
    szlig: 'ß',
    sup2: '²',
    sub2: '₂',
    euro: '€',
    ndash: '–',
    mdash: '—',
    middot: '·',
  }),
);

/** Unsichtbare Zeichen, die ein Wort auseinanderziehen könnten (etwa „kli&shy;maneutral“). Sie fallen weg. */
const UNSICHTBAR = /[\u00ad\u200b-\u200d\u2060\ufeff]/u;
/** Auszeichnungen im Fließtext: Ihr Tag trennt kein Wort („kli<b>maneutral</b>“ bleibt ein Wort). */
const INLINE_ELEMENTE = new Set([
  'a',
  'abbr',
  'b',
  'bdi',
  'bdo',
  'cite',
  'code',
  'data',
  'del',
  'dfn',
  'em',
  'font',
  'i',
  'ins',
  'kbd',
  'mark',
  'q',
  's',
  'samp',
  'small',
  'span',
  'strong',
  'sub',
  'sup',
  'time',
  'u',
  'var',
]);
/** Elemente ohne Endmarke: sie kommen nicht auf den Stapel. */
const LEERE_ELEMENTE = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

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
  const freigabe = typeof aussage.approver === 'string' ? aussage.approver.trim() : '';
  if (FREIGEGEBEN.includes(aussage.state) && freigabe === '') {
    befunde.push({ code: 'CLAIM_UNAPPROVED', detail: `${kennung}: ohne approver freigegeben` });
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
 * Liefert die IDs aller Verweise (Elemente mit data-claim="ID") einer Seite, in Dokumentreihenfolge.
 * Verweise in Kommentaren, Skripten und Stilen zählen nicht.
 */
export function findClaimRefs(html) {
  return scanPage(html).refs;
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

/** Wandelt Entitäten einer Textstelle in Zeichen um. Unbekannte benannte Entitäten bleiben stehen. */
export function decodeEntities(text) {
  return text.replace(
    /&(?:#x([0-9a-fA-F]+)|#([0-9]+)|([A-Za-z][A-Za-z0-9]*));/g,
    (ganz, hex, dezimal, name) => {
      if (name !== undefined) return BENANNTE_ENTITAETEN.get(name) ?? ganz;
      const codepunkt = hex !== undefined ? parseInt(hex, 16) : parseInt(dezimal, 10);
      return codepunkt > 0x10ffff ? '�' : String.fromCodePoint(codepunkt);
    },
  );
}

/** Liest den Wert eines Attributs aus dem Attributtext eines Tags; fehlt es, ist das Ergebnis undefined. */
function attribut(attribute, name) {
  const treffer = new RegExp(
    `(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\`]+))`,
    'i',
  ).exec(attribute);
  if (!treffer) return undefined;
  return decodeEntities(treffer[1] ?? treffer[2] ?? treffer[3]);
}

/**
 * Zerlegt eine Seite in Verweise und sichtbaren Text. Jedes Zeichen des Textes trägt die ID der innersten
 * data-claim-Elternstelle (oder null). Tags werden ohne Leerzeichen entfernt, damit „kli<b>maneutral</b>“
 * als ein Wort gilt. Inhalt von script, style und Kommentaren fällt weg; der Inhalt von meta[content] zählt.
 */
export function scanPage(html) {
  const ohne = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<![^>]*>/g, '')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  const refs = [];
  const stapel = [];
  let text = '';
  const owners = [];
  let zeiger = 0;

  const aktuelleAussage = () => {
    for (let i = stapel.length - 1; i >= 0; i--) {
      if (stapel[i].claim !== null) return stapel[i].claim;
    }
    return null;
  };
  const schreibe = (roh) => {
    const owner = aktuelleAussage();
    for (const zeichen of decodeEntities(roh)) {
      if (UNSICHTBAR.test(zeichen)) continue;
      text += zeichen;
      for (let k = 0; k < zeichen.length; k++) owners.push(owner);
    }
  };

  for (const treffer of ohne.matchAll(
    /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g,
  )) {
    schreibe(ohne.slice(zeiger, treffer.index));
    zeiger = treffer.index + treffer[0].length;
    const name = treffer[2].toLowerCase();
    const attribute = treffer[3];
    if (!INLINE_ELEMENTE.has(name)) {
      text += ' ';
      owners.push(aktuelleAussage());
    }

    if (treffer[1] === '/') {
      let i = stapel.length - 1;
      while (i >= 0 && stapel[i].name !== name) i--;
      if (i >= 0) stapel.length = i;
      continue;
    }
    const claim = attribut(attribute, 'data-claim');
    if (claim !== undefined) refs.push(claim);
    if (name === 'meta') {
      const inhalt = attribut(attribute, 'content');
      if (inhalt !== undefined) {
        schreibe(' ');
        schreibe(inhalt);
        schreibe(' ');
      }
    }
    if (!LEERE_ELEMENTE.has(name) && !/\/\s*$/.test(attribute)) {
      stapel.push({ name, claim: claim ?? null });
    }
  }
  schreibe(ohne.slice(zeiger));
  return { refs, text, owners };
}

/** Wahr, wenn die Aussage mit dieser ID ein verbotenes Wort in ihrem Text qualifizieren darf. */
function istQualifiziert(id, register) {
  const aussage = findeAussage(register, id);
  return (
    aussage !== undefined &&
    FREIGEGEBEN.includes(aussage.state) &&
    QUALIFIZIERT_ARTEN.includes(aussage.kind)
  );
}

/**
 * Findet verbotene Begriffe im sichtbaren Text einer Seite. Ein Treffer ist erlaubt, wenn er ganz innerhalb
 * eines Elements mit data-claim steht, dessen Aussage freigegeben und vom Typ fact oder qualitative ist.
 * Rückgabe: { term (der gefundene Text), regel (Name des Begriffs), index }.
 */
export function findForbiddenTerms(html, register) {
  const seite = scanPage(html);
  const funde = [];
  for (const { name, muster } of VERBOTENE_BEGRIFFE) {
    for (const treffer of seite.text.matchAll(muster)) {
      const start = treffer.index;
      const ende = start + treffer[0].length;
      if (!istErlaubt(seite.owners, start, ende, register)) {
        funde.push({ term: treffer[0], regel: name, index: start });
      }
    }
  }
  return funde.sort((a, b) => a.index - b.index);
}

/** Wahr, wenn alle Zeichen des Treffers zur selben qualifizierten Aussage gehören. */
function istErlaubt(owners, start, ende, register) {
  const id = owners[start];
  if (id === null) return false;
  for (let i = start + 1; i < ende; i++) {
    if (owners[i] !== id) return false;
  }
  return istQualifiziert(id, register);
}

/** Liefert alle HTML-Dateien unterhalb von distDir als { pfad, rel } (rel mit /), sortiert. */
async function findeHtmlDateien(distDir, readdir) {
  const funde = [];
  async function durchsuche(ordner, rel) {
    for (const eintrag of await readdir(ordner, { withFileTypes: true })) {
      const pfad = join(ordner, eintrag.name);
      const relativ = rel === '' ? eintrag.name : `${rel}/${eintrag.name}`;
      if (eintrag.isDirectory()) {
        await durchsuche(pfad, relativ);
      } else if (eintrag.isFile() && eintrag.name.endsWith('.html')) {
        funde.push({ pfad, rel: relativ });
      }
    }
  }
  await durchsuche(distDir, '');
  return funde.sort((a, b) => a.rel.localeCompare(b.rel));
}

/**
 * Prüft das Register und alle HTML-Seiten unterhalb von distDir. Rückgabe: Liste aus { code, detail }; leer heißt
 * ohne Befund. Die Details nennen die Datei (relativ zu dist). readdir und readFile sind austauschbar (Tests).
 */
export async function lintDist(
  distDir,
  register,
  { readdir = lesOrdner, readFile = liesDatei } = {},
) {
  const befunde = validateRegister(register);
  for (const { pfad, rel } of await findeHtmlDateien(distDir, readdir)) {
    const html = await readFile(pfad, 'utf8');
    for (const befund of checkRefs(findClaimRefs(html), register)) {
      befunde.push({ code: befund.code, detail: `${rel}: ${befund.detail}` });
    }
    for (const fund of findForbiddenTerms(html, register)) {
      befunde.push({
        code: 'FORBIDDEN_TERM',
        detail: `${rel}: „${fund.term}“ (${fund.regel})`,
      });
    }
  }
  return befunde;
}

/**
 * Liest und parst das Register. Syntaxfehler und doppelte Schlüssel werden als CLAIM_SCHEMA gemeldet (Error).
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
  log.log(`Aussagen-Register: ${listeAussagen(register).length} Einträge, keine Befunde.`);
  return 0;
}

// Nur wenn dieses Modul direkt als Skript läuft (etwa über "node scripts/claims-lint.mjs"), prüft es ./dist.
if (isEntrypoint(import.meta.url)) process.exitCode = await main({ argv: process.argv.slice(2) });
