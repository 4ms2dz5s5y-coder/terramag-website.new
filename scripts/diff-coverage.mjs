// Abdeckung der geänderten Zeilen und Zweige gegenüber einer Basis (Pull Request).
// Regeln aus coverage-policy.json: geänderter Code ≥ 90 % Zeilen / ≥ 80 % Zweige (gesamt),
// kritische Pfade ≥ 100 % / ≥ 95 % (gesamt und je Datei). Fail closed bei:
// geänderter Datei ohne Eintrag im Bericht, im Diff versteckten oder binären Dateien,
// nicht lesbaren Pfaden, ungültiger oder gegenüber der Basis abgeschwächter Richtlinie
// und Abweichung zwischen Richtlinie und den Abdeckungs-Optionen in package.json.
import { readFileSync } from 'node:fs';
import {
  parseLcov,
  gitChangedLines,
  matchesAny,
  isEntrypoint,
  readAtRef,
  mergeBase,
  trackedInScope,
  reportCompleteness,
  criticalFileFloor,
  criticalPathsMissing,
  validatePolicy,
  policyWeakened,
  parseLabels,
} from './coverage-lib.mjs';

const pct = (h, t) => (t === 0 ? 100 : (h / t) * 100);

/** Bewertet geänderte Zeilen gegen einen lcov-Bericht. Gibt { ok, failures, report, summary } zurück. */
export function evaluate(changed, lcovFiles, policy) {
  const failures = [];
  const report = [];
  const inScope = (p) => matchesAny(p, policy.include) && !matchesAny(p, policy.exclude ?? []);
  const groups = {
    changed: { lt: 0, lh: 0, bt: 0, bh: 0 },
    critical: { lt: 0, lh: 0, bt: 0, bh: 0 },
  };
  for (const f of changed.binary ?? []) failures.push({ code: 'BINARY_IN_DIFF', file: f });
  for (const f of changed.unparseable ?? []) failures.push({ code: 'DIFF_UNPARSEABLE', path: f });
  for (const f of changed.missing ?? []) {
    if (inScope(f)) failures.push({ code: 'FILE_HIDDEN_FROM_DIFF', file: f });
  }

  for (const [file, lines] of changed) {
    if (!inScope(file) || lines.size === 0) continue;
    const isCritical = matchesAny(file, policy.critical.paths);
    const cov = lcovFiles.get(file);
    if (!cov) {
      failures.push({ code: 'FILE_NOT_IN_REPORT', file });
      continue;
    }
    let lt = 0;
    let lh = 0;
    for (const ln of lines) {
      if (!cov.lines.has(ln)) continue; // keine ausführbare Zeile
      lt++;
      if (cov.lines.get(ln) > 0) lh++;
    }
    const br = cov.branches.filter((b) => lines.has(b.line));
    const bt = br.length;
    const bh = br.filter((b) => b.taken > 0).length;
    for (const g of isCritical ? ['changed', 'critical'] : ['changed']) {
      groups[g].lt += lt;
      groups[g].lh += lh;
      groups[g].bt += bt;
      groups[g].bh += bh;
    }
    if (isCritical) {
      if (pct(lh, lt) < policy.critical.lines) {
        failures.push({ code: 'CRITICAL_FILE_LINES_BELOW_THRESHOLD', file, value: pct(lh, lt) });
      }
      if (pct(bh, bt) < policy.critical.branches) {
        failures.push({ code: 'CRITICAL_FILE_BRANCHES_BELOW_THRESHOLD', file, value: pct(bh, bt) });
      }
    }
    report.push({ file, critical: isCritical, lines: `${lh}/${lt}`, branches: `${bh}/${bt}` });
  }

  const check = (name, g, min, codeL, codeB) => {
    const l = pct(g.lh, g.lt);
    const b = pct(g.bh, g.bt);
    if (l < min.lines) failures.push({ code: codeL, value: l, min: min.lines, scope: name });
    if (b < min.branches) failures.push({ code: codeB, value: b, min: min.branches, scope: name });
    return { lines: l, branches: b };
  };
  const summary = {
    changed: check(
      'changed',
      groups.changed,
      policy.changed,
      'LINES_BELOW_THRESHOLD',
      'BRANCHES_BELOW_THRESHOLD',
    ),
    critical: check(
      'critical',
      groups.critical,
      policy.critical,
      'CRITICAL_LINES_BELOW_THRESHOLD',
      'CRITICAL_BRANCHES_BELOW_THRESHOLD',
    ),
  };
  return { ok: failures.length === 0, failures, report, summary };
}

