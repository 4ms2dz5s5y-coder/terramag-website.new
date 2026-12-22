// Richtlinien-Wächter (Pull Request): Lizenzrichtlinie und Geheimnisscan-Konfiguration dürfen gegenüber
// dem gemeinsamen Vorfahren von Basis und HEAD (merge base) nicht stillschweigend abgeschwächt werden.
// Abgeschwächt heißt: neue Erlaubnis ("allow") oder neue bzw. geänderte Ausnahme in license-policy.json;
// jede Änderung von .gitleaks.toml. Zusätzlich meldet der Wächter jede Änderung geschützter Pfade
// (GUARDED_FILE_CHANGED): Prüfkette, Abhängigkeiten, Konfiguration, Veröffentlichung. Die Liste steht
// in CONTRIBUTING.md unter "Sensible Pfade" und muss dort identisch sein (ein Test prüft das).
// Ausnahme für diese Meldung nur mit Label "policy-exception", das der Product Owner setzt, der Agent nur nach der Positivliste OD-38 in CONTRIBUTING.md (OD-28).
// Nie per Label aufhebbar sind: der Inline-Marker zum Abschalten des Geheimnisscans (INLINE_SUPPRESSION),
// .npmrc-Schlüssel außerhalb der Erlaubnisliste (NPMRC_KEY_FORBIDDEN), automatisches Mergen geschützter
// Pull Requests (AUTO_MERGE_ON_GUARDED), npm-shrinkwrap.json im Stand HEAD (SHRINKWRAP_FORBIDDEN), Paketquellen
// in package-lock.json außerhalb von registry.npmjs.org oder mit link (LOCKFILE_SOURCE_FORBIDDEN) und Gitlinks
// (GITLINK_FORBIDDEN) sowie .gitleaksignore in jedem Verzeichnis (GITLEAKSIGNORE_FORBIDDEN).
// Der Inline-Marker wird im vollständigen Inhalt jeder geänderten Datei in HEAD gesucht (auch in Binärdateien
// und bei "-diff"-Attribut, wo git keine Zeilen zeigt), gezählt gegen den gemeinsamen Vorfahren. Zusätzlich
// zählt jede hinzugefügte Zeile und jede Datei, die ein Commit der Reihe mb..HEAD gegenüber dem Elternteil
// mit dem Marker versieht, auch wenn ein späterer Commit ihn wieder entfernt.
// Hinzugefügte Blobs mit dem Kopf eines Git-LFS-Zeigers (LFS_POINTER_ADDED) sind nur mit Label aufhebbar.
// Binär klassifizierte Dateien (BINARY_FILE_ADDED) melden, außer Bild- und Schriftformaten, deren Inhalt
// zur Endung passt (Dateisignatur). Fehlt eine Datei im gemeinsamen Vorfahren, gibt es nichts zu vergleichen.
// Die Arbeitskopie muss sauber sein: Alle Lesarten (Liste, Inhalt, Richtlinien) stammen dann aus HEAD.
// Exit-Codes: 0 unauffällig oder durch Label ausgenommen, 1 Abschwächung, 2 Eingabe-, Basis- oder Arbeitskopiefehler.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  changedPaths,
  isEntrypoint,
  matchesAny,
  mergeBase,
  parseLabels,
  readAtRef,
} from './coverage-lib.mjs';
import { argValue } from './diff-coverage.mjs';
import { parsePolicy } from './license-check.mjs';
import { splitBody } from './review-record-check.mjs';

export const EXIT_OK = 0;
export const EXIT_VIOLATION = 1;
export const EXIT_INPUT = 2;
export const LABEL = 'policy-exception';
/**
 * Positivliste nach OD-38: Nur wenn jede geänderte geschützte Datei hierauf passt, darf der Agent das Label selbst
 * setzen. Für alles andere hebt das Label Meldungen nur mit dem Häkchen des Product Owners auf (OWNER_BOX_RE).
 */
export const AGENT_ALLOWLIST_GLOBS = ['content/claims.json'];
/** Häkchen des Product Owners in der PR-Beschreibung (außerhalb von Codeblöcken und Kommentaren). */
export const OWNER_BOX_RE =
  /^ {0,3}[-*+] \[[xX]\] Dateiliste des PR selbst geprüft; alle sensiblen Pfade Zeile für Zeile gelesen/;
