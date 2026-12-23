// Zentraler Fetch-Helfer: JSON-Header, Fehlertexte vom Server, 401-Behandlung.
// Eigene Datei, damit schlanke Seiten (/season2) nicht die Upload-Bibliothek mitladen.
let onUnauthorized: (() => void) | null = null;

export function setUnauthorizedHandler(handler: () => void) {
  onUnauthorized = handler;
}

export async function apiFetch<T = unknown>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });

  if (res.status === 401) {
    onUnauthorized?.();
    throw new Error('Sitzung abgelaufen – bitte neu anmelden.');
  }

  if (!res.ok) {
    let message = `Fehler (${res.status})`;
    try {
      const data = await res.json();
      if (data?.error) message = data.error;
    } catch {
      // Antwort war kein JSON – Statustext reicht
    }
    throw new Error(message);
  }

  return res.json();
}
