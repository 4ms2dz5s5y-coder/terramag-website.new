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

   Jede Prüfung nennt den **geprüften Commit (head SHA)** und steht als Prüfprotokoll in der PR-Beschreibung (siehe „Review-Gate“). **P0 und P1 blockieren den Merge.** Bei P2 entscheidet der Product Owner und hält die Entscheidung pro Befund-ID fest. **Wird nach einer Prüfung noch etwas gepusht, laufen beide Prüfungen erneut auf dem neuen Stand.**

5. Die automatischen Prüfungen (CI) müssen grün sein.
6. **Der Product Owner liest die Änderung und mergt sie selbst.**

**Übergangsphase:** Bis die automatischen Prüfungen vollständig stehen (Pakete P-REPO-01 bis P-CI-04), fehlen Teile der CI. Der Product Owner prüft dann selbst, und die Prüf-Agenten laufen manuell.

## Review-Gate

Der Job `review-gate` (Teil des Pflicht-Checks `ci`) prüft die PR-Beschreibung mit `scripts/review-record-check.mjs` aus der **Basis**. Jede Prüfung trägt ihr Protokoll als eigenen Codeblock mit der Sprachangabe `review-record` ein, strenges JSON nach `.review/schema-v1.json`:

```json
{
  "schema_version": 1,
  "lane": "L1",
  "head_sha": "<40 Hex-Zeichen, aktueller head SHA>",
  "prompt_sha256": "<SHA-256 von .review/prompts/L1.md in der Basis>",
  "verdict": "approve",
  "findings": [{ "id": "L1-1", "severity": "P2", "title": "…", "status": "open" }]
}
```

Gezählt wird nur, was GitHub sichtbar darstellt: Codeblöcke (Backticks oder Tilden, jede Länge) und HTML-Kommentare werden erkannt; eine Zeile, die einen Kommentar enthält, zählt nicht. Ein Protokoll ist nur ein Codeblock aus genau drei Backticks mit `review-record`. Häkchen und `/disposition`-Zeilen dürfen höchstens 3 Leerzeichen eingerückt sein.

Protokolle werden streng gelesen: ein doppelter JSON-Schlüssel macht ein Protokoll ungültig. Jede Zeile, die wie ein Protokoll-Zaun aussieht, aber nicht in der gültigen Form steht (eingerückt, mit Tilden, in einem Kommentar), macht die Beschreibung ungültig (`RECORD_MALFORMED`). Der Status `fixed` bedeutet: Die Prüfung hat auf genau diesem head SHA bestätigt, dass ein Befund einer früheren Runde behoben ist.

Bestanden nur, wenn für L1 und L2 je **genau ein** gültiges Protokoll auf dem aktuellen head SHA steht, mit dem Prompt-Hash der Basis, Urteil `approve`, ohne offene P0/P1, und jeder offene P2 eine Entscheidung des Product Owners hat: eine eigene Zeile `/disposition L1-1 accept|reject|defer <Begründung>`. Protokolle älterer Stände zählen nicht. Fehlercodes: `RECORD_MISSING`, `RECORD_STALE`, `RECORD_MALFORMED` (auch: Beschreibung über 64 KB, kein gültiges JSON, Codeblock nicht geschlossen), `RECORD_DUPLICATE`, `PROMPT_MISMATCH`, `REVIEW_BLOCKED`, `P0P1_OPEN`, `P2_UNDISPOSITIONED`, `CI_CHANGE_UNCONFIRMED`.

Ändert ein Pull Request `.github/**`, `.review/**`, `scripts/**`, `.gitleaks.toml`, `osv-scanner.toml`, `pii-large-blobs.json`, `license-policy.json`, `coverage-policy.json` oder `coverage-baseline.json`, schreibt der Job eine Warnung in die Job-Zusammenfassung und bleibt rot, bis in der Beschreibung das Häkchen `- [x] CI-Änderung vom Product Owner geprüft` steht (wer es setzen darf: siehe „Wer Häkchen, Label und Entscheidungen setzt“). Das Ändern der Beschreibung startet die CI neu (Ereignis `edited`).

**Wer Häkchen, Label und Entscheidungen setzt (OD-36, OD-38).** Die Prüf-Agenten haben nur Lesezugriff; der Agent trägt ihre Protokolle unverändert ein. Der Agent darf `/disposition`-Zeilen für P2 schreiben. Die Häkchen unter „Product Owner“ und das Label `policy-exception` setzt er nur, wenn **jede** geänderte Datei aus „Sensible Pfade“ auf dieser Liste steht (die PR-Vorlage gehört nicht dazu, weil sie das Häkchen vorbelegen könnte):

- `content/claims.json`: jeder neue, geänderte oder gelöschte Eintrag (alle Felder, nicht nur `text_de`) ist vom Product Owner freigegeben, mit wörtlicher Antwort als Nachweis (EV) im Planungs-Repository; die EV-Nummer steht in der Beschreibung; `approver` bleibt „Product Owner“.

`tests/**` steht bewusst nicht auf der Liste: Die Browser-Tests setzen Prüfungen durch (z. B. Verbotsbegriffe, Seitengerüst, Header). Dass der Product Owner einer Aussage zugestimmt hat, bestätigt nur der Agent; das ist ein Restrisiko nach OD-28.

**Technische Durchsetzung (P-SEC-01).** Der Richtlinien-Wächter prüft die Positivliste (`AGENT_ALLOWLIST_GLOBS` in `scripts/policy-guard.mjs`). Mit Label hebt er Meldungen ohne weiteres nur auf, wenn jede geänderte geschützte Datei (auch gelöschte und umbenannte) auf der Liste steht und dort eine reguläre Datei ist (kein symbolischer Link, kein Gitlink) und keine andere aufhebbare Meldung vorliegt (z. B. `BINARY_FILE_ADDED`). Sonst braucht das Label zusätzlich das Häkchen „Dateiliste des PR selbst geprüft“ in der Beschreibung, sichtbar außerhalb von Codeblöcken und Kommentaren (`OWNER_REVIEW_UNCONFIRMED`). Ein Häkchen zählt nicht, wenn die Beschreibung einen zuklappbaren Bereich (`<details>`) oder einen Codezaun hinter einem Listenzeichen oder eingerückt unter einem Listeneintrag enthält. Steht irgendwo in der Beschreibung der Vermerk „gesetzt vom Agenten nach OD-38“ (auch in Kommentaren, als HTML-Entität, mit unsichtbaren Zeichen, anderen Leerzeichen oder Bindestrichen), bleibt der Check in diesem Fall rot (`AGENT_WAIVER_OUT_OF_SCOPE`).

**Grenze (OD-28): Das ist ein Schutz gegen Versehen, keine Sperre.** Agent und Product Owner teilen ein GitHub-Konto. Der Wächter sieht nicht, wer das Häkchen gesetzt hat, und der Vermerk ist eine Selbstauskunft des Agenten. Ein Agent, der die Regel absichtlich bricht (Häkchen selbst setzen, Vermerk weglassen), wird technisch nicht aufgehalten. Einen solchen Bruch kann der Product Owner nur bei seiner eigenen Durchsicht erkennen, vor oder nach dem Merge. Eine echte Sperre bräuchte ein eigenes Konto des Product Owners mit Pflicht-Freigabe im Ruleset.

Weitere Bedingungen: L1 und L2 melden auf dem aktuellen head SHA `approve`, kein P0/P1 ist offen, und alle Checks sind grün außer den Meldungen, die das Label aufhebt. Jedes selbst gesetzte Häkchen und jede Entscheidung steht in der Beschreibung mit „gesetzt vom Agenten nach OD-36“ bzw. „nach OD-38“.

