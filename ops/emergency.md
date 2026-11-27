# Notfall: fehlerhafte Inhalte auf der Website

Gilt für versehentlich veröffentlichte personenbezogene Daten, Geheimnisse oder rechtlich problematische Inhalte.
Handeln darf nur der Product Owner; Agenten melden und warten.

1. **Auslieferung stoppen.** In Cloudflare Pages die letzte saubere Bereitstellung wieder aktivieren (Rollback) oder
   das Projekt pausieren.
2. **Geheimnis widerrufen.** Betroffene Schlüssel (etwa Resend) sofort beim Anbieter sperren und neu ausstellen; den
   neuen Wert nur als Cloudflare-Secret setzen.
3. **Korrektur über PR.** Den Inhalt mit einem normalen PR entfernen. Den PR öffnet der Product Owner oder auf
   seinen ausdrücklichen Auftrag ein Agent; mergen darf nur der Product Owner; die Prüfkette (CI, Protokolle L1/L2) gilt auch
   im Notfall. Rulesets werden nicht abgeschaltet.
4. **Historie.** Steht der Inhalt in der Git-Historie, entscheidet der Product Owner über das Umschreiben der Historie
   und über eine Löschanfrage bei GitHub. Bereits geklonte Kopien und Caches lassen sich nicht zurückholen.
5. **Datenschutz.** Bei personenbezogenen Daten die Verletzung an die Aufsichtsbehörde melden (Art. 33 DSGVO, Frist
   72 Stunden ab Kenntnis), außer sie führt voraussichtlich nicht zu einem Risiko für die Betroffenen; die Abwägung
   wird in jedem Fall dokumentiert (Art. 33 Abs. 5). Bei voraussichtlich hohem Risiko zusätzlich die Betroffenen
   unverzüglich benachrichtigen (Art. 34 DSGVO).
6. **Nachweis.** Ablauf, Zeiten und betroffene SHAs im Planungs-Repository festhalten.

Kontakt nach außen: kontakt@terramag.eu.
