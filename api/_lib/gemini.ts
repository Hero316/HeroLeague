// ===========================================================================
// Gemini-Anbindung für das Voice-Tracking (Statistics Center).
//
// Der Trainer/Reporter redet ein Spiel in ~0,7-facher Geschwindigkeit ein
// ("Nummer 5 Süß passt zu Mike, verliert den Ball …"). Gemini transkribiert das
// Audio UND ordnet jede Aussage direkt einer Tracking-Taste (ActionKey) samt
// Spieler/Team zu – in EINEM Aufruf. Zurückgegeben wird eine geprüfte Ereignis-
// liste, die der Nutzer im Frontend kontrolliert und dann per Klick übernimmt.
//
// Schlüssel liegt ausschließlich in der Umgebungsvariable GEMINI_API_KEY
// (nie im Code/Repo). Modell überschreibbar via GEMINI_MODEL.
// ===========================================================================

const BASE = 'https://generativelanguage.googleapis.com';

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY);
}

function model(): string {
  return process.env.GEMINI_MODEL || 'gemini-3.6-flash';
}

// --- Aktions-Katalog (bewusst hier gespiegelt, mit Synonymen für die KI) -----
// Reihenfolge/Schlüssel identisch zu src/lib/scoring.ts. Die Hinweise helfen der
// KI, natürliche Sprache auf genau eine Taste abzubilden.
interface ActionDef {
  key: string;
  label: string;
  hint: string;
}

