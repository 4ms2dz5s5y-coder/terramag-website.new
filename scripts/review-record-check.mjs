// Review-Gate (Pull Request, OD-28): prüft die Prüfprotokolle der beiden unabhängigen Prüfungen L1 (Korrektheit)
// und L2 (Sicherheit und Architektur) in der PR-Beschreibung. Ein Protokoll steht in einem eigenen Codeblock
// mit der Sprachangabe "review-record" und ist strenges JSON nach .review/schema-v1.json.
// Bestanden heißt: je Prüfung genau ein gültiges Protokoll auf dem aktuellen head SHA, mit dem Hash der
// Prompt-Datei aus der Basis, Urteil "approve", keine offenen P0/P1 und für jeden offenen P2 eine Entscheidung
// des Product Owners ("/disposition <ID> accept|reject|defer <Begründung>").
// Ändert der PR .github/**, .review/** oder scripts/review-*, muss das Häkchen "CI-Änderung vom Product Owner
// geprüft" gesetzt sein (CI_CHANGE_UNCONFIRMED). Der Hinweis steht zusätzlich in der Job-Zusammenfassung.
// Grenze (OD-28): Agent und Product Owner teilen ein Konto. Die Prüfung ist verfahrensmäßig, nicht
// fälschungssicher: Sie stellt Vollständigkeit und Aktualität fest, nicht die Identität des Verfassers.
// Die Beschreibung ist nicht vertrauenswürdig: Größengrenze, nur JSON.parse, keine Auswertung von Code.
// Exit-Codes: 0 bestanden, 1 Verstoß, 2 Eingabefehler.
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { changedPaths, isEntrypoint, matchesAny, mergeBase } from './coverage-lib.mjs';
import { argValue } from './diff-coverage.mjs';

export const EXIT_OK = 0;
export const EXIT_VIOLATION = 1;
export const EXIT_INPUT = 2;
export const SCHEMA_VERSION = 1;
export const LANES = ['L1', 'L2'];
export const SEVERITIES = ['P0', 'P1', 'P2', 'P3'];
export const STATUSES = ['open', 'fixed'];
export const VERDICTS = ['approve', 'block'];
export const DECISIONS = ['accept', 'reject', 'defer'];
export const RECORD_KEYS = [
  'schema_version',
  'lane',
  'head_sha',
  'prompt_sha256',
  'verdict',
  'findings',
];
export const FINDING_KEYS = ['id', 'severity', 'title', 'status'];
/** Höchstgröße der PR-Beschreibung in Bytes (UTF-8). */
export const MAX_BODY_BYTES = 64 * 1024;
export const MAX_FINDINGS = 200;
export const MAX_TITLE = 300;
export const FENCE_OPEN = '```review-record';
/** Pfade, deren Änderung das Häkchen des Product Owners verlangt. */
export const CI_CHANGE_GLOBS = ['.github/**', '.review/**', 'scripts/review-*'];
export const CI_BOX_RE = /^\s*[-*] \[[xX]\] CI-Änderung vom Product Owner geprüft\s*$/;
export const DISPOSITION_RE = /^\s*\/disposition (L[12]-\d{1,3}) (accept|reject|defer) (\S.{2,})$/;

export const CODES = {
  missing: 'RECORD_MISSING',
  stale: 'RECORD_STALE',
  malformed: 'RECORD_MALFORMED',
  duplicate: 'RECORD_DUPLICATE',
  prompt: 'PROMPT_MISMATCH',
  blocked: 'REVIEW_BLOCKED',
  open: 'P0P1_OPEN',
  p2: 'P2_UNDISPOSITIONED',
  ci: 'CI_CHANGE_UNCONFIRMED',
};

/**
 * Zerlegt die Beschreibung in Protokollblöcke (Rohtext) und Zeilen außerhalb von Codeblöcken.
 * Ein nicht geschlossener Codeblock wirft (fail closed).
 */
