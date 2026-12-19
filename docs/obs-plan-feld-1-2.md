# OBS-Plan Feld 1 & 2 – Auftrag für den OBS-PC (Stand 11.12.2026)

Diesen Text komplett an den Claude-Chat geben, der auf dem Streaming-Rechner OBS einrichtet.
Ziel: **bis Fr 18.12. fertig und getestet**, Einsatz am Spieltag 4 (20.12.).

Die Website-Seite ist bereits fertig (Overlay-Links, Auto-Replay-Steuerung, Notschalter, Schiri-Cam-Link).
Hier geht es **nur um OBS auf dem Rechner**. An der Website nichts ändern. Weichen Namen ab, bitte melden, statt die Website anzupassen.

---

## 1. Zwei getrennte OBS – mit einem Klick starten

Problem heute: ein umgebautes OBS streamt beide Felder. Es ist empfindlich und stürzt oft ab. Klickt man während des Streams auf Feld 2, geht alles kaputt.

Neu:
- **Zwei komplett getrennte OBS-Instanzen**: „OBS Feld 1“ und „OBS Feld 2“, jede mit **eigenem Konfig-Ordner**. Unter Windows geht das mit zwei portablen OBS-Ordnern (`--portable`). Unter macOS braucht es eigene Konfig-Pfade.
  Wichtig: Der obs-websocket-Port hängt am Konfig-Ordner. Deshalb reichen Profile allein nicht.
- **Ein Start-Skript** (Windows `.bat` / Mac `.command`) öffnet beide mit `--multi`. Die Fenster sind klar als Feld 1 und Feld 2 erkennbar (Profil- und Szenensammlungs-Name „Feld 1“ / „Feld 2“ stehen im Fenstertitel).
- Jede Instanz nutzt **nur ihre eigene Capture-Karte**: Feld 1 nur Karte 1, Feld 2 nur Karte 2. Keine Karte doppelt einbinden.
- Jede Instanz streamt **ganz normal über „Stream starten“**, beide über **Restream mit getrennten Restream-Konten** (Feld 1 → Konto 1, Feld 2 → Konto 2). So laufen beide Felder auf Twitch und YouTube. Stream-Keys nur in OBS eintragen, nirgends speichern oder in den Chat kopieren.
- Stabilität: Encoder und Bitrate je Instanz so wählen, dass zwei Streams gleichzeitig laufen (Hardware-Encoder bevorzugen, 1080p30 oder 720p60 testen). Browser-Quellen auf das Nötige beschränken. Hängt es weiter, Crash-Logs prüfen.
- **obs-websocket** in jeder Instanz an (Werkzeuge → WebSocket-Server-Einstellungen):
  - Feld 1: Port **4455**
  - Feld 2: Port **4456**
  - Passwort setzen. Es kommt nur hinten an den Overlay-Link in OBS (`&pw=…`), sonst nirgends hin.

## 2. Szenen je Instanz (gleich aufgebaut, nur Feld-Nummer anders)

Die Links stehen im Website-Admin: Backoffice → Livestream → „OBS-Einblendungen Feld 1 & 2“ (mit Kopier-Knopf).
Alle Browser-Quellen sind **1920×1080**, liegen ganz oben in der Szene, und „Quelle herunterfahren, wenn nicht sichtbar“ ist **aus**.

| Szene | Inhalt (von unten nach oben) |
|---|---|
| **Spielfeld** | Capture-Karte (GoPro, Bild + Ton) · DJI-Mikros (optional, zum Kommentieren) · **Spielfeld-Overlay** |
| **Live-Cam** | Handykamera · DJI-Mikro · **Spielfeld-Overlay** (dieselbe Quelle, als Verweis eingefügt) |
| **Schiri-Cam** | Schiri-Kamera · DJI-Ton vom Schiri · **Schiri-Cam-Overlay** |
| **Replay 1** | Capture-Karte (ganz unten, für Live-Ton und damit der Puffer aktiv bleibt) · **Replay-Quelle 1** · **Spielfeld-Overlay** (Verweis) |
| **Replay 2** | wie Replay 1, mit **Replay-Quelle 2** |