/** Vermerk, mit dem der Agent selbst gesetzte Häkchen oder Labels kennzeichnet (OD-38). */
export const AGENT_MARKER_RE = /gesetzt vom Agenten nach OD-38/i;
export const OWNER_REVIEW_CODE = 'OWNER_REVIEW_UNCONFIRMED';
export const AGENT_SCOPE_CODE = 'AGENT_WAIVER_OUT_OF_SCOPE';
export const LICENSE_FILE = 'license-policy.json';
export const GITLEAKS_FILE = '.gitleaks.toml';
/** Inline-Marker zum Abschalten des Geheimnisscans. Zur Laufzeit zusammengesetzt, damit er nicht im Quelltext steht. */
export const INLINE_MARKER = ['gitleaks', 'allow'].join(':');
export const INLINE_CODE = 'INLINE_SUPPRESSION';
export const BINARY_CODE = 'BINARY_FILE_ADDED';
export const NPMRC_CODE = 'NPMRC_KEY_FORBIDDEN';
export const AUTO_MERGE_CODE = 'AUTO_MERGE_ON_GUARDED';
export const SHRINKWRAP_CODE = 'SHRINKWRAP_FORBIDDEN';
export const GITLEAKSIGNORE_CODE = 'GITLEAKSIGNORE_FORBIDDEN';
/** Ausnahmedatei von gitleaks (in jedem Verzeichnis): gitleaks liest sie aus dem Stand, auch mit leerem --gitleaks-ignore-path. */
export const GITLEAKSIGNORE_GLOBS = ['.gitleaksignore', '**/.gitleaksignore'];
export const LOCKFILE_SOURCE_CODE = 'LOCKFILE_SOURCE_FORBIDDEN';
export const GITLINK_CODE = 'GITLINK_FORBIDDEN';
export const LFS_CODE = 'LFS_POINTER_ADDED';
/** Git-Modus eines Gitlinks (Verweis auf ein Objekt eines anderen Repositorys). */
export const GITLINK_MODE = '160000';
/** Kopfzeile eines Git-LFS-Zeigers. */
export const LFS_PREFIX = 'version https://git-lfs.github.com/spec/v1';
/** Einzige erlaubte Quelle der Paketeinträge in package-lock.json. */
export const LOCKFILE_REGISTRY = 'https://registry.npmjs.org/';
/** Muster der npm-Shrinkwrap-Datei (in jedem Verzeichnis). */
export const SHRINKWRAP_GLOBS = ['**/npm-shrinkwrap.json'];
/** Verstöße, die kein Label aufhebt. */
export const NON_WAIVABLE = new Set([
  INLINE_CODE,
  NPMRC_CODE,
  AUTO_MERGE_CODE,
  SHRINKWRAP_CODE,
  GITLEAKSIGNORE_CODE,
  LOCKFILE_SOURCE_CODE,
  GITLINK_CODE,
]);
/**
 * Einziger erlaubter Wert von "registry" in .npmrc. Ein abschließender Schrägstrich ist optional; jeder andere
 * Wert (anderer Host, http, Pfad) meldet NPMRC_KEY_FORBIDDEN.
 */
export const NPMRC_REGISTRY = 'https://registry.npmjs.org/';
/** Dateimodi, die eine .npmrc im Verzeichnisbaum haben darf: regulär, ohne und mit Ausführungsrecht. Symbolische Links (120000) und Gitlinks melden. */
export const NPMRC_MODES = ['100644', '100755'];
/** Erlaubte Schlüssel in .npmrc (ohne Beachtung der Groß-/Kleinschreibung). Alles andere ist verboten. */
export const NPMRC_ALLOWED_KEYS = [
  'registry',
  'save-exact',
  'engine-strict',
  'fund',
  'audit',
  'package-lock',
  'ignore-scripts',
  'audit-level',
];
/**
 * Binärformate, die ohne Textprüfung erlaubt sind: Endung (ohne Beachtung der Schreibweise) und Dateisignatur.
 * Jeder Eintrag: Liste von Alternativen; eine Alternative passt, wenn alle [Offset, Hex]-Paare passen.
 */
