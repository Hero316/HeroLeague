// Winter-Look der Startseite: läuft von selbst vom 1. Dezember bis Ende Februar.
// Komplett aus: hier `return false` (oder den Winter-Commit zurücknehmen).
export function isWinter(date = new Date()): boolean {
  const month = date.getMonth();
  return month === 11 || month < 2;
}
