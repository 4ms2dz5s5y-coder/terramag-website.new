// Auswertung der Cloudflare-Datei _headers (public/_headers). Reine Funktionen ohne Dateizugriff.
// Format: Eine nicht eingerückte Zeile beginnt einen Block (Muster, z. B. "/*"); eingerückte Zeilen
// "Name: Wert" gehören zum Block. Leerzeilen und Kommentare ("#") werden ignoriert.

/** Maskiert alle Zeichen, die in einem regulären Ausdruck eine Bedeutung haben. */
function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Liest den Inhalt einer _headers-Datei.
 * Ergebnis: Liste { pattern, headers: Map<Name, Wert> } in Dateireihenfolge.
 * Wirft einen Fehler, wenn eine Kopfzeile außerhalb eines Blocks steht, kein ":" enthält oder keinen Namen hat.
 */
export function parseHeaders(text) {
  const rules = [];
  let current = null;
  String(text)
    .split(/\r?\n/)
    .forEach((raw, index) => {
      const line = raw.trimEnd();
      const nr = index + 1;
      if (line.trim() === '' || line.trimStart().startsWith('#')) return;
      if (!/^\s/.test(line)) {
        current = { pattern: line.trim(), headers: new Map() };
        rules.push(current);
        return;
      }
      if (current === null) {
        throw new Error(`Zeile ${nr}: Kopfzeile steht außerhalb eines Blocks (kein Muster davor)`);
      }
      const colon = line.indexOf(':');
      if (colon < 0) {
        throw new Error(`Zeile ${nr}: Kopfzeile ohne ":" zwischen Name und Wert`);
      }
      const name = line.slice(0, colon).trim();
      if (name === '') {
        throw new Error(`Zeile ${nr}: Kopfzeile ohne Namen`);
      }
      current.headers.set(name, line.slice(colon + 1).trim());
    });
  return rules;
}

/**
 * Wandelt ein _headers-Muster in einen regulären Ausdruck. "*" passt auf beliebige Zeichen, alles andere
 * steht wörtlich; das Muster muss den ganzen Pfad treffen.
 */
export function patternToRegExp(pattern) {
  return new RegExp(`^${pattern.split('*').map(escapeRegExp).join('.*')}$`);
}

/**
 * Sammelt alle Kopfzeilen der Blöcke, deren Muster den Pfad trifft, in Dateireihenfolge.
 * Ein späterer Block überschreibt denselben Namen. Namen sind case-insensitiv; das Ergebnis nutzt Kleinbuchstaben.
 */
export function headersFor(rules, pathname) {
  const merged = {};
  for (const rule of rules) {
    if (!patternToRegExp(rule.pattern).test(pathname)) continue;
    for (const [name, value] of rule.headers) {
      merged[name.toLowerCase()] = value;
    }
  }
  return merged;
}
