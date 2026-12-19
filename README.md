# Sim Ranking

Web-App fürs iPhone, die die aktuell besten Sim-Racing-Produkte zeigt: Simrig, Wheelbase, Lenkrad (Formel und GT/rund), Pedale, Schalensitz, Shifter, Handbremse und Komplettsets.

- Schalter oben: **PC / PlayStation / Xbox** und **Preis-Leistung / Performance**
- Pro Kategorie die **Top 3**, mit eigenem **Maximalbudget in CHF**
- Jede Woche (Montag früh) recherchiert eine KI den Markt neu und veröffentlicht die Liste automatisch

**App:** https://thilo1025.github.io/simrig/

## Auf den iPhone-Home-Bildschirm legen

1. Die App-Adresse oben in **Safari** öffnen.
2. Auf **Teilen** tippen (Quadrat mit Pfeil nach oben).
3. **Zum Home-Bildschirm** wählen und **Hinzufügen** antippen.

## Automatische Aktualisierung einrichten (einmalig)

Die wöchentliche Recherche nutzt die Claude API von Anthropic. Dafür brauchst du einen API-Key. Er ist nicht dasselbe wie ein Claude-Abo, die API wird separat nach Verbrauch bezahlt.

1. Auf **https://platform.claude.com** ein Konto anlegen bzw. anmelden.
2. Unter **Billing** Guthaben aufladen (z. B. 10 USD).
3. Empfohlen: Unter **Limits** ein monatliches Ausgabenlimit setzen.
4. Unter **API Keys** einen neuen Key erstellen und kopieren. Er wird nur einmal angezeigt.
5. Hier im GitHub-Repo: **Settings → Secrets and variables → Actions → New repository secret**
   - Name: `ANTHROPIC_API_KEY`
   - Secret: den kopierten Key einfügen → **Add secret**
6. Testen: **Actions → „Liste aktualisieren und veröffentlichen“ → Run workflow**. Nach einigen Minuten sollte ein grüner Haken erscheinen und die App einen neuen „Stand“ zeigen.

Ohne Key läuft der Workflow trotzdem: Er überspringt dann nur die KI-Recherche.

### Kosten und Modell

Standardmässig recherchiert `claude-opus-5-5`. Das ist das gründlichste, aber auch das teuerste Modell. Ein Lauf kostet grob geschätzt 3 bis 6 USD (9 Kategorien mit Websuche), also ca. 12 bis 25 USD im Monat. Die echten Kosten siehst du nach dem ersten Lauf unter **Usage** auf platform.claude.com.

Günstiger geht es mit `claude-sonnet-5-5`, ungefähr halb so teuer. Dafür in `.github/workflows/update.yml` die Zeile `SIMRANKING_MODEL: claude-opus-5-5` auf `SIMRANKING_MODEL: claude-sonnet-5-5` ändern.

## Wie es funktioniert

| Datei | Zweck |
|---|---|
| `index.html`, `style.css`, `app.js` | Die App |
| `data.json` | Produktliste (Preise, Plattformen, Bewertungen, Texte) |
| `scripts/update.py` | KI-Recherche pro Kategorie und Suche nach Produktbildern |
| `.github/workflows/update.yml` | Wöchentlicher Lauf und Veröffentlichung über GitHub Pages |

Jedes Produkt hat zwei Werte von 0 bis 100: `performance` und `value` (Preis-Leistung). Die App filtert nach Plattform und Budget und zeigt die drei Produkte mit dem höchsten Wert für den gewählten Modus. Schlägt die Recherche für eine Kategorie fehl, bleibt deren alte Liste erhalten.

Die Preise sind Richtwerte in CHF. Die KI bevorzugt Schweizer Händler, die Preise können aber abweichen.