**Alles andere nur der Product Owner** (nie der Agent): Häkchen und Label für jede andere Datei aus „Sensible Pfade“, insbesondere `tests/**` (alle Browser-Tests und Fixtures), `.github/pull_request_template.md`, `scripts/**` (alle Prüfskripte, auch `pii-scan.mjs` und `claims-lint.mjs`), `.github/workflows/**`, `.review/**`, `public/_headers`, `public/_redirects`, `src/middleware.*`, `functions/**`, `wrangler.*`, `package.json`, `package-lock.json` und alle Konfigurationsdateien; dazu das Label `coverage-exception` und jedes Release nach `production`. Grund: Der Agent darf die Prüfungen seiner eigenen Arbeit nicht abschalten können.

**Grenzen (OD-28).** Agent und Product Owner teilen ein Konto. Das Gate stellt Vollständigkeit und Aktualität fest, nicht, wer ein Protokoll oder eine Entscheidung geschrieben hat. Das verwendete Modell der Prüf-Agenten steht nicht im Repository; gepinnt sind Schema-Version und Prompt-Hash. Ein Rückbau des Gates sperrt alle Merges (fail closed) und braucht eine dokumentierte Umgehung durch den Product Owner.

**Getrennte Jobs.** Richtlinien-Wächter und PII-Scan laufen im Job `guard`, das Review-Gate im Job `review-gate`. Beide führen keinen Code aus dem Pull Request aus: kein `npm ci`, keine npm-Skripte, Node-Version aus der `.nvmrc` der Basis. So kann PR-Code die Wächter weder über `$GITHUB_ENV` noch über lokale Git-Refs umlenken. Empfohlen: `guard` und `review-gate` zusätzlich zu `ci` als Pflicht-Checks im Ruleset eintragen. Dann blockiert auch ein PR, der die Jobs aus dem Workflow entfernt.

**Bootstrap.** Fehlen `scripts/review-record-check.mjs`, `.review/prompts/L1.md` und `.review/prompts/L2.md` alle drei in der Basis (nur der Pull Request, der das Gate einführt), läuft die Kopie aus dem Pull Request, und zwar nur mit dem Label `policy-exception`. Fehlt nur ein Teil, bricht die CI ab. Die Prüfskripte `policy-guard.mjs` und `pii-scan.mjs` müssen immer in der Basis liegen; sonst bricht die CI ab.

**Bewertungskorpus.** `.review/eval/` enthält die Fälle E-01 bis E-06 mit eingebauten Fehlern und den erwarteten Befunden (`cases.json`). Jede Änderung an den Prompts läuft den Korpus zweimal; die Ergebnisse stehen im Planungs-Repository.

**Hinweis zu Rulesets:** Code-Owner-Freigaben dürfen nicht verpflichtend sein. Der Product Owner ist selbst Autor der Pull Requests und kann sie nicht freigeben.

## Sensible Pfade

Diese Dateien können die Prüfungen oder die Sicherheit der Seite selbst verändern. Die Liste ist identisch mit `GUARDED_GLOBS` in `scripts/policy-guard.mjs`; ein Test prüft die Übereinstimmung.

- `.github/**` (Workflows, Vorlagen, CODEOWNERS)
- `scripts/**` (Prüfskripte und Tests)
- `tests/**` (Browser- und Integrationstests, sobald vorhanden)
- `package.json`, `package-lock.json`, `**/npm-shrinkwrap.json`, `.npmrc`, `.nvmrc`
- `.gitignore`, `.gitattributes`, `**/.gitattributes`
- `.gitleaks.toml`, `.gitleaksignore` (Geheimnis-Prüfung; die Ausnahmedatei ist zusätzlich nie erlaubt, siehe „Nie per Label aufhebbar“)
- `.prettierrc`, `.prettierignore`, `.editorconfig`, `eslint.config.*`, `*.config.*`
- `coverage-policy.json`, `coverage-baseline.json`, `license-policy.json` (Abdeckung und Lizenz)
- `content/claims.json` (Aussagen-Register; Freigabe jeder Aussage durch den Product Owner, siehe „Aussagen-Register (Claims)“)
- `content/legal.json` (Freigabe der Rechtstexte Impressum und Datenschutz durch den Product Owner; ohne Freigabe bleiben die Seiten Platzhalter, ein Produktionsbuild bricht mit LEGAL_UNREVIEWED ab)
- `src/pages/impressum.astro`, `src/pages/datenschutz.astro`, `src/pages/index.astro`, `src/components/Kontakt.astro`, `src/components/Team.astro` (Rechtsseiten sowie Kontakt und Team auf der Startseite: rufen Freigabe und Personendaten über scripts/personendaten.mjs ab)
- `CONTRIBUTING.md` (diese Regeln, auch die Positivliste nach OD-38; nur der Product Owner gibt Änderungen frei)
- `pii-large-blobs.json` (geprüfte große Dateien), `osv-scanner.toml` (Ausnahmen der Schwachstellenprüfung), `.review/**` (Prüfverfahren: Schema, Prompts, Bewertungskorpus)
- `public/_headers`, `public/_redirects`
- `astro.config.*`, `functions/**`, `wrangler.*`
- `**/*.test.*`, `**/*-test.*`, `**/*_test.*`, `**/test-*.*`, `**/test.*`, `**/test/**` (Testdateien, auch in Unterordnern)
- `**/package.json`, `tsconfig*.json`, `jsconfig.json`, `renovate.json`, `.node-version`
- `**/.env*` (Umgebungsdateien)
- `**/.prettierrc`, `**/.prettierrc.*`, `**/prettier.config.*`, `**/.prettierignore`, `**/.editorconfig`, `**/*.config.*`, `**/.npmrc`
- `**/*.spec.*`, `**/__tests__/**`, `e2e/**` (Tests, auch End-to-End)
- `**/vitest.*`, `**/.babelrc*`, `**/.mocharc*`, `**/.stylelintrc*`, `**/.swcrc`, `**/.lintstagedrc*` (Test- und Build-Werkzeuge)
- `.yarnrc.yml`, `.pnpmfile.cjs`, `bunfig.toml` (Paketverwaltung)
- `.husky/**`, `.vscode/**`, `.devcontainer/**` (Hooks, Editor, Entwicklungsumgebung)
- `Dockerfile`, `Makefile`, `netlify.toml`, `vercel.json` (Build und Veröffentlichung)
- `.tool-versions`, `.mise.toml` (Werkzeugversionen)
- `**/.dev.vars*` (lokale Umgebungsdateien), `src/middleware.*` (Anfrageverarbeitung), `**/wrangler.*` (Cloudflare-Konfiguration)

**Jede Änderung an diesen Pfaden macht den Check `ci` rot**, bis das Label `policy-exception` gesetzt ist. Ein Pull Request, der einen dieser Pfade ändert, listet ihn in der Vorlage auf. Wer Häkchen und Label setzen darf, steht unter „Wer Häkchen, Label und Entscheidungen setzt“; Änderungen an der Prüfkette liest der Product Owner selbst Zeile für Zeile.

## Abdeckung

- Geänderter Code: mindestens 90 % Zeilen und 80 % Zweige; kritische Skripte 100 % / 95 % (`coverage-policy.json`).
- Gesamtabdeckung: darf die Untergrenze in `coverage-baseline.json` nicht unterschreiten (Ratsche). Die Untergrenze ist bewusst niedriger als der aktuelle Stand, damit sie die Regel für geänderten Code nicht verschärft. Der Product Owner hebt sie nach Merges gezielt an (`node scripts/coverage-ratchet.mjs --update`); das Skript hält dabei automatisch 5 Punkte (Zeilen) bzw. 10 Punkte (Zweige) Abstand zum aktuellen Stand.
- Jede gemessene Datei muss im Bericht vorkommen. Kritische Skripte müssen bei jedem Lauf **als Ganzes** 100 % / 95 % erreichen. Werden Tests gelöscht, fällt das dadurch auf.
- Bekannte Grenze: Code in `*.test.mjs`-Dateien wird nicht gemessen. Produktiver Code gehört nicht in Testdateien.

## Abdeckungs-Ausnahmen