export const BINARY_SIGNATURES = new Map([
  ['.png', [[[0, '89504e47']]]],
  ['.jpg', [[[0, 'ffd8ff']]]],
  ['.jpeg', [[[0, 'ffd8ff']]]],
  ['.gif', [[[0, '47494638']]]],
  [
    '.webp',
    [
      [
        [0, '52494646'],
        [8, '57454250'],
      ],
    ],
  ],
  ['.avif', [[[4, '6674797061766966']], [[4, '6674797061766973']]]],
  ['.ico', [[[0, '00000100']]]],
  ['.woff2', [[[0, '774f4632']]]],
]);
export const BINARY_EXTENSIONS = [...BINARY_SIGNATURES.keys()];
/** Geschützte Pfade als Glob-Muster (siehe matchesAny in coverage-lib.mjs). */
export const GUARDED_GLOBS = [
  '.github/**',
  'scripts/**',
  'tests/**',
  'package.json',
  'package-lock.json',
  '**/npm-shrinkwrap.json',
  '.npmrc',
  '.nvmrc',
  '.gitignore',
  '.gitattributes',
  '**/.gitattributes',
  '.gitleaks.toml',
  '.gitleaksignore',
  '.prettierrc',
  '.prettierignore',
  '.editorconfig',
  'eslint.config.*',
  '*.config.*',
  'coverage-policy.json',
  'coverage-baseline.json',
  'license-policy.json',
  'content/claims.json',
  'content/legal.json',
  'src/pages/impressum.astro',
  'src/pages/datenschutz.astro',
  'src/pages/index.astro',
  'src/components/Kontakt.astro',
  'src/components/Team.astro',
  'CONTRIBUTING.md',
  'pii-large-blobs.json',
  'osv-scanner.toml',
  '.review/**',
  'public/_headers',
  'public/_redirects',
  'astro.config.*',
  'functions/**',
  'wrangler.*',
  '**/*.test.*',
  '**/*-test.*',
  '**/*_test.*',
  '**/test-*.*',
  '**/test.*',
  '**/test/**',
  '**/package.json',
  'tsconfig*.json',
  'jsconfig.json',
  '**/.env*',
  'renovate.json',
  '.node-version',
  '**/.prettierrc',
  '**/.prettierrc.*',
  '**/prettier.config.*',
  '**/.prettierignore',
  '**/.editorconfig',
  '**/*.config.*',
  '**/.npmrc',
  '**/*.spec.*',
  '**/__tests__/**',
  'e2e/**',
  '**/vitest.*',
  '**/.babelrc*',
  '**/.mocharc*',
  '**/.stylelintrc*',
  '**/.swcrc',
  '**/.lintstagedrc*',
  '.yarnrc.yml',
  '.pnpmfile.cjs',
  'bunfig.toml',
  '.husky/**',
  '.vscode/**',
  '.devcontainer/**',
  'Dockerfile',
  'Makefile',
  'netlify.toml',
  'vercel.json',
  '.tool-versions',
  '.mise.toml',
  '**/.dev.vars*',
  'src/middleware.*',
  '**/wrangler.*',
];

/** Felder der Lizenzrichtlinie, die gegenüber der Basis schwächer geworden sind (leer, wenn keine Basis). */
export function licenseWeakenings(prev, next) {
  if (prev === null) return [];
  const out = [];
  if (next.allow.some((x) => !prev.allow.includes(x))) out.push('allow');
  if (next.exceptions.some((ex) => !prev.exceptions.some((p) => isDeepStrictEqual(p, ex)))) {
    out.push('exceptions');
  }
  return out;
}

/** Geheimnisscan-Konfiguration: jede Textänderung gegenüber der Basis zählt (leer, wenn keine Basis). */
export function gitleaksChanged(prev, next) {
  return prev !== null && prev !== next;
}

/** Geschützte Dateien, die gegenüber dem gemeinsamen Vorfahren geändert wurden (leer = unauffällig). */
export function guardedFileViolations(changedFiles) {
  return changedFiles.length > 0 ? [{ code: 'GUARDED_FILE_CHANGED', files: changedFiles }] : [];
}

/**
 * Automatisches Mergen eines Pull Requests mit geschützten Dateien: nie zulässig, weil der Product Owner
 * diese Änderungen vor dem Merge selbst lesen muss. Nicht per Label aufhebbar.
 */
export function autoMergeViolations(changedGuarded, autoMerge) {
  if (!autoMerge || changedGuarded.length === 0) return [];
  return [
    {
      code: AUTO_MERGE_CODE,
      files: changedGuarded,
      message: 'the owner must merge guarded PRs manually after reading them',
    },
  ];
}

/**
 * Zulässigkeit einer .npmrc-Zeile. "registry" nur mit dem exakten Wert NPMRC_REGISTRY (Schrägstrich optional);
 * jeder andere Schlüssel nur, wenn er in der Erlaubnisliste steht. "replace-registry-host" steht nicht in der
 * Erlaubnisliste und ist damit verboten.
 */
export function npmrcEntryAllowed(key, value) {
  if (key === 'registry') return value === NPMRC_REGISTRY || value === NPMRC_REGISTRY.slice(0, -1);
  return NPMRC_ALLOWED_KEYS.includes(key);
}

/**
 * Schlüssel einer .npmrc-Datei prüfen. Leere Zeilen und Kommentare (# oder ;) zählen nicht. Ein Schlüssel ist
 * der Text vor dem ersten "=" (ohne Beachtung der Groß-/Kleinschreibung); ohne "=" die ganze Zeile. Der Wert
 * ist der Text nach dem "=" (ohne Leerraum am Rand).
 */
export function npmrcKeyViolations(file, text) {
  const out = [];
  // Wie npm (ini) trennt auch ein einzelnes CR Zeilen; sonst versteckt "a=1\rregistry=…" einen Schlüssel.
  text.split(/\r\n|\r|\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (line === '' || line.startsWith('#') || line.startsWith(';')) return;
    const eq = line.indexOf('=');
    const key = (eq < 0 ? line : line.slice(0, eq)).trim().toLowerCase();
    const value = eq < 0 ? '' : line.slice(eq + 1).trim();
    if (!npmrcEntryAllowed(key, value)) out.push({ file, line: i + 1, key });
  });
  return out;
}