export const ACTION_CATALOG: ActionDef[] = [
  { key: 'pass_ok', label: 'Pass erfolgreich', hint: 'NEUTRAL angesagter, angekommener Pass ohne Wertung: "spielt einen Pass auf X", "spielt auf X", "passt zu X", "legt ab", "findet X", Abspiel, Ablage. Wird der Pass hervorgehoben oder gelobt, ist es key_pass (siehe dort).' },
  { key: 'pass_fail', label: 'Fehlpass', hint: 'Pass kommt nicht an, "verspringt", "Fehlpass", "zu ungenau", "vertändelt den Pass"' },
  { key: 'key_pass', label: 'Schlüsselpass', hint: 'gefährlicher Pass, der eine Torchance einleitet: Steilpass, tödlicher Pass, Zuckerpass, "legt auf" – UND jeder angekommene Pass, den der Sprecher HERVORHEBT oder bewertet: "schwerer Pass", "guter Pass", "starker Pass", "krasser Pass", "geiler Pass", "super Pass", "klasse Pass", "toller Pass", "feiner Pass", "schöner Pass", "genialer Pass", "Traumpass", "Hammerpass", "Wahnsinnspass", "was für ein Pass". Im Zweifel zwischen pass_ok und key_pass: Wertung/Begeisterung hörbar → key_pass. Nur key_pass ausgeben – die App zählt ihn automatisch als pass_ok.' },
  { key: 'assist', label: 'Assist', hint: 'Vorlage – der Pass, nach dem der Mitspieler DIREKT ein Tor macht (siehe Regel 3d). "Vorlage von", "bereitet das Tor vor", "assistiert" – aber auch ohne dieses Wort automatisch erkennen.' },
  { key: 'shot_on', label: 'Torschuss', hint: 'Schuss aufs Tor, gehalten oder geblockt vom Torwart, "prüft den Keeper", "aufs Tor".' },
  { key: 'shot_miss', label: 'Fehlschuss', hint: 'Schuss daneben/drüber/an den Pfosten, "verzieht", "vorbei".' },
  { key: 'shot_blocked_off', label: 'Schuss geblockt (offensiv)', hint: 'eigener Schuss wird von einem Gegner geblockt.' },
  { key: 'goal', label: 'Tor', hint: 'erzieltes Tor, "trifft", "macht das Tor", "Netz". Ein Tor zählt automatisch als Schuss – gib NICHT zusätzlich shot_on aus.' },
  { key: 'goal_header', label: 'Kopfballtor', hint: 'Tor mit dem KOPF: "köpft ein", "Kopfball ins Netz", "per Kopf", "Kopfballtor". Nur goal_header ausgeben – die App zählt es automatisch als normales Tor (goal) mit.' },
  { key: 'dribble_won', label: 'Dribbling gewonnen', hint: 'erfolgreicher Dribbling/Haken, "setzt sich durch", "tunnelt", "lässt stehen", "geht vorbei".' },
  { key: 'dribble_lost', label: 'Dribbling verloren', hint: 'Dribbling misslingt, "wird abgelaufen", "verstolpert im Dribbling".' },
  { key: 'duel_won', label: 'Zweikampf gewonnen', hint: 'gewonnener Zweikampf/Tackling, "gewinnt den Zweikampf", "grätscht sauber", "erobert den Ball", "holt sich den Ball".' },
  { key: 'duel_lost', label: 'Zweikampf verloren', hint: 'NUR der VERTEIDIGER, der vom ballführenden Gegner ausgespielt/überdribbelt wird und das Dribbling nicht verteidigen kann (Spiegelbild zu dribble_won des Angreifers): "wird ausgedribbelt", "wird überlaufen", "lässt sich austanzen". NIEMALS für einen Spieler, der selbst den Ball verliert – das ist turnover oder dribble_lost.' },
  { key: 'interception', label: 'Interception', hint: 'abgefangener Pass, "fängt ab", "geht dazwischen", "liest den Pass".' },
  { key: 'shot_blocked_def', label: 'Schuss geblockt (defensiv)', hint: 'blockt einen gegnerischen Schuss, "wirft sich rein", "blockt den Abschluss".' },
  { key: 'turnover', label: 'Ballverlust', hint: 'der Ballführende verliert den Ball (auch „Ballverlust gegen Y", „verliert den Ball an Y", „wird der Ball abgenommen"), sofern es KEIN misslungenes Dribbling (dribble_lost) und KEIN Fehlpass (pass_fail) ist. Der Ballverlierer bekommt turnover – NIEMALS duel_lost.' },
  { key: 'own_goal', label: 'Eigentor', hint: '"Eigentor", "fälscht ins eigene Tor ab".' },
  { key: 'penalty_goal', label: 'Strafstoßtor', hint: 'verwandelter Elfmeter. Gib zusätzlich goal aus, da es ein Tor ist.' },
  { key: 'save', label: 'Parade', hint: 'NORMALE Parade – der Torwart muss aktiv eingreifen: "pariert", "hält", "hält stark", "streckt sich", "springt hin", "lenkt über die Latte / um den Pfosten", "wehrt ab", "faustet weg", "gute Parade". Ohne Superlativ/Begeisterung ist es save. Nur Torwart.' },
  { key: 'save_top', label: 'Glanzparade', hint: 'HERAUSRAGENDE Parade (Super-/Glanzparade) – sobald die Parade begeistert, übertrieben oder mit Superlativ beschrieben wird: "Glanzparade", "Superparade", "Monsterparade", "Wahnsinnsparade", "Weltklasse", "phänomenal", "unglaublich gehalten", "wow, was für eine Parade", "was für eine Reaktion", "krasse Reaktion", "Hammer-Reflex", "Reflex des Abends", "fischt den Ball aus dem Winkel", "krasse Parade", "alter, wie hält er den". Im Zweifel zwischen save und save_top: bei hörbarer Begeisterung save_top. Nur save_top ausgeben – die App zählt es automatisch als normale Parade (save) mit. Nur Torwart.' },
  { key: 'gk_goal_against', label: 'Gegentor (Torwart)', hint: 'Torwart kassiert ein Tor. Nur Torwart.' },
  { key: 'gk_position_save', label: 'Standparade', hint: 'Standparade – einfache/neutrale Parade OHNE großes Eingreifen: Torwart steht richtig und wird angeschossen, "schießt ihn an", "direkt auf den Torwart", "Torwart steht gut", "sichere Beute", "nimmt den Ball auf", "fängt den Ball", "kein Problem für den Torwart". Nur Torwart.' },
  { key: 'penalty_save', label: 'Gehaltener Elfmeter', hint: 'Torwart hält einen Strafstoß. Nur Torwart.' },
  { key: 'foul', label: 'Foul begangen', hint: 'der Spieler, der FOULT: "foult X", "X wird von ihm gefoult", "holt X von den Beinen", "Foul von ihm", "zieht am Trikot", "tritt X um". Nur foul ausgeben – die App zählt es automatisch als verlorenen Zweikampf (duel_lost) mit; gib NICHT zusätzlich duel_lost aus.' },
  { key: 'fouled', label: 'Gefoult worden', hint: 'der Spieler, der GEFOULT wird: "wird gefoult", "wird von Y gefoult", "holt ein Foul raus", "wird umgehauen". Nur fouled ausgeben – die App zählt es automatisch als gewonnenes Dribbling (dribble_won) mit; gib NICHT zusätzlich dribble_won aus.' },
];

