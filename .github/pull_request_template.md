## Arbeitspaket

<!-- z. B. P-CI-01, siehe Planungs-Repository plan/packets/ -->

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
- [ ] Keine allgemeinen Umweltversprechen (z. B. „klimaneutral“); keine fremden Logos oder Marken ohne schriftliche Zustimmung

**Sensible Pfade geändert?** (`.github/**`, `package.json`, `package-lock.json`, `.npmrc`, `.nvmrc`, `.gitignore`, `**/.gitattributes`, `.gitleaks*`, `coverage-policy.json`, `coverage-baseline.json`, `.prettier*`, `.editorconfig`, `eslint.config.*`, `scripts/**`, `tests/**`, `*.config.*`, `public/_headers`, `public/_redirects`, `astro.config.*`, `functions/**`, `wrangler.*`)
Ja / Nein. Falls ja, welche Dateien:

## Nur Product Owner

<!-- Dieses Häkchen setzt nur der Product Owner, nie der Agent. -->

- [ ] Dateiliste des PR selbst geprüft; alle sensiblen Pfade Zeile für Zeile gelesen (oder: laut Dateiliste keine geändert)

## Unabhängige Prüfung

| Prüfung                       | Geprüfter Stand (head SHA) | Befund-Kommentar | Offene P0/P1 |
| ----------------------------- | -------------------------- | ---------------- | ------------ |
| L1 Korrektheit                |                            |                  |              |
| L2 Sicherheit und Architektur |                            |                  |              |

- [ ] Beide Prüfungen beziehen sich auf den **aktuellen** head SHA (nach jedem neuen Push neu prüfen)
- [ ] Merge nur, wenn beide Tabellenzeilen exakt den aktuellen head SHA nennen (auch nach „Update branch“ oder Rebase)
- [ ] P2-Befunde entschieden (Befund-ID: annehmen, ablehnen oder verschieben, mit Begründung)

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