/** Prüft, dass die Abdeckungs-Optionen im npm-Skript zur Richtlinie passen. */
export function scriptMatchesPolicy(script, policy) {
  // Erkennt "--flag=wert" und "--flag wert" (gequotet oder nicht) und vergleicht Mengen.
  const re = (flag) => new RegExp(`--${flag}(?:=|\\s+)(?:'([^']*)'|"([^"]*)"|(\\S+))`, 'g');
  const vals = (flag) =>
    new Set([...String(script ?? '').matchAll(re(flag))].map((m) => m[1] ?? m[2] ?? m[3]));
  const same = (a, b) => a.size === new Set(b).size && [...a].every((x) => b.includes(x));
  const problems = [];
  if (!same(vals('test-coverage-include'), policy.include)) problems.push('include');
  if (!same(vals('test-coverage-exclude'), policy.exclude ?? [])) problems.push('exclude');
  return problems;
}

/** Liest das npm-Skript test:coverage; fehlt package.json, ist das Ergebnis undefined. */
export function readCoverageScript(file = 'package.json') {
  try {
    return JSON.parse(readFileSync(file, 'utf8')).scripts?.['test:coverage'];
  } catch {
    return undefined;
  }
}

/** Erwartet "--name" mit Wert; fehlt der Wert, ist das ein Bedienfehler (Exit 2). */
export function argValue(argv, name, fallback) {
  const i = argv.indexOf(`--${name}`);
  if (i === -1) return fallback;
  const v = argv[i + 1];
  if (v === undefined || v.startsWith('--')) throw new Error(`USAGE: --${name} braucht einen Wert`);
  return v;
}

/** Vollständiger Lauf (für die Kommandozeile und Tests). Gibt den Exit-Code zurück. */
export function main(argv, env = process.env, log = console) {
  let base;
  let policy;
  let lcov;
  let changed;
  let prevPolicy = null;
  let tracked;
  try {
    base = argValue(argv, 'base');
    if (!base)
      throw new Error('USAGE: node scripts/diff-coverage.mjs --base <ref> [--lcov …] [--policy …]');
    const policyFile = argValue(argv, 'policy', 'coverage-policy.json');
    policy = validatePolicy(JSON.parse(readFileSync(policyFile, 'utf8')));
    // Immer gegen die kanonische Datei des gemeinsamen Vorfahren (merge base) vergleichen, egal welcher
    // Pfad übergeben wurde. So zählen Änderungen, die nur auf der Basis liegen, nicht als Abschwächung.
    const prevText = readAtRef(mergeBase(base), 'coverage-policy.json');
    if (prevText !== null) prevPolicy = validatePolicy(JSON.parse(prevText));
    lcov = parseLcov(readFileSync(argValue(argv, 'lcov', 'coverage/lcov.info'), 'utf8'));
    changed = gitChangedLines(base);
    tracked = trackedInScope(policy);
  } catch (err) {
    log.error(err.message);
    return 2;
  }
  const result = evaluate(changed, lcov, policy);
  result.failures.push(
    ...reportCompleteness(tracked, lcov),
    ...criticalFileFloor(lcov, policy),
    ...criticalPathsMissing(tracked, policy),
  );
  const weakened = policyWeakened(prevPolicy, policy);
  if (weakened.length > 0 && !parseLabels(env.PR_LABELS).includes('coverage-exception')) {
    result.failures.push({ code: 'POLICY_WEAKENED', fields: weakened });
  }
  const mismatch = scriptMatchesPolicy(readCoverageScript(), policy);
  if (mismatch.length > 0)
    result.failures.push({ code: 'POLICY_SCRIPT_MISMATCH', fields: mismatch });

  for (const r of result.report) {
    log.log(`${r.critical ? '[kritisch] ' : ''}${r.file}: Zeilen ${r.lines}, Zweige ${r.branches}`);
  }
  const f = (n) => n.toFixed(1);
  log.log(
    `Geändert: Zeilen ${f(result.summary.changed.lines)} %, Zweige ${f(result.summary.changed.branches)} %`,
  );
  log.log(
    `Kritisch: Zeilen ${f(result.summary.critical.lines)} %, Zweige ${f(result.summary.critical.branches)} %`,
  );
  for (const x of result.failures) log.error(`${x.code}: ${JSON.stringify(x)}`);
  return result.failures.length === 0 ? 0 : 1;
}

if (isEntrypoint(import.meta.url)) process.exit(main(process.argv.slice(2)));