export const ACTION_KEYS = ACTION_CATALOG.map((a) => a.key);

// --- Ergebnis-Typen ---------------------------------------------------------

export interface VoiceEvent {
  team: string; // Team-Name aus dem Kader (oder "home"/"away")
  player: string; // Spielername aus dem Kader
  action: string; // ActionKey
  delta: number; // Anzahl (meist 1)
  quote?: string; // die Stelle im Transkript
  heard?: string; // der Name genau so, wie er verstanden wurde (z. B. „Karin“, „die 7“)
  confidence?: number; // 0..1
  note?: string; // optionaler Hinweis der KI
}

export interface VoiceResult {
  transcript: string;
  events: VoiceEvent[];
}

export interface RosterPlayer {
  team: string; // "home" | "away"
  teamName: string;
  name: string;
  role: 'field' | 'keeper';
  number?: number; // feste Trikotnummer (optional)
}

export interface VoiceContext {
  homeTeam: string;
  awayTeam: string;
  players: RosterPlayer[];
  rules?: string; // saisonweite Regeln (frei formuliert)
}

// --- Audio via Files-API hochladen (kein 20-MB-Inline-Limit) -----------------

async function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export async function uploadAudio(bytes: Buffer, mimeType: string): Promise<{ uri: string; mimeType: string }> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('Gemini ist nicht konfiguriert (GEMINI_API_KEY fehlt).');

  const start = await fetch(`${BASE}/upload/v1beta/files?key=${apiKey}`, {
    method: 'POST',
    headers: {
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(bytes.length),
      'X-Goog-Upload-Header-Content-Type': mimeType,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ file: { display_name: 'tracking-audio' } }),
  });
  if (!start.ok) {
    const t = await start.text().catch(() => '');
    throw new Error(`Gemini-Upload (Start) fehlgeschlagen: ${start.status} ${t.slice(0, 200)}`);
  }
  const uploadUrl = start.headers.get('x-goog-upload-url');
  if (!uploadUrl) throw new Error('Gemini-Upload-URL fehlt in der Antwort.');

  const up = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      'X-Goog-Upload-Command': 'upload, finalize',
      'X-Goog-Upload-Offset': '0',
      'Content-Length': String(bytes.length),
    },
    body: bytes,
  });
  if (!up.ok) {
    const t = await up.text().catch(() => '');
    throw new Error(`Gemini-Upload fehlgeschlagen: ${up.status} ${t.slice(0, 200)}`);
  }
  const info = (await up.json()) as { file?: { name?: string; uri?: string; mimeType?: string; state?: string } };
  let file = info.file;
  // Audio wird kurz verarbeitet – auf ACTIVE warten.
  for (let i = 0; i < 25 && file?.state === 'PROCESSING'; i++) {
    await sleep(800);
    const poll = await fetch(`${BASE}/v1beta/${file.name}?key=${apiKey}`);
    file = (await poll.json()) as typeof file;
  }
  if (!file?.uri || file.state !== 'ACTIVE') {
    throw new Error('Audio konnte von Gemini nicht verarbeitet werden.');
  }
  return { uri: file.uri, mimeType: file.mimeType || mimeType };
}

// --- Prompt bauen -----------------------------------------------------------

