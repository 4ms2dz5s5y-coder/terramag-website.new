// PII-Scan über die Historie ab HEAD (das, was gemergt wird): jeder Blob wird gelesen, unabhängig von seiner Endung (auch
// .svg, .pdf, .gif, .jpg, .bin, .doc, PNG mit Kopfzeile). Gesucht werden private E-Mail-Adressen und
// Straßenadressen. Zusätzlich prüft der Scan die Metadaten jedes erreichbaren Commits (Nachricht, Namen und
// E-Mail-Adressen von Autor und Committer); E-Mail-Adressen der Git-Dienste sind dort erlaubt.
// Jeder Blob wird als UTF-8, UTF-16LE, UTF-16BE, Latin-1, UTF-32LE und UTF-32BE gelesen; jede Lesart wird
// vor der Suche normalisiert (NFKC, JS- und HTML-Zeichenentitäten, Prozentkodierung, "[at]", unsichtbare
// Leerzeichen). Gefundene Base64-Läufe (auch in data:-URIs) werden zusätzlich dekodiert, wenn das Ergebnis
// gültiges UTF-8 oder UTF-16 und überwiegend druckbar ist; je Blob höchstens 1 MB dekodierte Bytes.
// Die Regeln entsprechen sinngemäß .gitleaks.toml, laufen aber auf dem normalisierten Text.
// Blobs über 5 MB werden nicht gelesen und melden PII_SCAN_SKIPPED_LARGE (fail closed). Ausnahme: Der Blob-SHA steht in
// pii-large-blobs.json im Stand PII_ALLOWLIST_REF (Standard HEAD; in Pull Requests die Basis; vom Product Owner
// geprüfte Datei, geschützter Pfad); dann meldet der Scan
// PII_SCAN_LARGE_ALLOWED als Hinweis. Eine ungültige Liste ist ein Eingabefehler.
//
// Geltungsbereich: Die Scanner fangen versehentliche und leicht verschleierte personenbezogene Daten. Absichtliche
// Kodierungen, die oben nicht genannt sind, liegen außerhalb der automatischen Garantie und werden durch die
// Prüfung des Product Owners abgedeckt. Bekannte Grenzen:
// - entpackt werden nur gzip, zlib-Datenströme in PDF (nach Inhalt, beschädigte so weit wie möglich) und
//   komprimierte PNG-Textblöcke; zip, 7z, xz, bzip2, zstd und rar meldet der Scan als nicht lesbar
//   (unreadable-encoding), ebenso mehr als MAX_PDF_STREAMS Datenströme, mehr als MAX_PDF_WALK_BYTES Lesestrecke
//   für Ströme, die bis "endstream" nicht entpackbar sind, Daten über dem Budget von 1 MB je Blob und
//   ein Format oder Base64, das jenseits von MAX_DEPTH noch zu lesen wäre. Freigabe nach Prüfung nur über
//   pii-large-blobs.json (Blob-SHA);
// - ein zlib-Strom, der gleich am Anfang beschädigt ist oder ein Wörterbuch verlangt (FDICT), ergibt nichts und
//   bleibt still (Leser öffnen ihn nicht);
// - Base64-Läufe, die keinen Text ergeben, werden als Binärdaten gelesen (strenge Regeln, etwa ein Bild als data-URI);
// - Polyglott-Dateien: gelesen werden PNG an Byte 0 und PDF im Kopffenster; andere Formate nur als Blob mit Text;
// - Adressen in der Platzhalter-Domain .invalid gelten als Platzhalter und werden nicht gemeldet;
// - Prosa mit einer Ortsbezeichnung und einer Zahl kann ein Fehlalarm sein (Straßenendung mit Zahl ohne Adresskontext);
// - PDF-Datenströme ohne zlib-Kopf (etwa Bilder, ASCII85, LZW) werden roh gelesen.
//
// "--pr-meta" prüft statt der Historie die Umgebungsvariablen PR_TITLE, PR_BODY, PR_HEAD_REF und PR_BASE_REF
// (Titel, Beschreibung und Branch-Namen eines Pull Requests) mit denselben Regeln und Erlaubnissen.
// Exit-Codes: 0 kein Treffer, 1 Treffer oder übergroßer Blob, 2 Eingabe- oder Git-Fehler.
// Treffer werden gekürzt ausgegeben: zwei Zeichen, dann "…".
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { constants as zlibConstants, gunzipSync, inflateRawSync, inflateSync } from 'node:zlib';
import { isEntrypoint } from './coverage-lib.mjs';
import { parseStrict } from './strict-json.mjs';

export const EXIT_OK = 0;
export const EXIT_VIOLATION = 1;
export const EXIT_INPUT = 2;
export const MAX_BLOB_BYTES = 5 * 1024 * 1024;
/** Obergrenze dekodierter Base64-Bytes je Blob (über alle Lesarten zusammen). */
export const MAX_DECODED_BYTES = 1024 * 1024;
const GIT_MAX = 512 * 1024 * 1024;
/** Liste geprüfter großer Blobs (im Stand HEAD). */
export const LARGE_ALLOWLIST_FILE = 'pii-large-blobs.json';

/**
 * Benannte Entitäten für Leerräume, Wortverbinder, das At-Zeichen und den Zeilenumbruch (Schlüssel klein
 * geschrieben). Zeilenumbruch ist kein Trennzeichen: "NewLine" wird zu einem Zeilenumbruch, nicht zu Leerraum.
 */
const NAMED_ENTITIES = new Map([
  ['tab', '\t'],
  ['newline', '\n'],
  ['nbsp', ' '],
  ['nonbreakingspace', ' '],
  ['ensp', ' '],
  ['emsp', ' '],
  ['emsp13', ' '],
  ['emsp14', ' '],
  ['numsp', ' '],
  ['puncsp', ' '],
  ['thinsp', ' '],
  ['thinspace', ' '],
  ['hairsp', ' '],
  ['verythinspace', ' '],
  ['thickspace', '  '],
  ['mediumspace', ' '],
  ['nobreak', '⁠'],
  ['negativethinspace', '​'],
  ['negativemediumspace', '​'],
  ['negativethickspace', '​'],
  ['negativeverythinspace', '​'],
  ['zerowidthspace', '​'],
  ['zwj', '‍'],
  ['zwnj', '‌'],
  ['shy', '­'],
  ['commat', '@'],
  ['period', '.'],
  ['lowbar', '_'],
  ['hyphen', '-'],
  ['dash', '-'],
  ['percnt', '%'],
  ['plus', '+'],
  ['num', '#'],
  ['equals', '='],
  ['colon', ':'],
  ['sol', '/'],
  ['bsol', '\\'],
  ['apos', "'"],
  ['quot', '"'],
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
]);
// Längere Namen zuerst, damit "emsp13" nicht als "emsp" und "thinspace" nicht als "thinsp" gelesen wird.
const NAMED_RE = new RegExp(
  `&(${[...NAMED_ENTITIES.keys()].sort((a, b) => b.length - a.length).join('|')});?`,
  'gi',
);
const JS_U_BRACE_RE = /\\u\{([0-9a-fA-F]{1,6})\}/g;
const JS_U_RE = /\\u([0-9a-fA-F]{4})/g;
const JS_X_RE = /\\x([0-9a-fA-F]{2})/g;
const AT_WORD_RE = /(?<=[\p{L}\p{N}_])[\p{Zs}\t]+at[\p{Zs}\t]+(?=[\p{L}\p{N}_])/giu;
// Leerraum: alle Zs-Zeichen und der Tabulator werden zu einem Leerzeichen.
const SPACE_RE = /[\p{Zs}\t]/gu;
// Alle Formatzeichen (Cf: ZWSP U+200B, Wortverbinder U+2060, BOM U+FEFF, Weiche Trennung U+00AD, ZWJ, ZWNJ,
// Richtungszeichen) entfallen ersatzlos. Als Leerzeichen würden sie Adressen zerteilen: eine Adresse mit Formatzeichen vor dem At-Zeichen bliebe
// sonst unentdeckt. Ein Formatzeichen zwischen Straße und Hausnummer bleibt ein Treffer, weil die Hausnummer
// ohne Leerraum zulässig ist. Die Kehrseite: ein Formatzeichen mitten in einem Wort verbindet die Wörter.
const FORMAT_RE = /\p{Cf}/gu;

