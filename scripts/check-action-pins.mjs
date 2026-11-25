// Prüft, dass jede GitHub Action per vollständigem Commit-SHA gepinnt ist.
// Geprüft werden Workflows (.github/workflows/*.y?ml) und lokale Actions (.github/actions/**/action.y?ml).
// Die Dateien werden mit einem YAML-Parser gelesen, damit jede Schreibweise erkannt wird
// (Block-, Flow- und gequoteter Stil, Wert in der Folgezeile). Unklare Fälle schlagen fehl (fail closed).
// Nicht geprüft (bewusste Grenze): Images unter jobs.*.container und services.*.image sowie FROM-Zeilen
// in Dockerfiles lokaler Docker-Actions.
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseAllDocuments, isAlias, isMap, isSeq, isScalar } from 'yaml';
import { isEntrypoint } from './coverage-lib.mjs';

const PINNED = /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/;
const DOCKER_PINNED = /^docker:\/\/.+@sha256:[0-9a-f]{64}$/;

/** Startposition des ersten Knotens mit Positionsangabe (sonst 0). */
export function offsetOf(...nodes) {
  const n = nodes.find((x) => x && Array.isArray(x.range));
  return n ? n.range[0] : 0;
}

function lineOf(text, offset) {
  return text.slice(0, offset).split('\n').length;
}

/** Prüft einen einzelnen uses-Wert. Gibt null zurück, wenn er erlaubt ist, sonst einen Grund. */
export function classify(ref) {
  if (typeof ref !== 'string' || ref.trim() === '') return 'uses ohne gültigen Text-Wert';
  if (ref !== ref.trim()) return 'Leerzeichen am Rand (fail closed)';
  if (/^docker:\/\//i.test(ref)) {
    return DOCKER_PINNED.test(ref) ? null : 'Docker-Image ohne sha256-Digest';
  }
  if (ref.startsWith('./')) {
    // Lokale Actions nur unter .github/actions/ (dort werden sie mitgeprüft).
    const local =
      /^\.\/\.github\/actions\/[\w./-]+$/.test(ref) ||
      /^\.\/\.github\/workflows\/[\w.-]+\.ya?ml$/.test(ref);
    return local && !ref.includes('..')
      ? null
      : 'lokale Action außerhalb von .github/actions/ bzw. .github/workflows/';
  }
  return PINNED.test(ref) ? null : 'nicht per Commit-SHA gepinnt';
}