- Spielfeld-Overlay Feld 1: `https://www.hero-league.de/overlay?feld=1&replay=1&obs=4455&pw=PASSWORT`
- Spielfeld-Overlay Feld 2: `…?feld=2&replay=1&obs=4456&pw=PASSWORT`
- Schiri-Cam Feld 1/2: `…/overlay?feld=1&cam=schiri` bzw. `feld=2`

Das Spielfeld-Overlay muss **in allen Szenen dieselbe Quelle** sein (Verweis, nicht Kopie). Nur diese eine Quelle darf `replay=1` haben, sonst läuft das Replay doppelt.

## 3. Auto-Replay (das Wichtigste)

Gewünschter Ablauf: Der Schiri drückt „Tor“. Die Anzeige oben links rollt zur Tor-Tafel. Es läuft ca. 4 s live weiter (Jubel). Dann wischt eine schräge dunkle Tafel mit Logo + „REPLAY“ übers Bild, dahinter schaltet OBS auf die Wiederholung (0,75×, blinkendes **REPLAY**). Am Ende wischt es genauso zurück zur vorigen Szene.
Fällt während eines Replays das nächste Tor, läuft das erste zu Ende, dann kommt der neue Spielstand, dann direkt das zweite Replay.

**Das Overlay steuert das selbst über obs-websocket.** OBS muss nur Folgendes bereitstellen:

1. Plugin **„Replay Source“** (Exeldro) installieren. Es gibt Berichte über Abstürze, also gründlich testen.
2. Auf die **Capture-Karte** (nicht auf den fertigen Stream!) den **Replay-Filter** (Video + Audio) legen, Puffer **15 s**. Der Puffer muss an der Kamera sitzen, sonst fehlt beim zweiten Tor das Bild.
3. Zwei Quellen **„Replay-Quelle 1“** und **„Replay-Quelle 2“** (Typ Replay Source), beide mit dieser Capture-Karte als Quelle:
   - Dauer **8 s** als Startwert. **Die Dauer stellt ab jetzt das Overlay selbst ein:** Im Website-Admin (OBS-Bereich) gibt es den Regler „Replay-Länge: Sekunden vor dem Tor“ (3–15 s). Das Overlay schreibt den Wert per `SetInputSettings` in beide Replay-Quellen (Einstellung `duration` in ms). **Bitte mit `GetInputSettings` auf „Replay-Quelle 1“ prüfen, dass die Einstellung wirklich `duration` heißt** – sonst im Overlay-Link `&rdkey=RICHTIGER_NAME` anhängen. Prüfen in der Vorschau mit `&test=1`: Der Statuschip unten links zeigt „(in OBS gesetzt)“ bzw. „(in OBS NICHT gesetzt)“.
   - Wichtig: Der Puffer des Replay-Filters auf der Capture-Karte muss mindestens so lang sein wie der größte Reglerwert (15 s).
   - Geschwindigkeit **75 %**
   - Beim Sichtbarwerden: **neu starten**
   - Am Ende: **pausieren** (letztes Bild stehen lassen)
4. Szenen-Übergang für Replay 1/2 und zurück: **Schnitt**. Den Übergang zeichnet das Overlay selbst.
5. Das Overlay löst beim Tor sofort den Plugin-Hotkey „Wiederholung laden“ für die freie Replay-Quelle aus: `TriggerHotkeyByName` mit `hotkeyName` = `ReplaySource.Replay` und `contextName` = „Replay-Quelle 1“ bzw. „2“. **Bitte mit `GetHotkeyList` prüfen, wie der Hotkey wirklich heißt.** Weicht er ab, im Overlay-Link `&rhk=RICHTIGER_NAME` anhängen.
6. Länge der Wiederholung auf dem Bildschirm: automatisch Regler-Sekunden ÷ Tempo (8 s ÷ 0,75 ≈ 10,9 s), damit der Ausschnitt bis zum Ende läuft – das Tor liegt am Ende. Tempo anders als 75 %? Dann `&rspeed=…` (z. B. 0.5) anhängen. Fest überschreiben mit `&rdur=…`, die Jubelzeit vor dem Übergang mit `&rpre=…` (Standard 4 s). Der Ausschnitt wird trotzdem schon beim Tor-Drücken festgehalten (Hotkey sofort, max. ~1 s nach dem Drücken), abgespielt wird er erst nach dem Übergang – dafür muss die Replay-Quelle „beim Einblenden neu starten“ und vorher nicht sichtbar sein.

