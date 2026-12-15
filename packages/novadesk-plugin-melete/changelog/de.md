# Änderungsprotokoll
## 0.3.4 — 2026.12.15

- Der Button „Originaldialog und Kontext anzeigen“ bei Kartenbelegen öffnet nun die passende Stelle; fehlende Stile für Zitatlinks und den Blätterer wurden in den öffentlichen Builds ergänzt.

## 0.3.3 — 2026.12.15

- Die Review-Karten beginnen jetzt mit einem klaren Urteil statt mit einer Ereigniszusammenfassung; der konkrete Vorfall wird der erste Satz des Textes. Eine Karte öffnet sich an Ort und Stelle und zeigt Grund, Belege und Details. Seiten-Schublade, Quellenzahl, „Prüfen“ und die sichelförmige Seitenzier sind entfernt.
- Die Startseite lässt die Überschrift „Stimmen“ weg, sodass die Karten oben beginnen; „Werkzeuge und Umgebung“ steht jetzt direkt vor dem Umfang.
- Die Bezeichnungen und Richtungskriterien sind in klarer Sprache geschrieben („Was das Urteil stützt“ / „Andere Erklärung“). Die Vorgaben verlangen eine unparteiische Haltung, aber ein klares Urteil, wenn die Belege reichen; KI wird mit dem üblichen Wort der Ausgabesprache benannt, nicht mit „es“.
- Die Warteseite aktualisiert sich alle 0,4 Sekunden, unterscheidet Erfassen und Lesen, zeigt die aktuelle Phase des Quell-Agenten und den Status jeder Quelle und kennzeichnet Ordnen, Zusammenführen, Ausfeilen und Speichern.
- Im Stimmen-Bereich der Startseite sind KI- und Freundeskarten jetzt etwa gleich stark vertreten. Untertitel und Hinzufügen-Formular sind entfernt; auf breiten Bildschirmen füllen die Karten die verfügbare Höhe.
- Zeit- und Modellkapseln sind jetzt gleich breit, die Kompasse der acht Zivilisationen sind feiner gestaltet, und in DSH lässt sich das Fenster wieder über den oberen Titelbereich ziehen.
- Zeigt beim Lesen lokaler Aufzeichnungen den aktuellen Lesefortschritt. Die Zählung läuft lokal und verursacht keine zusätzlichen Modellaufrufe.
- Angemeldete Plugin-Anbieter aus NovaDesks `plugin-providers.json` werden nun zusammen mit `providers.json` in der Liste der Zusammenfassungsanbieter angezeigt.

## 0.3.2 — 2026.12.12

- Nach dem Abbruch einer Nachlese zeigt das Panel zuverlässig den Fortschritt der nächsten Nachlese an.
- Eine laufende Nachlese lässt sich jetzt jederzeit unterbrechen, ohne ein Teilergebnis zu speichern, und direkt neu starten. Bei Fehlern erscheinen unter dem Hinweis sichere Diagnoseangaben (Phase, HTTP-Status oder Fehlercode).
- Auf der Startseite drehen sich die Figuren um und fliehen weiter, wenn der Mauszeiger ihnen folgt. Danach kehren sie langsam zurück.
- Danke an @Clever530 für die erste Implementierung und die Tests zum Abbruch und zur Fehlerdiagnose.

## 0.3.1 — 2026.12.10

- Belege werden vor dem Speichern mit dem Originaltext abgeglichen. Fehlt das Änderungsprotokoll in der gewählten Sprache, erscheint die englische Fassung.
- Stellt sicher, dass der Exportordner vor dem Öffnen existiert, und öffnet bei fehlender Zieldatei direkt den Exportordner.
- Vollständige Unterstützung für Koreanisch (`한국어`) in Oberfläche, Seitenleiste (`복기`), Prompts, 16-Methoden-Katalog, Offline-HTML-Export und allen 62 Stimmen-Einträgen.
- 9-sprachiges integriertes Änderungsprotokoll (`CHANGELOG.md` + `changelog/<lang>.md`) mit automatischer Sprachwahl und englischem Fallback.
- Glättet die Sonnen- und Mondbahn zu einem durchgehenden Himmelsbogen mit sanfter Transparenz am Horizont ohne Sprünge um 12:00/0:00 oder harte Schnitte um 6:00/18:00.
- Beschleunigt die Erstellung durch speicherinterne Kurzreferenzen (`[E01]` + Ankerprüfung, abwärtskompatibel), gemeinsamen Präfix der drei öffentlichen Bereiche für Prefix Cache (Selbstbeobachtung bleibt strikt isoliert) und lokalen inkrementellen Sitzungs-Cache.

## 0.3.0 — 2026.12.09 Kairos Pro

- Verschlankt die Startseite mit Zeitkapsel, Modellkapsel und dem Übergang „Raumzeit betreten“ mit acht Zivilisations-Zifferblättern.
- Vereint Teilen und detaillierten interaktiven HTML-Export in einem Panel und behebt das Öffnen von Ordnern unter Windows, macOS und Linux.
