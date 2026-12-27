import { useEffect, useState } from 'react';
import { Check, ExternalLink } from 'lucide-react';
import type { HomeMemorialConfig } from '../types';
import { apiFetch } from '../lib/api';

// Backoffice: Umschalter zwischen der normalen Startseite und der Gedenkseite.
// Die normale Startseite wird dabei nicht verändert, nur ausgeblendet.
const EMPTY: HomeMemorialConfig = { active: false, name: '', place: '', text: '', url: '', note: '' };

export default function HomeMemorialAdmin({ inputClass }: { inputClass: string }) {
  const [cfg, setCfg] = useState<HomeMemorialConfig>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    apiFetch<HomeMemorialConfig>('/api/twitch?resource=home-memorial')
      .then((d) => {
        setCfg({ ...EMPTY, ...d });
        setLoaded(true);
      })
      .catch(() => { /* ohne geladenen Stand bleibt Speichern gesperrt */ });
  }, []);

  const save = async (next: HomeMemorialConfig) => {
    setSaving(true);
    try {
      const saved = await apiFetch<HomeMemorialConfig>('/api/twitch?resource=home-memorial', { method: 'POST', body: JSON.stringify(next) });
      setCfg({ ...EMPTY, ...saved });
      window.dispatchEvent(new CustomEvent('hl-home-memorial', { detail: saved })); // Startseite sofort umschalten
      setDone(true);
      setTimeout(() => setDone(false), 3000);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Fehler beim Speichern.');
    } finally {
      setSaving(false);
    }
  };

  const label = 'block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider';
  const field = (key: 'name' | 'place' | 'url' | 'note', title: string) => (
    <div>
      <label htmlFor={`home-memorial-${key}`} className={label}>{title}</label>
      <input id={`home-memorial-${key}`} type="text" value={cfg[key]} onChange={(e) => setCfg({ ...cfg, [key]: e.target.value })} className={inputClass} />
    </div>
  );

  return (
    <div className="mb-8 pb-6 border-b border-white/10">
      <h4 className="text-sm font-bold text-white font-sans mb-1.5">Welche Startseite ist zu sehen?</h4>
      <p className="text-xs text-gray-400 font-sans mb-5">
        Die normale Startseite bleibt gespeichert, wie sie ist. „Normale Startseite“ anklicken, und alles ist wieder da.
      </p>

      <div role="radiogroup" aria-label="Welche Startseite ist zu sehen?" className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-5">
        {([
          [false, 'Normale Startseite', 'Video, Countdown, Spiele, Partner'],
          [true, 'Gedenkseite', 'Nur Kopfzeile, Spendenaufruf und Fußzeile'],
        ] as const).map(([value, title, sub]) => {
          const on = loaded && cfg.active === value;
          return (
            <button
              key={title}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={!loaded || saving}
              onClick={() => { if (!on) void save({ ...cfg, active: value }); }}
              className={`min-w-0 text-left p-4 rounded-xl border transition-[transform,border-color,background-color] duration-150 ease-out active:scale-[.98] cursor-pointer disabled:opacity-50 disabled:cursor-default ${
                on ? 'border-brand-accent-light bg-brand-accent-light/10' : 'border-white/10 bg-white/[.03] hover:border-white/30'
              }`}
            >
              <span className="flex items-center justify-between gap-3">
                <span className="text-sm font-bold text-white font-sans">{title}</span>
                {on && <span className="shrink-0 inline-flex items-center gap-1 text-xs font-bold text-brand-accent-light font-sans"><Check className="w-3.5 h-3.5" /> aktiv</span>}
              </span>
              <span className="block mt-0.5 text-xs text-gray-400 font-sans">{sub}</span>
            </button>
          );
        })}
      </div>

      <details>
        <summary className="text-xs font-bold text-gray-300 font-sans cursor-pointer">Texte der Gedenkseite ändern</summary>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
          {field('name', 'Name')}
          {field('place', 'Zeile unter dem Namen')}
          <div className="md:col-span-2">
            <label htmlFor="home-memorial-text" className={label}>Text</label>
            <textarea id="home-memorial-text" rows={3} value={cfg.text} onChange={(e) => setCfg({ ...cfg, text: e.target.value })} className={inputClass} />
          </div>
          {field('url', 'Link zum Spendenaufruf')}
          {field('note', 'Hinweis unter den Tasten')}
        </div>
        <div className="flex items-center justify-end gap-3 mt-5">
          <button
            type="button"
            onClick={() => save(cfg)}
            disabled={!loaded || saving}
            className="px-6 py-3 bg-brand-accent hover:bg-brand-accent/80 border border-brand-accent-light/30 rounded-full text-xs font-bold uppercase tracking-wider transition-all text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <Check className="w-4 h-4" />
            <span>Texte speichern</span>
          </button>
        </div>
      </details>

      <div className="flex items-center gap-4 flex-wrap mt-4 min-h-5">
        <a href="/?vorschau=gedenkseite" target="_blank" rel="noopener" className="inline-flex items-center gap-1.5 text-xs font-bold text-brand-accent-light font-sans hover:text-white">
          Gedenkseite ansehen <ExternalLink className="w-3.5 h-3.5" />
        </a>
        {done && <span className="text-xs text-emerald-400 uppercase tracking-wider font-mono">✓ Gespeichert!</span>}
      </div>
    </div>
  );
}
