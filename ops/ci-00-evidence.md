# CI-00: Nachweis der Prüfkette (OD-28)

CI-00 belegt, dass ungeprüfter Code nicht nach `main` oder `production` gelangt. Unter OD-28 gilt die reduzierte Form:
CI00-A, CI00-B, CI00-C und CI00-F. CI00-D/E/G/H/I entfallen.

| Fall                    | Erwartung                                          | Nachweis                                                                             | Stand   |
| ----------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------ | ------- |
| CI00-A bekannt schlecht | ungepinnte Action und Formatfehler machen `ci` rot | PR #5 (Entwurf, nicht gemergt), Lauf 45663820585                                     | erfüllt |
| CI00-B bekannt gut      | sauberer PR macht `ci` grün und wird gemergt       | PR #4, Lauf 45663594056                                                              | erfüllt |
| CI00-C direkter Push    | `git push origin HEAD:main` wird abgewiesen        | Ablehnung „Required status check ci is expected“ (2026-11-25)                        | erfüllt |
| CI00-F Abdeckung        | sinkende Abdeckung macht `unit` und damit `ci` rot | Unit-Tests der Ratsche (Rückgang, Manipulation, Abschwächung); Lauf auf GitHub folgt | offen   |

Die Läufe liegen unter `https://github.com/4ms2dz5s5y-coder/terramag-website/actions/runs/<Lauf>`.

## Rulesets (setzt der Product Owner in der GitHub-Oberfläche)

Für `main` und `production`:

- Pull Request erforderlich, 0 Freigaben (OD-28: Prüfung über die Protokolle L1 und L2).
- Pflicht-Check `ci` auf dem aktuellen head SHA. `ci` hängt an `lint`, `pin-check`, `unit`, `security`, `guard` und
  `review-gate`; zusätzlich `guard` und `review-gate` direkt als Pflicht-Checks eintragen. `e2e` erst eintragen,
  wenn P-SITE-01 in `main` ist: Ein Pflicht-Check ohne Job bliebe auf „expected“ und blockierte jeden PR.
- `review-gate` prüft, dass für den aktuellen head SHA je ein gültiges Protokoll von L1 und L2 in der Beschreibung
  steht, keines davon offene P0/P1 enthält und jede offene P2 eine Entscheidung des Product Owners hat. Das ersetzt
  unter OD-28 die menschliche Freigabe.
- Kein Force-Push, kein Löschen.
- Bypass-Liste leer.

Cloudflare Pages baut nur aus `production`.

Prüfung des Ergebnisses (auf dem Rechner des Product Owners):

```bash
gh api repos/4ms2dz5s5y-coder/terramag-website/rulesets
git push origin HEAD:main   # muss abgewiesen werden
```

## Wiederherstellung

Rulesets sind in GitHub versioniert. Vor jeder Änderung den Export sichern (Settings → Rules → Rulesets → Export) und
bei Bedarf wieder importieren.
