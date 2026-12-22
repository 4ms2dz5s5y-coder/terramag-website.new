// Aussagen-Register und Aussagen-Prüfung im Build: Die Datei content/claims.json listet jede öffentliche Aussage mit
// Quelle und Freigabe. Der Build prüft das Register, die Verweise (data-claim="ID") der HTML-Seiten und alle Dateien
// im Ausgabeordner außer Binärdateien (Dateiname und Inhalt, nach dem Dekodieren des Dateityps) auf verbotene Begriffe.
// Im Browser prüft tests/e2e/claims.spec.mjs zusätzlich alles, was erst die fertige Seite zeigt (Attribute, Pseudo-
// Elemente, Vorlagen, JSON-LD). Die Befunde sind typisiert (CLAIM_*, FORBIDDEN_TERM).
// Das Register ist striktes JSON (scripts/strict-json.mjs), kein YAML: JSON führt keinen Code aus.
import { readdir as lesOrdner, readFile as liesDatei } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isEntrypoint } from './coverage-lib.mjs';
import { parseStrict } from './strict-json.mjs';

/** Pfad des Registers im Repository. */
export const REGISTER_PFAD = fileURLToPath(new URL('../content/claims.json', import.meta.url));
const DIST_STANDARD = fileURLToPath(new URL('../dist/', import.meta.url));

/** Die einzige Freigabe-Stelle. Die Prüfung verlangt approver === diesen Wert; jede Aussage braucht die Freigabe des Product Owners (OD-38). */
export const FREIGABE_STELLE = 'Product Owner';