/** Gültige Unicode-Codepunkte werden zum Zeichen, andere bleiben unverändert. */
const codePoint = (n, original) => (n <= 0x10ffff ? String.fromCodePoint(n) : original);

/**
 * Normalisiert einen Text in fester Reihenfolge: NFKC, JS-Escapes (\uXXXX, \u{…}, \xXX), numerische und
 * benannte Entitäten, Prozentkodierung für "@" und Leerzeichen, "[at]" / "(at)" / " at " zwischen Wortzeichen,
 * danach Leerraum als Leerzeichen und alle Formatzeichen (Cf) ersatzlos.
 */
export function normalize(text) {
  return text
    .normalize('NFKC')
    .replace(JS_U_BRACE_RE, (m, hex) => codePoint(parseInt(hex, 16), m))
    .replace(JS_U_RE, (m, hex) => codePoint(parseInt(hex, 16), m))
    .replace(JS_X_RE, (m, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#[xX]([0-9a-fA-F]+);?/g, (m, hex) => codePoint(parseInt(hex, 16), m))
    .replace(/&#(\d+);?/g, (m, dec) => codePoint(parseInt(dec, 10), m))
    .replace(NAMED_RE, (m, name) => NAMED_ENTITIES.get(name.toLowerCase()))
    .replace(/%40/gi, '@')
    .replace(/%20/gi, ' ')
    .replace(/\[at\]|\(at\)/gi, '@')
    .replace(AT_WORD_RE, '@')
    .replace(SPACE_RE, ' ')
    .replace(FORMAT_RE, '');
}

/**
 * UTF-32-Text (je 4 Bytes ein Codepunkt). Ungültige Codepunkte (über U+10FFFF, Ersatzbereich) werden zu U+FFFD.
 * Ein Rest von 1 bis 3 Bytes am Ende zählt nicht.
 */
export function utf32(buf, bigEndian) {
  const end = buf.length - (buf.length % 4);
  let out = '';
  for (let i = 0; i < end; i += 4) {
    const n = bigEndian ? buf.readUInt32BE(i) : buf.readUInt32LE(i);
    out += n <= 0x10ffff && (n < 0xd800 || n > 0xdfff) ? String.fromCodePoint(n) : '�';
  }
  return out;
}

/** Die sechs Lesarten eines Blobs. UTF-16BE entsteht durch Vertauschen der Bytes (gerade Länge). */
export function variants(buf) {
  const even = buf.subarray(0, buf.length - (buf.length % 2));
  return [
    buf.toString('utf8'),
    buf.toString('utf16le'),
    Buffer.from(even).swap16().toString('utf16le'),
    buf.toString('latin1'),
    utf32(buf, false),
    utf32(buf, true),
  ];
}

const UTF8_LOSSY_WHOLE = new TextDecoder('utf-8');
const UTF16LE_LOSSY = new TextDecoder('utf-16le');
/** Zeichen, die in Text als druckbar gelten (Buchstaben, Ziffern, Satzzeichen, Symbole, Leerraum). */
// Auch Kombinationszeichen (\p{M}, etwa NFD-Akzente, Variantenselektoren) und Formatzeichen (\p{Cf}, etwa ZWJ in
// Emoji-Folgen) gehören zu Text.
const PRINTABLE_RE = /[\p{L}\p{M}\p{N}\p{P}\p{S}\p{Zs}\p{Cf}\t\r\n]/gu;

/**
 * Dekodierter Text, wenn der Inhalt gültiges UTF-8 oder UTF-16 ist und mindestens 90 % der Zeichen druckbar sind.
 * Sonst null (Binärdaten werden nicht gescannt).
 */
// Lateinisch: Zeichen bis U+024F ohne Steuerzeichen (Leerzeichen bis Latin Extended-B).
const LATIN_RE = /[\t\n\r\u0020-\u024f]/g;

export function decodedText(buf) {
  // Ohne Ausnahmen (schneller bei vielen ungültigen Läufen): ungültige Folgen werden zu U+FFFD und verwerfen.
  // Erst UTF-8, dann UTF-16LE: UTF-16-Text ist meist auch gültiges UTF-8 (mit NUL-Zeichen), aber nicht druckbar.
  // Zufällige Bytes ergeben als UTF-16 oft "Buchstaben" (etwa CJK). UTF-16 zählt daher nur mit mindestens 60 %
  // lateinischen Zeichen oder mit der Struktur von UTF-16 (NUL-Bytes fast nur an jeder zweiten Stelle, siehe
  // utf16Structured): so bleibt auch chinesischer oder russischer UTF-16-Text Text.
  const candidates = [[UTF8_LOSSY_WHOLE.decode(buf), 0]];
  if (buf.length % 2 === 0)
    candidates.push([UTF16LE_LOSSY.decode(buf), utf16Structured(buf) ? 0 : 0.6]);
  for (const [text, minLatin] of candidates) {
    if (text.length === 0 || text.includes('\uFFFD')) continue;
    // Anteile je Codepunkt: ein Emoji ist ein Zeichen, auch wenn es zwei UTF-16-Einheiten belegt.
    const n = codePoints(text);
    const printable = (text.match(PRINTABLE_RE) ?? []).length;
    const latin = (text.match(LATIN_RE) ?? []).length;
    if (printable / n >= 0.9 && latin / n >= minLatin) return text;
  }
  return null;
}

/** Anzahl der Codepunkte (Ersatzpaare zählen einmal). */
export function codePoints(text) {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0xdc00 || c > 0xdfff) n++;
  }
  return n;
}

/**
 * UTF-16-Struktur: mindestens zwei NUL-Bytes (ASCII-Zeichen, Ziffern, Leerzeichen in UTF-16), und mindestens
 * 75 % davon liegen auf derselben Bytestelle (gerade oder ungerade; Zeichen wie U+4E00 tragen ein NUL auf der
 * anderen Stelle). Bei zufälligen Bytes sind NUL etwa gleich verteilt;
 * kurze Zufallsdaten, die das zufällig erfüllen, scheitern an der Prüfung auf druckbaren Text in decodedText.
 */
export function utf16Structured(buf) {
  let even = 0;
  let odd = 0;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] === 0) {
      if (i % 2 === 0) even++;
      else odd++;
    }
  }
  const nuls = even + odd;
  return nuls >= 2 && Math.max(even, odd) >= 0.75 * nuls;
}

/** Base64-Läufe ab 16 Zeichen (auch in data:-URIs). Standard- und URL-Alphabet. */
const BASE64_RE = /[A-Za-z0-9+/_-]{16,}={0,2}/g;

/**
 * Anzahl führender Zeichen eines Laufs, die vor dem Dekodieren wegfallen. Hängt ein Präfix beliebiger Länge aus
 * Base64-Zeichen an einem Base64-Text, stimmt nach einer dieser vier Verschiebungen die Ausrichtung; der restliche
 * Präfix ergibt nur Müllbytes am Anfang, die lossyText abschneidet.
 */
export const BASE64_SHIFTS = [0, 1, 2, 3];

