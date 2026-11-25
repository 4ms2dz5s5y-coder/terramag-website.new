// Ratsche für die Gesamtabdeckung: darf gegenüber der Basislinie nicht sinken.
// Verglichen wird gegen max(Basislinie der Basis, Basislinie im PR), damit ein PR seine eigene
// Prüfung nicht durch Absenken der Datei lockern kann. Ungültige Werte schlagen fehl (fail closed).
// Ein Absenken braucht das Label "coverage-exception". Unter OD-28 ist das eine verfahrensmäßige
// Kontrolle: das Label setzt nur der Product Owner; die Dateien sind sensible Pfade.
import { readFileSync, writeFileSync } from 'node:fs';
import {
  parseLcov,
  totals,
  isEntrypoint,
  parseLabels,
  readAtRef,
  validateBaseline,
  validatePolicy,
  trackedInScope,
  reportCompleteness,
} from './coverage-lib.mjs';
import { argValue } from './diff-coverage.mjs';

/** Vergleicht aktuelle Werte mit der Basislinie. */
export function compare(current, baseline, tolerance) {
  const failures = [];
  for (const k of ['lines', 'branches']) {
    if (current[k] + tolerance < baseline[k]) {
      failures.push({
        code: 'COVERAGE_REGRESSION',
        metric: k,
        current: current[k],
        baseline: baseline[k],
      });
    }
  }
  return failures;
}

/** Prüft, ob die Basislinie im PR gesenkt wurde. */
export function baselineTamper(prevBaseline, newBaseline, labels) {
  if (!prevBaseline) return [];
  const lowered = ['lines', 'branches'].filter((k) => newBaseline[k] < prevBaseline[k]);
  if (lowered.length === 0 || labels.includes('coverage-exception')) return [];
  return [{ code: 'BASELINE_TAMPER', lowered, from: prevBaseline, to: newBaseline }];
}

/** Vollständiger Lauf. Gibt den Exit-Code zurück. */
export function main(argv, env = process.env, log = console) {
  let baselineFile;
  let policy;
  let current;
  let lcov;
  let baseline;
  let prev = null;
  let base;
  try {
    baselineFile = argValue(argv, 'baseline', 'coverage-baseline.json');
    policy = validatePolicy(
      JSON.parse(readFileSync(argValue(argv, 'policy', 'coverage-policy.json'), 'utf8')),
    );
    lcov = parseLcov(readFileSync(argValue(argv, 'lcov', 'coverage/lcov.info'), 'utf8'));
    current = totals(lcov);
    baseline = validateBaseline(JSON.parse(readFileSync(baselineFile, 'utf8')));
    base = argValue(argv, 'base');
    if (base) {
      const text = readAtRef(base, 'coverage-baseline.json'); // kanonische Datei der Basis
      if (text !== null) prev = validateBaseline(JSON.parse(text));
    }
  } catch (err) {
    log.error(err.message);
    return 2;
  }

  if (argv.includes('--update')) {
    const next = {
      lines: Math.max(baseline.lines, Math.floor(current.lines * 10) / 10),
      branches: Math.max(baseline.branches, Math.floor(current.branches * 10) / 10),
    };
    writeFileSync(baselineFile, JSON.stringify(next, null, 2) + '\n');
    log.log(`Basislinie: Zeilen ${next.lines} %, Zweige ${next.branches} %`);
    return 0;
  }

  const labels = parseLabels(env.PR_LABELS);
  const exception = labels.includes('coverage-exception');
  const effective =
    prev && !exception
      ? {
          lines: Math.max(prev.lines, baseline.lines),
          branches: Math.max(prev.branches, baseline.branches),
        }
      : baseline;
  const failures = [
    ...reportCompleteness(trackedInScope(policy), lcov),
    ...compare(current, effective, policy.ratchetTolerance ?? 0.1),
    ...baselineTamper(prev, baseline, labels),
  ];
  log.log(
    `Gesamt: Zeilen ${current.lines} % (Basis ${effective.lines}), Zweige ${current.branches} % (Basis ${effective.branches})`,
  );
  for (const x of failures) log.error(`${x.code}: ${JSON.stringify(x)}`);
  return failures.length === 0 ? 0 : 1;
}

if (isEntrypoint(import.meta.url)) process.exit(main(process.argv.slice(2)));
