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

/** Liest "git diff --unified=0" und liefert Map Datei → Set geänderter Zeilen (neue Seite). */
export function parseDiff(diffText) {
  const changed = new Map();
  let file = null;
  for (const line of diffText.split(/\r?\n/)) {
    if (line.startsWith('+++ ')) {
      const p = line.slice(4).trim();
      file = p === '/dev/null' ? null : p.replace(/^b\//, '');
      if (file && !changed.has(file)) changed.set(file, new Set());
    } else if (file && line.startsWith('@@')) {
      const m = line.match(/\+(\d+)(?:,(\d+))?/);
      if (!m) continue;
      const start = Number(m[1]);
      const count = m[2] === undefined ? 1 : Number(m[2]);
      for (let i = 0; i < count; i++) changed.get(file).add(start + i);
    }
  }
  return changed;
}

/** Geänderte Zeilen gegenüber einer Basis (merge base … HEAD). */
export function gitChangedLines(base, cwd = process.cwd()) {
  const out = execFileSync('git', ['diff', '--unified=0', '--no-color', `${base}...HEAD`], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return parseDiff(out);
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

/** Einfacher Glob-Abgleich für Muster wie "scripts/**\/*.mjs" (nur * und **). */
export function globToRegExp(glob) {
  const esc = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  const re = esc
    .split('**/')
    .map((part) => part.replace(/\*/g, '[^/]*'))
    .join('(?:.*/)?');
  return new RegExp(`^${re}$`);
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