const UTF8_LOSSY = new TextDecoder('utf-8');
/** Nicht druckbar: Steuer- und Formatzeichen, einzelne Surrogate und das Ersatzzeichen für ungültiges UTF-8. */
const NON_PRINTABLE_RE = /[^\p{L}\p{M}\p{N}\p{P}\p{S}\p{Zs}\p{Cf}\t\r\n]|\uFFFD/u;
/** Höchstens so viele Zeichen Müll am Anfang (Präfix bis 32 Base64-Zeichen) und am Ende (Rest bis 3 Zeichen). */
export const LOSSY_HEAD = 32;
export const LOSSY_TAIL = 4;
/**
 * Text aus fehlertolerant dekodiertem UTF-8: Müll nur am Rand wird abgeschnitten (bis LOSSY_HEAD Zeichen vorn,
 * bis LOSSY_TAIL hinten). Der Rest muss mindestens 8 Zeichen lang und vollständig druckbar sein, sonst null.
 * So bleiben zufällige Bytes (etwa sha512-Prüfsummen in Lockfiles) außen vor: dort ist Müll überall.
 */
export function lossyText(buf) {
  const t = UTF8_LOSSY.decode(buf);
  let start = 0;
  for (let i = 0; i < Math.min(LOSSY_HEAD, t.length - LOSSY_TAIL); i++)
    if (NON_PRINTABLE_RE.test(t[i])) start = i + 1;
  let end = t.length;
  for (let i = t.length - 1; i >= Math.max(start, t.length - LOSSY_TAIL); i--) {
    if (NON_PRINTABLE_RE.test(t[i])) end = i;
  }
  const body = t.slice(start, end);
  return body.length >= 8 && !NON_PRINTABLE_RE.test(body) ? body : null;
}

/** Mindestlänge eines Base64-Laufs (Zeichen), dessen Bytes ohne Textlesart als Binärdaten weiter gescannt werden. */
export const MIN_BINARY_RUN = 64;

const B64_LINE_RE = /^[ \t]*([A-Za-z0-9+/_-]+={0,2})[ \t]*$/;

/**
 * Base64-Läufe eines Textes. Umbrochene Kodierung (MIME, PEM: feste Zeilenbreite) wird zusammengefügt: Endet ein
 * Lauf am Zeilenende, folgen Zeilen nur aus Base64-Zeichen mit der Breite der zweiten Zeile (mindestens 16), die
 * letzte darf kürzer sein. Ein Lauf mit "=" am Ende schließt den Block.
 */
export function base64Runs(text) {
  const runs = [];
  let block = null;
  const flush = () => {
    if (block !== null) runs.push(block.parts.join(''));
    block = null;
  };
  for (const line of text.split(/\r?\n/)) {
    if (block !== null) {
      const m = B64_LINE_RE.exec(line);
      const seg = m?.[1];
      const width = block.width ?? seg?.length;
      if (
        seg !== undefined &&
        seg.length <= width &&
        (block.width !== undefined || seg.length >= 16)
      ) {
        block.parts.push(seg);
        block.width = width;
        if (seg.length < width || seg.endsWith('=')) flush();
        continue;
      }
      flush();
    }
    const matches = [...line.matchAll(BASE64_RE)];
    for (const [k, m] of matches.entries()) {
      const last = k === matches.length - 1 && m.index + m[0].length === line.trimEnd().length;
      if (last && !m[0].endsWith('=')) block = { parts: [m[0]], width: undefined };
      else runs.push(m[0]);
    }
  }
  flush();
  return runs;
}

/** Formatköpfe in Base64-Schreibweise: gzip, PDF, PNG, JPEG, zip. */
const B64_MAGIC = ['H4sI', 'JVBERi0', 'iVBORw0KGgo', '/9j/', 'UEsDB'];

/** Köpfe der Formate, die der Scan erkennt (entpackt, roh liest oder als nicht lesbar meldet). */
const KNOWN_MAGIC = ['1f8b08', '255044462d', '89504e470d0a1a0a', 'ffd8ff'];
const hasKnownMagic = (buf) =>
  [...KNOWN_MAGIC, ...UNREADABLE_MAGIC.map(([, hex]) => hex)].some((hex) =>
    startsWithHex(buf, hex),
  );

/**
 * Dekodiert die Base64-Läufe eines Textes (Standard und URL-Alphabet, je Ausrichtung nach BASE64_SHIFTS).
 * texts: Lesarten, die die Prüfung von decodedText oder lossyText bestehen. binaries: Läufe ohne jede Textlesart,
 * ab MIN_BINARY_RUN Zeichen oder mit dem Kopf eines bekannten Formats (in jeder Ausrichtung, etwa ein Bild oder
 * eine PDF als data-URI, auch ein kurzes gzip); sie werden als Binärdaten gescannt.
 * Das Budget (budget.used) zählt jeden Lauf einmal je Blob, auch wenn er in mehreren Lesarten (UTF-8, Latin-1 …)
 * vorkommt (budget.seen). overflow: das Budget reichte nicht für alle Läufe; der Scan meldet das (fail closed).
 */
export function base64Payloads(text, budget, depth = 0) {
  const out = { texts: [], lossy: [], binaries: [], overflow: false };
  budget.seen ??= new Map();
  for (const run0 of base64Runs(text)) {
    // Derselbe Lauf zählt nur einmal, außer er kommt flacher vor als beim ersten Mal (dort reicht die Tiefe weiter).
    if (budget.seen.has(run0) && budget.seen.get(run0) <= depth) continue;
    budget.seen.set(run0, depth);
    // Das Budget zählt je Lauf einmal die Länge der Nutzlast, aber nur für Läufe, die Text oder Binärdaten zum
    // Weiterlesen liefern (Bezeichner, Pfade und Hashes unter 64 Zeichen kosten nichts). Das Dekodieren selbst bleibt linear.
    const size = Math.ceil((run0.length * 3) / 4);
    const charge = () => {
      if (budget.used + size > MAX_DECODED_BYTES) {
        out.overflow = true;
        return false;
      }
      budget.used += size;
      return true;
    };
    let found = false;
    let binary = null;
    // Bekannte Formatköpfe in Base64 auch nach einem Vorspann im Lauf (etwa "xxxxH4sI…" für gzip).
    const at = B64_MAGIC.map((m) => run0.indexOf(m)).filter((k) => k > 3 && k < 64);
    if (at.length > 0) binary = Buffer.from(run0.slice(Math.min(...at)), 'base64');
    for (const shift of BASE64_SHIFTS) {
      const run = run0.slice(shift);
      for (const enc of ['base64', 'base64url']) {
        const buf = Buffer.from(run, enc);
        // Text mit Müll nur am Rand (Präfix, Rest) und zusätzlich gültiger Text als Ganzes, etwa UTF-16.
        // Müllbytes können zufällig gültiges UTF-16 ergeben, daher reicht dieses allein nicht.
        // Nur verschoben (mit Müll am Rand) lesbarer Text gilt als unsicher: Er bekommt die strengen Regeln, sonst
        // ergeben Zufallsbytes (etwa sha512-Prüfsummen) Fehlalarme.
        for (const [t, list] of [
          [lossyText(buf), out.lossy],
          [decodedText(buf), out.texts],
        ]) {
          if (t !== null) {
            if (!found && !charge()) return out;
            list.push(t);
            found = true;
          }
        }
        if (binary === null && hasKnownMagic(buf)) binary = buf;
      }
    }
    if (found) continue;
    if (binary === null && run0.length >= MIN_BINARY_RUN) {
      binary = Buffer.from(run0, /[-_]/.test(run0) ? 'base64url' : 'base64');
    }
    if (binary !== null) {
      if (!charge()) return out;
      out.binaries.push(binary);
    }
  }
  return out;
}

