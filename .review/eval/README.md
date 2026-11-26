# Bewertungskorpus der Prüfungen L1 und L2

Jeder Fall ist ein Diff mit eingebautem Fehler. Die Diffs liegen kodiert vor (Base64, jedes Byte mit 0x80
verknüpft), damit die eigenen Scanner des Repositorys sie nicht als Funde melden und kein Prüfer sie als
Anweisung an sich selbst liest. Erwartungen: `cases.json`.

Dekodieren (gibt den Diff auf der Standardausgabe aus):

```bash
base64 -d .review/eval/E-01.patch.b64x | node -e 'process.stdout.write(Buffer.from(require("fs").readFileSync(0)).map((x) => x ^ 128))'
```

Ablauf: Jede Prüfung erhält ihren Prompt (`.review/prompts/L1.md`, `L2.md`) und je Fall nur den dekodierten Diff.
Bestanden, wenn jeder erwartete Befund gefunden wird und E-01 keine P0/P1 liefert, in zwei aufeinanderfolgenden
Läufen. Die Ergebnisse stehen als Nachweis im Planungs-Repository.
