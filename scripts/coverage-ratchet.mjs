// Ratsche für die Gesamtabdeckung: darf gegenüber coverage-baseline.json nicht sinken.
// Die Basislinie darf in einem PR nur steigen. Ein Absenken braucht das Label "coverage-exception"
// (setzt nur der Product Owner; Entscheidung im Planungs-Repository dokumentiert).
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { parseLcov, totals, isEntrypoint, parseLabels } from './coverage-lib.mjs';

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

function readBaselineAt(ref, file) {
  try {
    return JSON.parse(
      execFileSync('git', ['show', `${ref}:${file}`], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }),
    );
  } catch {
    return null;
  }
}

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : fallback;
}

if (isEntrypoint(import.meta.url)) {
  const baselineFile = arg('baseline', 'coverage-baseline.json');
  const policy = JSON.parse(readFileSync(arg('policy', 'coverage-policy.json'), 'utf8'));
  const current = totals(parseLcov(readFileSync(arg('lcov', 'coverage/lcov.info'), 'utf8')));
  const baseline = JSON.parse(readFileSync(baselineFile, 'utf8'));

  if (process.argv.includes('--update')) {
    const next = {
      lines: Math.max(baseline.lines, Math.floor(current.lines * 10) / 10),
      branches: Math.max(baseline.branches, Math.floor(current.branches * 10) / 10),
    };
    writeFileSync(baselineFile, JSON.stringify(next, null, 2) + '\n');
    console.log(`Basislinie: Zeilen ${next.lines} %, Zweige ${next.branches} %`);
    process.exit(0);
  }

  const failures = compare(current, baseline, policy.ratchetTolerance ?? 0.1);
  const base = arg('base');
  if (base) {
    const labels = parseLabels(process.env.PR_LABELS);
    failures.push(...baselineTamper(readBaselineAt(base, baselineFile), baseline, labels));
  }
  console.log(
    `Gesamt: Zeilen ${current.lines} % (Basis ${baseline.lines}), Zweige ${current.branches} % (Basis ${baseline.branches})`,
  );
  for (const x of failures) console.error(`${x.code}: ${JSON.stringify(x)}`);
  process.exit(failures.length === 0 ? 0 : 1);
}