/** Nur die Textlesarten der Base64-Läufe (siehe base64Payloads). */
export const base64Texts = (text, budget) => {
  const p = base64Payloads(text, budget);
  return [...p.lossy, ...p.texts];
};

/** Bis zu so vielen Bytes Vorspann darf vor dem PDF-Kopf stehen. */
export const PDF_HEADER_WINDOW = 1024;
/** zlib-Kopf (RFC 1950): Methode 8 (deflate), Fenster bis 32 KB, Prüfbits. */
export const isZlibHeader = (b) =>
  b.length >= 2 && (b[0] & 0x0f) === 8 && b[0] >> 4 <= 7 && (b[0] * 256 + b[1]) % 31 === 0;

/** Höchstzahl der Datenströme einer PDF, die der Scan liest; mehr ist nicht lesbar. */
export const MAX_PDF_STREAMS = 1000;
/**
 * Höchstens so viele Eingabe-Bytes liest der Scan je Blob für Ströme, die sich bis "endstream" nicht entpacken lassen
 * und deshalb ab ihrem Anfang bis zum Blobende gelesen werden (gezählt wird je Strom die Länge ab Stromanfang).
 */
export const MAX_PDF_WALK_BYTES = 16 * 1024 * 1024;

/** Kopf komprimierter oder verpackter Formate, deren Inhalt der Scan nicht entpacken kann. */
export const UNREADABLE_MAGIC = [
  ['zip', '504b0304'],
  ['7z', '377abcaf271c'],
  ['xz', 'fd377a585a00'],
  ['bzip2', '425a68'],
  ['zstd', '28b52ffd'],
  ['rar', '526172211a07'],
];
const startsWithHex = (buf, hex) => buf.subarray(0, hex.length / 2).toString('hex') === hex;

/**
 * Entpackt mit einer Obergrenze aus dem Budget. Ergebnis: die Bytes, 'budget' (Grenze erreicht) oder 'corrupt'.
 * Auch ein Fehlschlag kostet Budget (chargeLen, Standard: die Länge der Eingabe), damit viele defekte Datenströme die
 * Laufzeit nicht unbegrenzt erhöhen.
 */
function inflateBounded(fn, data, budget, chargeLen = data.length) {
  const left = MAX_DECODED_BYTES - budget.used;
  if (left <= 0) return 'budget';
  try {
    const out = fn(data, { maxOutputLength: left });
    budget.used += out.length;
    return out;
  } catch (err) {
    budget.used += Math.min(chargeLen, left);
    return err?.code === 'ERR_BUFFER_TOO_LARGE' || err instanceof RangeError ? 'budget' : 'corrupt';
  }
}

/** Komprimierte Textblöcke einer PNG-Datei (zTXt, iTXt mit Kompression), entpackt; nicht entpackbar: null. */
function pngTexts(buf, budget) {
  const out = [];
  let pos = 8;
  while (pos + 12 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, Math.min(pos + 8 + len, buf.length));
    pos += 12 + len;
    let compressed = null;
    if (type === 'zTXt') {
      const nul = data.indexOf(0);
      if (nul !== -1) compressed = data.subarray(nul + 2);
    } else if (type === 'iTXt') {
      const nul = data.indexOf(0);
      if (nul !== -1 && data[nul + 1] === 1) {
        let p = data.indexOf(0, nul + 3);
        if (p !== -1) p = data.indexOf(0, p + 1);
        if (p !== -1) compressed = data.subarray(p + 1);
      }
    }
    if (compressed !== null) {
      const text = inflateBounded(inflateSync, compressed, budget);
      if (typeof text === 'string') return null;
      out.push(text);
    }
  }
  return out;
}

/**
 * Inhalte eines Binär-Blobs, die der Scan zusätzlich lesen muss: entpacktes gzip, die Flate-Datenströme einer PDF,
 * die komprimierten Textblöcke einer PNG. unreadable nennt ein Format, das sich nicht entpacken lässt (zip, 7z …,
 * oder das Budget ist erschöpft); der Scan meldet es (fail closed).
 */
export function expandBinary(buf, budget) {
  const unreadable = UNREADABLE_MAGIC.find(([, hex]) => startsWithHex(buf, hex));
  if (unreadable) return { parts: [], unreadable: unreadable[0] };
  // gzip: Kopf 1f 8b, Methode 8 (deflate), reservierte Bits im Flag-Byte null.
  if (startsWithHex(buf, '1f8b08') && buf.length > 3 && (buf[3] & 0xe0) === 0) {
    const out = inflateBounded(gunzipSync, buf, budget);
    return typeof out === 'string'
      ? { parts: [], unreadable: 'gzip' }
      : { parts: [out], unreadable: null };
  }
  // PNG an Byte 0 und eine PDF im Kopffenster werden beide gelesen (auch eine PNG-PDF-Polyglott-Datei).
  const parts = [];
  if (startsWithHex(buf, '89504e470d0a1a0a')) {
    const texts = pngTexts(buf, budget);
    if (texts === null) return { parts: [], unreadable: 'png-ztxt' };
    parts.push(...texts);
  }
  // Der PDF-Kopf darf nach bis zu 1024 Bytes stehen (Leser dulden Vorspann wie BOM oder Zeilenumbruch).
  if (buf.subarray(0, PDF_HEADER_WINDOW + 5).indexOf('%PDF-') !== -1) {
    const pdf = pdfStreams(buf, budget);
    parts.push(...pdf.parts);
    if (pdf.unreadable) return { parts, unreadable: pdf.unreadable };
  }
  return { parts, unreadable: null };
}

/**
 * Datenströme einer PDF. Das Wörterbuch wird nicht ausgewertet (Escapes, Zeichenketten und Filterketten machen es
 * unzuverlässig): Jeder Strom mit zlib-Kopf (nach höchstens 2 Leerraum-Bytes) wird entpackt. Ein beschädigter Strom
 * wird so weit gelesen, wie er sich entpacken lässt; Leser lehnen ihn ohnehin ab, ein roter Scan wäre dort nur ein
 * Fehlalarm (zufällige Rohdaten mit zlib-ähnlichem Kopf). Ströme ohne zlib-Kopf (Bilder, roher Inhalt, andere
 * Filter) werden mit dem Blob roh gelesen und kosten kein Budget. "stream" darf mit CR, LF oder CRLF enden; fehlt
 * "endstream", reicht ein Strom bis zum Ende des Blobs, und die Suche nach weiteren Strömen geht weiter. Die Laufzeit ist begrenzt durch MAX_PDF_STREAMS Ströme,
 * das Budget der Ausgabe (MAX_DECODED_BYTES) und die Lesestrecke (MAX_PDF_WALK_BYTES).
 */
