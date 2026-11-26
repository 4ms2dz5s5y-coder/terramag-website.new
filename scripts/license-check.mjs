// Lizenz-Gate: prüft jede Abhängigkeit in package-lock.json (lockfileVersion 3) gegen license-policy.json.
// Lizenzangaben werden als SPDX-Ausdruck gelesen (OR, AND, WITH, Klammern). Fail closed: fehlende,
// unlesbare oder nicht auswertbare Angaben sind Verstöße bzw. Eingabefehler, nie stillschweigend erlaubt.
// Exit-Codes: 0 sauber, 1 Verstöße, 2 Aufruf- oder Eingabefehler.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isEntrypoint } from './coverage-lib.mjs';

export const EXIT_OK = 0;
export const EXIT_VIOLATION = 1;
export const EXIT_INPUT = 2;

const KEYWORDS = new Set(['AND', 'OR', 'WITH']);
const EXCEPTION_FIELDS = ['package', 'version', 'license', 'reason', 'reviewer'];
const TOKEN = /\s*(?:(\()|(\))|([A-Za-z0-9][A-Za-z0-9.+:-]*))/y;

const isObject = (x) => typeof x === 'object' && x !== null && !Array.isArray(x);
const nonEmptyString = (x) => typeof x === 'string' && x.trim() !== '';

/** Zerlegt einen SPDX-Ausdruck in Klammern, Operatoren und Lizenzkennungen. Wirft bei unbekannten Zeichen. */
export function tokenize(text) {
  const src = text.trim();
  const tokens = [];
  let pos = 0;
  while (pos < src.length) {
    TOKEN.lastIndex = pos;
    const m = TOKEN.exec(src);
    if (!m) throw new Error(`unerwartetes Zeichen an Position ${pos}`);
    if (m[1]) tokens.push({ t: '(' });
    else if (m[2]) tokens.push({ t: ')' });
    else tokens.push({ t: 'id', v: m[3] });
    pos = TOKEN.lastIndex;
  }
  return tokens;
}

/**
 * Baut den Syntaxbaum. Rangfolge wie in SPDX: WITH bindet am stärksten, dann AND, dann OR.
 * "X WITH Y" ergibt den Knoten für X. Die Ausnahmeklausel Y wird nur auf Syntax geprüft, nicht bewertet:
 * bewertet wird allein die Basislizenz X.
 */
export function parseSpdx(text) {
  const tokens = tokenize(text);
  let i = 0;
  const isOp = (op) => tokens[i]?.t === 'id' && tokens[i].v === op;

  const atom = () => {
    const tk = tokens[i];
    if (!tk) throw new Error('Ausdruck endet unerwartet');
    if (tk.t === '(') {
      i++;
      const node = orExpr();
      if (tokens[i]?.t !== ')') throw new Error('Klammer wird nicht geschlossen');
      i++;
      return node;
    }
    if (tk.t === 'id' && !KEYWORDS.has(tk.v)) {
      i++;
      return { id: tk.v };
    }
    throw new Error(`unerwartetes Symbol ${tk.v ?? tk.t}`);
  };
  const withExpr = () => {
    const node = atom();
    if (isOp('WITH')) {
      i++;
      const ex = tokens[i];
      if (ex?.t !== 'id' || KEYWORDS.has(ex.v)) throw new Error('WITH ohne Ausnahme');
      i++;
    }
    return node;
  };
  const andExpr = () => {
    let node = withExpr();
    while (isOp('AND')) {
      i++;
      node = { op: 'AND', l: node, r: withExpr() };
    }
    return node;
  };
  const orExpr = () => {
    let node = andExpr();
    while (isOp('OR')) {
      i++;
      node = { op: 'OR', l: node, r: andExpr() };
    }
    return node;
  };

  const root = orExpr();
  if (i !== tokens.length) throw new Error(`unerwartetes Symbol ${tokens[i].v ?? tokens[i].t}`);
  return root;
}

/** Wahr, wenn der Syntaxbaum mit den erlaubten Lizenzen erfüllt ist (OR: eine Seite, AND: beide). */
export function allowedBy(node, allow) {
  if (node.id !== undefined) return allow.includes(node.id);
  if (node.op === 'OR') return allowedBy(node.l, allow) || allowedBy(node.r, allow);
  return allowedBy(node.l, allow) && allowedBy(node.r, allow);
}

/** Paketname aus dem Lockfile-Schlüssel; nimmt das letzte "node_modules/"-Segment (inkl. @scope/name). */
export function packageName(key) {
  const marker = 'node_modules/';
  const i = key.lastIndexOf(marker);
  if (i < 0) return null;
  const name = key.slice(i + marker.length);
  return /^(@[^/]+\/[^/]+|[^@/][^/]*)$/.test(name) ? name : null;
}

