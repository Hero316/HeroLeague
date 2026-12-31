---
name: HERO League
description: Öffentliche Website und Backoffice der HERO League, Freizeit-Kleinfeldliga im Soccer Center VS in Königsfeld
colors:
  night-teal: "#0A1415"
  night-teal-deep: "#0C1413"
  turf-teal: "#16BDA9"
  floodlight-teal: "#22DFC9"
  chalk: "#EAF0E8"
  chalk-soft: "#C3CCC4"
  chalk-mute: "#9AA39B"
  chalk-dim: "#7E877F"
  chalk-faint: "#59615A"
  trophy-gold: "#E9C46A"
  silver: "#C9D1CC"
  bronze: "#C98A5A"
  signal-red: "#FF5442"
  signal-red-soft: "#FF8578"
  win-green: "#43E5A0"
  event-magenta: "#E83E8C"
  tipp-orange: "#FF7A1A"
  tipp-amber: "#FFC12E"
  ink-on-teal: "#062018"
typography:
  display:
    fontFamily: "Saira Condensed, Saira, sans-serif"
    fontSize: "15vw"
    fontWeight: 900
    lineHeight: 0.86
    letterSpacing: "-0.012em"
  headline:
    fontFamily: "Saira Condensed, Saira, sans-serif"
    fontSize: "4.5rem"
    fontWeight: 900
    lineHeight: 0.86
    letterSpacing: "-0.025em"
  title:
    fontFamily: "Saira Condensed, Saira, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 900
    lineHeight: 1.1
    letterSpacing: "-0.025em"
  body:
    fontFamily: "Saira, ui-sans-serif, system-ui, sans-serif"
    fontSize: "15.5px"
    fontWeight: 400
    lineHeight: 1.625
  label:
    fontFamily: "Saira, ui-sans-serif, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 800
    lineHeight: 1.2
    letterSpacing: "3px"
  data:
    fontFamily: "JetBrains Mono, ui-monospace, monospace"
    fontSize: "11px"
    fontWeight: 500
    letterSpacing: "0.05em"
rounded:
  sm: "8px"
  button: "11px"
  md: "12px"
  lg: "16px"
  card: "24px"
  pill: "9999px"
spacing:
  page-x-mobile: "16px"
  page-x: "40px"
  container: "1320px"
  container-xl: "1600px"
  container-2xl: "1780px"
components:
  button-primary:
    backgroundColor: "{colors.floodlight-teal}"
    textColor: "{colors.ink-on-teal}"
    rounded: "{rounded.button}"
    padding: "12px 20px"
  button-secondary:
    backgroundColor: "rgba(11, 17, 17, 0.5)"
    textColor: "{colors.chalk}"
    rounded: "{rounded.button}"
    padding: "12px 20px"
  button-ticket:
    backgroundColor: "{colors.trophy-gold}"
    textColor: "{colors.night-teal}"
    rounded: "{rounded.pill}"
    padding: "12px 28px"
  card-glass:
    backgroundColor: "rgba(255, 255, 255, 0.04)"
    textColor: "{colors.chalk}"
    rounded: "{rounded.card}"
  chip:
    backgroundColor: "rgba(255, 255, 255, 0.05)"
    textColor: "{colors.chalk}"
    rounded: "{rounded.pill}"
---

<!-- Erstellt am 08.12.2026 aus dem Code (src/index.css, src/fonts.css, src/components/ui.tsx, HomeIntro.tsx) und der Live-Seite hero-league.de. Nur festgehalten, nichts am Design geändert. Der Leitsatz („Creative North Star“) ist ein Vorschlag und wartet auf Maiks OK. -->

# Design System: HERO League

## Overview

**Creative North Star: "Flutlicht im Kleinfeld"** *(Vorschlag, noch nicht bestätigt)*

Die Website wirkt wie ein Spielabend in der Halle: dunkle, fast schwarze Petrol-Nacht als Grund, türkises Licht als einzige Leitfarbe und Gold nur dort, wo es um Ehre geht (Tickets, Auszeichnungen, HERO ONE, Hauptpartner). Überschriften sind laut, kompakt und in Versalien gesetzt wie auf einer Anzeigetafel. Alles andere tritt zurück: kleine, gesperrte Labels, ruhige Glas-Karten, viel Dunkel dazwischen.

Die Seite ist zuerst fürs Handy gebaut. Inhalte (Spielplan, Tabelle, Statistiken) stehen in klaren Karten untereinander, die Startseite lebt von einem großen Startbild mit Countdown. Bewegung ist spürbar, aber kurz: Elemente gleiten mit kräftigem Ease-Out herein, Karten heben sich beim Hovern um 2 px.