/** Alle .npmrc-Schlüssel aus files ([{file, text}]), die nicht erlaubt sind. */
export function npmrcViolations(files) {
  const bad = files.flatMap(({ file, text }) => npmrcKeyViolations(file, text));
  return bad.length > 0 ? [{ code: NPMRC_CODE, entries: bad }] : [];
}

/**
 * Jede .npmrc im Verzeichnisbaum mit einem anderen Modus als 100644 oder 100755 (etwa ein symbolischer Link
 * 120000 auf eine Datei mit erlaubten Schlüsseln, oder ein Gitlink). Nicht aufhebbar, wie alle NPMRC-Verstöße.
 */
export function npmrcModeViolations(tree) {
  const bad = tree
    .filter((e) => matchesAny(e.path, ['**/.npmrc']) && !NPMRC_MODES.includes(e.mode))
    .map((e) => ({ file: e.path, mode: e.mode }));
  return bad.length > 0 ? [{ code: NPMRC_CODE, entries: bad }] : [];
}

/** Verstoß, wenn eine npm-shrinkwrap.json im Stand HEAD liegt (npm ci liest sie vor package-lock.json). */
export function shrinkwrapViolations(paths) {
  return paths.length > 0 ? [{ code: SHRINKWRAP_CODE, files: paths }] : [];
}

/** .gitleaksignore im Stand HEAD (jedes Verzeichnis): Ausnahmen vom Geheimnisscan sind nie erlaubt. */
export function gitleaksIgnoreViolations(tree) {
  const paths = tree.map((e) => e.path).filter((p) => matchesAny(p, GITLEAKSIGNORE_GLOBS));
  return paths.length > 0 ? [{ code: GITLEAKSIGNORE_CODE, files: paths }] : [];
}

/**
 * Quelle jedes Paketeintrags in package-lock.json: "resolved" beginnt mit registry.npmjs.org und "link" ist nicht
 * true. Der Wurzeleintrag "" zählt nicht. Fehlt das Feld "packages", ist das ein Verstoß (fail closed).
 */
export function lockfileSourceViolations(text) {
  if (text === null) return [];
  const { packages } = JSON.parse(text);
  if (packages === undefined) {
    return [{ code: LOCKFILE_SOURCE_CODE, entries: [{ path: '(kein packages-Feld)' }] }];
  }
  const bad = Object.entries(packages)
    .filter(([path]) => path !== '')
    .filter(
      ([, e]) =>
        typeof e.resolved !== 'string' ||
        !e.resolved.startsWith(LOCKFILE_REGISTRY) ||
        e.link === true,
    )
    .map(([path, e]) => ({ path, resolved: e.resolved ?? null, link: e.link === true }));
  return bad.length > 0 ? [{ code: LOCKFILE_SOURCE_CODE, entries: bad }] : [];
}

/** Verstoß, wenn der Stand HEAD einen Gitlink (Modus 160000) enthält. */
export function gitlinkViolations(tree) {
  const bad = tree.filter((e) => e.mode === GITLINK_MODE).map((e) => e.path);
  return bad.length > 0 ? [{ code: GITLINK_CODE, files: bad }] : [];
}

/** Geänderte Dateien ({file, bytes}), deren Inhalt mit dem Kopf eines Git-LFS-Zeigers beginnt (waivable). */
export function lfsPointerViolations(files) {
  const bad = files
    .filter((f) => f.bytes.subarray(0, LFS_PREFIX.length).toString('latin1') === LFS_PREFIX)
    .map((f) => f.file);
  return bad.length > 0 ? [{ code: LFS_CODE, files: bad }] : [];
}

/**
 * Hinzugefügte Zeilen eines Diffs ohne Kontext (--unified=0), jeweils mit Pfad. Kopfzeilen und
 * Löschungen zählen nicht. Nach "@@" ist alles Inhalt, auch Zeilen, die mit "+++" beginnen.
 */