export function splitBody(body) {
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  const outside = [];
  let fence = null;
  let buf = [];
  for (const line of lines) {
    if (fence === null) {
      if (line.trim() === FENCE_OPEN) {
        fence = 'record';
        buf = [];
      } else if (line.trimStart().startsWith('```')) {
        fence = 'other';
      } else {
        outside.push(line);
      }
    } else if (line.trim() === '```') {
      if (fence === 'record') blocks.push(buf.join('\n'));
      fence = null;
    } else if (fence === 'record') {
      buf.push(line);
    }
  }
  if (fence !== null) throw new Error('Codeblock nicht geschlossen');
  return { blocks, outside };
}

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const exactKeys = (o, keys) =>
  Object.keys(o).length === keys.length && keys.every((k) => Object.hasOwn(o, k));

/** Prüft ein geparstes Protokoll gegen Schema v1. Gibt eine Fehlermeldung oder null zurück. */
export function schemaError(r) {
  if (!isObject(r) || !exactKeys(r, RECORD_KEYS)) return 'Schlüssel passen nicht zu Schema v1';
  if (r.schema_version !== SCHEMA_VERSION) return 'schema_version ist nicht 1';
  if (!LANES.includes(r.lane)) return 'lane ist nicht L1 oder L2';
  if (typeof r.head_sha !== 'string' || !/^[0-9a-f]{40}$/.test(r.head_sha))
    return 'head_sha ungültig';
  if (typeof r.prompt_sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(r.prompt_sha256)) {
    return 'prompt_sha256 ungültig';
  }
  if (!VERDICTS.includes(r.verdict)) return 'verdict ungültig';
  if (!Array.isArray(r.findings) || r.findings.length > MAX_FINDINGS) return 'findings ungültig';
  const ids = new Set();
  for (const f of r.findings) {
    if (!isObject(f) || !exactKeys(f, FINDING_KEYS)) return 'Befund passt nicht zu Schema v1';
    if (typeof f.id !== 'string' || !new RegExp(`^${r.lane}-\\d{1,3}$`).test(f.id)) {
      return 'Befund-ID ungültig';
    }
    if (ids.has(f.id)) return `Befund-ID doppelt: ${f.id}`;
    ids.add(f.id);
    if (!SEVERITIES.includes(f.severity)) return `Schweregrad ungültig: ${f.id}`;
    if (!STATUSES.includes(f.status)) return `Status ungültig: ${f.id}`;
    if (typeof f.title !== 'string' || f.title.trim() === '' || f.title.length > MAX_TITLE) {
      return `Titel ungültig: ${f.id}`;
    }
  }
  return null;
}

/** Entscheidungen des Product Owners zu Befund-IDs (Zeilen außerhalb von Codeblöcken). */
export function parseDispositions(outside) {
  const out = new Map();
  for (const line of outside) {
    const m = DISPOSITION_RE.exec(line);
    if (m) out.set(m[1], m[2]);
  }
  return out;
}

/**
 * Kernprüfung ohne Git und Dateisystem.
 * Eingabe: { body, headSha, promptHashes: { L1, L2 }, changedFiles }. Ausgabe: Liste von Verstößen { code, ... }.
 */
