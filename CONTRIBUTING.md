# Wie Änderungen ablaufen

## Rollen

| Rolle                                             | Wer                                                       |
| ------------------------------------------------- | --------------------------------------------------------- |
| Product Owner (Freigabe, Merge, Veröffentlichung) | GitHub `@4ms2dz5s5y-coder`                                |
| Umsetzung                                         | Claude (Agent), arbeitet nur auf eigenen Branches         |
| Unabhängige Prüfung                               | zwei separate Prüf-Agenten pro Pull Request (siehe unten) |

Namen von Personen stehen nicht in diesem Repository. Die Zuordnung der Rollen liegt im privaten Planungs-Repository.

## Ablauf pro Änderung

1. **Ein Arbeitspaket = ein Branch = ein Pull Request.** Branch-Name: `claude/<paket-id>`, z. B. `claude/p-ci-01`.
2. Niemand pusht direkt auf `main` oder `production`. Durchgesetzt wird das durch Rulesets in den Repository-Einstellungen: Pull Request erforderlich, kein Force-Push, kein Löschen, `production` nur aus `main`.
3. Jeder Pull Request nennt sein Arbeitspaket, beschreibt die Änderung und führt die Prüfbefehle mit Ergebnis auf.
4. **Zwei unabhängige Prüfungen** laufen vor dem Merge, jede in einer eigenen, frischen Sitzung:
   - **L1 Korrektheit:** Logik, Tests, Vollständigkeit gegenüber dem Paket, Richtigkeit der Aussagen.
   - **L2 Sicherheit und Architektur:** Sicherheitsheader, Datenschutz, personenbezogene Daten, Drittanbieter, Rechtsrisiken.

   Jede Prüfung nennt den **geprüften Commit (head SHA)**. Die Befunde werden als Kommentar mit den Stufen P0 bis P3 angehängt. **P0 und P1 blockieren den Merge.** Bei P2 entscheidet der Product Owner und hält die Entscheidung pro Befund-ID fest. **Wird nach einer Prüfung noch etwas gepusht, laufen beide Prüfungen erneut auf dem neuen Stand.**

5. Die automatischen Prüfungen (CI) müssen grün sein.
6. **Der Product Owner liest die Änderung und mergt sie selbst.**

**Übergangsphase:** Bis die automatischen Prüfungen vollständig stehen (Pakete P-REPO-01 bis P-CI-04), fehlen Teile der CI. Der Product Owner prüft dann selbst, und die Prüf-Agenten laufen manuell.

**Hinweis zu Rulesets:** Code-Owner-Freigaben dürfen nicht verpflichtend sein. Der Product Owner ist selbst Autor der Pull Requests und kann sie nicht freigeben.

## Sensible Pfade

Diese Dateien können die Prüfungen oder die Sicherheit der Seite selbst verändern:

- `.github/**` (Workflows, Vorlagen, CODEOWNERS)
- `package.json`, `package-lock.json`, `.npmrc`, `.nvmrc`
- `.gitignore`, `.gitattributes` (auch in Unterordnern), `.gitleaks*`, `coverage-policy.json`, `coverage-baseline.json`, `.prettier*`, `.editorconfig`, `eslint.config.*`
- `scripts/**`, `tests/**`, `*.config.*`
- `public/_headers`, `public/_redirects`
- `astro.config.*`, `functions/**`, `wrangler.*`

Ein Pull Request, der einen dieser Pfade ändert, listet ihn in der Vorlage auf. Der Product Owner liest diese Änderungen Zeile für Zeile. Das Häkchen dafür setzt nur der Product Owner selbst, nie der Agent.

## Abdeckung

- Geänderter Code: mindestens 90 % Zeilen und 80 % Zweige; kritische Skripte 100 % / 95 % (`coverage-policy.json`).
- Gesamtabdeckung: darf die Untergrenze in `coverage-baseline.json` nicht unterschreiten (Ratsche). Die Untergrenze ist bewusst niedriger als der aktuelle Stand, damit sie die Regel für geänderten Code nicht verschärft. Der Product Owner hebt sie nach Merges gezielt an (`node scripts/coverage-ratchet.mjs --update`); das Skript hält dabei automatisch 5 Punkte (Zeilen) bzw. 10 Punkte (Zweige) Abstand zum aktuellen Stand.
- Jede gemessene Datei muss im Bericht vorkommen. Kritische Skripte müssen bei jedem Lauf **als Ganzes** 100 % / 95 % erreichen. Werden Tests gelöscht, fällt das dadurch auf.
- Bekannte Grenze: Code in `*.test.mjs`-Dateien wird nicht gemessen. Produktiver Code gehört nicht in Testdateien.

## Abdeckungs-Ausnahmen

Das Label `coverage-exception` erlaubt, die Abdeckungs-Basislinie oder -Richtlinie zu senken. **Nur der Product Owner setzt es, nie der Agent.** Das ist eine verfahrensmäßige Kontrolle: technisch kann jedes Konto mit Schreibrecht Labels setzen. Jede Ausnahme wird im Planungs-Repository begründet.

## Inhalte

- Texte entstehen zuerst als Entwurf im privaten Planungs-Repository. Hierher kommt nur der freigegebene Text.
- Testdaten verwenden Platzhalter wie `[Name 1]`.
- Team- und Impressumsdaten kommen ausschließlich aus den Produktions-Umgebungsvariablen `TM_TEAM_JSON` und `TM_IMPRESSUM_JSON`. In der ersten Version erscheinen nur Namen: keine Fotos, Rollen oder Lebensläufe.

## Veröffentlichung

Veröffentlicht wird nur über einen Pull Request von `main` nach `production`, mit vollständig ausgefüllter Release-Checkliste in der Vorlage.