/** Binärdateien (Schriften, Bilder, Medien): Ihr Inhalt wird nicht geprüft; der Dateiname schon. */
export const BINAER_ENDUNGEN = [
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.avif',
  '.ico',
  '.mp4',
  '.webm',
  '.mp3',
];
/** Container mit nicht lesbarem Inhalt: nicht erlaubt, bis eine Prüfung dafür existiert (UNCHECKED_FILE). */
export const UNGEPRUEFT_ENDUNGEN = ['.pdf', '.zip', '.gz', '.br'];
const HTML_ENDUNGEN = ['.html', '.htm', '.svg', '.xml'];
/** Textformate, die als Text gelesen und geprüft werden. Alles andere ist UNCHECKED_FILE (Standard: ablehnen). */
export const TEXT_ENDUNGEN = [
  ...HTML_ENDUNGEN,
  '.css',
  '.js',
  '.mjs',
  '.json',
  '.txt',
  '.webmanifest',
  '.md',
  '.map',
];
/** Textdateien ohne Endung, die Cloudflare Pages liest. */
export const TEXT_NAMEN = ['_headers', '_redirects'];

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
/** Arten, die einen verbotenen Text auf einer Seite qualifizieren dürfen (mit Quelle). qualitative nie. */
const QUALIFIZIERT_ARTEN = ['fact', 'third-party'];
const ID_MUSTER = /^[A-Za-z0-9_-]+$/;
const SHA256_MUSTER = /^[0-9a-f]{64}$/;
const DATUM_MUSTER = /^\d{4}-\d{2}-\d{2}$/;
const VERWEIS_MUSTER = /data-claim\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
/** Ein Element mit data-claim samt Inhalt (ohne Verschachtelung gleicher Tags; Verschachtelung schlägt fehl, also zu streng). */
const VERWEIS_ELEMENT =
  /<([a-zA-Z][\w-]*)\b([^>]*?)\sdata-claim=(["'])([^"']*)\3([^>]*)>([\s\S]*?)<\/\1\s*>/gi;

/**
 * Konfusable: Kyrillische und griechische Buchstaben, die wie lateinische aussehen, werden vor der Zerlegung auf das
 * lateinische Zeichen abgebildet. Die Liste ist klein und explizit (keine vollständige Unicode-Tabelle).
 */
const KONFUSABLEN = new Map([
  [0x0430, 'a'],
  [0x0435, 'e'],
  [0x043e, 'o'],
  [0x0440, 'p'],
  [0x0441, 'c'],
  [0x0443, 'y'],
  [0x0445, 'x'],
  [0x0456, 'i'],
  [0x0458, 'j'],
  [0x0455, 's'],
  [0x0501, 'd'],
  [0x043a, 'k'],
  [0x043c, 'm'],
  [0x043d, 'n'],
  [0x0442, 't'],
  [0x0432, 'b'],
  [0x0410, 'A'],
  [0x0415, 'E'],
  [0x041e, 'O'],
  [0x0420, 'P'],
  [0x0421, 'C'],
  [0x0423, 'Y'],
  [0x0425, 'X'],
  [0x0406, 'I'],
  [0x0408, 'J'],
  [0x0405, 'S'],
  [0x0500, 'D'],
  [0x041a, 'K'],
  [0x041c, 'M'],
  [0x041d, 'H'],
  [0x0422, 'T'],
  [0x0412, 'B'],
  [0x03bf, 'o'],
  [0x03b1, 'a'],
  [0x03b5, 'e'],
  [0x03b9, 'i'],
  [0x03ba, 'k'],
  [0x03bd, 'v'],
  [0x03c1, 'p'],
  [0x03c4, 't'],
  [0x03c5, 'u'],
  [0x03c7, 'x'],
  [0x039f, 'O'],
  [0x0391, 'A'],
  [0x0395, 'E'],
  [0x0399, 'I'],
  [0x039a, 'K'],
  [0x039d, 'N'],
  [0x03a1, 'P'],
  [0x03a4, 'T'],
  [0x03a5, 'Y'],
  [0x03a7, 'X'],
  [0x0261, 'g'],
  [0x04bb, 'h'],
]);

/** Benannte HTML-Entitäten (gängige Auswahl). Ohne Semikolon gelten sie, wenn der Name mit einer dieser beginnt. */
const BENANNT = new Map(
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
/** Inline-Elemente trennen kein Wort (wie textContent); alle anderen Tags setzen einen Abstand. */
const INLINE = new Set([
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

/** Wortstämme und Schreibweisen, die ohne Trennzeichen gesucht werden (kompakte Form). */
const KOMPAKT = [
  ['klimaneutral', 'klimaneutral'],
  ['co2neutral', 'co2-neutral'],
  ['umweltfreundlich', 'umweltfreundlich'],
  ['nachhaltig', 'nachhaltig'],
  ['okologisch', 'ökologisch'],
  ['oekologisch', 'ökologisch'],
  ['emissionsfrei', 'emissionsfrei'],
  ['nettonull', 'netto-null'],
];
for (const praefix of [
  '100%',
  '100prozent',
  '100prozentig',
  'hundertprozent',
  'hundertprozentig',
]) {
  for (const endung of ['recycelbar', 'recyclebar'])
    KOMPAKT.push([praefix + endung, '100 % recycelbar']);
}
for (const praefix of ['vollstandig', 'vollstaendig']) {
  for (const endung of ['recycelbar', 'recyclebar'])
    KOMPAKT.push([praefix + endung, 'vollständig recycelbar']);
}
KOMPAKT.push(['recyclingfahig', 'recyclingfähig'], ['recyclingfaehig', 'recyclingfähig']);
// Englische Begriffe (Seiten auf Englisch). Kompakte Form wie oben, Stämme decken Ableitungen ab
// (sustainab: sustainable, sustainability; ecolog: ecological, ecology).
KOMPAKT.push(
  ['climateneutral', 'climate neutral'],
  ['carbonneutral', 'carbon neutral'],
  ['carbonfree', 'carbon free'],
  ['climatefriendly', 'climate friendly'],
  ['ecofriendly', 'eco-friendly'],
  ['environmentallyfriendly', 'environmentally friendly'],
  ['environmentfriendly', 'environmentally friendly'],
  ['sustainab', 'sustainable'],
  ['ecolog', 'ecological'],
  ['emissionfree', 'emission-free'],
  ['emissionsfree', 'emission-free'],
  ['zeroemission', 'zero emission'],
  ['netzero', 'net zero'],
);
for (const praefix of ['100%', '100percent', 'hundredpercent', 'fully', 'completely', 'totally']) {
  KOMPAKT.push([praefix + 'recyclable', '100 % recyclable']);
}

/** Endungen hinter „grün“ (Adjektiv, Komparativ, Superlativ). Die Liste ist fest, damit die Suche linear bleibt. */
const GRUEN_ENDUNGEN = 'ere|erer|eres|eren|erem|er|es|en|em|e|ste|ster|stes|sten|stem|st';
/** grün als Wort (Wortgrenzen per Lookaround, keine verschachtelten Quantoren). Nur auf der gefalteten Form mit Leerzeichen. */
const GRUEN = new RegExp(
  `(?<![\\p{L}\\p{N}])[\\p{L}\\p{N}]*gru(?:e)?n(?:${GRUEN_ENDUNGEN})?(?![\\p{L}\\p{N}])`,
  'gu',
);
/** green als Wort mit Komparativ und Superlativ (englische Seiten); greenhouse oder evergreen sind keine Treffer. */
const GREEN = /(?<![\p{L}\p{N}])green(?:er|est)?(?![\p{L}\p{N}])/gu;

/**
 * Faltet Text für die Begriffsprüfung: Konfusable auf Latein, NFKD-Zerlegung, Kombinationszeichen und Format- sowie
 * unsichtbare Zeichen entfernen, kleinschreiben, ß, æ und œ auflösen, alle Striche auf „-“ abbilden und Leerraum
 * zu einzelnen Leerzeichen verdichten.
 */
export function falte(text) {
  return text
    .replace(
      /[\u0261\u0370-\u052f]/g,
      (zeichen) => KONFUSABLEN.get(zeichen.codePointAt(0)) ?? zeichen,
    )
    .normalize('NFKD')
    .replace(/[\p{M}\p{Cf}\u00ad\u200b-\u200f\u2060-\u2064\ufeff]/gu, '')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/æ/g, 'ae')
    .replace(/œ/g, 'oe')
    .replace(/[\p{Pd}\u2212]/gu, '-')
    .replace(/\s+/gu, ' ');
}

/** Zählt die nicht überlappenden Vorkommen einer Zeichenkette (linear). */
function zaehle(text, nadel) {
  let anzahl = 0;
  let stelle = text.indexOf(nadel);
  while (stelle !== -1) {
    anzahl += 1;
    stelle = text.indexOf(nadel, stelle + nadel.length);
  }
  return anzahl;
}

/**
 * Liefert die gefundenen verbotenen Begriffe (je Treffer ein Eintrag mit dem Namen), leer heißt ohne Befund.
 * Der Text wird intern gefaltet; Rohtext ist also erlaubt. Stämme und Schreibweisen werden in der kompakten Form
 * gesucht (ohne Leerzeichen und Striche), grün als Wort.
 */
export function findeVerboteneBegriffe(text) {
  const gefaltet = falte(text);
  // Satzzeichen und Zeilenumbrüche trennen Segmente; innerhalb eines Segments verbinden Striche und Leerraum.
  const segmente = text
    .normalize('NFKD')
    .split(/[.,;:!?\n\r\u0085\u2028\u2029]/u)
    .map((segment) => falte(segment).replace(/[^\p{L}\p{N}%]/gu, ''));
  const funde = [];
  for (const [nadel, name] of KOMPAKT) {
    const anzahl = segmente.reduce((summe, segment) => summe + zaehle(segment, nadel), 0);
    for (let i = 0; i < anzahl; i++) funde.push(name);
  }
  const gruen = gefaltet.match(GRUEN)?.length ?? 0;
  for (let i = 0; i < gruen; i++) funde.push('grün');
  const green = gefaltet.match(GREEN)?.length ?? 0;
  for (let i = 0; i < green; i++) funde.push('green');
  return funde;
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

/** Wahr, wenn eine Aussage eine Seite von verbotenen Begriffen befreien darf (Art, Zustand, Freigabe, Quelle, Text). */
function istQualifizierend(aussage) {
  return (
    Boolean(aussage) &&
    typeof aussage.id === 'string' &&
    typeof aussage.text_de === 'string' &&
    FREIGEGEBEN.includes(aussage.state) &&
    QUALIFIZIERT_ARTEN.includes(aussage.kind) &&
    aussage.approver === FREIGABE_STELLE &&
    quelleGueltig(aussage)
  );
}

/**
 * IDs der Aussagen, die auf Seiten verbotene Begriffe befreien dürfen: freigegeben, Art fact oder third-party,
 * approver genau „Product Owner“ und eine gültige Quelle. qualitative Aussagen befreien nie.
 */
export function qualifizierteIds(register) {
  return listeAussagen(register)
    .filter(istQualifizierend)
    .map((aussage) => aussage.id);
}

/** Map von ID auf den gefalteten Text der qualifizierenden Aussage (siehe qualifizierteIds). */
export function qualifizierteTexte(register) {
  return new Map(
    listeAussagen(register)
      .filter(istQualifizierend)
      .map((aussage) => [aussage.id, falte(aussage.text_de)]),
  );
}

/**
 * Entscheidet über die Befreiung von Elementen mit data-claim. elemente ist die Liste { id, text } in Dokumentreihenfolge
 * (text = textContent des Elements). Befreit ist ein Element nur, wenn seine ID qualifiziert ist und sein gefalteter
 * Text genau dem gefalteten text_de entspricht. Rückgabe: Indizes der befreiten Elemente.
 */
export function befreiteElemente(elemente, register) {
  const texte = qualifizierteTexte(register);
  const befreit = [];
  elemente.forEach((element, index) => {
    if (texte.has(element.id) && falte(element.text) === texte.get(element.id)) befreit.push(index);
  });
  return befreit;
}

/** Entfernt aus einer HTML-Quelle die befreiten Elemente (gleiche Regel wie befreiteElemente). */
export function entferneBefreiteHtml(html, register) {
  const texte = qualifizierteTexte(register);
  return html.replace(VERWEIS_ELEMENT, (ganz, _tag, _vor, _quote, id, _nach, inhalt) => {
    if (!texte.has(id)) return ganz;
    return falte(htmlTextContent(inhalt)) === texte.get(id) ? '' : ganz;
  });
}

/**
 * Prüft das geparste Register. Rückgabe: Liste aus { code, detail }; leer heißt gültig. Qualitative Aussagen mit einem
 * verbotenen Begriff im Text sind FORBIDDEN_TERM; fact und third-party dürfen ihn tragen, weil sie belegt sind.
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
  } else if (aussage.kind === 'qualitative') {
    for (const begriff of findeVerboteneBegriffe(aussage.text_de)) {
      befunde.push({
        code: 'FORBIDDEN_TERM',
        detail: `${kennung}: qualitative Aussage enthält „${begriff}“ (nur belegte Aussagen dürfen das)`,
      });
    }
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

/** Liefert die IDs aller Verweise (data-claim="ID") in einer Quelle. Einfache Zeichenkettenprüfung; ein falscher Treffer kann nur einen falschen Fehler auslösen. */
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

/** Zeichen aus einem Codepunkt; ungültige Werte werden zum Ersatzzeichen. */
function zeichen(codepunkt) {
  return codepunkt > 0x10ffff ? '�' : String.fromCodePoint(codepunkt);
}

/** Benannte Entität nachschlagen. Ohne Semikolon gilt auch ein bekanntes Präfix des Namens. */
function benannt(name, mitSemikolon) {
  if (BENANNT.has(name)) return BENANNT.get(name);
  if (mitSemikolon) return undefined;
  for (let k = Math.min(name.length, 8); k > 0; k--) {
    const praefix = name.slice(0, k);
    if (BENANNT.has(praefix)) return BENANNT.get(praefix) + name.slice(k);
  }
  return undefined;
}

/** Dekodiert HTML-Entitäten, benannt und numerisch, mit oder ohne Semikolon (gängige Auswahl). */
export function decodeHtmlEntities(text) {
  return text.replace(
    /&(?:#[xX]([0-9a-fA-F]{1,8})|#([0-9]{1,9})|([A-Za-z][A-Za-z0-9]{0,31}))(;?)/g,
    (ganz, hex, dezimal, name, semikolon) => {
      if (name !== undefined) return benannt(name, semikolon === ';') ?? ganz;
      return zeichen(hex !== undefined ? parseInt(hex, 16) : parseInt(dezimal, 10));
    },
  );
}

/**
 * Entfernt alle Tags (Inhalt bleibt, wie textContent) und dekodiert Entitäten. Danach verbleibende spitze Klammern
 * (etwa aus verschachtelten oder unvollständigen Tags) werden ebenfalls entfernt. Das Ergebnis dient nur der
 * Begriffssuche und wird nie als HTML ausgegeben.
 */
export function htmlTextContent(html) {
  return decodeHtmlEntities(ohneTags(html));
}

/**
 * Entfernt Tags mit einer Zeichenschleife statt mit einem Ersetzungsmuster. Ein „<“ beginnt nur dann einen Tag,
 * wenn danach noch ein „>“ folgt; sonst entfällt nur das Zeichen selbst und der Text danach bleibt erhalten. Ein „>“
 * ohne offenen Tag entfällt ebenfalls. So bleibt keine spitze Klammer übrig und kein Text geht verloren. Linear in
 * der Länge der Eingabe.
 */
function ohneTags(html) {
  const letztesEnde = html.lastIndexOf('>');
  let text = '';
  let imTag = false;
  for (let i = 0; i < html.length; i += 1) {
    const zeichen = html[i];
    if (zeichen === '<') imTag = i < letztesEnde;
    else if (zeichen === '>') imTag = false;
    else if (!imTag) text += zeichen;
  }
  return text;
}

/** HTML als Text für die Prüfung: Inline-Tags verbinden, alle anderen Tags trennen mit einem Leerzeichen. */
export function htmlZuText(html) {
  return decodeHtmlEntities(
    html.replace(/<\/?([a-zA-Z][\w-]*)[^>]*>/g, (ganz, name) =>
      INLINE.has(name.toLowerCase()) ? '' : ' ',
    ),
  );
}

/**
 * Sammelt alle Zeichenketten eines JSON-Wertes (Werte und Schlüssel) mit einem expliziten Stapel: Auch sehr tiefe
 * Verschachtelung löst keinen RangeError aus.
 */
function sammleStrings(wurzel) {
  const ausgabe = [];
  const stapel = [wurzel];
  while (stapel.length > 0) {
    const wert = stapel.pop();
    if (typeof wert === 'string') {
      ausgabe.push(wert);
    } else if (Array.isArray(wert)) {
      for (let i = wert.length - 1; i >= 0; i--) stapel.push(wert[i]);
    } else if (istObjekt(wert)) {
      const eintraege = Object.entries(wert);
      for (let i = eintraege.length - 1; i >= 0; i--) {
        stapel.push(eintraege[i][1], eintraege[i][0]);
      }
    }
  }
  return ausgabe;
}

/** JSON: alle Zeichenketten; ist das JSON ungültig, bleibt der Rohtext. */
export function decodeJson(text) {
  let wert;
  try {
    wert = JSON.parse(text);
  } catch {
    return text;
  }
  return sammleStrings(wert).join('\n');
}

/** JavaScript: \uXXXX, \u{…} und \xXX werden zu Zeichen. */
export function decodeJs(text) {
  return text.replace(
    /\\u\{([0-9a-fA-F]{1,8})\}|\\u([0-9a-fA-F]{4})|\\x([0-9a-fA-F]{2})/g,
    (ganz, lang, kurz, hex) => zeichen(parseInt(lang ?? kurz ?? hex, 16)),
  );
}

/** CSS: \hex (mit optionalem Leerraum danach) und \Zeichen werden zu Zeichen. */
export function decodeCss(text) {
  return text.replace(
    /\\([0-9a-fA-F]{1,6})[ \t\n\r\f]?|\\([^\n\r\f0-9a-fA-F])/g,
    (ganz, hex, rest) => (hex !== undefined ? zeichen(parseInt(hex, 16)) : rest),
  );
}

/** Dekodiert den Inhalt einer Datei je nach Endung zu prüfbarem Text. */
export function dekodiere(name, text) {
  const endung = extname(name).toLowerCase();
  if (endung === '.json' || endung === '.webmanifest' || endung === '.map') {
    return decodeJson(text);
  }
  if (endung === '.js' || endung === '.mjs') return decodeJs(text);
  if (endung === '.css') return decodeCss(text);
  if (HTML_ENDUNGEN.includes(endung)) return htmlZuText(text);
  return text;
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
      } else {
        // Symbolische Links und andere Sonderdateien werden nicht gelesen: Standard ablehnen.
        funde.push({ pfad, rel: relativ, name: eintrag.name, sonder: true });
      }
    }
  }
  await durchsuche(distDir, '');
  return funde.sort((a, b) => a.rel.localeCompare(b.rel));
}

/**
 * Prüft das Register, die Verweise der HTML-Seiten und alle Dateien unterhalb von distDir außer Binärdateien.
 * Pfade und Dateinamen werden ebenfalls geprüft. Rückgabe: Liste aus { code, detail }; leer heißt ohne Befund.
 * readdir und readFile sind austauschbar (Tests).
 */
export async function lintDist(
  distDir,
  register,
  { readdir = lesOrdner, readFile = liesDatei } = {},
) {
  const befunde = validateRegister(register);
  for (const { pfad, rel, name, sonder } of await findeDateien(distDir, readdir)) {
    for (const begriff of findeVerboteneBegriffe(rel)) {
      befunde.push({ code: 'FORBIDDEN_TERM', detail: `${rel} (Pfad): „${begriff}“` });
    }
    const endung = extname(name).toLowerCase();
    if (sonder) {
      befunde.push({
        code: 'UNCHECKED_FILE',
        detail: `${rel}: keine reguläre Datei (z. B. symbolischer Link) ist nicht erlaubt`,
      });
      continue;
    }
    if (UNGEPRUEFT_ENDUNGEN.includes(endung)) {
      befunde.push({
        code: 'UNCHECKED_FILE',
        detail: `${rel}: Dateityp ${endung} kann nicht geprüft werden und ist nicht erlaubt`,
      });
      continue;
    }
    if (BINAER_ENDUNGEN.includes(endung)) continue;
    if (!TEXT_ENDUNGEN.includes(endung) && !(endung === '' && TEXT_NAMEN.includes(name))) {
      befunde.push({
        code: 'UNCHECKED_FILE',
        detail: `${rel}: unbekannter Dateityp ${endung || '(ohne Endung)'} ist nicht erlaubt (Standard: ablehnen)`,
      });
      continue;
    }
    let text = await readFile(pfad, 'utf8');
    if (endung === '.html' || endung === '.htm') {
      for (const befund of checkRefs(findClaimRefs(text), register)) {
        befunde.push({ code: befund.code, detail: `${rel}: ${befund.detail}` });
      }
      text = entferneBefreiteHtml(text, register);
    }
    for (const begriff of findeVerboteneBegriffe(dekodiere(name, text))) {
      befunde.push({ code: 'FORBIDDEN_TERM', detail: `${rel}: „${begriff}“` });
    }
  }
  return befunde;
}

/** Parst den Text des Registers. Syntaxfehler und doppelte Schlüssel werden als CLAIM_SCHEMA-Error geworfen. */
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

/** Kommandozeilen-Einstieg. argv[0] überschreibt den Ordner (Standard: ./dist). Rückgabe: 0 ohne Befund, sonst 1. */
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