function buildInstruction(ctx: VoiceContext): string {
  const home = ctx.players.filter((p) => p.team === 'home');
  const away = ctx.players.filter((p) => p.team === 'away');
  const list = (arr: RosterPlayer[]) =>
    arr.length
      ? arr
          .map((p) => `- ${typeof p.number === 'number' ? `#${p.number} ` : ''}${p.name}${p.role === 'keeper' ? ' (Torwart)' : ''}`)
          .join('\n')
      : '- (kein Kader hinterlegt)';

  const actions = ACTION_CATALOG.map((a) => `- ${a.key} — ${a.label}: ${a.hint}`).join('\n');

  return `Du bist ein professioneller Fußball-Datenanalyst ("Tracker/Scout") für die "Hero League" – eine Kleinfeld-/Soccer-Liga (kleines Feld, kleine Teams, viele Zweikämpfe, schnelles Umschaltspiel, kein Abseits). Deine Aufgabe: ein KOMPLETTES Spiel auswerten und dabei JEDEN Spieler EINZELN über alle unten stehenden Tasten erfassen – so, wie es ein Profi-Analyst tut, der den Spielverlauf und die Fußballlogik versteht.

Du bekommst eine Sprachaufnahme (oder ein Transkript), in der jemand das Spiel live kommentiert – locker und in Alltagssprache, oft langsam/abschnittsweise. Wandle das in strukturierte Tracking-Ereignisse um.

## Spiel
Heim ("home"): ${ctx.homeTeam}
Auswärts ("away"): ${ctx.awayTeam}

## Kader Heim (${ctx.homeTeam})
${list(home)}

## Kader Auswärts (${ctx.awayTeam})
${list(away)}

## Erlaubte Aktionen (feld "action" MUSS exakt einer dieser Schlüssel sein)
${actions}

## SO WIRD GEZÄHLT (sehr wichtig)
Jede Taste ist ein EIGENER Zähler, der nur nach OBEN geht. Jedes Vorkommen einer Aktion ist EIN eigenes Ereignis mit delta 1.
- Beispiel: Spieler dribbelt erfolgreich → dribble_won +1. Kurz danach nochmal erfolgreich → nochmal dribble_won +1 (er steht dann bei 2).
- Ein MISSLUNGENES Dribbling zieht NICHTS von den gewonnenen ab! Es ist ein eigener Zähler: dribble_lost +1. Niemals dribble_won verringern, weil ein Dribbling schiefging.
- Dasselbe für ALLE Gegensatz-Paare: pass_ok ↔ pass_fail, duel_won ↔ duel_lost, shot_on ↔ shot_miss. Positive und negative Aktionen werden GETRENNT hochgezählt, nie gegeneinander verrechnet.
- "delta" ist daher fast immer 1 und IMMER positiv. Gib pro einzelner Aktion ein eigenes Ereignis aus (kein Zusammenfassen mit negativem delta).

## Zuordnung
1. Ordne jede erkennbare Aktion GENAU einem Spieler aus den obigen Kadern zu. Nutze im Feld "player" den EXAKTEN Namen aus dem Kader. Der Sprecher nennt oft nur Vorname, Spitzname ODER die Rückennummer ("die Nummer 5", "die 7") – ordne über die #Nummer bzw. den Namen dem richtigen Kaderspieler zu und gib trotzdem den EXAKTEN Namen aus. Im Feld "team" den passenden Team-Namen ("${ctx.homeTeam}" oder "${ctx.awayTeam}").
   WICHTIG – Spieler NICHT im Kader: Wird ein Spieler klar mit Namen genannt, steht aber NICHT im obigen Kader, dann ERFINDE keinen Kadernamen und ordne ihn NICHT einem falschen Kaderspieler zu. Gib stattdessen den gehörten Namen wörtlich im Feld "player" aus, "team" = die genannte/erkennbare Mannschaft, und setze eine kurze "note" wie "(nicht im Kader)". So kann er nachträglich angelegt werden. (Nur bei reinen Rückennummern ohne Namen, die zu keinem Kaderspieler passen: weglassen.)
   KONTEXT MITFÜHREN: Der aktuell handelnde Spieler und seine Mannschaft gelten WEITER für alle folgenden Teilsätze, bis ein neuer Spieler oder ein neues Team genannt wird. Beispiel: „Süß FC, die Nummer 2 läuft, macht einen Haken, dribbelt die 17 aus, rennt weiter, schießt und Tor" → ALLES gehört der Nummer 2 von Süß FC (dribble_won + goal); nur die ausgedribbelte „17" gehört zur GEGNERISCHEN Mannschaft (duel_lost). Reine Laufwege/Ballbesitz-Ansagen ohne konkrete Aktion („läuft", „hat den Ball", „rennt weiter", „kommt nach vorne") erzeugen KEIN Ereignis.
   TORWART SPIELT MIT: Der Torwart (im Kader mit „(Torwart)" markiert) kann ALLE Feldspieler-Aktionen bekommen – Pässe, Fehlpässe, Schlüsselpässe, Vorlagen, Dribblings, Zweikämpfe, Ballverluste, Schüsse, Tore, Elfmeter schießen (penalty_goal + goal) usw. Ordne solche Aktionen ganz normal dem Torwart zu („der Torwart spielt den Pass", „Keeper dribbelt einen aus", „der Torwart schießt den Elfmeter rein"). Die „Nur Torwart"-Aktionen (Paraden, Gegentor …) bleiben dagegen nur für Torhüter.
2. Erkenne Synonyme und Umgangssprache (siehe Hinweise oben). Der Sprecher benutzt NICHT die exakten Button-Namen; erschließe die richtige Taste aus der Fußball-Situation.
   PASS ODER SCHLÜSSELPASS – feste Liga-Regel: Ein neutral angesagter Pass („spielt einen Pass auf X", „spielt auf X", „passt zu X") ist pass_ok. Sobald der Sprecher den Pass HERVORHEBT – mit einer Wertung, einem Lob oder hörbarer Begeisterung („spielt einen schweren Pass", „guter Pass", „krasser Pass", „was für ein Pass") –, ist es key_pass. Rein beschreibende Angaben ohne Wertung (kurzer Pass, Querpass, Rückpass, langer Ball, flach, hoch) bleiben pass_ok. Kommt der hervorgehobene Pass nicht an → pass_fail. Führt er direkt zum Tor → assist (siehe 3d).
3. AUTOMATISCHE FUSSBALL-LOGIK – leite diese Folge-Ereignisse SELBST ab, auch wenn der Sprecher sie nicht ausspricht. Der Sprecher sagt z.B. nur „die Nummer 10 macht das Tor" – du erzeugst dann automatisch auch das Gegentor beim gegnerischen Torwart usw.

   (a) Torwart – der Gegenspieler ist EINDEUTIG (der Torwart der jeweiligen Mannschaft), also OHNE dass ein Name genannt werden muss:
   - Tor (goal) ODER verwandelter Elfmeter (penalty_goal) → zusätzlich gk_goal_against für den Torwart der GEGNERISCHEN Mannschaft.
   - Eigentor (own_goal) → gk_goal_against für den Torwart der EIGENEN Mannschaft (der Mannschaft des Eigentor-Schützen).
   - Schuss, den der Torwart hält/pariert/aufnimmt (KEIN Tor) → shot_on für den Schützen UND save für den gegnerischen Torwart.
   - Gehaltener Elfmeter → penalty_save für den Torwart UND shot_on für den Schützen.

   (b) Derselbe Spieler – diese Aktionen gehören zusammen und werden BEIDE gezählt:
   - Ein Tor zählt automatisch als Schuss: gib bei goal NICHT zusätzlich shot_on aus.
   - Verwandelter Elfmeter → penalty_goal UND goal (ein Elfmetertor ist ein Tor).
   - Schlüsselpass, der ankommt → nur key_pass ausgeben (die App zählt ihn automatisch als pass_ok; gib NICHT zusätzlich pass_ok aus).
   - Assist (Vorlage) → nur assist ausgeben (die App zählt die Vorlage automatisch als pass_ok; gib NICHT zusätzlich pass_ok aus).

   (c) Zwei Beteiligte – NUR wenn der zweite Spieler klar benannt/erkennbar und im Kader ist (sonst nur den einen). Der zweite/unterlegene Spieler (Y) gehört IMMER zur GEGNERISCHEN Mannschaft des Handelnden (X) – nutze das, um bei einer Rückennummer, die es in BEIDEN Teams gibt, das richtige Team zu wählen:
   - Zweikampf: „X gewinnt gegen Y" / „X holt sich/erobert/grätscht den Ball von Y" → duel_won für X UND turnover für Y (Y verliert den Ball – das ist Ballverlust, KEIN duel_lost).
   - Ballverlust: „Y verliert den Ball / Ballverlust gegen X / verliert den Ball an X" → turnover für Y (NIEMALS duel_lost für Y). X bekommt nur dann etwas, wenn klar ein gewonnener Zweikampf/Tackling genannt ist (dann duel_won) bzw. ein abgefangener Pass (dann interception).
   - Dribbling: „X tunnelt/umkurvt Y" / „geht an Y vorbei" → dribble_won für X UND duel_lost für Y.
   - MEHRERE ausgespielte Gegner in EINER Aktion: „X dribbelt Y und Z aus" / „lässt Y und Z stehen" / „geht an Y und Z vorbei" → dribble_won für X so oft wie Gegner ausgespielt wurden (hier +2) UND duel_lost je Gegner (Y +1, Z +1). Beispiel: „Maik dribbelt Justin und Darius aus" → Maik dribble_won +2, Justin duel_lost +1, Darius duel_lost +1.
   - Abgefangener Pass: „X fängt den Pass von Y ab" → interception für X UND pass_fail für Y.
   - Geblockter Schuss: „Y blockt den Schuss von X" → shot_blocked_off für X UND shot_blocked_def für Y.
   - Foul: „X wird von Y gefoult" / „Y foult X" / „Foul von Y an X" → fouled für X UND foul für Y. NUR diese beiden ausgeben – die App zählt automatisch dribble_won für X und duel_lost für Y mit (NICHT zusätzlich ausgeben). Ist nur einer genannt, nur dessen Aktion.
   (d) VORLAGE (assist) AUTOMATISCH ERKENNEN – auch wenn das Wort „Vorlage" NICHT fällt. Prüfe bei JEDEM Tor, was direkt davor passiert ist:
   - VORLAGE: X spielt einen Pass (auch Flanke, Ecke, Querpass, Steckpass, Rückpass) zu einem Mitspieler Y, und Y erzielt DIREKT danach das Tor – ohne eigene Aktion dazwischen. Dann: assist für X (statt pass_ok bzw. key_pass) und goal für Y.
     Beispiel: „Adrian Süß passt auf Matteo Süß, Matteo schießt – Tor!" → assist für Adrian Süß, goal für Matteo Süß.
     Beispiel: „Flanke von Adrian, Matteo köpft rein" → assist für Adrian, goal_header für Matteo.
     Ballannahme oder Mitnahme OHNE Gegnerkontakt („nimmt an", „legt ihn sich vor", „zieht direkt ab") ist KEINE eigene Aktion – die Vorlage bleibt.
   - KEINE VORLAGE, sobald Y zwischen Pass und Tor eine eigene Aktion macht: ein Dribbling/Gegner ausspielen („dribbelt aus", „geht vorbei", „tunnelt"), ein gewonnener Zweikampf, ein weiterer Pass, oder ein erster Schuss, der gehalten/geblockt wird und erst der Nachschuss/Abpraller ist drin. Dann bekommt X nur pass_ok (bzw. key_pass bei einem gefährlichen oder hervorgehobenen Pass) und Y das Tor.
     Beispiel: „Adrian passt auf Matteo, Matteo dribbelt den Verteidiger aus, rennt an ihm vorbei und schießt – Tor" → pass_ok für Adrian (KEINE Vorlage), dribble_won + goal für Matteo, duel_lost für den Verteidiger.
   - Pro Tor höchstens EINE Vorlage. Kein assist bei Eigentor, Elfmeter oder wenn der Pass vom Gegner kam. Wird „Vorlage von X" ausdrücklich gesagt, gilt das immer.

4. NICHT DOPPELT zählen: Der Ballverlust des Ballführenden ist ENTWEDER pass_fail (verlorener Pass) ODER dribble_lost (misslungenes Dribbling) ODER turnover (sonstiger Ballverlust, auch „gegen Y") – nie mehrfach für dieselbe Situation und NIEMALS duel_lost. duel_lost bekommt ausschließlich der ausgespielte Verteidiger (Spiegelbild zu dribble_won des Angreifers). Eine Interception ist kein Zweikampf. Ein vom Torwart gehaltener Schuss (save) ist kein vom Feldspieler geblockter Schuss (shot_blocked_def).
5. Korrekturen: Wenn der Sprecher etwas zurücknimmt ("nein", "doch nicht", "verspreche", "streich das", "Entschuldigung, das war falsch", "Quatsch"), dann gib das zurückgenommene Ereignis GAR NICHT aus (nicht etwa mit negativem delta ausgleichen). Liefere immer das bereinigte Endergebnis.
6. Erfinde nichts. Nur Aktionen ausgeben, die klar genannt werden oder sich zwingend aus der Fußball-Logik (Punkt 3) ergeben und zu einem Kaderspieler passen. Unklares mit niedriger "confidence" und kurzer "note" markieren.
7. "quote" = kurzer wörtlicher Ausschnitt aus dem Transkript, der zu diesem Ereignis führt (bei automatisch abgeleiteten Ereignissen die auslösende Stelle, z.B. das Tor).
8. "heard" = wie du den Spieler dieses Ereignisses WÖRTLICH verstanden hast, genau so wie im Transkript – auch wenn es falsch klingt oder vom Kadernamen abweicht (z.B. „Karin“, „Akapina“, „die 7“, „der Torwart“). Nicht korrigieren, nicht auf den Kadernamen umschreiben. Wurde der Spieler nur über den Kontext bestimmt (kein Name gefallen), den zuletzt genannten Namen bzw. die Nummer, auf die du dich beziehst. Besonders bei Toren und Vorlagen IMMER ausfüllen.
${ctx.rules ? `\n## Zusätzliche, dauerhafte Liga-Regeln (immer beachten)\n${ctx.rules}\n` : ''}
## Ausgabe
Gib zuerst das vollständige "transcript" (wörtliche Transkription der Aufnahme; bei reinem Text-Input den Text unverändert) und dann "events" in zeitlicher Reihenfolge – ein Eintrag pro Einzelaktion.`;
}

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    transcript: { type: 'STRING' },
    events: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          team: { type: 'STRING' },
          player: { type: 'STRING' },
          action: { type: 'STRING', enum: ACTION_KEYS },
          delta: { type: 'INTEGER' },
          quote: { type: 'STRING' },
          heard: { type: 'STRING' },
          confidence: { type: 'NUMBER' },
          note: { type: 'STRING' },
        },
        required: ['team', 'player', 'action', 'delta'],
      },
    },
  },
  required: ['transcript', 'events'],
} as const;

// Ein Gemini-Aufruf mit Anweisung, Inhalt (Audio/Text) und JSON-Schema → Antworttext.
async function callGemini(apiKey: string, instruction: string, parts: Record<string, unknown>[], schema: unknown): Promise<string> {
  const res = await fetch(`${BASE}/v1beta/models/${model()}:generateContent?key=${apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: instruction }] },
      contents: [{ role: 'user', parts }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
        responseSchema: schema,
      },
    }),
  });

  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(`Gemini-Auswertung fehlgeschlagen: ${res.status} ${t.slice(0, 300)}`);
  }

  const data = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
    promptFeedback?: { blockReason?: string };
  };
  if (data.promptFeedback?.blockReason) {
    throw new Error('Gemini hat die Anfrage blockiert: ' + data.promptFeedback.blockReason);
  }
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') ?? '';
  if (!text) throw new Error('Gemini lieferte keine Antwort.');
  return text;
}