/** Liefert alle Verstöße im Text einer YAML-Datei. Jeder Schlüssel "uses" wird geprüft, egal wo. */
export function findUnpinned(text, file = '<text>') {
  const problems = [];
  const docs = parseAllDocuments(text);
  for (const doc of docs) {
    if (doc.errors.length > 0) {
      problems.push({
        file,
        line: 1,
        ref: '',
        reason: `YAML nicht lesbar: ${doc.errors[0].message}`,
      });
      continue;
    }
    const stack = new Set(); // nur Vorfahren: erkennt Zyklen, erlaubt Wiederverwendung von Ankern
    const done = new Map(); // Knoten → besuchte Kontexte; verhindert exponentielles Abwandern geteilter Anker
    const visit = (node, path = []) => {
      if (isMap(node) || isSeq(node)) {
        const ctx =
          path.length === 1 && String(path[0]).toLowerCase() === 'runs' ? 'runs' : 'other';
        if (!stack.has(node)) {
          const seenCtx = done.get(node) ?? new Set();
          if (seenCtx.has(ctx)) return;
          seenCtx.add(ctx);
          done.set(node, seenCtx);
        }
        if (stack.has(node)) {
          problems.push({
            file,
            line: lineOf(text, offsetOf(node)),
            ref: '',
            reason: 'rekursiver Anker (fail closed)',
          });
          return;
        }
        stack.add(node);
      }
      if (isMap(node)) {
        for (const pair of node.items) {
          const keyNode = isAlias(pair.key) ? pair.key.resolve(doc) : pair.key;
          const key = isScalar(keyNode) ? keyNode.value : undefined;
          if (keyNode !== null && keyNode !== undefined && !isScalar(keyNode)) {
            const off = offsetOf(pair.key);
            problems.push({
              file,
              line: lineOf(text, off),
              ref: '',
              reason: 'Schlüssel ist kein einfacher Text (fail closed)',
            });
            visit(pair.value, [...path, '?']);
            continue;
          }
          const atRunsImage = path.length === 1 && String(path[0]).toLowerCase() === 'runs';
          if (atRunsImage && typeof key === 'string' && key.toLowerCase() === 'image') {
            // Docker-Image einer lokalen Docker-Action (runs.image): docker:// muss per Digest gepinnt sein.
            const imgNode = isAlias(pair.value) ? pair.value.resolve(doc) : pair.value;
            const img = isScalar(imgNode) ? imgNode.value : undefined;
            if (
              typeof img === 'string' &&
              (img !== img.trim() || /^\s*docker:\/\//i.test(img)) &&
              !DOCKER_PINNED.test(img)
            ) {
              const off = offsetOf(pair.value);
              problems.push({
                file,
                line: lineOf(text, off),
                ref: img,
                reason: 'Docker-Image ohne sha256-Digest',
              });
            }
          }
          if (typeof key === 'string' && key.toLowerCase() === 'uses') {
            const valueNode = isAlias(pair.value) ? pair.value.resolve(doc) : pair.value;
            const ref = isScalar(valueNode) ? valueNode.value : undefined;
            const reason = classify(ref);
            if (reason) {
              const off = offsetOf(pair.value, pair.key);
              problems.push({ file, line: lineOf(text, off), ref: String(ref ?? ''), reason });
            }
          }
          visit(isAlias(pair.value) ? pair.value.resolve(doc) : pair.value, [...path, key]);
        }
      } else if (isSeq(node)) {
        node.items.forEach((item) =>
          visit(isAlias(item) ? item.resolve(doc) : item, [...path, '[]']),
        );
      }
      stack.delete(node);
    };
    visit(doc.contents);
  }
  const unique = new Map(problems.map((p) => [`${p.file}:${p.line}:${p.ref}:${p.reason}`, p]));
  return [...unique.values()];
}

// Symlinks werden nicht verfolgt, sondern als Verstoß gemeldet (fail closed):
// der Runner würde ihnen folgen, die Prüfung soll das nicht stillschweigend übergehen.
function yamlFiles(dir, recursive, problems) {
  let entries;
  try {
    if (lstatSync(dir).isSymbolicLink()) {
      problems.push({ file: dir, line: 1, ref: '', reason: 'Symlink nicht erlaubt (fail closed)' });
      return [];
    }
    entries = readdirSync(dir);
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  return entries.flatMap((name) => {
    const path = join(dir, name);
    const st = lstatSync(path);
    if (st.isSymbolicLink()) {
      problems.push({
        file: path,
        line: 1,
        ref: '',
        reason: 'Symlink nicht erlaubt (fail closed)',
      });
      return [];
    }
    if (recursive && st.isDirectory()) return yamlFiles(path, true, problems);
    return /\.ya?ml$/i.test(name) ? [path] : [];
  });
}

/** Prüft alle YAML-Dateien in einem Workflow-Verzeichnis (optional rekursiv). */
export function checkDir(dir, { recursive = false } = {}) {
  const problems = [];
  const files = yamlFiles(dir, recursive, problems);
  return [...problems, ...files.flatMap((f) => findUnpinned(readFileSync(f, 'utf8'), f))];
}

/** Prüft Workflows und lokale Actions eines Repositorys. */
export function checkRepo(root = '.') {
  const gh = join(root, '.github');
  try {
    if (lstatSync(gh).isSymbolicLink()) {
      return [{ file: gh, line: 1, ref: '', reason: 'Symlink nicht erlaubt (fail closed)' }];
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  return [
    ...checkDir(join(root, '.github', 'workflows')),
    ...checkDir(join(root, '.github', 'actions'), { recursive: true }),
  ];
}

if (isEntrypoint(import.meta.url)) {
  const problems = process.argv[2]
    ? checkDir(process.argv[2], { recursive: true })
    : checkRepo('.');
  for (const p of problems) {
    console.error(`${p.file}:${p.line}: ${p.ref} (${p.reason})`);
  }
  if (problems.length > 0) {
    console.error(`UNPINNED_ACTION: ${problems.length} Verstoß/Verstöße`);
    process.exit(1);
  }
  console.log('Alle Actions per Commit-SHA gepinnt.');
}
