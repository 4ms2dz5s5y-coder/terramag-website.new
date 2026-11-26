// Gemeinsame Hilfen für die Abdeckungsprüfung: lcov lesen, Diff-Hunks lesen, Kennzahlen berechnen.
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Liest einen lcov-Bericht. Ergebnis: Map Dateipfad → { lines: Map<Zeile, Treffer>, branches: [{line, taken}] }. */
export function parseLcov(text) {
  const files = new Map();
  let cur = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('SF:')) {
      const path = line.slice(3);
      cur = files.get(path) ?? { lines: new Map(), branches: [] };
      files.set(path, cur);
    } else if (line === 'end_of_record') {
      cur = null;
    } else if (cur && line.startsWith('DA:')) {
      const [ln, hits] = line.slice(3).split(',');
      const n = Number(ln);
      cur.lines.set(n, Math.max(cur.lines.get(n) ?? 0, Number(hits) || 0));
    } else if (cur && line.startsWith('BRDA:')) {
      const [ln, , , taken] = line.slice(5).split(',');
      cur.branches.push({ line: Number(ln), taken: taken === '-' ? 0 : Number(taken) || 0 });
    }
  }
  return files;
}

/**
 * Liest "git diff --unified=0" und liefert Map Datei → Set geänderter Zeilen (neue Seite).
 * Zustandsautomat: Dateiköpfe ("+++ ") gelten nur zwischen "diff --git" und dem ersten "@@";
 * Inhaltszeilen eines Hunks werden anhand der Hunk-Größe übersprungen, damit Quelltext,
 * der mit "++ " beginnt, nicht als Dateikopf gelesen wird. "Binary files … differ" wird gemeldet.
 */