/** Liest die Pakete aus einem Lockfile (v3). Wirft bei jeder Abweichung von der erwarteten Form. */
export function readPackages(lock) {
  if (!isObject(lock)) throw new Error('Lockfile ist kein JSON-Objekt');
  if (lock.lockfileVersion !== 3) {
    throw new Error(`lockfileVersion ${lock.lockfileVersion} wird nicht unterstützt (erwartet 3)`);
  }
  if (!isObject(lock.packages)) throw new Error('Lockfile ohne "packages"-Objekt');
  const out = [];
  for (const [key, meta] of Object.entries(lock.packages)) {
    if (key === '') continue;
    // Keine Ausnahme für "link: true": jeder Eintrag wird geprüft (es gibt keine Workspaces, fail closed).
    const name = packageName(key);
    if (name === null) throw new Error(`Paketschlüssel nicht auswertbar: ${key}`);
    if (!isObject(meta) || !nonEmptyString(meta.version)) {
      throw new Error(`Version fehlt bei ${key}`);
    }
    out.push({ name, version: meta.version, license: meta.license });
  }
  return out;
}

/** Prüft die Form der Richtlinie. Gibt die geprüfte Richtlinie zurück oder wirft. */
export function parsePolicy(policy) {
  if (!isObject(policy)) throw new Error('Richtlinie ist kein JSON-Objekt');
  if (
    !Array.isArray(policy.allow) ||
    policy.allow.length === 0 ||
    !policy.allow.every(nonEmptyString)
  ) {
    throw new Error('"allow" muss eine nicht leere Liste nicht leerer Zeichenketten sein');
  }
  if (!Array.isArray(policy.exceptions)) throw new Error('"exceptions" muss eine Liste sein');
  for (const ex of policy.exceptions) {
    if (!isObject(ex) || !EXCEPTION_FIELDS.every((f) => nonEmptyString(ex[f]))) {
      throw new Error(
        'Jede Ausnahme braucht package, version, license, reason und reviewer als Text',
      );
    }
  }
  return { allow: policy.allow, exceptions: policy.exceptions };
}

const isMissing = (license) =>
  license === undefined ||
  license === null ||
  (typeof license === 'string' && license.trim() === '');

/** Ergebnis für ein Paket: null wenn erlaubt, sonst Verstoß mit Code. */
export function checkPackage(pkg, policy) {
  const base = { package: pkg.name, version: pkg.version, license: pkg.license };
  if (isMissing(pkg.license))
    return { code: 'LICENSE_MISSING', ...base, reason: 'keine Lizenzangabe' };
  const excepted = policy.exceptions.some(
    (ex) => ex.package === pkg.name && ex.version === pkg.version && ex.license === pkg.license,
  );
  if (excepted) return null;
  if (typeof pkg.license !== 'string') {
    return { code: 'LICENSE_UNPARSEABLE', ...base, reason: 'Lizenzangabe ist kein Text' };
  }
  let ast;
  try {
    ast = parseSpdx(pkg.license);
  } catch (err) {
    return { code: 'LICENSE_UNPARSEABLE', ...base, reason: err.message };
  }
  return allowedBy(ast, policy.allow)
    ? null
    : { code: 'LICENSE_DENIED', ...base, reason: 'Lizenz nicht erlaubt' };
}

/** Alle Verstöße eines Lockfile-Stands gegen die geprüfte Richtlinie. */
export function evaluate(lock, policy) {
  const failures = [];
  for (const pkg of readPackages(lock)) {
    const f = checkPackage(pkg, policy);
    if (f) failures.push(f);
  }
  return failures;
}

/** Liest "--lock <Datei>" und "--policy <Datei>"; unbekannte oder unvollständige Optionen werfen. */
export function parseArgs(argv) {
  const opts = { lock: 'package-lock.json', policy: 'license-policy.json' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const key = a === '--lock' ? 'lock' : a === '--policy' ? 'policy' : null;
    if (!key) throw new Error(`unbekannte Option ${a}`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--'))
      throw new Error(`${a} braucht einen Dateinamen`);
    opts[key] = value;
    i++;
  }
  return opts;
}

function readJson(file) {
  return JSON.parse(readFileSync(resolve(file), 'utf8'));
}

/** CLI-Lauf. Gibt den Exit-Code zurück; Meldungen gehen nach stdout bzw. stderr. */
export function main(argv) {
  let failures;
  let count;
  try {
    const opts = parseArgs(argv);
    const policy = parsePolicy(readJson(opts.policy));
    const lock = readJson(opts.lock);
    count = readPackages(lock).length;
    failures = evaluate(lock, policy);
  } catch (err) {
    console.error(`EINGABE_UNGUELTIG: ${err.message}`);
    return EXIT_INPUT;
  }
  for (const f of failures) {
    console.error(`${f.code}: ${f.package}@${f.version} (Lizenz: ${f.license}): ${f.reason}`);
  }
  if (failures.length > 0) {
    console.error(`Lizenzprüfung: ${failures.length} Verstoß/Verstöße bei ${count} Paketen`);
    return EXIT_VIOLATION;
  }
  console.log(`Lizenzprüfung: alle ${count} Pakete erfüllen die Richtlinie.`);
  return EXIT_OK;
}

if (isEntrypoint(import.meta.url)) process.exit(main(process.argv.slice(2)));