**Notschalter:** Im Website-Admin (gleicher Bereich) gibt es den Schalter „Auto-Replay bei Toren“. Er wirkt in ~5 s auf beiden Feldern. Ist OBS nicht verbunden, läuft das Overlay ganz normal ohne Replay weiter.

## 4. Testen (spätestens Wochenende vor dem 20.12.)

- Im Studio mit dem Testmodus: Overlay-Link + `&test=1&gap=20` fällt alle 20 s ein Testtor. Mit `obs=…&replay=1` schaltet OBS dabei wirklich auf Replay 1/2 und zurück. Unten links zeigt der Testmodus „OBS verbunden“ bzw. „nicht verbunden“.
- Mit `gap=8` prüfen, dass ein Tor während eines Replays sauber hinten angestellt wird.
- Stresstest: beide OBS gleichzeitig 60 min streamen (Restream), Replays auslösen. Danach CPU, GPU, ausgelassene Frames und Abstürze notieren.
- Starlink: Upload im Speedtest messen (zwei Streams brauchen die Summe beider Bitraten plus Reserve). Probestream mit beiden Feldern. Feld 2 muss auf Twitch/YouTube auffindbar sein.

## 5. Stream Deck (später)

Ohne Stream Deck geht es auch so: Szenen per obs-websocket vom Handy steuern, z. B. mit der App **„OBS Blade“** (kostenlos), je eine Verbindung zu Port 4455 und 4456. Ein echtes Stream Deck kann später einfach dazukommen.

## Rückmeldung an Elias

Bitte am Ende kurz auflisten:
- Was läuft (Start-Skript, beide Streams, Replay, Notschalter).
- Welche Namen oder Hotkeys abweichen.
- Was noch fehlt.

## Handy-Stream-Deck (Szenen & Ton vom Handy)

Seite: **hero-league.de/deck** (nur Super-Admins, auch über mobile Daten). Das Handy spricht nie direkt mit OBS: Es schickt Befehle an die Website, das Spielfeld-Overlay im jeweiligen OBS holt sie alle ~0,5 s ab und führt sie per obs-websocket aus.

- **Overlay-Link erweitern:** Im Admin (OBS-Bereich) bzw. unten auf /deck unter „Einstellungen & OBS-Links“ steht der Link mit `&key=…` (Deck-Schlüssel). In OBS die Spielfeld-Overlay-Quelle auf diesen Link umstellen und lokal `&pw=…` anhängen. Ohne `key` ignoriert das Overlay das Deck.
- **Erlaubt (fest im Overlay und auf dem Server):** Szene wechseln, Ton stumm/an, Lautstärke (−60 … +12 dB). Stream/Aufnahme starten/stoppen ist **nicht möglich**.
- **Namen in OBS genau so:** Szenen „Spielfeld“, „Spielfeld + Facecam“, „Live-Cam“, „Schiri-Cam“ (+ „Replay 1/2“ fürs Auto-Replay). Tonquellen (Standard): „DJI Interview“, „DJI Bande Feld 1/2“, „Ton Feld 1/2“. Weitere Mikros: auf /deck unter „Einstellungen“ je Zeile eintragen (`{feld}` = Feldnummer). Wurde dort schon einmal gespeichert, gilt die gespeicherte Liste.
- **Pegelanzeige:** Das Overlay abonniert `InputVolumeMeters` (1 << 16) und schickt bei jedem Abgleich (~0,5 s) den Spitzenwert je Kanal mit. Auf dem Handy ca. 1 s verzögert, flüssig nachgezogen; grün bis −20 dB, gelb bis −9 dB, rot darüber, Peak-Hold 1,5 s, stumm = grau.
- Steht bei einer Tonquelle „nicht in OBS“, stimmt der Name nicht.
- Während eines Replays schaltet eine Szenen-Taste nicht dazwischen, sondern legt fest, wohin es nach dem Replay geht. Ohne Taste geht es zurück zur Szene von vorher.