export function reviewViolations({ body, headSha, promptHashes, changedFiles }) {
  const v = [];
  if (Buffer.byteLength(body, 'utf8') > MAX_BODY_BYTES) {
    return [{ code: CODES.malformed, detail: `Beschreibung größer als ${MAX_BODY_BYTES} Bytes` }];
  }
  let parts;
  try {
    parts = splitBody(body);
  } catch (err) {
    return [{ code: CODES.malformed, detail: err.message }];
  }
  const records = [];
  parts.blocks.forEach((text, index) => {
    let r;
    try {
      r = JSON.parse(text);
    } catch {
      v.push({ code: CODES.malformed, index, detail: 'kein gültiges JSON' });
      return;
    }
    const err = schemaError(r);
    if (err) v.push({ code: CODES.malformed, index, detail: err });
    else records.push(r);
  });
  const dispositions = parseDispositions(parts.outside);
  for (const lane of LANES) {
    const mine = records.filter((r) => r.lane === lane);
    const current = mine.filter((r) => r.head_sha === headSha);
    if (current.length === 0) {
      v.push({ code: mine.length > 0 ? CODES.stale : CODES.missing, lane });
      continue;
    }
    if (current.length > 1) {
      v.push({ code: CODES.duplicate, lane });
      continue;
    }
    const r = current[0];
    if (r.prompt_sha256 !== promptHashes[lane]) v.push({ code: CODES.prompt, lane });
    if (r.verdict !== 'approve') v.push({ code: CODES.blocked, lane });
    for (const f of r.findings) {
      if (f.status !== 'open') continue;
      if (f.severity === 'P0' || f.severity === 'P1') v.push({ code: CODES.open, lane, id: f.id });
      if (f.severity === 'P2' && !dispositions.has(f.id))
        v.push({ code: CODES.p2, lane, id: f.id });
    }
  }
  const ciFiles = changedFiles.filter((f) => matchesAny(f, CI_CHANGE_GLOBS));
  if (ciFiles.length > 0 && !parts.outside.some((line) => CI_BOX_RE.test(line))) {
    v.push({ code: CODES.ci, files: ciFiles });
  }
  return v;
}

/** SHA-256 (hex) der Prompt-Datei einer Prüfung. */
export function promptHash(reviewDir, lane) {
  return createHash('sha256')
    .update(readFileSync(join(reviewDir, 'prompts', `${lane}.md`)))
    .digest('hex');
}

/** CLI-Lauf (--base <ref> --review-dir <dir>; PR_BODY, PR_HEAD_SHA). Gibt den Exit-Code zurück. */
export function main(argv, env = process.env, log = console, cwd = process.cwd()) {
  let violations;
  let ciFiles;
  try {
    const base = argValue(argv, 'base');
    const reviewDir = argValue(argv, 'review-dir');
    if (!base || !reviewDir) {
      throw new Error('USAGE: review-record-check --base <ref> --review-dir <dir>');
    }
    const headSha = env.PR_HEAD_SHA ?? '';
    if (!/^[0-9a-f]{40}$/.test(headSha)) throw new Error('PR_HEAD_SHA fehlt oder ist ungültig');
    const promptHashes = Object.fromEntries(LANES.map((l) => [l, promptHash(reviewDir, l)]));
    const changedFiles = changedPaths(mergeBase(base, cwd), [], cwd);
    ciFiles = changedFiles.filter((f) => matchesAny(f, CI_CHANGE_GLOBS));
    violations = reviewViolations({ body: env.PR_BODY ?? '', headSha, promptHashes, changedFiles });
  } catch (err) {
    log.error(`EINGABE_UNGUELTIG: ${err.message}`);
    return EXIT_INPUT;
  }
  if (ciFiles.length > 0 && env.GITHUB_STEP_SUMMARY) {
    appendFileSync(
      env.GITHUB_STEP_SUMMARY,
      `## ⚠️ CI-Änderung\n\nDieser PR ändert Prüfkette oder Review-Verfahren. Der Product Owner liest jede Zeile:\n\n${ciFiles
        .map((f) => `- \`${JSON.stringify(f)}\``)
        .join('\n')}\n`,
    );
  }
  if (violations.length === 0) {
    log.log('Review-Gate: L1 und L2 gültig auf dem aktuellen head SHA, keine offenen P0/P1.');
    return EXIT_OK;
  }
  for (const x of violations) log.error(`${x.code}: ${JSON.stringify(x)}`);
  return EXIT_VIOLATION;
}

if (isEntrypoint(import.meta.url)) process.exit(main(process.argv.slice(2)));
