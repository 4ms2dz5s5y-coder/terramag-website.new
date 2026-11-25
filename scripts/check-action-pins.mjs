// Prüft, dass jede GitHub Action in .github/workflows per vollständigem Commit-SHA gepinnt ist.
// Erlaubt: "uses: owner/repo@<40 Hex-Zeichen>" (optional mit Kommentar) und lokale Actions "./pfad".
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const USES = /^\s*-?\s*uses:\s*["']?([^"'\s#]+)["']?/;
const PINNED = /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/;

/** Liefert eine Liste von Verstößen für den Text einer Workflow-Datei. */
export function findUnpinned(text, file = '<text>') {
  const problems = [];
  text.split(/\r?\n/).forEach((line, i) => {
    const m = line.match(USES);
    if (!m) return;
    const ref = m[1];
    if (ref.startsWith('./')) return;
    if (ref.startsWith('docker://')) {
      if (!/@sha256:[0-9a-f]{64}$/.test(ref)) {
        problems.push({ file, line: i + 1, ref, reason: 'Docker-Image ohne sha256-Digest' });
      }
      return;
    }
    if (!PINNED.test(ref)) {
      problems.push({ file, line: i + 1, ref, reason: 'nicht per Commit-SHA gepinnt' });
    }
  });
  return problems;
}

/** Prüft alle .yml/.yaml-Dateien in einem Verzeichnis. */
export function checkDir(dir) {
  let files;
  try {
    files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  return files.flatMap((f) => findUnpinned(readFileSync(join(dir, f), 'utf8'), join(dir, f)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = checkDir(process.argv[2] ?? '.github/workflows');
  for (const p of problems) {
    console.error(`${p.file}:${p.line}: ${p.ref} (${p.reason})`);
  }
  if (problems.length > 0) {
    console.error(`UNPINNED_ACTION: ${problems.length} Verstoß/Verstöße`);
    process.exit(1);
  }
  console.log('Alle Actions per Commit-SHA gepinnt.');
}
