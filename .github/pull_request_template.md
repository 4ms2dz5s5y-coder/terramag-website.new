## Arbeitspaket

<!-- z. B. P-CI-01, siehe privates Planungs-Repository -->

Paket:

## Änderung

<!-- Was ändert sich und warum? -->

## Prüfbefehle

```bash
# Befehle aus dem Arbeitspaket, mit Ergebnis
```

## Checkliste (Autor)

- [ ] Keine personenbezogenen Daten (Namen, Adressen, private E-Mails) im Diff, auch nicht in Testdaten
- [ ] Keine Geheimnisse, Tokens, `.env`- oder `.dev.vars`-Dateien
- [ ] Keine Drittanbieter-Einbindungen, Cookies oder Tracking
- [ ] Jede neue Aussage mit Zahl hat eine freigegebene Quelle
- [ ] Label `coverage-exception` nicht gesetzt (setzt nur der Product Owner)
- [ ] Label `policy-exception` nicht gesetzt, oder vom Agenten nach OD-38 gesetzt (nur wenn jede geänderte sensible Datei auf der Positivliste nach OD-38 in CONTRIBUTING, Abschnitt „Wer Häkchen, Label und Entscheidungen setzt“, steht)
- [ ] Keine allgemeinen Umweltversprechen (z. B. „klimaneutral“); keine fremden Logos oder Marken ohne schriftliche Zustimmung

**Sensible Pfade geändert?** (Liste: `CONTRIBUTING.md`, Abschnitt „Sensible Pfade“, identisch mit `GUARDED_GLOBS`)
Ja / Nein. Falls ja, welche Dateien:

## Product Owner (Agent nur nach OD-38)

<!-- Dieses Häkchen setzt der Product Owner. Der Agent nur nach OD-38 (Positivliste in CONTRIBUTING, Vermerk „gesetzt vom Agenten nach OD-38“). -->

- [ ] Dateiliste des PR selbst geprüft; alle sensiblen Pfade Zeile für Zeile gelesen (oder: laut Dateiliste keine geändert)

## Unabhängige Prüfung

<!-- Je Prüfung (L1, L2) ein Codeblock mit der Sprachangabe review-record, Schema .review/schema-v1.json
     (CONTRIBUTING.md, „Review-Gate“). Der Agent trägt die Protokolle der Prüf-Agenten unverändert ein.
     Nach jedem neuen Push laufen beide Prüfungen erneut. -->

## Product Owner: Entscheidungen und CI-Änderungen (Agent nur nach OD-36/OD-38)

<!-- Diesen Abschnitt bearbeitet der Product Owner. Der Agent schreibt /disposition-Zeilen nach OD-36 und setzt das Häkchen nur nach OD-38 (Positivliste in CONTRIBUTING), jeweils mit Vermerk.
     Je offenem P2 eine Zeile: /disposition L1-1 accept|reject|defer Begründung -->

- [ ] CI-Änderung vom Product Owner geprüft

## Nur für Releases (`main` → `production`)

- [ ] Abschließende Prüfung (G7) abgeschlossen; Abweichungen gemäß Entscheidung OD-28 dokumentiert
- [ ] Qualifizierung (G6) für genau diesen Stand bestanden, inklusive Rollback-Übung unter 5 Minuten
- [ ] Externe kostenlose Rechtsprüfung (P-LEGAL-CHECK) abgeschlossen
- [ ] Impressum und Datenschutzerklärung geprüft; Risikoerklärung vom Product Owner und vom Impressum-Verantwortlichen unterschrieben (Nachweis im Planungs-Repository)
- [ ] Impressum-Verantwortlicher hat Impressum und Daten freigegeben
- [ ] Schriftliche Einwilligung jeder genannten Person liegt vor (Nachweis im Planungs-Repository)
- [ ] Produktions-Umgebungsvariablen `TM_IMPRESSUM_JSON` und `TM_TEAM_JSON` gesetzt und auf der geschützten Vorschau-Adresse geprüft, **bevor** die Domain verbunden wird
- [ ] Vergleich der ausgelieferten Dateien mit dem geprüften Build (compare-served) erneut bestanden
- [ ] Markenrecherche ohne Konflikt
- [ ] Geheimnis- und PII-Scan auf dem Release-Stand sauber

Nach dem Merge:

- [ ] Zeitplan der Verfügbarkeitsprüfung (P-OPS-01) mit Produktions-URL aktiviert; 14-Tage-Beobachtung gestartet