Das Label `coverage-exception` erlaubt, die Abdeckungs-Basislinie oder -Richtlinie zu senken. **Nur der Product Owner setzt es, nie der Agent.** Das ist eine verfahrensmäßige Kontrolle: technisch kann jedes Konto mit Schreibrecht Labels setzen. Jede Ausnahme wird im Planungs-Repository begründet.

## Richtlinien-Ausnahmen

Das Label `policy-exception` erlaubt, die Lizenzrichtlinie (`license-policy.json`, neue Erlaubnisse oder Ausnahmen) oder den Geheimnisscan (`.gitleaks.toml`) gegenüber dem gemeinsamen Vorfahren von Basis und Pull Request zu ändern. Der Richtlinien-Wächter (`npm run policy-guard`) meldet solche Änderungen sonst als Verstoß.

**Geschützte Dateien.** Der Richtlinien-Wächter meldet jede Änderung an den Pfaden aus „Sensible Pfade“ als `GUARDED_FILE_CHANGED`. Das Label `policy-exception` hebt auch diese Meldung auf; außerhalb der Positivliste OD-38 nur zusammen mit dem Häkchen des Product Owners (siehe „Technische Durchsetzung“).

**Inline-Ausnahmen.** Ein Inline-Marker zum Abschalten des Geheimnisscans in einer hinzugefügten Zeile (der Suppression-Marker von gitleaks) meldet der Wächter als `INLINE_SUPPRESSION`. Dieser Verstoß lässt sich durch kein Label aufheben. Der Wächter prüft dafür jeden Commit der Reihe `mb..HEAD` (nicht nur den Endstand): ein Marker, den ein Zwischen-Commit hinzufügt und ein späterer Commit wieder entfernt, bleibt ein Verstoß. Der Marker wird zusätzlich im vollständigen Inhalt jeder geänderten Datei gesucht, auch in Binärdateien und bei `-diff`-Attribut (dort zeigt git keine Zeilen). Ein Marker, der schon im gemeinsamen Vorfahren stand, zählt nicht; eine Zunahme der Anzahl zählt. Ein Zusammenführungs-Commit (etwa der Merge-Commit, den GitHub für einen Pull Request bildet) wird nur gegen seinen ersten Elternteil geprüft (`--diff-merges=first-parent`, git ab 2.31). Der Stand der Basis gilt dort nicht als hinzugefügt.

**.npmrc.** Der Wächter prüft jede `.npmrc` im Stand HEAD. Erlaubt sind nur die Schlüssel `registry`, `save-exact`, `engine-strict`, `fund`, `audit`, `package-lock`, `ignore-scripts` und `audit-level` (ohne Beachtung der Groß-/Kleinschreibung). Jeder andere Schlüssel, etwa `node-options`, `script-shell`, `scope:registry` oder `replace-registry-host`, meldet `NPMRC_KEY_FORBIDDEN`. Der Schlüssel `registry` ist nur mit dem Wert `https://registry.npmjs.org/` erlaubt (der abschließende Schrägstrich ist optional); jeder andere Wert meldet ebenfalls `NPMRC_KEY_FORBIDDEN`. Jede `.npmrc` im Stand HEAD muss den Modus 100644 oder 100755 haben: ein symbolischer Link (120000) oder ein Gitlink (160000) meldet ebenfalls `NPMRC_KEY_FORBIDDEN`. Dieser Verstoß lässt sich durch kein Label aufheben.

**Nie per Label aufhebbar** sind außerdem: `.gitleaksignore` in jedem Verzeichnis (`GITLEAKSIGNORE_FORBIDDEN`; gitleaks liest sie aus dem Stand), `npm-shrinkwrap.json` im Stand HEAD (`SHRINKWRAP_FORBIDDEN`; npm ci liest sie vor `package-lock.json`), Paketeinträge in `package-lock.json` mit einer anderen Quelle als `https://registry.npmjs.org/` oder mit `link: true` (`LOCKFILE_SOURCE_FORBIDDEN`) und Gitlinks (Modus `160000`, `GITLINK_FORBIDDEN`).

**gitleaks.** In Pull Requests gelten die Regeln aus `.gitleaks.toml` der Basis. Jede `.gitleaksignore` im Stand wird vor dem Scan gelöscht und fehlt im Export; der Wächter meldet sie zusätzlich. Der Export des Arbeitsbaums liest jeden Blob von HEAD direkt (nicht `git archive`, das `export-ignore` beachtet).

**Git-LFS-Zeiger.** Ein hinzugefügter Blob, der mit dem Kopf `version https://git-lfs.github.com/spec/v1` beginnt, meldet der Wächter als `LFS_POINTER_ADDED`. Das Label `policy-exception` hebt es auf.

**Automatisches Mergen.** Ein Pull Request mit geschützten Dateien darf nicht automatisch gemergt werden. Ist Auto-Merge aktiv (`PR_AUTO_MERGE`), meldet der Wächter `AUTO_MERGE_ON_GUARDED`: der Product Owner muss geschützte Pull Requests nach dem Lesen manuell mergen. Dieser Verstoß lässt sich durch kein Label aufheben.

**Große und nicht lesbare Dateien im PII-Scan.** Der PII-Scan liest auch Base64-Läufe, die keinen Text ergeben, als Binärdaten (etwa ein Bild oder eine PDF als data-URI) und entpackt gzip, Flate-Datenströme in PDF und komprimierte PNG-Textblöcke. Umbrochenes Base64 (MIME, PEM) wird zusammengefügt; Base64 in Base64 wird ebenfalls dekodiert. In PDF-Datenströmen entscheidet der Inhalt, nicht das Wörterbuch: Jeder Strom mit zlib-Kopf wird entpackt, ein beschädigter so weit wie möglich, jeder andere roh gelesen.

**Diese Fälle machen den Scan rot:** Blobs über 5 MB (`PII_SCAN_SKIPPED_LARGE`) und Inhalte, die er nicht lesen kann (Regel `unreadable-encoding`): zip, 7z, xz, bzip2, zstd, rar; mehr als 1000 PDF-Datenströme; mehr als 16 MB Lesestrecke je Blob für Ströme, die sich bis "endstream" nicht entpacken lassen und deshalb ab ihrem Anfang bis zum Blobende gelesen werden; dekodierte und entpackte Daten über dem Budget von 1 MB je Blob; zu tiefe Schachtelung.

**Diese Fälle übersieht der Scan still (bekannte Grenzen, kein roter Scan):** umbrochenes Base64 mit einem Präfix oder Zeichen an jeder Zeile (etwa `> ` in zitierten E-Mails) oder mit Leerzeilen im Block (wird zeilenweise gelesen); ein Formatkopf, der in einem Base64-Lauf erst nach 64 Zeichen beginnt; E-Mail-Adressen in Binärdaten und in Base64-Text, der nur verschoben lesbar ist (Müll am Rand), mit einer Endung außerhalb der Liste gängiger Endungen; eine PDF, deren Kopf erst nach 1024 Bytes steht; ein zlib-Strom einer PDF, der gleich am Anfang beschädigt ist (PDF-Leser öffnen ihn ebenfalls nicht), dessen Kopf ungültige Prüfbits hat, der ein voreingestelltes Wörterbuch verlangt (FDICT) oder dem mehr als zwei Leerraum-Bytes vorangehen; PDF-Ströme mit anderen Kodierungen als zlib (etwa ASCII85, LZW). Solche Inhalte liest der Product Owner selbst.

**Freigabe.** Hat der Product Owner eine solche Datei selbst geprüft, trägt er ihren Blob-SHA (`git hash-object <Datei>`) mit Begründung in `pii-large-blobs.json` ein (`{ "version": 1, "blobs": [{ "sha": "<40 Hex>", "reason": "<Text>" }] }`). Die Freigabe gilt nur für genau diesen Inhalt und nie für echte Treffer (E-Mail, Straße). In Pull Requests gilt die Liste nur aus der Basis (`PII_ALLOWLIST_REF`): erst den Eintrag in einem eigenen Pull Request mergen, dann die Datei. Die Liste ist ein geschützter Pfad.

