# CI-00: Nachweis der Prüfkette (OD-28)

CI-00 belegt, dass ungeprüfter Code nicht nach `main` oder `production` gelangt. Unter OD-28 gilt die reduzierte Form:
CI00-A, CI00-B, CI00-C und CI00-F. CI00-D/E/G/H/I entfallen.

Gesamtstand: **erfüllt** (alle vier Fälle belegt, 2026-11-30).

| Fall                    | Erwartung                                          | Nachweis                                                                                                                               | Stand   |
| ----------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| CI00-A bekannt schlecht | ungepinnte Action und Formatfehler machen `ci` rot | altes Repo: PR #5 (Entwurf, nicht gemergt), Lauf 45663820585                                                                           | erfüllt |
| CI00-B bekannt gut      | sauberer PR macht `ci` grün und wird gemergt       | altes Repo: PR #4, Lauf 45663594056                                                                                                    | erfüllt |
| CI00-C direkter Push    | `git push origin HEAD:main` wird abgewiesen        | neues Repo: Ablehnung `GH013` „Changes must be made through a pull request“, „4 of 4 required status checks are expected“ (2026-11-30) | erfüllt |
| CI00-F Abdeckung        | sinkende Abdeckung macht `unit` und damit `ci` rot | altes Repo: PR #17 (Entwurf, geschlossen), Lauf 46056568093: `LINES_BELOW_THRESHOLD`, `CRITICAL_FILE_FLOOR_LINES`                      | erfüllt |

**Repository-Wechsel (OD-31).** Das alte Repository `terramag-website` wurde privat; dort setzt GitHub im
Gratis-Tarif keine Rulesets durch, und #15 und #16 wurden mit rotem `ci` gemergt. Die Historie wurde bereinigt
(Autor-Adressen) und in das neue, öffentliche Repository `terramag-website.new` übertragen; alle SHAs haben sich
geändert (alter Stand `5fd7108` = neuer Stand `82393d3`). Das alte Repository ist privat archiviert; die Läufe von
CI00-A, -B und -F liegen dort unter `https://github.com/4ms2dz5s5y-coder/terramag-website/actions/runs/<Lauf>` und
sind nur für den Product Owner sichtbar. CI00-C wurde im neuen Repository wiederholt.

## Rulesets (setzt der Product Owner in der GitHub-Oberfläche)

Für `main` und `production`:

- Pull Request erforderlich, 0 Freigaben (OD-28: Prüfung über die Protokolle L1 und L2).
- Pflicht-Checks `ci`, `guard`, `review-gate` und `e2e` auf dem aktuellen head SHA. `ci` hängt an `lint`,
  `pin-check`, `e2e`, `unit`, `security`, `guard` und `review-gate`. Ein neuer Pflicht-Check erst eintragen, wenn sein
  Job in `main` ist: Ein Pflicht-Check ohne Job bliebe auf „expected“ und blockierte jeden PR.
- Das Repository muss öffentlich bleiben: Bei privaten Repositorys im Gratis-Tarif werden Rulesets nicht
  durchgesetzt.
- Der Agent darf nach `main` mergen, aber nur bei grünen Pflicht-Checks (OD-30); nie über eine Umgehung. Nur der
  Product Owner setzt die Labels `policy-exception` und `coverage-exception`, schreibt `/disposition`-Zeilen, setzt
  das Häkchen „CI-Änderung vom Product Owner geprüft“ und gibt alles nach `production` frei.
- `review-gate` prüft, dass für den aktuellen head SHA je ein gültiges Protokoll von L1 und L2 in der Beschreibung
  steht, keines davon offene P0/P1 enthält und jede offene P2 eine Entscheidung des Product Owners hat. Das ersetzt
  unter OD-28 die menschliche Freigabe.
- Kein Force-Push, kein Löschen.
- Bypass-Liste leer.

Cloudflare Pages baut nur aus `production`.

Prüfung des Ergebnisses (auf dem Rechner des Product Owners):

```bash
gh api repos/4ms2dz5s5y-coder/terramag-website.new/rulesets
git push origin HEAD:main   # muss abgewiesen werden
```

## Wiederherstellung

Rulesets sind in GitHub versioniert. Vor jeder Änderung den Export sichern (Settings → Rules → Rulesets → Export) und
bei Bedarf wieder importieren.