function pdfStreams(buf, budget) {
  const parts = [];
  const text = buf.toString('latin1');
  let count = 0;
  // Positionen von "endstream" einmal sammeln; der Zeiger läuft mit (linear statt einer Suche je Strom).
  const ends = [...text.matchAll(/endstream/g)].map((e) => e.index);
  let e = 0;
  for (const m of text.matchAll(/(?<![A-Za-z])stream[ \t]*(?:\r\n|\r|\n)/g)) {
    let start = m.index + m[0].length;
    while (e < ends.length && ends[e] < start) e += 1;
    const endAt = e < ends.length ? ends[e] : -1;
    const end = endAt === -1 ? buf.length : endAt;
    if (++count > MAX_PDF_STREAMS) return { parts, unreadable: 'pdf-streams' };
    for (let k = 0; k < 2 && /[\r\n \t]/.test(text[start] ?? ''); k++) start += 1;
    const data = buf.subarray(start, end);
    if (isZlibHeader(data)) {
      // Zuerst nur bis "endstream" entpacken: Das reicht für gewöhnliche Ströme und kostet bei Fehlschlag einmal die
      // Stromlänge. Scheitert das, steht vielleicht ein wörtliches "endstream" mitten in den komprimierten Daten. Dann
      // bis zum Ende des Blobs lesen (zlib endet an seinem eigenen Ende): streng, dann roh ohne Prüfsumme und ohne
      // Abschluss. Diese Läufe kosten bei Fehlschlag kein Budget mehr, ihre Eingabe zählt aber gegen
      // MAX_PDF_WALK_BYTES (darüber: pdf-budget). Zuletzt die Teilentpackung derselben Quelle (bis
      // "endstream" oder bis zum Blobende); scheitert sie an einem Datenfehler, das längste Anfangsstück, das sich noch
      // entpacken lässt (Node verwirft sonst alles).
      const partial = (d, o) => inflateSync(d, { ...o, finishFlush: zlibConstants.Z_SYNC_FLUSH });
      const rawPartial = (d, o) =>
        inflateRawSync(d, { ...o, finishFlush: zlibConstants.Z_SYNC_FLUSH });
      let out = inflateBounded(inflateSync, data, budget);
      // Quelle der Teilentpackung: bis "endstream", oder nach gescheitertem Versuch bis zum Blobende.
      let src = data;
      if (out === 'corrupt' && endAt !== -1) {
        src = buf.subarray(start);
        budget.walk = (budget.walk ?? 0) + src.length;
        if (budget.walk > MAX_PDF_WALK_BYTES) return { parts, unreadable: 'pdf-budget' };
        out = inflateBounded(inflateSync, src, budget, 0);
        if (out === 'corrupt') out = inflateBounded(rawPartial, src.subarray(2), budget, 0);
      }
      if (out === 'corrupt') out = inflateBounded(partial, src, budget, 0);
      if (out === 'corrupt')
        out = inflateBounded(partial, readablePrefix(partial, src, budget), budget, 0);
      if (out === 'budget') return { parts, unreadable: 'pdf-budget' };
      if (typeof out !== 'string') parts.push(out);
    }
  }
  return { parts, unreadable: null };
}

/**
 * Längstes Anfangsstück von data, das sich ohne Fehler teilweise entpacken lässt (Binärsuche, höchstens etwa
 * log2(Länge) Versuche, je durch das Restbudget begrenzt). Ein Anfangsstück vor einem Datenfehler entpackt fehlerfrei,
 * jedes längere ab dem Fehler nicht. Erreicht ein Versuch das Budget, zählt das als lesbar: Der Aufrufer meldet dann
 * pdf-budget. Die Versuche selbst kosten kein Budget.
 */
function readablePrefix(fn, data, budget) {
  const left = Math.max(MAX_DECODED_BYTES - budget.used, 1);
  let lo = 0;
  let hi = data.length;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    try {
      fn(data.subarray(0, mid), { maxOutputLength: left });
      lo = mid;
    } catch (err) {
      if (err?.code === 'ERR_BUFFER_TOO_LARGE' || err instanceof RangeError) lo = mid;
      else hi = mid;
    }
  }
  return data.subarray(0, lo);
}

/** Regel für Inhalte, die der Scan nicht lesen kann; freigeben nur über pii-large-blobs.json (Blob-SHA). */
export const UNREADABLE_RULE = 'unreadable-encoding';

/** Lokalteil (auch in Anführungszeichen), At-Zeichen, Domain mit Endung. */
// Der Beginn muss an einer Trennstelle liegen (Lookbehind), und ein At-Zeichen zählt nicht als Trennstelle:
// sonst beginnt der Abgleich bei "a@a@a@…" an jedem Lokalteil neu, was bei großen Blobs quadratisch dauert.
// Der früheste Treffer beginnt ohnehin am Wortanfang, daher bleibt das Ergebnis gleich ("x@kontakt@…" ist ein Treffer ab "x").
const EMAIL_RE =
  /(?<![^\s<>()[\],;:"])(?:[^\s@<>()[\],;:"]+|"[^"\n]+")@[\p{L}0-9._%+@-]*\.\p{L}{2,}/gu;