**Schwachstellen (osv-scanner).** Neben `npm audit` (ab high) prüft osv-scanner `package-lock.json` gegen die OSV-Datenbank, ohne Schwellwert. Ausnahmen stehen nur in `osv-scanner.toml`, jede mit `ignoreUntil` (Ablaufdatum) und `reason`. In Pull Requests gilt die Datei aus der Basis; fehlt sie dort, gilt die Kopie aus dem Pull Request nur mit dem Label `policy-exception`, sonst keine Ausnahme.

**Größe der Git-Ausgabe.** Der Wächter liest die Ausgabe von git-Aufrufen bis 512 MiB (`GIT_MAX`). Ein größerer Stand bricht mit einem Fehler (ENOBUFS) ab und gilt als Eingabefehler (Exit-Code 2). Die Grenze anzuheben ist eine Änderung an `scripts/policy-guard.mjs` und läuft als eigener Pull Request mit Lesen durch den Product Owner.

**Arbeitskopie.** Der Wächter prüft nur einen sauberen Stand. Ist die Arbeitskopie nicht sauber, bricht er mit Exit-Code 2 ab, damit Dateiliste und Inhalte aus demselben Stand (HEAD) stammen.

**Binärdateien.** Der Wächter meldet jede neue oder geänderte Datei, die git als binär klassifiziert (`BINARY_FILE_ADDED`). Ausgenommen sind nur Bild- und Schriftformate, deren Inhalt zur Endung passt: `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.avif`, `.ico`, `.woff2` (Dateisignatur, also die ersten Bytes der Datei). Eine Datei mit falscher Signatur wird gemeldet. Das Label `policy-exception` hebt die Meldung auf.

**Verbleibendes Risiko (OD-28).** Ein Pull Request kann den Wächter (`scripts/policy-guard.mjs`), die Prüfkette (`.github/workflows/`) und die Prüfskripte selbst ändern. Der Wächter kann sich also nicht gegen eine Änderung seiner eigenen Datei oder des Workflows absichern. Deshalb liest der Product Owner jede Änderung an diesen Dateien Zeile für Zeile. Der Wächter sorgt dafür, dass solche Änderungen als roter Check sichtbar werden, solange das Label fehlt. Für diese Dateien setzt das Label nur der Product Owner, nie der Agent (siehe „Wer Häkchen, Label und Entscheidungen setzt“). Jede Ausnahme in `license-policy.json` nennt zusätzlich eine prüfende Person im Feld `reviewer`.

**Absichtliche Umgehung der Scanner (Rest zu OD-28).** PII-Scan und gitleaks fangen versehentliche und leicht verschleierte personenbezogene Daten und Geheimnisse, auch in Base64, in Bildern als data-URI und in den oben genannten komprimierten Formaten; was sie nicht lesen können, melden sie. Absichtlich kodierte Inhalte (verschlüsselt, in Base64, Hex oder anderen Alphabeten, in kurze Stücke zerlegt, in Bild- oder Schriftdateien versteckt) erkennt kein Scanner zuverlässig. Wer so etwas absichtlich tut, könnte ebenso den Workflow ändern; beides deckt nur das zeilenweise Lesen durch den Product Owner ab. Lange Kodierungen in einem Diff sind deshalb immer zu dekodieren und zu lesen, bevor das Label gesetzt wird. Eine Regel, die Kodierungen pauschal meldet, wurde geprüft und verworfen: Sie war mit einfachen Mitteln zu umgehen und meldete gewöhnliche Inhalte (Bilder als data-URI, öffentliche Schlüssel).

**L2-03 (Rest zu OD-28).** Auto-Merge kann einen veralteten, aber grünen Pull Request mergen, wenn Auto-Merge erst nach einem grünen Lauf aktiviert wird. Das ist nur mit dem Label `policy-exception` möglich, das der Product Owner erst nach dem Lesen setzt. Deshalb aktiviert der Product Owner Auto-Merge auf geschützten Pull Requests nie.

## Inhalte

- Texte entstehen zuerst als Entwurf im privaten Planungs-Repository. Hierher kommt nur der freigegebene Text.
- Testdaten verwenden Platzhalter wie `[Name 1]`.
- Geltungsbereich der Prüfung: `pii-scan` fängt versehentliche und leicht verschleierte personenbezogene Daten. Absichtliche Kodierungen, die über die genannten hinausgehen, liegen außerhalb der automatischen Garantie und werden durch die Prüfung des Product Owners abgedeckt. Bekannte Grenzen: komprimierte Datenströme (PDF- oder PNG-zTXt-Blöcke), Polyglott-Binärdateien hinter gültiger Signatur, Adressen in der Platzhalter-Domain .invalid (Platzhalter) und Prosa mit einer Ortsbezeichnung und einer Zahl (kann ein Fehlalarm sein). Text mit mehr als etwa 15 % Steuerzeichen oder einem einzelnen NUL-Byte gilt als binär und wird nur mit den strengen Formen geprüft. Eingaben, die durch die NFKC-Normalisierung stark wachsen, können je 4 MB einige Sekunden brauchen.
- `npm run pii-scan` prüft jeden Blob aller Refs der Historie, unabhängig von der Dateiendung, in UTF-8, UTF-16 und Latin-1 nach einer Normalisierung (Entitäten, Prozentkodierung, unsichtbare Leerzeichen). Treffer melden Pfad, Regel und Zeile, gekürzt. Blobs über 5 MB werden nicht gelesen und sind ein Fehler (`PII_SCAN_SKIPPED_LARGE`). Zusätzlich dekodiert der Scan Base64-Läufe (auch in `data:`-URIs; mit vier Ausrichtungen und fehlertoleranter Dekodierung, damit ein angehängter Präfix beliebiger Länge nicht stört). In Binär-Blobs (NUL-Byte oder kein gültiger Text, etwa Bilder) gelten strengere Formen: E-Mail nur in ASCII mit gängiger Endung, Straße mit Name, Trenner und Nummer; sonst ergäben zufällige Bytes laufend Fehlalarme und prüft die Metadaten jedes erreichbaren Commits (Nachricht, Namen, E-Mail-Adressen von Autor und Committer). Adressen der Git-Dienste zählen dort nicht: die beiden exakten noreply-Adressen von Assistent und Plattform sowie Adressen in der noreply-Domain von GitHub, aber nur im Format des Dienstes (`<Nummer>+<Login>`) (Liste in `scripts/pii-scan.mjs`, dort aus Teilen zusammengesetzt). In der CI läuft die Basis-Kopie der Prüfskripte; fehlt sie in `main`, gilt die Kopie des PR mit Warnung (Übergang bis P-CI-04).
  - Formatzeichen (Cf, etwa Nullbreiten-Leerzeichen, Wortverbinder, Weiche Trennung) entfallen ersatzlos, damit eine Adresse mit einem eingestreuten Zeichen erkannt wird. Die Kehrseite: ein Formatzeichen mitten in einem Wort verbindet die Wörter, was zu Fehlalarmen führen kann.
  - Die Organisationsadresse gilt ohne Beachtung der Groß- und Kleinschreibung.
- **Pull-Request-Metadaten.** Der Schritt „PII-Scan der Pull-Request-Metadaten“ prüft Titel, Beschreibung und Branch-Namen (`PR_TITLE`, `PR_BODY`, `PR_HEAD_REF`, `PR_BASE_REF`) mit denselben Regeln und derselben Erlaubnisliste (`npm run pii-scan -- --pr-meta`). Der Betreff des Merge-Commits von GitHub wird aus Branch-Name und Titel gebildet; dieser Schritt deckt ihn ab. Beim Squash-Merge wird die Beschreibung des Pull Requests zur Commit-Nachricht.
- Relay-Adressen (etwa von Apple) sind in Metadaten nicht erlaubt (OD-31): Sie sind persönliche Adressen. Commits des Product Owners laufen über die noreply-Adresse von GitHub (Einstellung „Keep my email addresses private“).
- Team- und Impressumsdaten kommen ausschließlich aus den Produktions-Umgebungsvariablen `TM_TEAM_JSON` und `TM_IMPRESSUM_JSON`. In der ersten Version erscheinen nur Namen: keine Fotos, Rollen oder Lebensläufe.