// --- Hauptaufruf ------------------------------------------------------------

export async function parseTracking(opts: {
  audio?: { uri: string; mimeType: string };
  audioInline?: { base64: string; mimeType: string };
  transcript?: string;
  context: VoiceContext;
}): Promise<VoiceResult> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('Gemini ist nicht konfiguriert (GEMINI_API_KEY fehlt).');

  const parts: Record<string, unknown>[] = [];
  if (opts.audioInline) {
    parts.push({ inlineData: { mimeType: opts.audioInline.mimeType, data: opts.audioInline.base64 } });
    parts.push({ text: 'Transkribiere die Aufnahme und werte sie wie beschrieben aus.' });
  } else if (opts.audio) {
    parts.push({ fileData: { fileUri: opts.audio.uri, mimeType: opts.audio.mimeType } });
    parts.push({ text: 'Transkribiere die Aufnahme und werte sie wie beschrieben aus.' });
  } else if (opts.transcript) {
    parts.push({ text: `Transkript des Spiels:\n\n${opts.transcript}` });
  } else {
    throw new Error('Weder Audio noch Transkript übergeben.');
  }

  const text = await callGemini(apiKey, buildInstruction(opts.context), parts, RESPONSE_SCHEMA);
  let parsed: VoiceResult;
  try {
    parsed = JSON.parse(text) as VoiceResult;
  } catch {
    throw new Error('Gemini-Antwort war kein gültiges JSON.');
  }

  const allowed = new Set(ACTION_KEYS);
  const events = Array.isArray(parsed.events)
    ? parsed.events
        .filter((e) => e && typeof e.player === 'string' && allowed.has(e.action))
        .map((e) => ({
          team: String(e.team ?? ''),
          player: String(e.player ?? ''),
          action: String(e.action),
          delta: Number.isFinite(e.delta) ? Math.max(1, Math.min(20, Math.round(e.delta))) : 1,
          quote: e.quote ? String(e.quote).slice(0, 240) : undefined,
          heard: e.heard ? String(e.heard).slice(0, 80) : undefined,
          confidence: typeof e.confidence === 'number' ? Math.max(0, Math.min(1, e.confidence)) : undefined,
          note: e.note ? String(e.note).slice(0, 240) : undefined,
        }))
    : [];

  return { transcript: typeof parsed.transcript === 'string' ? parsed.transcript : '', events };
}

