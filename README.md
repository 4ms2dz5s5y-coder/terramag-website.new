# ReoMag Website

Quellcode der Website von **ReoMag** (früher TerraMag). ReoMag ist ein Start-up in der Ideenphase, das seltene Erden aus alten Permanentmagneten zurückgewinnen will.

> **Status:** im Aufbau. Es gibt noch keine veröffentlichte Website. Geplant wird im separaten, privaten Planungs-Repository.

## Geplanter Aufbau

| Bereich               | Wahl                                                 |
| --------------------- | ---------------------------------------------------- |
| Static-Site-Generator | Astro (statische Ausgabe)                            |
| Hosting               | Cloudflare Pages (kostenloser Tarif)                 |
| `production`          | nur dieser Branch wird veröffentlicht                |
| `main`                | Entwicklungsstand; Änderungen nur über Pull Requests |
| Sprache der Seite     | Deutsch                                              |

## Grundregeln

- **Keine personenbezogenen Daten im Repository.** Das Repository ist öffentlich. Namen, Adressen und private E-Mail-Adressen kommen nie hierher, auch nicht in Testdaten. Impressums- und Teamdaten werden erst beim Veröffentlichen aus geschützten Cloudflare-Einstellungen eingesetzt. Erlaubt ist nur die allgemeine Kontaktadresse `kontakt@terramag.eu`; sie wird nach dem Domainkauf aktiv.
- **Keine Geheimnisse.** Kein Token, kein Passwort, keine `.env`- oder `.dev.vars`-Datei.
- **Keine Cookies, kein Tracking, keine Inhalte von Drittanbietern** (auch keine Google Fonts aus dem Netz).
- **Keine ungeprüften Aussagen.** Jede Zahl braucht eine Quelle und eine Freigabe. Allgemeine Umweltversprechen wie „klimaneutral“ sind verboten, ebenso fremde Logos oder Marken ohne schriftliche Zustimmung.

Wie Änderungen ablaufen, steht in [CONTRIBUTING.md](CONTRIBUTING.md).

## Lizenz

Noch nicht festgelegt. Bis dahin sind alle Rechte vorbehalten.