## Aussagen-Register (Claims)

Jede öffentliche Aussage mit Quelle oder Einordnung steht im Register `content/claims.json`. Die Seiten verweisen nur auf Aussagen aus dem Register. Verbotene Begriffe prüfen zwei Stellen: der Build und ein Browser-Test.

### Register

- **Format.** `{ "claims": [ { "id", "text_de", "kind", "source_url", "source_retrieved", "archive_hash", "approver", "state" } ] }`. Die Datei ist striktes JSON; doppelte Schlüssel lehnt der Lesevorgang ab (`scripts/strict-json.mjs`).
- **Arten (`kind`).** `fact`: Tatsache, braucht eine Quelle. `third-party`: Aussage eines Dritten, braucht eine Quelle. `qualitative`: Einordnung ohne eigene Quelle.
- **Quelle.** `source_url` nur als https-Adresse, `source_retrieved` als echtes Datum `YYYY-MM-DD`, `archive_hash` als SHA-256 in 64 Hex-Zeichen der archivierten Fassung. Bei `fact` und `third-party` sind alle drei Pflicht. Bei `qualitative` dürfen sie fehlen; sind sie angegeben, müssen sie vollständig und gültig sein.
- **Zustände (`state`).** `approved` und `published`: freigegeben (`published` zusätzlich auf den Seiten verwendet). `retired`: zurückgezogen, darf auf keiner Seite mehr stehen. `draft` und `in_review` gehören in das private Planungs-Repository (Architektur §18); im öffentlichen Register sind sie ein Fehler (`CLAIM_UNAPPROVED`).
- **Freigabe (`approver`).** Bei `approved` und `published` prüft der Code, dass `approver` genau „Product Owner“ lautet. Das prüft den Eintrag, nicht den Nachweis, wer die Freigabe erteilt hat.
- **Änderungen am Register.** `content/claims.json` steht in „Sensible Pfade“ (`GUARDED_GLOBS` in `scripts/policy-guard.mjs`). Jede Änderung meldet der Wächter als `GUARDED_FILE_CHANGED`, solange nicht das Label `policy-exception` gesetzt ist. Das Label setzt der Agent nach OD-38, wenn jede neue oder geänderte Aussage vom Product Owner freigegeben ist (Nachweis im Planungs-Repository); `approver` bleibt „Product Owner“.
- **Komponente.** `src/components/Claim.astro` gibt `<span data-claim="ID">Text</span>` aus dem Register aus. Eine unbekannte ID bricht den Build mit `CLAIM_UNKNOWN` ab. Hat die Aussage eine `source_url`, folgt nach dem Element ein Link „(Quelle)“ mit dem zugänglichen Namen „Quelle: <Host>“; der Text im Element bleibt gleich `text_de`. Der Abbruch bei unbekannter ID ist nicht automatisiert geprüft.

### Was wo geprüft wird

- **Build** (`scripts/claims-lint.mjs`; Astro-Integration `scripts/claims-integration.mjs` im Hook `astro:build:done`, eingetragen in `astro.config.mjs`). Läuft bei jedem Build, nicht nur in Produktion:
  - das Register (Schema, Quellen, Zustände, Freigabe, verbotene Begriffe in `qualitative`-Texten);
  - die Verweise (`data-claim`) aller HTML-Seiten gegen das Register;
  - alle Dateien im Ausgabeordner außer Binärdateien, nach Dateityp dekodiert: JSON, `.webmanifest` und `.map` als Zeichenketten; `.js` und `.mjs` mit `\uXXXX`, `\u{…}` und `\xXX`; `.css` mit CSS-Escapes; `.svg`, `.xml`, `.htm` und `.html` ohne Tags, mit Entitäten (auch ohne Semikolon);
  - alle Pfad- und Dateinamen im Ausgabeordner.
- **Nicht lesbare Container** (`.pdf`, `.zip`, `.gz`, `.br`) und **jeder unbekannte Dateityp** erzeugen `UNCHECKED_FILE` (Standard: ablehnen). Gelesen werden nur Textformate (`TEXT_ENDUNGEN`: `.html`, `.htm`, `.svg`, `.xml`, `.css`, `.js`, `.mjs`, `.json`, `.txt`, `.webmanifest`, `.md`, `.map`) und `_headers`, `_redirects`; Binärformate (`BINAER_ENDUNGEN`) werden nur am Namen geprüft. Ein neuer Typ braucht eine Änderung an `scripts/claims-lint.mjs`.
- **Binärdateien ohne Prüfung** (Schriften, Bilder, Medien): woff, woff2, ttf, otf, png, jpg, jpeg, gif, webp, avif, ico, mp4, webm, mp3. Nur ihr Name wird geprüft.
- **Browser** (`tests/e2e/claims.spec.mjs`, Teil von `npm run test:e2e`). Jede HTML-Seite des Builds wird in Chromium geladen. Gesammelt werden:
  - die ::before- und ::after-Inhalte (einschließlich `attr()`) aller Elemente, befreite eingeschlossen, vor jeder Entfernung; sie fließen als eigene Liste ein;
  - der Dokumentinhalt (`textContent` ohne befreite Elemente; das deckt verborgene Inhalte, `details`, `noscript`, Text in SVG, `style` und `script` ab);
  - der Inhalt aller `template`-Elemente;
  - der `content`-Wert jedes `meta`-Elements;
  - die Attribute `title`, `alt`, `aria-label`, `aria-description`, `aria-valuetext`, `aria-roledescription`, `placeholder`, `value`, `href` und `src`;
  - die Zeichenketten der JSON-LD-Skripte (geparst; schlägt das fehl, bleibt der Rohtext).
    Jeder Befund ist eine Zeile `FORBIDDEN_TERM <Seite>: <Begriff>`.
- **Verweise.** Unbekannte IDs ergeben `CLAIM_UNKNOWN`, nicht freigegebene `CLAIM_UNAPPROVED`. Die Suche nach Verweisen ist eine einfache Zeichenkettenprüfung; ein falscher Treffer kann nur einen falschen Fehler auslösen.

### Befreiung

Ein Element mit `data-claim` ist nur befreit, wenn beides gilt: Die Aussage hat die Art `fact` oder `third-party`, ist `approved` oder `published`, hat den `approver` „Product Owner“ und eine gültige Quelle; und der gefaltete `textContent` des Elements stimmt genau mit dem gefalteten `text_de` überein. `qualitative`-Aussagen befreien nie. Zusatztext im selben Element hebt die Befreiung auf. Befreit ist nur der Textinhalt. Pseudo-Elemente, Attribute, Meta-Angaben, Vorlagen und JSON-LD werden auch bei befreiten Elementen geprüft.

### Falten und Suche

Vor jeder Suche wird der Text gefaltet (`falte`): Kyrillische und griechische Buchstaben, die wie lateinische aussehen, sowie ɡ (U+0261) und һ (U+04BB) werden auf das lateinische Zeichen abgebildet (kleine, explizite Tabelle); danach NFKD-Zerlegung; Kombinationszeichen und Format- sowie unsichtbare Zeichen entfallen; Kleinschreibung; ß, æ und œ werden aufgelöst; alle Striche werden zu „-“; Leerraum wird verdichtet.

Stämme und Schreibweisen werden in einer kompakten Form gesucht. Dabei entfallen alle Zeichen außer Buchstaben, Ziffern und „%“. Die Suche teilt den Text vorher an Satzzeichen (. , ; : ! ?) und Zeilenumbrüchen in Segmente; „Netto. Null Euro“ und „Klima, neutral“ sind deshalb kein Treffer. Innerhalb eines Segments verbinden Striche und Leerraum die Teile: „klima - neutral“ ist ein Treffer. Gesucht werden:

