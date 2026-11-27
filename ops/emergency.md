# Notfall: fehlerhafte Inhalte auf der Website

Gilt für versehentlich veröffentlichte personenbezogene Daten, Geheimnisse oder rechtlich problematische Inhalte.
Handeln darf nur der Product Owner; Agenten melden und warten.

1. **Auslieferung stoppen.** In Cloudflare Pages die letzte saubere Bereitstellung wieder aktivieren (Rollback) oder
   das Projekt pausieren.
2. **Geheimnis widerrufen.** Betroffene Schlüssel (etwa Resend) sofort beim Anbieter sperren und neu ausstellen; den
   neuen Wert nur als Cloudflare-Secret setzen.
3. **Korrektur über PR.** Den Inhalt mit einem normalen PR entfernen; die Prüfkette (CI, Protokolle L1/L2) gilt auch
   im Notfall. Rulesets werden nicht abgeschaltet.
4. **Historie.** Steht der Inhalt in der Git-Historie, entscheidet der Product Owner über das Umschreiben der Historie
   und über eine Löschanfrage bei GitHub. Bereits geklonte Kopien und Caches lassen sich nicht zurückholen.
5. **Datenschutz.** Bei personenbezogenen Daten prüfen, ob eine Meldung nach Art. 33 DSGVO nötig ist (Frist 72 Stunden
   ab Kenntnis).
6. **Nachweis.** Ablauf, Zeiten und betroffene SHAs im Planungs-Repository festhalten.

Kontakt nach außen: kontakt@terramag.eu.
