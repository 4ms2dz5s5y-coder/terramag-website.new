// Meta-Prüfung: Findet fehlende Pflichtangaben im <head> einer HTML-Seite. Liefert "META_MISSING: <Angabe>"
// für jede fehlende Angabe; eine vollständige Seite liefert eine leere Liste. Ohne HTML-Parser: Die Seiten
// erzeugt Astro mit doppelten Anführungszeichen, und die Prüfung läuft nur auf diesen Seiten.

/** Pflichtangaben jeder Seite, in dieser Reihenfolge gemeldet. */
export const PFLICHT = [
  'title',
  'description',
  'canonical',
  'og:title',
  'og:image',
  'og:type',
  'favicon',
];

/** Liest die Attribute eines Tags in ein Objekt. */
function attribute(tag) {
  const werte = {};
  for (const [, name, wert] of tag.matchAll(/([\w:-]+)\s*=\s*"([^"]*)"/g)) werte[name] = wert;
  return werte;
}

/** Alle Tags eines Namens (meta oder link) im Dokument. */
function tags(html, name) {
  return (html.match(new RegExp(`<${name}\\b[^>]*>`, 'gi')) ?? []).map(attribute);
}

/** Inhalt eines meta-Tags mit name oder property gleich key; null, wenn es ihn nicht gibt. */
function metaWert(html, key) {
  const tag = tags(html, 'meta').find((a) => a.name === key || a.property === key);
  return tag?.content ?? null;
}

/** href des ersten link-Tags mit der Beziehung rel; null, wenn es ihn nicht gibt. */
function linkWert(html, rel) {
  const tag = tags(html, 'link').find((a) => a.rel === rel);
  return tag?.href ?? null;
}

/** Nur der <head>-Bereich zählt: Ein <title> in einem SVG oder im Inhalt ersetzt keinen Seitentitel. */
function kopf(html) {
  return html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1] ?? '';
}

/** Wert der Angabe, oder null, wenn sie fehlt oder leer ist. */
function wert(html, angabe) {
  let roh;
  if (angabe === 'title') {
    roh = html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? null;
  } else if (angabe === 'description') {
    roh = metaWert(html, 'description');
  } else if (angabe === 'canonical') {
    roh = linkWert(html, 'canonical');
  } else if (angabe === 'favicon') {
    roh = linkWert(html, 'icon');
  } else {
    roh = metaWert(html, angabe);
  }
  return roh !== null && roh.trim() !== '' ? roh : null;
}

/**
 * Liste der fehlenden Pflichtangaben einer Seite. Leer, wenn die Seite vollständig ist.
 * Die Prüfung meldet nur das Vorhandensein; Werte wie die kanonische Adresse prüft der Browser-Test.
 */
export function metaFehler(html) {
  const head = kopf(html);
  return PFLICHT.filter((angabe) => wert(head, angabe) === null).map(
    (angabe) => `META_MISSING: ${angabe}`,
  );
}