- klimaneutral; CO2-neutral (auch CO₂, CO²); umweltfreundlich*; nachhaltig*; ökologisch* und oekologisch*; emissionsfrei\*; Netto-Null (auch nettonull, netto null);
- „100 % recycelbar“ mit Prozentzeichen oder „Prozent“, „100-prozentig recycelbar“, „hundertprozentig recycelbar“ und „vollständig recycelbar“ (auch mit ae);
- recyclingfähig (auch recyclingfaehig);
- englisch: climate neutral, carbon neutral, carbon free, climate friendly, eco-friendly, environmentally friendly, sustainab* (sustainable, sustainability), ecolog*, emission-free, zero emission, net zero, „100 % recyclable“ (auch 100 percent, fully, completely, totally recyclable) und green als Wort (auch greener, greenest; nicht greenhouse).

grün wird als Wort gesucht, nicht in der kompakten Form: ein Wort, das auf gru(e)n endet, mit optionaler Endung für Adjektiv, Komparativ und Superlativ (e, er, es, en, em, ere, erer, eres, eren, erem, st, ste, ster, stes, sten, stem). Beispiele: grün, grüne, grünste, grünere, gruen, klimagrüne. Nicht gemeldet werden Wörter, in denen nach grün weitere Buchstaben folgen: Gründer, gründen, Grund, Grünfläche, Grünstrom, Grünkohl, Gruendung.

Die Suche ist linear (keine verschachtelten Quantoren). Tests prüfen das mit Laufzeitgrenzen.

### Grenzen des Prüfumfangs (OD-37)

Der Product Owner hat entschieden: Absichtliche Tarnung liegt außerhalb der Grün-Begriffsprüfung. Das betrifft:

- **Getrenntes grün** (etwa „gr ün“, „gr-ün“, „g r ü n“ oder mit einem Block- oder Zeilenumbruch dazwischen). Die Prüfung sucht grün nur als zusammenhängendes Wort.
- **Abweichende Zeichen** außerhalb der kleinen Tabelle (andere Schriftsysteme oder seltene Zeichen, die wie Latein aussehen).
- **Text in Bildern.** Ein Alternativtext, der ein verbotenes Wort trägt, wird geprüft; der Bildinhalt nicht. Schriften (woff, woff2, ttf, otf) werden nur am Namen geprüft.
- **Verschlüsselte oder kodierte Inhalte.** Siehe „Absichtliche Umgehung der Scanner“ unter „Richtlinien-Ausnahmen“.

Diese Fälle prüfen Lesende im Text, wie beim PII-Scanner (OD-28). Automatisch ist ihre Erkennung nicht zugesichert.

Außerdem gilt: Zufallstreffer sind möglich. Die kompakte Suche verbindet Wörter innerhalb eines Satzsegments über Elementgrenzen hinweg, und ein solcher Treffer wird als Fehler gemeldet, nicht übersehen.

### Typisierte Befunde

- `CLAIM_SCHEMA`: unbekannte oder fehlende Schlüssel, falsche Typen, ungültige oder doppelte `id`, unvollständige Quelle bei `qualitative`.
- `CLAIM_NO_SOURCE`: `fact` oder `third-party` ohne gültige https-Quelle, Datum oder Hash.
- `CLAIM_UNAPPROVED`: `draft` oder `in_review` im Register; `approved` oder `published` ohne `approver` „Product Owner“; Verweis auf eine zurückgezogene oder nicht freigegebene Aussage.
- `CLAIM_UNKNOWN`: Verweis auf eine ID, die nicht im Register steht.
- `FORBIDDEN_TERM`: verbotener Begriff im Register (`qualitative`), in einer Datei oder einem Pfad des Ausgabeordners, oder im Text, Attribut, Pseudo-Element, JSON-LD oder Meta-Inhalt einer Seite.
- `UNCHECKED_FILE`: Datei mit nicht lesbarem Inhalt (`.pdf`, `.zip`, `.gz`, `.br`) oder unbekanntem Dateityp.

### Nicht in diesem Paket

`LEGAL_UNREVIEWED` (rechtliche Prüfung) setzt `scripts/personendaten.mjs` um (Freigabe in `content/legal.json`). Jede Freigabe hat einen Geltungsbereich `umfang` (OD-42): `geschuetzt` (Vorgabe) erlaubt einen Produktionsbuild nur mit `TM_NUR_HINTER_ACCESS=1` (Cloudflare-Produktionsvariable, nur solange die Seite hinter Cloudflare Access liegt), sonst bricht er mit `LEGAL_SCOPE` ab. `oeffentlich` setzt der Product Owner erst nach externer Rechtsprüfung (OD-07b) und mitgezeichneter Risikoerklärung (OD-22b); die Datei verlangt dann die Nachweis-Verweise `externe_pruefung` und `risikoerklaerung` (je `EV-…` im Planungs-Repository), sonst bricht jeder Build ab. Erst danach darf Access entfernt, `TM_NUR_HINTER_ACCESS` gelöscht oder eine Domain verbunden werden. Restrisiko: Wer Access entfernt und die Variable stehen lässt, umgeht die Sperre; deshalb steht das Löschen der Variable in der Release-Checkliste. `CONSENT_MISSING` (Einwilligung) deckt das Pflichtfeld `consent_ref` je Person in `TM_TEAM_JSON` ab; den Nachweis prüft der Product Owner, bevor er die Variable setzt.

### Abweichungen vom Arbeitspaket P-CONTRACT-01

- Das Register ist striktes JSON statt YAML. Das braucht keine YAML-Abhängigkeit, und JSON führt keinen Code aus.
- Die Build-Prüfung läuft als Astro-Integration im Build statt als eigener Schritt. Die CI erzwingt sie über die bestehenden Build-Schritte; der Workflow bleibt unverändert.
- Die Seiten prüft zusätzlich ein Browser-Test, weil ein eigener HTML-Parser Umgehungen zugelassen hätte.

### Tests

- `npm run test:coverage` prüft `scripts/claims-lint.mjs` und `scripts/claims-integration.mjs` als kritische Pfade (100 % Zeilen, 95 % Zweige). Die Tests decken die Faltung, die Begriffe und Schreibweisen, Satzgrenzen, Dekodierung je Dateityp, die Befreiungsregel, nicht lesbare Dateien und die Laufzeitgrenzen ab. Sie sind kein vollständiger Katalog aller möglichen Umgehungen.
- `npm run test:e2e` enthält `tests/e2e/claims.spec.mjs`: eine Prüfung je Seite des Builds, die Negativ-Probe `/__fixtures/verbotene-begriffe.html`, die Pseudo-Probe `/__fixtures/claims-pseudo.html`, die Befreiungsprobe `/__fixtures/claims-befreiung.html` (Zusatztext bleibt geprüft) und die Probe `/__fixtures/claims-befreit-pseudo.html` (Pseudo-Text eines befreiten Elements bleibt geprüft).

## Seitengerüst (Astro)