export function parseDiff(diffText) {
  const changed = new Map();
  const binary = [];
  const unparseable = [];
  let file = null;
  let inHeader = false;
  let skip = 0;
  for (const line of diffText.split(/\r?\n/)) {
    if (skip > 0) {
      if (line.startsWith('\\')) continue; // "\ No newline at end of file" zählt nicht
      skip--;
      continue;
    }
    if (line.startsWith('diff --git ')) {
      inHeader = true;
      file = null;
      continue;
    }
    if (inHeader && line.startsWith('Binary files ')) {
      const m = line.match(/ and (?:b\/)?(.+) differ$/);
      if (m && m[1] !== '/dev/null') binary.push(m[1]);
      continue;
    }
    if (inHeader && line.startsWith('+++ ')) {
      const p = line.slice(4).trim();
      if (p.startsWith('"')) {
        unparseable.push(p);
        file = null;
        continue;
      }
      file = p === '/dev/null' ? null : p.replace(/^b\//, '');
      if (file && !changed.has(file)) changed.set(file, new Set());
      continue;
    }
    if (line.startsWith('@@')) {
      inHeader = false;
      const m = line.match(/^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
      if (!m) continue;
      const oldCount = m[1] === undefined ? 1 : Number(m[1]);
      const start = Number(m[2]);
      const count = m[3] === undefined ? 1 : Number(m[3]);
      skip = oldCount + count;
      if (file) for (let i = 0; i < count; i++) changed.get(file).add(start + i);
    }
  }
  changed.binary = binary;
  changed.unparseable = unparseable;
  return changed;
}

function assertRef(ref) {
  if (typeof ref !== 'string' || ref === '' || ref.startsWith('-')) {
    throw new Error(`INVALID_REF: ${JSON.stringify(ref)}`);
  }
}

/** Führt git sicher aus (keine Textkonvertierung, kein externes Diff, Optionen enden vor Revisionen). */
function git(args, cwd) {
  return execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/** Gemeinsamer Vorfahr von Basis und HEAD (git merge-base). Unbekannte Basis oder fremde Historie wirft. */
export function mergeBase(base, cwd = process.cwd()) {
  assertRef(base);
  return git(['merge-base', '--end-of-options', base, 'HEAD'], cwd).trim();
}

/**
 * Geänderte Zeilen gegenüber einer Basis (merge base … HEAD).
 * Zusätzlich: jede geänderte (nicht gelöschte) Datei aus "--name-only" muss in den Hunks auftauchen,
 * sonst wird sie in "missing" gemeldet (z. B. durch .gitattributes "-diff" versteckt).
 */
export function gitChangedLines(base, cwd = process.cwd()) {
  assertRef(base);
  const flags = ['--text', '--no-textconv', '--no-ext-diff', '--no-color', '--no-renames'];
  const out = git(['diff', ...flags, '--unified=0', '--end-of-options', `${base}...HEAD`], cwd);
  const changed = parseDiff(out);
  // -z: Namen mit Tabulator, Zeilenumbruch oder Anführungszeichen bleiben unverändert (kein Quoting).
  const names = git(
    [
      'diff',
      ...flags,
      '--name-only',
      '-z',
      '--diff-filter=d',
      '--end-of-options',
      `${base}...HEAD`,
    ],
    cwd,
  )
    .split('\0')
    .filter(Boolean);
  const mb = mergeBase(base, cwd);
  changed.missing = findHidden(names, changed, (n) => hasNoContentChange(cwd, mb, n));
  return changed;
}

/** Dateien aus --name-only, die ohne erklärbaren Grund in den Hunks fehlen. */
export function findHidden(names, changed, noContentChange) {
  return names.filter((n) => !changed.has(n) && !noContentChange(n));
}

// Ohne Hunks ist eine Datei unauffällig, wenn sie neu und leer ist oder ihr Inhalt gleich blieb
// (z. B. nur das Ausführungsrecht geändert).
export function hasNoContentChange(cwd, mergeBase, name) {
  const head = git(['rev-parse', `HEAD:${name}`], cwd).trim();
  if (git(['cat-file', '-s', head], cwd).trim() === '0') return true;
  try {
    return git(['rev-parse', '--verify', '--quiet', `${mergeBase}:${name}`], cwd).trim() === head;
  } catch {
    return false;
  }
}

/** Alle versionierten Dateien in HEAD, die laut Richtlinie gemessen werden müssen. */
export function trackedInScope(policy, cwd = process.cwd()) {
  return git(['ls-files', '-z'], cwd)
    .split('\0')
    .filter(Boolean)
    .filter((f) => matchesAny(f, policy.include) && !matchesAny(f, policy.exclude ?? []));
}

/**
 * Vollständigkeit des Berichts: jede gemessene Datei muss enthalten sein, und der Bericht darf
 * nicht leer sein. Sonst ließe sich die Abdeckung durch Löschen von Tests "verbessern".
 */
export function reportCompleteness(files, lcovFiles) {
  const failures = [];
  if (totals(lcovFiles).lf === 0) failures.push({ code: 'EMPTY_REPORT' });
  for (const f of files) {
    if (!lcovFiles.has(f)) failures.push({ code: 'FILE_NOT_IN_REPORT_TREE', file: f });
  }
  return failures;
}

/**
 * Liest eine Datei in einer Revision. null nur, wenn der Commit existiert und die Datei dort fehlt
 * (git ls-tree liefert dann nichts). Jeder andere Git-Fehler wirft (fail closed).
 */
export function readAtRef(ref, file, cwd = process.cwd()) {
  assertRef(ref);
  git(['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`], cwd);
  const listed = git(['ls-tree', '--end-of-options', ref, '--', file], cwd).trim();
  if (listed === '') return null;
  if (!/^\d+ blob /.test(listed)) throw new Error(`KEINE_DATEI: ${file} ist in ${ref} keine Datei`);
  return git(['show', `${ref}:${file}`], cwd);
}

/** Pfade, die sich zwischen Revision und Arbeitskopie unterscheiden (nur Pfade aus "paths", ohne Umbenennung). */
export function changedPaths(ref, paths, cwd = process.cwd()) {
  assertRef(ref);
  // -z statt Zeilenumbruch: Dateinamen mit Tabulator, Zeilenumbruch oder Anführungszeichen werden vollständig gelesen.
  return git(
    ['diff', '--no-renames', '--name-only', '-z', '--end-of-options', ref, '--', ...paths],
    cwd,
  )
    .split('\0')
    .filter(Boolean);
}

/** Gesamtabdeckung (Prozent, auf 2 Stellen) über alle Dateien eines lcov-Berichts. */
export function totals(files) {
  let lf = 0;
  let lh = 0;
  let bf = 0;
  let bh = 0;
  for (const f of files.values()) {
    for (const hits of f.lines.values()) {
      lf++;
      if (hits > 0) lh++;
    }
    for (const b of f.branches) {
      bf++;
      if (b.taken > 0) bh++;
    }
  }
  const pct = (h, t) => (t === 0 ? 100 : Math.round((h / t) * 10000) / 100);
  return { lines: pct(lh, lf), branches: pct(bh, bf), lf, lh, bf, bh };
}

/**
 * Einfacher Glob-Abgleich für Muster wie "scripts/**\/*.mjs" (nur * und **).
 * Ein Muster "verzeichnis/**" erfasst alle Dateien unterhalb des Verzeichnisses (beliebige Tiefe).
 * "[\s\S]" statt "." : auch Dateinamen mit Zeilenumbruch fallen unter das Muster (fail closed).
 */
export function globToRegExp(glob) {
  const deep = glob.endsWith('/**');
  const esc = (deep ? glob.slice(0, -3) : glob).replace(/[.+^${}()|[\]\\]/g, '\\$&');
  const re = esc
    .split('**/')
    .map((part) => part.replace(/\*/g, '[^/]*'))
    .join('(?:[\\s\\S]*/)?');
  return new RegExp(`^${re}${deep ? '/[\\s\\S]*' : ''}$`);
}

export function matchesAny(path, globs) {
  return globs.some((g) => globToRegExp(g).test(path));
}

/** true, wenn das Modul direkt gestartet wurde (auch über Symlink). */
export function isEntrypoint(metaUrl, argv1 = process.argv[1]) {
  try {
    return realpathSync(argv1) === realpathSync(fileURLToPath(metaUrl));
  } catch {
    return false;
  }
}

/** Liest PR-Labels aus JSON; ungültige Eingaben ergeben eine leere Liste. */
export function parseLabels(json) {
  try {
    const v = JSON.parse(json ?? '[]');
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

const pctOk = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;

/** Prüft Basislinie: { lines, branches } jeweils Zahl 0..100. Wirft sonst (fail closed). */
export function validateBaseline(b) {
  if (!b || typeof b !== 'object' || !pctOk(b.lines) || !pctOk(b.branches)) {
    throw new Error(`INVALID_BASELINE: ${JSON.stringify(b)}`);
  }
  return b;
}

/** Prüft die Abdeckungsrichtlinie. Wirft sonst (fail closed). */
export function validatePolicy(p) {
  const strings = (a) =>
    Array.isArray(a) && a.length > 0 && a.every((x) => typeof x === 'string' && x);
  const ok =
    p &&
    strings(p.include) &&
    (p.exclude === undefined ||
      (Array.isArray(p.exclude) && p.exclude.every((x) => typeof x === 'string'))) &&
    p.changed &&
    pctOk(p.changed.lines) &&
    pctOk(p.changed.branches) &&
    p.critical &&
    strings(p.critical.paths) &&
    pctOk(p.critical.lines) &&
    pctOk(p.critical.branches) &&
    (p.ratchetTolerance === undefined ||
      (typeof p.ratchetTolerance === 'number' &&
        p.ratchetTolerance >= 0 &&
        p.ratchetTolerance <= 1));
  if (!ok) throw new Error('INVALID_POLICY');
  return p;
}

/** Vergleicht Richtlinie gegen die Basis: Schwellen, Toleranz und Pfadlisten dürfen nicht schwächer werden. */
export function policyWeakened(prev, next) {
  if (!prev) return [];
  const out = [];
  for (const g of ['changed', 'critical']) {
    for (const k of ['lines', 'branches']) {
      if (next[g][k] < prev[g][k]) out.push(`${g}.${k}`);
    }
  }
  if ((next.ratchetTolerance ?? 0.1) > (prev.ratchetTolerance ?? 0.1)) out.push('ratchetTolerance');
  if (prev.include.some((x) => !next.include.includes(x))) out.push('include');
  if (prev.critical.paths.some((x) => !next.critical.paths.includes(x))) out.push('critical.paths');
  if ((next.exclude ?? []).some((x) => !(prev.exclude ?? []).includes(x))) out.push('exclude');
  return out;
}

/**
 * Jedes Muster aus critical.paths muss mindestens eine versionierte Datei treffen. Sonst umginge
 * z. B. ein "git mv" einer kritischen Datei die Mindestabdeckung still (fail closed).
 */
export function criticalPathsMissing(tracked, policy) {
  return policy.critical.paths
    .filter((g) => !tracked.some((f) => matchesAny(f, [g])))
    .map((pattern) => ({ code: 'CRITICAL_PATH_MISSING', pattern }));
}

/**
 * Mindestabdeckung kritischer Dateien als Ganzes (nicht nur geänderte Zeilen), bei jedem Lauf.
 * Gilt für jede Datei des Berichts, die einem Muster aus critical.paths entspricht.
 * Verhindert, dass Tests eines kritischen Skripts in einem späteren PR schleichend entfernt werden.
 */
export function criticalFileFloor(lcovFiles, policy) {
  const failures = [];
  for (const [path, f] of lcovFiles) {
    if (!matchesAny(path, policy.critical.paths)) continue;
    const t = totals(new Map([[path, f]]));
    if (t.lines < policy.critical.lines) {
      failures.push({ code: 'CRITICAL_FILE_FLOOR_LINES', file: path, value: t.lines });
    }
    if (t.branches < policy.critical.branches) {
      failures.push({ code: 'CRITICAL_FILE_FLOOR_BRANCHES', file: path, value: t.branches });
    }
  }
  return failures;
}