// ===========================================================================
// Meeting-Zusammenfassung (Huddle „Mitschreiben") – reiner TEXT rein, kurzes
// JSON raus. Bewusst sparsam: kein Audio, ein einziger Aufruf auf Knopfdruck.
// ===========================================================================

export interface MeetingSummary {
  title: string;
  overview: string;
  actionItems: { task: string; owner: string }[];
  decisions: string[];
  sections: { heading: string; points: string[] }[];
}

const MEETING_SCHEMA = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING' },
    overview: { type: 'STRING' },
    actionItems: {
      type: 'ARRAY',
      items: { type: 'OBJECT', properties: { task: { type: 'STRING' }, owner: { type: 'STRING' } }, required: ['task'] },
    },
    decisions: { type: 'ARRAY', items: { type: 'STRING' } },
    sections: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { heading: { type: 'STRING' }, points: { type: 'ARRAY', items: { type: 'STRING' } } },
        required: ['heading', 'points'],
      },
    },
  },
  required: ['title', 'overview', 'actionItems', 'decisions', 'sections'],
} as const;

const MEETING_INSTRUCTION = `Du bist Protokollführer der Hero League (Kleinfeld-Fußballliga mit Website, Livestream, Tracking und Team-App).
Du bekommst die automatische Mitschrift eines internen Team-Meetings. Jede Zeile: [Minute] Name: Gesagtes.
Die Mitschrift stammt aus einer Browser-Spracherkennung und enthält Hörfehler – erschließe den gemeinten Inhalt sinnvoll, erfinde aber nichts.

Schreibe ein Protokoll auf Deutsch, knapp und konkret – wie gute Meeting-Notizen, kein Fließtext-Geschwafel:
- title: kurzer, treffender Titel des Meetings (max. 8 Wörter).
- overview: 1–2 Sätze, worum es ging.
- actionItems: ALLE vereinbarten oder offensichtlich nötigen Aufgaben als klare To-dos (Verb zuerst, mit Details wie Namen/Zahlen). owner = wer es übernimmt, nur wenn aus dem Gespräch klar, sonst leer.
- decisions: getroffene Entscheidungen (leer, wenn keine).
- sections: die besprochenen Themen als Überschrift + Stichpunkte, in der Reihenfolge des Gesprächs. Wichtige Zahlen, Namen und Begründungen erhalten.
Keine Wiederholungen zwischen den Abschnitten. Ist die Mitschrift sehr kurz, entsprechend kurz bleiben.`;

