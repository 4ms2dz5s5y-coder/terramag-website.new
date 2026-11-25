// Abdeckung der geänderten Zeilen und Zweige gegenüber einer Basis (Pull Request).
// Regeln aus coverage-policy.json: geänderter Code ≥ 90 % Zeilen / ≥ 80 % Zweige,
// kritische Pfade ≥ 100 % / ≥ 95 %. Eine geänderte Quelldatei ohne Eintrag im Bericht zählt als 0 %.
import { readFileSync } from 'node:fs';
import { parseLcov, gitChangedLines, matchesAny, isEntrypoint } from './coverage-lib.mjs';

/** Bewertet geänderte Zeilen gegen einen lcov-Bericht. Gibt { ok, failures, report } zurück. */
export function evaluate(changed, lcovFiles, policy) {
  const failures = [];
  const report = [];
  const inScope = (p) => matchesAny(p, policy.include) && !matchesAny(p, policy.exclude ?? []);
  const groups = {
    changed: { lt: 0, lh: 0, bt: 0, bh: 0 },
    critical: { lt: 0, lh: 0, bt: 0, bh: 0 },
  };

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
    report.push({ file, critical: isCritical, lines: `${lh}/${lt}`, branches: `${bh}/${bt}` });
  }

  const pct = (h, t) => (t === 0 ? 100 : (h / t) * 100);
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

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : fallback;
}

if (isEntrypoint(import.meta.url)) {
  const base = arg('base');
  if (!base) {
    console.error(
      'USAGE: node scripts/diff-coverage.mjs --base <ref> [--lcov coverage/lcov.info] [--policy coverage-policy.json]',
    );
    process.exit(2);
  }
  const policy = JSON.parse(readFileSync(arg('policy', 'coverage-policy.json'), 'utf8'));
  const lcov = parseLcov(readFileSync(arg('lcov', 'coverage/lcov.info'), 'utf8'));
  const result = evaluate(gitChangedLines(base), lcov, policy);
  for (const r of result.report) {
    console.log(
      `${r.critical ? '[kritisch] ' : ''}${r.file}: Zeilen ${r.lines}, Zweige ${r.branches}`,
    );
  }
  const f = (n) => n.toFixed(1);
  console.log(
    `Geändert: Zeilen ${f(result.summary.changed.lines)} %, Zweige ${f(result.summary.changed.branches)} %`,
  );
  console.log(
    `Kritisch: Zeilen ${f(result.summary.critical.lines)} %, Zweige ${f(result.summary.critical.branches)} %`,
  );
  for (const x of result.failures) console.error(`${x.code}: ${JSON.stringify(x)}`);
  process.exit(result.ok ? 0 : 1);
}