export function addedLines(diffText) {
  const out = [];
  let file = null;
  let header = false;
  for (const line of diffText.split('\n')) {
    if (line.startsWith('diff --git ')) {
      header = true;
    } else if (line.startsWith('@@')) {
      header = false;
    } else if (header && line.startsWith('+++ ')) {
      file = line.slice(4).replace(/^b\//, '');
    } else if (!header && line.startsWith('+')) {
      out.push({ file, text: line.slice(1) });
    }
  }
  return out;
}

/**
 * Ausgabe von "git diff --numstat -z": Einträge "hinzu\tweg\tpfad\0". Binär klassifiziert ist eine Datei,
 * wenn git "-" meldet (ohne --text). Pfade mit Tabulator bleiben ganz.
 */
export function parseNumstat(text) {
  return text
    .split('\0')
    .filter(Boolean)
    .map((rec) => {
      const [added, , ...rest] = rec.split('\t');
      return { file: rest.join('\t'), binary: added === '-' };
    });
}

/** true, wenn der Inhalt zur Endung passt (Signatur der Bild- und Schriftformate). Unbekannte Endung: false. */
export function signatureMatches(file, bytes) {
  const alternatives = BINARY_SIGNATURES.get(extname(file).toLowerCase());
  if (alternatives === undefined) return false;
  return alternatives.some((alt) =>
    alt.every(
      ([offset, hex]) => bytes.subarray(offset, offset + hex.length / 2).toString('hex') === hex,
    ),
  );
}

/**
 * Binäre, geänderte Dateien, die keine Bild- oder Schriftdatei mit passender Signatur sind.
 * Ein Eintrag braucht den Inhalt in "bytes" (HEAD).
 */
export function binaryViolations(files) {
  const bad = files.filter((f) => f.binary && !signatureMatches(f.file, f.bytes));
  return bad.length > 0 ? [{ code: BINARY_CODE, files: bad.map((f) => f.file) }] : [];
}

/** Inline-Marker in hinzugefügten Zeilen (ohne Beachtung der Groß-/Kleinschreibung) und in den Dateien aus contentFiles. Entfernte Zeilen zählen nicht. */
export function inlineViolations(added, contentFiles = []) {
  const hits = added.filter((a) => a.text.toLowerCase().includes(INLINE_MARKER));
  const files = [...new Set([...hits.map((h) => h.file), ...contentFiles])];
  return files.length === 0 ? [] : [{ code: INLINE_CODE, files }];
}

/**
 * Anzahl des Inline-Markers in Rohbytes, ohne Beachtung der Groß-/Kleinschreibung. Gelesen wird als UTF-8,
 * UTF-16LE und UTF-16BE; das Maximum zählt, damit eine umkodierte Datei den Marker nicht verbirgt.
 */
export function markerCount(buf) {
  const even = buf.subarray(0, buf.length - (buf.length % 2));
  const texts = [
    buf.toString('utf8'),
    buf.toString('utf16le'),
    Buffer.from(even).swap16().toString('utf16le'),
  ];
  return Math.max(...texts.map((t) => t.toLowerCase().split(INLINE_MARKER).length - 1));
}

/** Alle Abschwächungen als Liste von Verstößen. Eingaben: geprüfte Richtlinien bzw. Rohtexte, null = Basis fehlt. */
export function policyViolations({
  prevLicense,
  nextLicense,
  prevGitleaks,
  nextGitleaks,
  changedGuarded,
  added,
  files = [],
  markerFiles = [],
  npmrcFiles = [],
  autoMerge = false,
  tree = [],
  lockfileText = null,
}) {
  const out = [];
  const fields = licenseWeakenings(prevLicense, nextLicense);
  if (fields.length > 0) out.push({ code: 'LICENSE_POLICY_WEAKENED', fields });
  if (gitleaksChanged(prevGitleaks, nextGitleaks)) out.push({ code: 'GITLEAKS_CONFIG_CHANGED' });
  const shrinkwrap = tree.map((e) => e.path).filter((p) => matchesAny(p, SHRINKWRAP_GLOBS));
  return [
    ...out,
    ...inlineViolations(added, markerFiles),
    ...binaryViolations(files),
    ...npmrcViolations(npmrcFiles),
    ...npmrcModeViolations(tree),
    ...guardedFileViolations(changedGuarded),
    ...autoMergeViolations(changedGuarded, autoMerge),
    ...shrinkwrapViolations(shrinkwrap),
    ...gitleaksIgnoreViolations(tree),
    ...lockfileSourceViolations(lockfileText),
    ...gitlinkViolations(tree),
    ...lfsPointerViolations(files),
  ];
}

const readText = (cwd, file) => readFileSync(join(cwd, file), 'utf8');

/**
 * Obergrenze für die Ausgabe eines git-Aufrufs (512 MiB). Größere Ausgaben brechen den Lauf mit ENOBUFS ab; die
 * Grenze steht in CONTRIBUTING.md.
 */
export const GIT_MAX = 512 * 1024 * 1024;

/** git-Aufruf mit Rohbytes (ohne Textkonvertierung). Optionen enden vor Revisionen und Pfaden. */
function gitBuffer(args, cwd) {
  return execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
    cwd,
    maxBuffer: GIT_MAX,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/** Rohinhalt einer Datei im gemeinsamen Vorfahren; null, wenn sie dort fehlt. */
function blobAt(ref, file, cwd) {
  const listed = gitBuffer(['ls-tree', '--end-of-options', ref, '--', file], cwd).toString().trim();
  return listed === '' ? null : gitBuffer(['show', `${ref}:${file}`], cwd);
}

/** Dateien mit mehr Inline-Markern in HEAD als im gemeinsamen Vorfahren (auch Binärdateien und "-diff"). files tragen den Inhalt in "bytes". */
export function markerIncreases(mb, files, cwd) {
  return files
    .filter((f) => {
      const base = blobAt(mb, f.file, cwd);
      return markerCount(f.bytes) > (base === null ? 0 : markerCount(base));
    })
    .map((f) => f.file);
}

/** Verzeichnisbaum von HEAD: Modus und Pfad je Eintrag (ohne Verzeichnisse). */
export function parseLsTree(text) {
  return text
    .split('\0')
    .filter(Boolean)
    .map((rec) => {
      const tab = rec.indexOf('\t');
      return { mode: rec.slice(0, tab).split(' ')[0], path: rec.slice(tab + 1) };
    });
}

/** Verzeichnisbaum des Standes HEAD. */
function headTree(cwd) {
  return parseLsTree(gitBuffer(['ls-tree', '-r', '-z', 'HEAD'], cwd).toString('utf8'));
}

/**
 * Alle .npmrc-Dateien in HEAD (nach Pfad, auch in Unterordnern) mit ihrem Text. Gitlinks haben keinen Text
 * (npmrcModeViolations meldet sie); symbolische Links liefern ihr Ziel.
 */
function headNpmrcFiles(tree, cwd) {
  return tree
    .filter((e) => matchesAny(e.path, ['**/.npmrc']) && e.mode !== GITLINK_MODE)
    .map((e) => ({
      file: e.path,
      text: gitBuffer(['show', `HEAD:${e.path}`], cwd).toString('utf8'),
    }));
}

/**
 * Hinzugefügte Zeilen aller Commits der Reihe mb..HEAD (git log -p, auch Binärdateien). Ein Zusammenführungs-Commit
 * wird nur gegen seinen ersten Elternteil verglichen (--diff-merges=first-parent, ab git 2.31): der Stand der
 * Basis fließt sonst als "hinzugefügt" in jede Zusammenführung ein, etwa beim Merge-Commit von GitHub.
 */
function commitAddedLines(mb, cwd) {
  const out = execFileSync(
    'git',
    [
      'log',
      '--no-show-signature',
      '-p',
      '--diff-merges=first-parent',
      '--root',
      '--text',
      '--no-ext-diff',
      '--no-textconv',
      '--no-color',
      '--no-renames',
      '--format=%H',
      `${mb}..HEAD`,
    ],
    { cwd, encoding: 'utf8', maxBuffer: GIT_MAX, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  return addedLines(out);
}

/**
 * Dateien, in denen ein Commit der Reihe mb..HEAD gegenüber seinem ersten Elternteil die Markeranzahl erhöht.
 * Gelesen werden die Blobs selbst, also auch kodierte Marker (UTF-16) und Dateien, die später gelöscht werden.
 * Gitlinks zählen nicht (kein Blob).
 */
export function commitMarkerFiles(mb, cwd) {
  const out = new Set();
  const commits = gitBuffer(['rev-list', '--reverse', `${mb}..HEAD`], cwd)
    .toString('utf8')
    .split('\n')
    .filter(Boolean);
  for (const sha of commits) {
    const [, parent] = gitBuffer(['rev-list', '--parents', '-n', '1', sha], cwd)
      .toString('utf8')
      .trim()
      .split(' ');
    const scope = parent === undefined ? ['--root'] : [parent];
    const recs = gitBuffer(
      [
        'diff-tree',
        '-r',
        '-z',
        '--no-renames',
        '--no-commit-id',
        '--diff-filter=AM',
        ...scope,
        sha,
      ],
      cwd,
    )
      .toString('utf8')
      .split('\0')
      .filter(Boolean);
    for (let i = 0; i < recs.length; i += 2) {
      const [, newMode, oldSha, newSha] = recs[i].split(' ');
      const file = recs[i + 1];
      if (newMode === GITLINK_MODE) continue;
      const after = markerCount(gitBuffer(['cat-file', 'blob', newSha], cwd));
      const before = /^0+$/.test(oldSha)
        ? 0
        : markerCount(gitBuffer(['cat-file', 'blob', oldSha], cwd));
      if (after > before) out.add(file);
    }
  }
  return [...out];
}

/** Hinzugefügte Zeilen der Arbeitskopie gegenüber dem gemeinsamen Vorfahren (--text: auch binär klassifizierte Dateien). */
function addedSince(mb, cwd) {
  const diff = execFileSync(
    'git',
    [
      'diff',
      '--text',
      '--no-textconv',
      '--no-ext-diff',
      '--unified=0',
      '--no-color',
      '--end-of-options',
      mb,
    ],
    { cwd, encoding: 'utf8', maxBuffer: GIT_MAX, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  return addedLines(diff);
}

/** Geänderte, nicht gelöschte Dateien gegenüber dem gemeinsamen Vorfahren, mit Binär-Kennzeichen (ohne --text). */
function changedSince(mb, cwd) {
  const out = execFileSync(
    'git',
    [
      'diff',
      '--numstat',
      '-z',
      '--no-renames',
      '--no-textconv',
      '--no-ext-diff',
      '--diff-filter=d',
      '--end-of-options',
      mb,
    ],
    { cwd, encoding: 'utf8', maxBuffer: GIT_MAX, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  return parseNumstat(out);
}

/** Unsichtbare Zeichen (Nullbreite, Formatzeichen), die ein Vermerk oder Häkchen verstecken könnten. */
const UNSICHTBAR_RE = /[\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g;

/** Codepunkt aus einer numerischen Entität; ungültige oder zu große Werte werden U+FFFD statt Absturz. */
function zeichenAusCodepunkt(n) {
  return Number.isSafeInteger(n) && n <= 0x10ffff ? String.fromCodePoint(n) : '\uFFFD';
}

/** Text für die Vermerk-Suche: ohne unsichtbare Zeichen, jeder Leerraum (auch NBSP) als ein Leerzeichen. */
export function normalizeMarkerText(text) {
  return text
    .replace(/&#x([0-9a-f]+);?/gi, (_, h) => zeichenAusCodepunkt(Number.parseInt(h, 16)))
    .replace(/&#(\d+);?/g, (_, d) => zeichenAusCodepunkt(Number(d)))
    .replace(/&nbsp;/gi, ' ')
    .replace(UNSICHTBAR_RE, '')
    .replace(/[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g, '-')
    .replace(/\s+/g, ' ');
}

/**
 * Fail closed für Häkchen, die GitHub nicht sichtbar oder als Code darstellt: zuklappbare Bereiche (<details>)
 * und Codezäune hinter einem Listenzeichen oder eingerückt unter einem Listeneintrag, die splitBody nicht erkennt.
 */
const VERDECKT_RE =
  /<details\b|^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:`{3,}|~{3,})|^(?: {4,}|\t)[ \t]*(?:`{3,}|~{3,})/im;

/**
 * Prüft, ob das Label die Meldungen aufheben darf (OD-38). waived: aufhebbare Meldungen; changedGuarded: geänderte
 * geschützte Dateien (auch gelöschte und umbenannte); body: PR-Beschreibung; tree: HEAD-Baum (Pfad, Modus). Liegt etwas außerhalb der Positivliste
 * (eine geschützte Datei oder eine andere aufhebbare Meldung als GUARDED_FILE_CHANGED), braucht das Label das
 * Häkchen des Product Owners und darf keinen Agenten-Vermerk tragen. Der Vermerk ist eine Selbstauskunft des
 * Agenten: Er wird überall in der Beschreibung gesucht (auch in Kommentaren und Codeblöcken, ohne unsichtbare
 * Zeichen), kann aber weggelassen werden; das ist ein Restrisiko nach OD-28 (ein Konto). Eine nicht lesbare
 * Beschreibung, ein zuklappbarer Bereich oder ein Codezaun in einer Liste zählt als ohne Häkchen (fail closed).
 */
export function waiverViolations(waived, changedGuarded, body, tree = []) {
  // Eine Datei der Positivliste zählt nur als reguläre Datei (oder gelöscht); ein symbolischer Link oder Gitlink
  // dort könnte auf Inhalte zeigen, die der Diff nicht zeigt. Das gilt auch für jeden übergeordneten Ordner: Im
  // rekursiven Baum stehen nur Dateien, Links und Gitlinks; ein Eintrag mit dem Pfad eines Ordners ist also kein
  // echter Ordner (etwa "content" als Link auf einen anderen Ordner).
  const modes = new Map(tree.map((e) => [e.path, e.mode]));
  const regular = (f) => {
    const teile = f.split('/');
    for (let i = 1; i < teile.length; i++) {
      if (modes.has(teile.slice(0, i).join('/'))) return false;
    }
    return !modes.has(f) || ['100644', '100755'].includes(modes.get(f));
  };
  const outside = changedGuarded.filter(
    (f) => !matchesAny(f, AGENT_ALLOWLIST_GLOBS) || !regular(f),
  );
  const otherCodes = waived.filter((v) => v.code !== 'GUARDED_FILE_CHANGED').map((v) => v.code);
  if (outside.length === 0 && otherCodes.length === 0) return [];
  const text = typeof body === 'string' ? body : '';
  const detail = { files: outside, codes: [...new Set(otherCodes)] };
  const scope =
    outside.length > 0
      ? 'files outside the OD-38 allow-list'
      : 'findings other than GUARDED_FILE_CHANGED';
  if (AGENT_MARKER_RE.test(normalizeMarkerText(text))) {
    return [
      {
        code: AGENT_SCOPE_CODE,
        ...detail,
        message: `agent-set waiver covers ${scope}; only the Product Owner may waive these`,
      },
    ];
  }
  let lines;
  try {
    lines = VERDECKT_RE.test(text) ? [] : splitBody(text).outside;
  } catch {
    lines = [];
  }
  if (!lines.some((l) => OWNER_BOX_RE.test(l))) {
    return [
      {
        code: OWNER_REVIEW_CODE,
        ...detail,
        message: `label needs the Product Owner box "Dateiliste des PR selbst geprüft" for ${scope}`,
      },
    ];
  }
  return [];
}

/** CLI-Lauf (--base <ref>). Gibt den Exit-Code zurück; Meldungen gehen an log. */
export function main(argv, env = process.env, log = console, cwd = process.cwd()) {
  let violations;
  let changedGuarded;
  let headTreeForWaiver;
  try {
    const base = argValue(argv, 'base');
    if (!base) throw new Error('USAGE: npm run policy-guard -- --base <ref>');
    // Eine unsaubere Arbeitskopie würde Dateilisten (Arbeitskopie) und Inhalte (HEAD) mischen.
    if (gitBuffer(['status', '--porcelain'], cwd).length > 0) {
      throw new Error('ARBEITSKOPIE_NICHT_SAUBER: committen oder verwerfen, dann erneut prüfen');
    }
    const mb = mergeBase(base, cwd);
    const prevLicense = readAtRef(mb, LICENSE_FILE, cwd);
    const prevGitleaks = readAtRef(mb, GITLEAKS_FILE, cwd);
    const tree = headTree(cwd);
    headTreeForWaiver = tree;
    const gitlinks = new Set(tree.filter((e) => e.mode === GITLINK_MODE).map((e) => e.path));
    // Jede geänderte Datei (außer Gitlinks) erhält ihren HEAD-Inhalt für Signatur-, Marker- und LFS-Prüfung.
    const files = changedSince(mb, cwd)
      .filter((f) => !gitlinks.has(f.file))
      .map((f) => ({ ...f, bytes: gitBuffer(['show', `HEAD:${f.file}`], cwd) }));
    const lockfileText = tree.some((e) => e.path === 'package-lock.json')
      ? gitBuffer(['show', 'HEAD:package-lock.json'], cwd).toString('utf8')
      : null;
    changedGuarded = changedPaths(mb, [], cwd).filter((f) => matchesAny(f, GUARDED_GLOBS));
    violations = policyViolations({
      prevLicense: prevLicense === null ? null : parsePolicy(JSON.parse(prevLicense)),
      nextLicense: parsePolicy(JSON.parse(readText(cwd, LICENSE_FILE))),
      prevGitleaks,
      nextGitleaks: readText(cwd, GITLEAKS_FILE),
      changedGuarded,
      added: [...addedSince(mb, cwd), ...commitAddedLines(mb, cwd)],
      files,
      markerFiles: [...markerIncreases(mb, files, cwd), ...commitMarkerFiles(mb, cwd)],
      npmrcFiles: headNpmrcFiles(tree, cwd),
      autoMerge: env.PR_AUTO_MERGE === 'true',
      tree,
      lockfileText,
    });
  } catch (err) {
    log.error(`EINGABE_UNGUELTIG: ${err.message}`);
    return EXIT_INPUT;
  }
  if (violations.length === 0) {
    log.log('Richtlinien-Wächter: keine Abschwächung gegenüber der Basis.');
    return EXIT_OK;
  }
  // Mit Label gilt der nicht aufhebbare Teil weiter als Verstoß. Die übrigen Meldungen hebt das Label nur auf,
  // wenn alles auf der Positivliste OD-38 liegt oder das Häkchen des Product Owners gesetzt ist.
  const labeled = parseLabels(env.PR_LABELS).includes(LABEL);
  const blocking = violations.filter((v) => !labeled || NON_WAIVABLE.has(v.code));
  if (labeled) {
    const waived = violations.filter((v) => !NON_WAIVABLE.has(v.code));
    blocking.push(...waiverViolations(waived, changedGuarded, env.PR_BODY, headTreeForWaiver));
  }
  if (blocking.length === 0) {
    log.log(
      `Richtlinien-Wächter: ${violations.length} Abschwächung(en) durch Label "${LABEL}" ausgenommen.`,
    );
    return EXIT_OK;
  }
  for (const v of blocking) log.error(`${v.code}: ${JSON.stringify(v)}`);
  return EXIT_VIOLATION;
}

if (isEntrypoint(import.meta.url)) process.exit(main(process.argv.slice(2)));