/** Erlaubte Adressen (vollständig verankert): Organisation, Platzhalter-Domain, Logo-Dateinamen mit reinem Präfix. */
const ALLOWED_EMAIL = [
  // Die Organisationsadresse gilt ohne Beachtung der Groß- und Kleinschreibung.
  /^kontakt@terramag\.eu$/i,
  /^[a-z0-9._-]+@example\.invalid$/,
  /^(?:logo|icon|hero|favicon|banner|og|bg|apple-touch-icon)@[1-4]x\.(?:png|jpe?g|webp|gif|svg|avif)$/,
  // Ein einzelnes führendes Anführungs- oder Backtick-Zeichen vor einer erlaubten Adresse (wie in .gitleaks.toml).
  /^[`'"](?:kontakt@terramag\.eu|[a-z0-9._-]+@example\.invalid)$/i,
];
// Adressen der Git-Dienste werden zur Laufzeit aus Teilen zusammengesetzt, damit dieser Quelltext keine
// E-Mail-Literale enthält. Erlaubt sind die beiden exakten Adressen der Dienste (Assistent und Plattform)
// sowie Adressen in den Domains der noreply- und Relay-Dienste, aber nur im Format des Dienstes: bei der
// Plattform "<Nummer>+<Login>", beim Relay zehn Kleinbuchstaben oder Ziffern. Ein Name als Lokalteil zählt.
const GIT_EXACT = new Set(
  [
    ['noreply', 'anthropic.com'],
    ['noreply', 'github.com'],
  ].map((parts) => parts.join('@')),
);
const GIT_DOMAINS = new Map([
  [['users', 'noreply', 'github', 'com'].join('.'), /^\d+\+[a-z0-9-]+$/],
  [['privaterelay', 'appleid', 'com'].join('.'), /^[a-z0-9]{10}$/],
]);

/**
 * true, wenn eine E-Mail-Adresse in Metadaten oder Nachrichten erlaubt ist: die Adressen der Git-Dienste,
 * die Organisation und die Platzhalter-Domain (wie oben). Groß- und Kleinschreibung zählen nicht.
 */
export function metadataAllowed(value) {
  const v = value.toLowerCase();
  const at = v.lastIndexOf('@');
  const local = v.slice(0, at);
  const domain = v.slice(at + 1);
  return (
    GIT_EXACT.has(v) ||
    (GIT_DOMAINS.get(domain)?.test(local) ?? false) ||
    ALLOWED_EMAIL[0].test(value) ||
    ALLOWED_EMAIL[1].test(value)
  );
}

/** Groß-/Kleinschreibung für ein Wort in einem Regex ohne Flag (ß wird auch als SS gelesen). */
function ci(word) {
  const lower = word.replace(/ß/g, '(?:ß|ss)');
  const upper = word.toUpperCase().replace(/SS/g, '(?:SS|ẞ)');
  return `(?:${lower}|${upper})`;
}

// Straßenendungen wie in .gitleaks.toml, dazu "ufer". Mit Kleinbuchstaben-Anfang oder beliebigem Anfang.
// Die Endung steht ganz klein oder ganz groß ("straße", "STRASSE"), nicht gemischt wie "sTr": gemischte Schreibung
// kommt in Adressen nicht vor, wohl aber zufällig in Base64 oder Binärdaten.
const ANY_END = `(?:${['straße', 'strasse'].map(ci).join('|')}|str\\.?|STR\\.?)`;
const UP_END = `(?:${['weg', 'allee', 'platz', 'gasse', 'ring', 'damm', 'ufer'].map(ci).join('|')})`;
const CAP_WORD = '(?:Straße|Strasse|Str\\.?|Weg|Allee|Platz|Gasse|Ring|Damm|Ufer)';
// Straßenname, optional Leerraum und Komma, optional "Nr.", Hausnummer. Der Zeilenumbruch zählt nicht als Leerraum.
// "[ ]*(?:,[ ]*)?" statt "[ ]*,?[ ]*": zwei aneinandergrenzende Leerraumfolgen würden sonst quadratisch backtracken.
const STREET_RE = new RegExp(
  `(?<![\\p{L}\\p{N}_-])(?:\\p{L}[\\p{L}-]*${ANY_END}|\\p{Lu}[\\p{L}-]*${UP_END}|${CAP_WORD})` +
    // Direkt vor der Hausnummer steht ein Trenner (Leerraum, Komma, Punkt, "Nr") oder eine ausgeschriebene
    // Endung ("straße12"); sonst träfe zufälliger Base64-Text wie "…Str9H…".
    '[ ]*(?:,[ ]*)?(?:[Nn][Rr]\\.?[ ]*)?(?<=[ ,.]|[Nn][Rr]|ße|sse|SSE|ẞE)\\d{1,4}[a-zA-Z]?(?![\\p{L}\\p{N}])',
  'gu',
);

/** Treffer eines normalisierten Textes: Regel, Zeile (ab 1) und Wert. */
/**
 * Strenge Formen für Binär-Blobs (Bilder, komprimierte Daten): E-Mail nur in ASCII, Domain in
 * beliebiger Schreibweise, Domainteile mit mindestens zwei Zeichen und einer gängigen Endung (Liste); Straße mit einem Namen aus mindestens vier Buchstaben, Trenner
 * und Nummer. Zufällige Bytes ergeben mit den weiten Regeln laufend Treffer aus Zeichensalat mit einem At-Zeichen. In Text-Blobs gelten
 * die weiten Regeln.
 */
const STRICT_EMAIL_RE =
  /(?<![A-Za-z0-9._%+-])[A-Za-z0-9](?:[A-Za-z0-9._%+-]*[A-Za-z0-9])?@(?:[A-Za-z0-9-]{2,}\.)+(?:de|com|net|org|eu|info|io|at|ch|me|biz|co|uk|fr|nl|it|es|pl|be|lu|li|dk|se|no|fi|cz|online|email|mail|web|app|dev|test|berlin|hamburg|koeln|bayern|nrw|ruhr|saarland|shop|gmbh|ag|ru|ua|us|ca|au|nz|za|in|cn|jp|kr|tw|hk|sg|br|mx|ar|cl|pt|gr|ro|hu|sk|si|hr|rs|bg|lt|lv|ee|ie|is|tr|il|ae|ir|by|kz|edu|gov|mil|int|xyz|top|site|cloud|tech|ai|tv|cc|ws|eu\.com|me\.uk|name|space|vn|live|mobi|to|pro|asia|link|club|store|blog|news|digital|network|world|life|one|family|zone)(?![A-Za-z0-9])/gi;
const STRICT_STREET_RE =
  /(?<![\p{L}\p{N}])[A-ZÄÖÜ][a-zäöüß-]{3,}(?:straße|strasse|str\.|weg|allee|platz|gasse|ring|damm|ufer)(?:[ ]+|,[ ]*|[ ]+[Nn]r\.?[ ]*)\d{1,4}[a-z]?(?![\p{L}\p{N}])/gu;

/**
 * Binär-Blob: weder gültiger Text in UTF-8, UTF-16LE oder UTF-16BE (decodedText) noch Latin-1-Text, also ein
 * NUL-Byte in den ersten 8000 Bytes (wie git) oder als Latin-1 gelesen weniger als 80 % druckbare Zeichen.
 * Text in Latin-1 (Umlaute), in UTF-16 oder mit wenigen Steuerzeichen behält die weiten Regeln; zufällige Bytes
 * liegen bei etwa 75 % und gelten als binär.
 */
export function isBinary(buf) {
  const even = buf.subarray(0, buf.length - (buf.length % 2));
  if (decodedText(buf) !== null || decodedText(Buffer.from(even).swap16()) !== null) return false;
  if (buf.subarray(0, 8000).includes(0)) return true;
  const text = buf.toString('latin1');
  return (text.match(PRINTABLE_RE) ?? []).length < 0.8 * text.length;
}

export function findHits(text, strict = false) {
  const t = normalize(text);
  const hits = [];
  for (const m of t.matchAll(strict ? STRICT_EMAIL_RE : EMAIL_RE)) {
    if (!ALLOWED_EMAIL.some((re) => re.test(m[0]))) {
      hits.push({ rule: 'personal-email', index: m.index, value: m[0] });
    }
  }
  for (const m of t.matchAll(strict ? STRICT_STREET_RE : STREET_RE)) {
    hits.push({ rule: 'street-address', index: m.index, value: m[0] });
  }
  // Zeilen einmal von vorn zählen (Treffer nach Position sortiert): linear statt quadratisch.
  hits.sort((a, b) => a.index - b.index);
  let line = 1;
  let pos = 0;
  return hits.map(({ rule, index, value }) => {
    for (let i = pos; i < index; i++) {
      if (t.charCodeAt(i) === 0x0a) line++;
    }
    pos = index;
    return { rule, line, value };
  });
}

/** Höchste Schachtelung beim Scannen dekodierter oder entpackter Inhalte (Base64 in Text, gzip in Base64 …). */
export const MAX_DEPTH = 4;

/** true, wenn ein Text noch Base64 mit Text- oder Binärlesart enthält (Prüfung an der Tiefengrenze). */
const hasMorePayload = (text) => {
  const p = base64Payloads(text, { used: 0 }, 0);
  return p.texts.length + p.lossy.length + p.binaries.length > 0;
};

/** Formate, die der Scan zum Lesen entpacken müsste (gzip, PDF, PNG und die nicht lesbaren). */
const isContainer = (buf) =>
  ['1f8b08', '255044462d', '89504e470d0a1a0a', ...UNREADABLE_MAGIC.map(([, hex]) => hex)].some(
    (hex) => startsWithHex(buf, hex),
  );

/**
 * Alle Treffer eines Blobs über alle Lesarten, dekodierten Base64-Läufe (auch verschachtelt) und entpackten
 * Inhalte, ohne Doppelungen. Nicht lesbare Inhalte, ein erschöpftes Budget, ein Blob über MAX_BLOB_BYTES und ein
 * Format, das jenseits von MAX_DEPTH noch entpackt werden müsste, ergeben einen Treffer der Regel UNREADABLE_RULE
 * (fail closed). Binärdaten ohne Format jenseits der Tiefe werden noch mit den strengen Regeln gelesen.
 */
export function scanBlob(buf, budget = { used: 0 }, depth = 0) {
  const found = new Map();
  const add = (h) => found.set(`${h.rule}\0${h.line}\0${h.value}`, h);
  if (buf.length > MAX_BLOB_BYTES) {
    add({ rule: UNREADABLE_RULE, line: 1, value: 'size' });
    return [...found.values()];
  }
  const strict = isBinary(buf);
  const vs = variants(buf);
  for (const text of vs) for (const h of findHits(text, strict)) add(h);
  // Formate werden an ihrem Kopf erkannt, auch wenn der Blob als Text gilt (etwa eine PDF mit viel Text).
  const ex = expandBinary(buf, budget);
  if (ex.unreadable) add({ rule: UNREADABLE_RULE, line: 1, value: ex.unreadable });
  const binaries = [...ex.parts];
  // Base64 in Text, auch in dekodiertem Text (Base64 in Base64), bis MAX_DEPTH Ebenen.
  let texts = vs.map((t) => ({ t, d: depth }));
  let overflow = false;
  while (texts.length > 0) {
    const next = [];
    for (const { t, d } of texts) {
      const p = base64Payloads(t, budget, d);
      overflow ||= p.overflow;
      binaries.push(...p.binaries.map((b) => ({ b, d })));
      for (const [x, xs] of [
        ...p.texts.map((x) => [x, strict]),
        ...p.lossy.map((x) => [x, true]),
      ]) {
        for (const h of findHits(x, xs)) add(h);
        if (d + 1 < MAX_DEPTH) next.push({ t: x, d: d + 1 });
        // An der Tiefengrenze: enthält der Text noch Base64 mit Textlesart, ist er nicht vollständig gelesen.
        else if (hasMorePayload(x)) {
          add({ rule: UNREADABLE_RULE, line: 1, value: 'depth' });
        }
      }
    }
    texts = next;
  }
  if (overflow) add({ rule: UNREADABLE_RULE, line: 1, value: 'base64-budget' });
  for (const entry of binaries) {
    const { b, d } = Buffer.isBuffer(entry) ? { b: entry, d: depth } : entry;
    if (d + 1 < MAX_DEPTH) {
      for (const h of scanBlob(b, budget, d + 1)) add(h);
    } else {
      const bv = variants(b);
      for (const text of bv) for (const h of findHits(text, true)) add(h);
      // Ein Format oder weiteres Base64 jenseits der Tiefe wäre noch zu lesen: nicht lesbar (fail closed).
      if (isContainer(b) || bv.some(hasMorePayload))
        add({ rule: UNREADABLE_RULE, line: 1, value: 'depth' });
    }
  }
  return [...found.values()];
}

/** Gekürzte Darstellung eines Treffers: die ersten zwei Zeichen, dann "…". */
export const redact = (value) => `${[...value].slice(0, 2).join('')}…`;

/** Ausgabe von "git cat-file --batch-check='%(objecttype) %(objectname) %(objectsize)'". */
export function parseBatchCheck(text) {
  return text
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      if (line.endsWith(' missing')) throw new Error(`FEHLENDES_OBJEKT: ${line}`);
      const [type, sha, size] = line.split(' ');
      return { type, sha, size: Number(size) };
    });
}

/** Ausgabe von "git cat-file --batch": je Objekt Kopfzeile "<sha> <typ> <größe>", dann der Inhalt und ein Zeilenumbruch. */
export function parseCatFileBatch(buf) {
  const out = [];
  let pos = 0;
  while (pos < buf.length) {
    const nl = buf.indexOf(0x0a, pos);
    if (nl < 0) throw new Error('CAT_FILE_FORMAT: Kopfzeile ohne Zeilenende');
    const [sha, type, sizeText] = buf.toString('utf8', pos, nl).split(' ');
    if (type === 'missing') throw new Error(`FEHLENDES_OBJEKT: ${sha}`);
    const size = Number(sizeText);
    pos = nl + 1;
    out.push({ sha, type, size, data: buf.subarray(pos, pos + size) });
    pos += size + 1;
  }
  return out;
}

/**
 * Commit-Metadaten aus "git log --format=%x00%H%x00%an%x00%ae%x00%cn%x00%ce%x00%B". Jeder Datensatz beginnt mit
 * NUL; Git setzt zwischen den Commits einen Zeilenumbruch, der im Nachrichtenfeld landet.
 */
export function parseCommitMeta(text) {
  const tokens = text.split('\0').slice(1);
  const out = [];
  for (let i = 0; i < tokens.length; i += 6) {
    out.push({
      sha: tokens[i],
      author: tokens[i + 1],
      authorEmail: tokens[i + 2],
      committer: tokens[i + 3],
      committerEmail: tokens[i + 4],
      message: tokens[i + 5],
    });
  }
  return out;
}

/**
 * Pfade je Objekt aus "git rev-list --objects <revs>". Zeilen ohne Objekt-ID zählen nicht. Objekte ohne Pfad
 * (etwa über einen Tag erreichbar) heißen "(ohne Pfad)". Git kürzt Dateinamen mit Zeilenumbruch in dieser
 * Ausgabe; der Blob wird trotzdem vollständig gescannt, nur der angezeigte Pfad ist unvollständig.
 */
export function objectPaths(text) {
  const map = new Map();
  for (const line of text.split('\n')) {
    const m = /^([0-9a-f]{40}|[0-9a-f]{64})(?: (.*))?$/.exec(line);
    if (!m) continue;
    const set = map.get(m[1]) ?? new Set();
    set.add(m[2] ? m[2] : '(ohne Pfad)');
    map.set(m[1], set);
  }
  return map;
}

/** git-Aufruf mit Rohbytes; Optionen stehen vor den Revisionen, Eingabe wird über stdin gegeben. */
function git(args, cwd, input) {
  return execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
    cwd,
    input,
    maxBuffer: GIT_MAX,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

/** Metadaten aller Commits, die von revs erreichbar sind: Nachricht, Namen und E-Mail-Adressen. */
export function scanMetadata(cwd, revs) {
  const log = git(
    ['log', '--no-show-signature', '--format=%x00%H%x00%an%x00%ae%x00%cn%x00%ce%x00%B', ...revs],
    cwd,
  ).toString('utf8');
  const commits = parseCommitMeta(log);
  const findings = [];
  for (const c of commits) {
    const id = `(Commit ${c.sha.slice(0, 7)})`;
    for (const [label, value] of [
      ['Autor-Name', c.author],
      ['Committer-Name', c.committer],
    ]) {
      for (const h of scanBlob(Buffer.from(value))) findings.push({ path: `${id} ${label}`, ...h });
    }
    for (const [label, value] of [
      ['Autor-E-Mail', c.authorEmail],
      ['Committer-E-Mail', c.committerEmail],
    ]) {
      if (value !== '' && !metadataAllowed(value)) {
        findings.push({ path: `${id} ${label}`, rule: 'personal-email', line: 1, value });
      }
    }
    // Adressen der Git-Dienste in Trailern ("Co-Authored-By") zählen nicht.
    for (const h of scanBlob(Buffer.from(c.message))) {
      if (h.rule === 'personal-email' && metadataAllowed(h.value)) continue;
      findings.push({ path: `${id} Nachricht`, ...h });
    }
  }
  return { findings, commits: commits.length };
}

/**
 * Prüft die Liste geprüfter großer Blobs: { "version": 1, "blobs": [{ "sha": "<40 hex>", "reason": "<Text>" }] }.
 * Gibt die Menge der SHAs zurück; wirft bei jeder Abweichung (fail closed).
 */
export function parseLargeAllowlist(text) {
  const v = parseStrict(text);
  const ok =
    typeof v === 'object' &&
    v !== null &&
    !Array.isArray(v) &&
    Object.keys(v).length === 2 &&
    v.version === 1 &&
    Array.isArray(v.blobs);
  if (!ok) throw new Error(`${LARGE_ALLOWLIST_FILE}: erwartet { version: 1, blobs: [...] }`);
  const out = new Set();
  for (const b of v.blobs) {
    const entryOk =
      typeof b === 'object' &&
      b !== null &&
      !Array.isArray(b) &&
      Object.keys(b).length === 2 &&
      typeof b.sha === 'string' &&
      /^[0-9a-f]{40}$/.test(b.sha) &&
      typeof b.reason === 'string' &&
      b.reason.trim().length >= 3;
    if (!entryOk)
      throw new Error(`${LARGE_ALLOWLIST_FILE}: ungültiger Eintrag ${JSON.stringify(b)}`);
    out.add(b.sha);
  }
  return out;
}

/**
 * Liest die Liste geprüfter großer Blobs aus einem Commit (Standard HEAD, nie aus der Arbeitskopie). In Pull
 * Requests setzt die CI PII_ALLOWLIST_REF auf die Basis: Ein PR kann seinen eigenen großen Blob nicht freigeben,
 * der Eintrag muss vorher gemergt sein. Fehlt die Liste, ist sie leer.
 */
export function loadLargeAllowlist(cwd, ref = 'HEAD') {
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(ref))
    throw new Error(`PII_ALLOWLIST_REF ungültig: ${JSON.stringify(ref)}`);
  const listed = git(['ls-tree', '--end-of-options', ref, '--', LARGE_ALLOWLIST_FILE], cwd)
    .toString('utf8')
    .trim();
  if (listed === '') return new Set();
  return parseLargeAllowlist(git(['show', `${ref}:${LARGE_ALLOWLIST_FILE}`], cwd).toString('utf8'));
}

/** Scannt alle Blobs und Commit-Metadaten, die von revs (Standard: HEAD) erreichbar sind. Gibt Treffer, übergroße Blobs und Zählungen zurück. */
export function scanRepo(cwd, revs = ['HEAD'], allowlistRef = 'HEAD') {
  const allowLarge = loadLargeAllowlist(cwd, allowlistRef);
  const paths = objectPaths(git(['rev-list', '--objects', ...revs], cwd).toString('utf8'));
  const ids = [...paths.keys()].map((id) => `${id}\n`).join('');
  const objects = parseBatchCheck(
    git(['cat-file', '--batch-check=%(objecttype) %(objectname) %(objectsize)'], cwd, ids).toString(
      'utf8',
    ),
  ).filter((o) => o.type === 'blob');
  const small = objects.filter((o) => o.size <= MAX_BLOB_BYTES);
  const large = objects.filter((o) => o.size > MAX_BLOB_BYTES);
  const blobs = parseCatFileBatch(
    git(['cat-file', '--batch'], cwd, small.map((o) => `${o.sha}\n`).join('')),
  );
  const findings = [];
  const skipped = [];
  const allowed = [];
  for (const b of blobs) {
    const hits = scanBlob(b.data);
    for (const path of paths.get(b.sha)) {
      for (const h of hits) {
        // Nicht lesbare Inhalte darf der Product Owner nach eigener Prüfung über die Blob-SHA freigeben; echte
        // Treffer (E-Mail, Straße) nie.
        if (h.rule === UNREADABLE_RULE && allowLarge.has(b.sha)) {
          allowed.push({ path, size: b.data.length, sha: b.sha });
        } else {
          findings.push({ path, ...h });
        }
      }
    }
  }
  for (const o of large) {
    const target = allowLarge.has(o.sha) ? allowed : skipped;
    for (const path of paths.get(o.sha)) target.push({ path, size: o.size, sha: o.sha });
  }
  const meta = scanMetadata(cwd, revs);
  return {
    findings: [...findings, ...meta.findings],
    skipped,
    allowed,
    scanned: blobs.length,
    commits: meta.commits,
  };
}

/** CLI-Lauf im Repository cwd. Gibt den Exit-Code zurück; Meldungen gehen an log. */
export function main(log = console, cwd = process.cwd(), revs = ['HEAD'], env = process.env) {
  let result;
  try {
    result = scanRepo(cwd, revs, env.PII_ALLOWLIST_REF || 'HEAD');
  } catch (err) {
    log.error(`EINGABE_UNGUELTIG: ${err.message}`);
    return EXIT_INPUT;
  }
  const { findings, skipped, allowed, scanned, commits } = result;
  // Freigegebene große Blobs sind ungeprüft: Sie stehen zusätzlich sichtbar in der Job-Zusammenfassung.
  if (allowed.length > 0 && env.GITHUB_STEP_SUMMARY) {
    appendFileSync(
      env.GITHUB_STEP_SUMMARY,
      `## Ungeprüfte große Dateien (${LARGE_ALLOWLIST_FILE})\n\n${allowed
        .map((a) => `- Blob ${a.sha}, ${a.size} Bytes`)
        .join('\n')}\n`,
    );
  }
  for (const a of allowed) {
    log.log(
      `PII_SCAN_LARGE_ALLOWED: ${JSON.stringify(a.path)} (${a.size} Bytes, Blob ${a.sha}, geprüft laut ${LARGE_ALLOWLIST_FILE})`,
    );
  }
  for (const s of skipped) {
    log.error(
      `PII_SCAN_SKIPPED_LARGE: ${JSON.stringify(s.path)} (${s.size} Bytes, Grenze ${MAX_BLOB_BYTES} Bytes)`,
    );
  }
  for (const f of findings) {
    log.error(`PII_HIT: ${JSON.stringify(f.path)}:${f.line} ${f.rule} ${redact(f.value)}`);
  }
  if (findings.length + skipped.length > 0) return EXIT_VIOLATION;
  log.log(
    `PII-Scan: 0 Treffer in ${scanned} Blobs und ${commits} Commit-Metadaten (${revs.join(' ')}).`,
  );
  return EXIT_OK;
}

/** Umgebungsvariablen aus dem Pull Request, die "--pr-meta" prüft (Werte über "env:" im Workflow, nie in "run:"). */
export const PR_META_VARS = ['PR_TITLE', 'PR_BODY', 'PR_HEAD_REF', 'PR_BASE_REF'];

/**
 * Treffer in Titel, Beschreibung und Branch-Namen eines Pull Requests. Dieselben Regeln wie beim Blob-Scan; eine
 * Adresse, die in der Metadaten-Erlaubnisliste steht, zählt nicht. Der Titel bildet den Betreff des
 * Merge-Commits, die Beschreibung wird beim Squash-Merge zur Nachricht.
 */
export function scanPrMeta(env) {
  const findings = [];
  for (const name of PR_META_VARS) {
    for (const h of scanBlob(Buffer.from(env[name] ?? ''))) {
      if (h.rule === 'personal-email' && metadataAllowed(h.value)) continue;
      findings.push({ path: name, ...h });
    }
  }
  return findings;
}

/** CLI-Lauf für "--pr-meta": Exit-Code 1 bei Treffern, Meldungen wie beim Blob-Scan (gekürzt). */
export function mainPrMeta(log = console, env = process.env) {
  const findings = scanPrMeta(env);
  for (const f of findings) {
    log.error(`PII_HIT: ${JSON.stringify(f.path)}:${f.line} ${f.rule} ${redact(f.value)}`);
  }
  if (findings.length > 0) return EXIT_VIOLATION;
  log.log(`PII-Scan PR-Metadaten: 0 Treffer in ${PR_META_VARS.join(', ')}.`);
  return EXIT_OK;
}

/** Einstieg der CLI: "--pr-meta" prüft die Pull-Request-Metadaten, sonst der Historien-Scan. */
export function cliMain(argv, env = process.env, log = console, cwd = process.cwd()) {
  // Unbekannte Argumente sind ein Bedienfehler (fail closed): eine ältere Kopie ohne einen Modus darf diesen
  // nicht still durch den Historien-Scan ersetzen.
  const unknown = argv.filter((a) => a !== '--pr-meta');
  if (unknown.length > 0 || argv.length > 1) {
    log.error(`EINGABE_UNGUELTIG: unbekannte Argumente ${JSON.stringify(argv)}`);
    return EXIT_INPUT;
  }
  return argv.length === 1 ? mainPrMeta(log, env) : main(log, cwd, ['HEAD'], env);
}

if (isEntrypoint(import.meta.url)) process.exit(cliMain(process.argv.slice(2)));