Neben der Liga-Welt gibt es bewusst abgesetzte Unterwelten mit eigener Farbe: Tippspiel (Orange/Amber), Testspiel/Event (Magenta), Season-2-Landingpage (Nachtblau mit Volt-Gelb) und die helle Team-App für das Orga-Team. Sie gelten nur in ihrem Bereich.

**Key Characteristics:**
- Dunkler Grund, ein türkiser Akzent, Gold nur für Auszeichnungen und Tickets.
- Saira Condensed Black in Versalien für alles, was gelesen werden *muss*; kleine gesperrte Saira-Labels für alles Einordnende.
- Glas-Karten mit feinem Rand und tiefem Schatten statt flacher Kästen.
- Handy zuerst, großzügige Breite auf großen Bildschirmen (bis 1780 px).

## Colors

Eine Nacht-Palette mit genau einer Leitfarbe (Türkis) und einer Ehrenfarbe (Gold); Rot, Grün und Magenta sind Signal- und Bereichsfarben, keine Deko.

### Primary
- **Flutlicht-Türkis** (floodlight-teal): Haupt-Akzent. Primäre Buttons, aktive Segmente, Kicker über Überschriften, Countdown-Zahlen, Fokus-Ring, Textauswahl. Als Button immer als Verlauf (135°, #2AE3CE → #14A897 → #16BDA9) mit leichtem Glow.
- **Rasen-Türkis** (turf-teal): die gedämpfte Stufe derselben Farbe für Flächen, Verläufe und Partner-Schimmer (Hauptpartner).

### Secondary
- **Pokal-Gold** (trophy-gold): Ticket-Button, HERO ONE (schimmernder Goldverlauf), Hauptpartner-Überschrift, Platz 1. Läuft in der Startbild-Headline als Verlaufsende mit (Türkis → Helltürkis → Gold).

### Tertiary
- **Silber / Bronze** (silver, bronze): nur für Platz 2 und 3.
- **Signal-Rot** (signal-red, signal-red-soft): Live-Anzeige, Niederlagen, Fehler.
- **Sieg-Grün** (win-green): Siege und positive Formkurve.
- **Einzelwerte im Spielbericht** (Maik, 31.12.2026): nur zwei Farben. Sieg-Grün (win-green) = positiv, Signal-Rot (signal-red) = negativ, auch bei der Note (ab der Grundnote 6,0 grün, darunter rot). Kein Gold, kein zweites Grün. Öffentlich stehen ausgeschriebene Namen („Erfolgreiches Dribbling“, „Verlorener Zweikampf“), nie die Tracking-Kürzel („Dribbling +“). Quelle: `src/lib/publicStats.ts`.
- **Event-Magenta** (event-magenta, im Event-Modus #E6238E): ausschließlich Testspiel/Event-Bereich.
- **Tipp-Orange / Tipp-Amber** (tipp-orange, tipp-amber, dazu #F1541F): ausschließlich Tippspiel („Arcade/Scoreboard“-Look).

### Neutral
- **Nacht-Petrol** (night-teal): Seitenhintergrund (body). **Nacht-Petrol tief** (night-teal-deep) für tiefere Flächen.
- **Kreide** (chalk): Standard-Text auf Dunkel. Überschriften sind reines Weiß.
- **Kreide-Stufen** (chalk-soft, chalk-mute, chalk-dim, chalk-faint): von Nebentext über Beschreibungen (chalk-mute) bis zu Einheiten und Hilfstexten (chalk-dim) und ausgegrauten Elementen (chalk-faint).
- **Tinte auf Türkis** (ink-on-teal): Schrift auf türkisen Buttons.

### Named Rules
**Die Ein-Licht-Regel.** Auf der Liga-Seite gibt es genau einen Akzent: Türkis. Gold ist kein zweiter Akzent, sondern eine Auszeichnung und erscheint nur bei Tickets, Ehrungen und dem Hauptpartner.

**Die Bereichsfarben-Regel.** Orange (Tippspiel), Magenta (Event) und Nachtblau/Volt (Season 2) bleiben in ihrem Bereich. Sie tauchen nie auf normalen Liga-Seiten auf.

## Typography

**Display Font:** Saira Condensed (mit Saira, sans-serif)
**Body Font:** Saira (mit ui-sans-serif, system-ui)
**Label/Mono Font:** JetBrains Mono für Daten, Zeiten und technische Labels

**Character:** Schmale, sehr fette Versalien wie auf einer Anzeigetafel, kombiniert mit einer ruhigen, gut lesbaren Grotesk aus derselben Familie. Wirkt sportlich und laut, ohne verspielt zu sein.

### Hierarchy
- **Display** (900, 15vw auf dem Handy, Zeilenhöhe 0.86): nur die Startbild-Headline („Deine Kleinfeld-Liga“). Zweite Zeile als Türkis-Gold-Verlauf. Weicher Textschatten für Lesbarkeit auf dem Foto.
- **Headline** (900, 48 px → 72 px ab sm, Zeilenhöhe 0.86, tracking-tight, Versalien): Seitenkopf jeder Unterseite (Spielplan, Tabelle, Statistiken).
- **Title** (900, ca. 18–24 px, Versalien): Kartentitel, Teamnamen in Listen.
- **Body** (400, 15.5 px, Zeilenhöhe relaxed, max. 560 px breit): Beschreibungstexte unter Überschriften, in chalk-mute.
- **Label** (700–800, 9–12 px, Sperrung 1.5–3 px, Versalien): Kicker über Überschriften (12 px, 3 px Sperrung, Türkis), Einheiten unter Zahlen (9 px, 2 px Sperrung, chalk-dim), Datumszeilen. Häufigste Größen im Code: 11 px und 12 px.
- **Data** (JetBrains Mono, ca. 11 px): Zeiten, Minuten, technische Kennzeichnungen.

### Named Rules
**Die Anzeigetafel-Regel.** Alles, was eine Aussage trägt (Headline, große Zahl, Teamname), ist Saira Condensed Black in Versalien mit enger Zeilenhöhe. Fließtext wird nie in Versalien gesetzt.

**Die Kicker-Regel.** Über jeder Seiten-Headline steht ein kleiner Kicker: Saira 800, 12 px, 3 px Sperrung, Türkis, Versalien.

## Layout

Handy zuerst. Seiteninhalt sitzt in einem zentrierten Container: 1320 px breit, ab xl 1600 px, ab 2xl 1780 px; seitlicher Abstand 16 px auf dem Handy, 40 px ab sm. Die volle Desktop-Navigation erscheint erst ab 1400 px, darunter gibt es Icon-Leiste plus Menü (Burger).

Rhythmus: Abschnitte mit großzügigem Abstand nach oben und unten (häufig 64–96 px), innerhalb von Karten 24 px Innenabstand und 16 px zwischen Elementen. Listen und Karten stehen auf dem Handy untereinander, auf breiten Bildschirmen in Spalten. Die Seite scrollt nie horizontal; horizontale Leisten (z. B. Spieltage) scrollen in sich.

**Die Kein-Seitwärts-Regel.** Keine Seite darf breiter als der Bildschirm werden. Was nicht passt, bekommt eine eigene, in sich scrollende Leiste.

## Elevation & Depth

Tiefe entsteht durch Glas und lange, weiche Schatten, nicht durch harte Kanten. Die Standardkarte ist halbtransparent mit Unschärfe dahinter, einer hellen Lichtkante oben und einem tiefen, weichen Schatten darunter. Pop-ups sind dagegen deckend (kein Glas), weil verschachtelte Unschärfe auf iOS die Karte schwarz macht.

### Shadow Vocabulary
- **Glas-Karte** (`box-shadow: inset 0 1px 0 rgba(255,255,255,.11), inset 0 0 40px rgba(255,255,255,.015), 0 24px 64px rgba(0,0,0,.42)`): jede normale Inhaltskarte.
- **Türkis-Glow** (`box-shadow: 0 10px 24px -12px rgba(20,168,151,.6), inset 0 1px 0 rgba(255,255,255,.28)`): primäre Buttons und aktive Segmente.
- **Fokus-Ring** (`box-shadow: 0 0 0 3px` Flutlicht-Türkis zu 65 %): nur bei Tastaturbedienung.

### Named Rules
**Die Deckende-Pop-up-Regel.** Pop-ups und Dialoge sind deckend und ohne eigene Unschärfe; sie tragen oben einen 5 px breiten Farbstreifen in der Farbe des Bereichs, aus dem sie geöffnet wurden.

## Shapes

Weich, aber nicht kindlich: große Karten mit 24 px Radius, Bedienelemente mit 11–16 px, Chips, Pillen und Avatare komplett rund. Ränder sind haarfein (1 px Weiß bei 9–13 % Deckkraft). Logos werden auf ihren sichtbaren Inhalt zugeschnitten, damit sie gleich groß wirken.

## Components

### Buttons
- **Shape:** sanft gerundet (11 px); Ticket-Button als Pille.
- **Primary:** Türkis-Verlauf (135°, #2AE3CE → #14A897 → #16BDA9) mit Glow, Schrift ink-on-teal, 12 px, 800, leicht gesperrt (0.6 px), Versalien, Innenabstand 12 × 20 px, meist mit Pfeil.
- **Secondary / Ghost:** dunkles Glas (rgba(11,17,17,.5)) mit feinem hellen Rand, Kreide-Schrift, 12 px, 700, gleiche Maße wie Primary.
- **Ticket / Gold:** Gold-Verlauf (#F4D588 → #E9C46A), Schrift Nacht-Petrol, 13 px, 900, Pille, 12 × 28 px. Nur für Tickets und Anmeldungen mit Ehrencharakter.
- **Hover / Focus:** klickbare Karten heben sich um 2 px (200 ms, Ease-Out), beim Drücken 0.99-fach. Fokus nur bei Tastatur sichtbar (Türkis-Ring).

### Chips
- **Style:** rund, sehr leichter heller Verlauf (Weiß 7 % → 2 %), feiner Rand, Kreide-Schrift.
- **State:** aktive Segment-Pille im Türkis-Verlauf; getönte Status-Chips über die Tönungsfarbe der Karte.

### Cards / Containers
- **Corner Style:** 24 px.
- **Background:** Weiß-Verlauf von 5.8 % auf 1.4 % über dem dunklen Grund, Unschärfe 24 px, Sättigung 1.4.
- **Shadow Strategy:** siehe Glas-Karte unter Elevation & Depth.
- **Border:** 1 px Weiß bei 9 %.
- **Getönte Karten:** Listenkarten können über eine Tönungsfarbe ganz eingefärbt werden (diagonaler Verlauf, farbiger Rand und Schatten), statt nur einen Farbbalken zu tragen.

### Navigation
- **Desktop (ab 1400 px):** Textlinks in der Kopfzeile, Logo links, Icons (Suche, Instagram, TikTok, YouTube) rechts.
- **Handy:** Logo, Icon-Leiste und Burger-Menü. Sonderbereiche (Event, Tippspiel) bekommen einen eigenen, farbigen Menüpunkt.

### Seitenkopf (Signature)
Jede Unterseite beginnt gleich: Kicker (Türkis, 12 px, 3 px Sperrung), darunter die Headline in Saira Condensed Black (48 → 72 px), darunter optional ein Satz Beschreibung in chalk-mute, höchstens 560 px breit.

### Countdown (Signature)
Große Zahlen in Saira Condensed Black (ca. 36 px) in Türkis, darunter Einheiten als winzige gesperrte Labels (9 px, 2 px Sperrung, chalk-dim), Datumszeile darüber in Türkis (11 px, 800, 3 px Sperrung).

### Partner-Bereich (Signature)
Überschriften als schimmernde Verläufe je Partnerart: Hauptpartner Gold mit warmem Glow, Hauptpartner-Logo immer farbig, Bankpartner Blau, Ausrüstungspartner Grün. Der Hauptpartner ist nie kleiner als andere Partner.

## Do's and Don'ts

### Do:
- **Do** Türkis als einzigen Akzent auf Liga-Seiten verwenden; primäre Aktionen immer im Türkis-Verlauf.
- **Do** jede neue Unterseite mit dem Seitenkopf (Kicker, Headline, Beschreibung) beginnen.
- **Do** Headlines und große Zahlen in Saira Condensed Black, Versalien, Zeilenhöhe 0.86.
- **Do** Inhalte in Glas-Karten (24 px Radius) gruppieren; Pop-ups deckend mit Farbstreifen oben.
- **Do** Teamnamen exakt wie im Backoffice schreiben und den Ort immer „Soccer Center VS“ nennen (Halle in Königsfeld).
- **Do** Bewegungen mit der Ease-Out-Kurve `cubic-bezier(0.22, 1, 0.36, 1)` und „Bewegung reduzieren“ respektieren.

### Don't:
- **Don't** Gold als zweiten Akzent für normale Buttons oder Deko benutzen.
- **Don't** Tippspiel-Orange, Event-Magenta oder Season-2-Blau auf normalen Liga-Seiten einsetzen.
- **Don't** das HERO-Logo umfärben oder verzerren.
- **Don't** Fließtext in Versalien setzen oder Überschriften in Saira Regular.
- **Don't** Unschärfe (backdrop-filter) in Pop-ups über abgedunkeltem Hintergrund verwenden.
- **Don't** die Instagram-Farben (Petrol #041211, Logo-Grün #C5FF3A) auf die Website übertragen; Instagram hat eigene Regeln.
