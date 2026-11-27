// Strenges JSON für nicht vertrauenswürdige Eingaben: JSON.parse übernimmt bei doppelten Schlüsseln still den
// letzten Wert. Lesende sehen dann etwas anderes als die Prüfung. parseStrict lehnt doppelte Schlüssel ab.
// Erst JSON.parse (gültige Syntax ist danach garantiert), dann ein Durchlauf über den Text, der je Objekt die
// Schlüssel sammelt. Zeichenketten werden mit JSON.parse dekodiert, damit "a" und "a" als gleich gelten.

/** Wirft bei ungültigem JSON (SyntaxError) oder doppeltem Schlüssel in einem Objekt (Error). */
export function parseStrict(text) {
  const value = JSON.parse(text);
  const stack = [];
  let i = 0;
  // Nach "{" oder "," in einem Objekt ist die nächste Zeichenkette ein Schlüssel.
  let expectKey = false;
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      if (expectKey) {
        const key = JSON.parse(text.slice(i, j + 1));
        const keys = stack[stack.length - 1];
        if (keys.has(key)) throw new Error(`doppelter Schlüssel: ${JSON.stringify(key)}`);
        keys.add(key);
        expectKey = false;
      }
      i = j + 1;
      continue;
    }
    if (c === '{') {
      stack.push(new Set());
      expectKey = true;
    } else if (c === '[') {
      stack.push(null);
    } else if (c === '}' || c === ']') {
      stack.pop();
    } else if (c === ',') {
      expectKey = stack[stack.length - 1] instanceof Set;
    }
    i += 1;
  }
  return value;
}