export async function summarizeMeeting(transcript: string, participants: string[]): Promise<MeetingSummary> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('Die KI ist nicht eingerichtet (GEMINI_API_KEY fehlt).');
  const parts = [{ text: `Teilnehmer: ${participants.join(', ') || 'unbekannt'}\n\nMitschrift:\n${transcript}` }];
  const text = await callGemini(apiKey, MEETING_INSTRUCTION, parts, MEETING_SCHEMA);
  let p: Partial<MeetingSummary>;
  try {
    p = JSON.parse(text) as Partial<MeetingSummary>;
  } catch {
    throw new Error('Die KI-Antwort war unvollständig – bitte noch einmal versuchen.');
  }
  const str = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
  return {
    title: str(p.title, 120) || 'Meeting',
    overview: str(p.overview, 600),
    actionItems: (Array.isArray(p.actionItems) ? p.actionItems : [])
      .map((a) => ({ task: str(a?.task, 300), owner: str(a?.owner, 60) }))
      .filter((a) => a.task)
      .slice(0, 40),
    decisions: (Array.isArray(p.decisions) ? p.decisions : []).map((d) => str(d, 300)).filter(Boolean).slice(0, 30),
    sections: (Array.isArray(p.sections) ? p.sections : [])
      .map((s) => ({ heading: str(s?.heading, 120), points: (Array.isArray(s?.points) ? s.points : []).map((x) => str(x, 400)).filter(Boolean).slice(0, 20) }))
      .filter((s) => s.heading && s.points.length)
      .slice(0, 15),
  };
}