- Build: `npm run build` erzeugt die statische Seite in `dist/`. Tests: `npm run test` (Einheiten), `npm run test:coverage` (mit Abdeckung), `npm run test:e2e` (Browser-Tests gegen `dist/`; zuerst `npm run build`). Für lokale Browser-Tests kann `PLAYWRIGHT_CHROMIUM_EXECUTABLE` auf einen vorhandenen Chromium zeigen.
- Content-Security-Policy: Die Seite darf keine Inline-Stile (`style=""`, `<style>`) und keine Inline-Skripte enthalten und keine externen Hosts laden. Alle Stile liegen in `src/styles/`, Schriften und Bilder unter `public/`. Die Regeln stehen in `public/_headers`. `scripts/headers-policy.test.mjs` prüft die Datei gegen die Vorgaben der Architektur (§9); die E2E-Tests prüfen, dass der Testserver sie auf Seiten, 404-Antworten und Schriften anwendet. Die Permissions-Policy schaltet jede Funktion ab, die der Test-Browser kennt (Liste in `scripts/permissions-policy-features.json`, gelesen mit `document.featurePolicy.features()`); der E2E-Test verlangt, dass `document.featurePolicy.allowedFeatures()` leer ist, und meldet so neue Funktionen nach einem Playwright-Update. Cloudflare begrenzt einen Header-Wert auf 2000 Zeichen. Wie Cloudflare die Datei auswertet, lässt sich nur nach der Bereitstellung prüfen.
- Schriften liegen selbst gehostet in `public/fonts/` unter der SIL Open Font License (Lizenztexte `OFL-Inter.txt` und `OFL-SpaceGrotesk.txt`). Quelle: Dateien `files/*-latin-wght-normal.woff2` und `files/*-latin-ext-wght-normal.woff2` aus den npm-Paketen `@fontsource-variable/inter` und `@fontsource-variable/space-grotesk`, jeweils Version 5.3.0 (die Pakete sind keine Abhängigkeit, die Dateien liegen im Repository). SHA-256:
  - `inter-latin-wght-normal.woff2`: `3100e775e8616cd2611beecfa23a4263d7037586789b43f035236a2e6fbd4c62`
  - `inter-latin-ext-wght-normal.woff2`: `34b9c504cab7a73e37b746343a449132e56cf7b5481af2cb81dc74dcff25c956`
  - `space-grotesk-latin-wght-normal.woff2`: `0640890476fc1198ab4de571fb658de443c4d85b66466ec09534a8737ab1ce9d`
  - `space-grotesk-latin-ext-wght-normal.woff2`: `952dddb45d2f96f71cbf3b7f510b24379afc3c89ea02fcf89d377b45d62c0166`
- `sharp` ist per Override in `package.json` durch `empty-npm-package@1.0.0` (ISC, ohne Inhalt und ohne Skripte) ersetzt, weil seine libvips-Binärpakete unter LGPL-3.0 stehen (Entscheidung des Product Owners, 2026-11-27). Die Bild-Optimierung von Astro wird deshalb nicht genutzt (`passthroughImageService`).
- `cross-spawn` ist per Override auf 7.1.2 gesetzt (Sicherheitslücke GHSA-ghv9-86vm-4v8m in 7.0.6, kritisch, nur unter Windows ausnutzbar; geladen über eslint). Ausnahme von der 14-Tage-Regel (Entscheidung des Product Owners OD-33, 2026-12-01): 7.1.2 erschien am 2026-11-29. Ab 2026-12-13 ist die Version 14 Tage alt; der Override kann entfallen, sobald eslint selbst eine reparierte Version verlangt.
- `minimatch` ist per Override auf 11.0.10 gesetzt (Sicherheitslücke GHSA-3924-r96c-gp9w in 11.0.8/11.0.9, niedrig, CVSS 3.7; geladen über eslint, nur Entwicklungswerkzeug). Ausnahme von der 14-Tage-Regel (Entscheidung des Product Owners OD-39, 2026-12-07): 11.0.10 erschien am 2026-11-30. Ab 2026-12-14 ist die Version 14 Tage alt; der Override kann entfallen, sobald eslint selbst eine reparierte Version verlangt.
- `css-what` ist per Override auf 8.1.0 gesetzt (Sicherheitslücken GHSA-4x64-245j-54h4, GHSA-2xp8-p559-r942 und GHSA-9j36-46c5-8qff in Versionen unter 8.1.0, mittel; geladen über astro → svgo → css-select, nur beim Build). 8.1.0 erschien am 2026-12-02 und erfüllt die 14-Tage-Regel. css-select 6.0.0 verlangt `^7.0.0`; die Hauptversion wird also überschrieben. Geprüft mit Build, allen Tests und einer svgo-Probe mit CSS-Selektoren. Der Override kann entfallen, sobald svgo eine css-select-Version mit css-what ab 8.1.0 verlangt.
- Lizenz MPL-2.0 ist erlaubt (Entscheidung des Product Owners, 2026-11-27). Betroffen sind nur Bau- und Testwerkzeuge: `lightningcss` (feste Abhängigkeit von Vite, das Astro nutzt) und `axe-core` mit `@axe-core/playwright`. Keines davon wird mit der Website ausgeliefert; Pflichten aus der MPL entstehen nur bei geänderten MPL-Dateien.
- `.astro`-Dateien formatiert Prettier mit `prettier-plugin-astro`.

## Navigation, Seiten und Platzhalter

- Die Website ist eine einzige Seite zum Durchscrollen (`src/pages/index.astro`): Titelbild, Verfahren, Markt, Stand, Team, Kontakt. Eigene Seiten sind nur `/impressum/` und `/datenschutz/`. Fertig ist die Startseite erst, wenn die Datenschutzerklärung freigegeben ist und `TM_TEAM_JSON` vorliegt; im Test-Build und in Vorschauen ist sie deshalb Platzhalter mit noindex. Frühere Unterseiten leitet `public/_redirects` auf die Sprungmarken um. Entwürfe und Freigaben liegen im privaten Planungs-Repository.
- Die Hauptnavigation steht in `src/components/Nav.astro`, die Fußzeile mit Kontaktzeile und den Links zu Impressum und Datenschutz in `src/components/Footer.astro`. Beide binden `src/layouts/Base.astro` ein. Die Navigation verlinkt Sprungmarken der Startseite (`/#technology`, `/#market`, `/#team`, `/#contact`).
- Seiten liegen in `src/pages/`; die Ziele der Links sind Ordner mit Schrägstrich am Ende (`/impressum/`), weil Astro `build.format: 'directory'` verwendet.
- Eine Seite gilt als fertig, wenn sie `fertig` im Layout setzt (`<Base ... fertig={true}>`). Ohne diese Angabe ist sie ein Platzhalter. Der `<body>` trägt dann immer `data-seitenstatus="fertig"` oder `data-seitenstatus="platzhalter"`; ein Platzhalter erhält zusätzlich `<meta name="robots" content="noindex">`.
- Die Erkennung schlägt im Zweifel fehl (fail closed): Eine HTML-Datei ohne die Markierung `data-seitenstatus="fertig"` zählt als Platzhalter, auch eine Seite ganz ohne Markierung.
- Der Platzhalter-Wächter (`scripts/placeholder-guard.mjs`, als Astro-Integration in `scripts/placeholder-integration.mjs` und eingebunden in `astro.config.mjs`) prüft nach dem Build. Produktion erkennt `isProduction`:
  - `TM_PRODUCTION=1`: `npm run build:production` lokal.
  - Cloudflare Pages: `CF_PAGES=1` und `CF_PAGES_BRANCH=production` (oder ein leerer bzw. fehlender Zweigname). Der Wächter greift dann automatisch, unabhängig vom Build-Befehl. Vorschau-Zweige bauen weiter.
  - Ist Produktion erkannt und gibt es Platzhalter, bricht der Build mit `PLACEHOLDER_IN_PROD` und den betroffenen Dateien ab.
- Der Schalter ist `TM_PRODUCTION` bzw. `CF_PAGES` und nicht `NODE_ENV`, weil Astro `NODE_ENV` bei jedem Build auf `production` setzt.
- Windows: `npm run build:production` nutzt die POSIX-Schreibweise `TM_PRODUCTION=1 astro build`. In cmd oder PowerShell schlägt sie fehl; dort `TM_PRODUCTION=1` vorher setzen oder unter WSL bauen.
- Ein Produktionsbuild schlägt bis zum Abschluss des Rechts- und des Inhaltspakets fehl, weil die Platzhalter noch existieren. Das ist erwartet.

## Suchmaschinen, 404-Seite und Meta-Prüfung

- Kanonische Adresse: `src/layouts/Base.astro` setzt `<link rel="canonical">` immer auf die Produktionsdomain aus `site` in `astro.config.mjs`. Die Angabe `description` ist Pflicht; jede Seite übergibt sie.
- Robots: `public/robots.txt` erlaubt alles und nennt die Sitemap. Die Domain darin folgt mit OD-34. Das Verbot für die Vorschau (noindex über `public/_headers`) ist noch nicht umgesetzt; es folgt mit dem Infrastruktur-Paket, weil `public/_headers` in diesem Paket unverändert bleibt.
- Sitemap: `scripts/sitemap.mjs` erzeugt den Inhalt, die Integration `scripts/sitemap-integration.mjs` schreibt ihn nach dem Build nach `dist/sitemap.xml`. Aufgenommen werden nur fertige Seiten ohne `noindex`; Platzhalter und `404.html` fehlen. Solange alle Seiten Platzhalter sind, ist die Sitemap gültig und enthält keine `<url>`-Einträge.
- Meta-Prüfung: `tests/e2e/meta.spec.mjs` prüft jede `.html`-Datei des Builds (nicht nur die Liste in `tests/e2e/pages.mjs`); `scripts/meta-check.mjs` wertet nur den `<head>` aus.
- Vorläufige Domain (OD-34): `https://terramag.eu` steht in `astro.config.mjs` (`site`), `public/robots.txt` und den Tests `tests/e2e/meta.spec.mjs` sowie `scripts/*.test.mjs`. Beim Domainwechsel alle diese Stellen anpassen.
- 404-Seite: `src/pages/404.astro` ist final (`fertig={true}`, `noindex={true}`). Unbekannte Adressen liefert `scripts/serve-dist.mjs` mit Status 404 und dieser Seite aus, wie Cloudflare Pages.
- Meta-Prüfung: `tests/e2e/meta.spec.mjs` prüft jede Seite aus `tests/e2e/pages.mjs` und `/404.html` auf Titel, Beschreibung, kanonische Adresse, Open-Graph-Angaben und Favicon. Die Prüfung `scripts/meta-check.mjs` meldet fehlende Angaben als `META_MISSING: <Angabe>`; die Negativ-Probe `tests/e2e/fixtures/meta-ohne-beschreibung.html` beweist das.

## Gestaltung

- Logo und Favicon sind eigene Assets des Projekts. Die Wortmarke „ReoMag“ ist in Space Grotesk gesetzt (SIL Open Font License) und in Pfade umgewandelt; das Zeichen „Polring“ ist von Hand gezeichnet. Dateien: `public/logo.svg`, `public/logo-dunkel.svg`, `public/favicon.svg`.
- `public/og.png` (1200 × 630) ist aus `public/logo.svg` mit Playwright gerendert und committed. Abweichung vom Arbeitspaket (dort: beim Build erzeugt): Ohne `sharp` (OD-29) gibt es im Build keine Bildverarbeitung, deshalb ist das Bild eine feste Datei. Erzeugung: eine HTML-Seite 1200 × 630 mit Hintergrund `--farbe-hintergrund`, links `logo.svg` (132 px hoch, 96 px Rand) und unten ein 18 px hoher Balken in `--farbe-akzent`; Bildschirmfoto mit Chromium (Playwright, `deviceScaleFactor: 1`). Nach einer Änderung am Logo wird die Datei neu erzeugt. Eingebunden ist sie über die `og:`-Angaben in `src/layouts/Base.astro` (absolute Adresse aus `site`).
- `public/logo-dunkel.svg` ist die Fassung für dunkle Flächen (heller Schriftzug). `src/layouts/Base.astro` setzt sie im dunklen Farbschema ein (`<picture>` mit `prefers-color-scheme: dark`).
- Farben stehen als Tokens in `src/styles/tokens.css`. `npm run contrast-check` prüft die Text- und Linkpaare (`PAIRS` in `scripts/contrast-check.mjs`) nach WCAG 2.x auf mindestens 4,5:1 und endet mit Exit-Code 1 bei einem Verstoß. Die Datei ist kritischer Pfad der Abdeckungsrichtlinie.
- Hell und dunkel folgen der Systemeinstellung (`prefers-color-scheme`); einen Umschalter gibt es nicht. Das dunkle Schema steht in `src/styles/tokens.css` als `--dunkel-<rolle>` mit Hex-Wert und wird im Media-Block per `--farbe-<rolle>: var(--dunkel-<rolle>)` übernommen. `npm run contrast-check` prüft dieselben `PAIRS` auch für das dunkle Schema. Erlaubt ist nur diese Form: außerhalb von `@media (prefers-color-scheme: dark)` `--farbe-*` und `--dunkel-*` je genau einmal mit Hex-Wert; innerhalb nur `--farbe-<rolle>: var(--dunkel-<rolle>)`, und sobald es `--dunkel-*` oder einen nicht leeren Dunkel-Block gibt, genau einmal je `--farbe-*`; jedes Ziel `--dunkel-<rolle>` muss außerhalb des Blocks mit Hex-Wert stehen. Namen nur aus Kleinbuchstaben, Ziffern und Bindestrichen; Backslashes (CSS-Escapes), Anführungszeichen (Strings, daher Schriftnamen ohne Anführungszeichen), `url(` und nicht geschlossene Kommentare sind in der Datei verboten. Das sind nach CSS Syntax Level 3 alle Token, die beliebige Zeichen aufnehmen und so Kommentare oder Blockgrenzen vortäuschen könnten. Auch der Aufbau ist fest: Blöcke gibt es nur als `:root` und als `@media (prefers-color-scheme: dark)` mit genau einem `:root` darin, Deklarationen und `;` nur in `:root`; eckige Klammern sind verboten, in runden Klammern dürfen `{`, `}` und `;` nicht stehen, und alle Klammern müssen ausgeglichen sein. Erlaubt ist nur diese Reihenfolge: ein `:root`, danach höchstens ein Dunkel-Media-Block mit einem `:root`. In `:root` stehen nur eigene Eigenschaften (`--…`) und `color-scheme: light dark`. Außerhalb von Kommentaren ist nur druckbares ASCII erlaubt (Unicode-Leerraum wie U+00A0 oder U+FEFF ist für CSS Teil eines Namens); ein Kommentar zählt wie ein Leerzeichen. Kontrastwerte und Formprüfung lesen dieselbe kommentarfreie Zerlegung der Datei. Jede Abweichung meldet `TOKEN_DEKLARATION`. Geprüft wird nur `src/styles/tokens.css`; Farb-Tokens gehören deshalb nur dorthin.
- Scroll-Filme (`src/components/Film.astro`): eigene 3D-Bildfolgen in `public/film/<szene>/<gross|klein>/NNN.webp` (Herkunft: `public/film/HERKUNFT.txt`). `src/lib/film-client.mjs` zeichnet das Bild zur Scrollposition auf ein `<canvas>`; der Film bewegt sich nie von selbst. Zwischen zwei Bildern wird überblendet; ruht das Scrollen, gleitet der Film auf das nächste ganze Bild. Zwischenbilder liegen dort dichter, wo sich viel bewegt. Bei `prefers-reduced-motion: reduce`, im Datensparmodus und ohne JavaScript bleibt das Standbild. Der Inhalt steht in den Kapiteln, das Bild ist dekorativ (`aria-hidden`). Der Grund der Bilder ist `--ton-nacht`. Geprüft durch `tests/film.test.mjs` und `tests/e2e/gestaltung.spec.mjs`.
- Sprache: Englisch (`lang="en"`), Impressum und Datenschutz Deutsch (`sprache="de"` im Layout). Das Feld `text_de` in `content/claims.json` enthält den englischen Wortlaut; der Name des Felds bleibt, weil Schema und Prüfungen darauf aufbauen.

## Veröffentlichung

Veröffentlicht wird nur über einen Pull Request von `main` nach `production`, mit vollständig ausgefüllter Release-Checkliste in der Vorlage.
