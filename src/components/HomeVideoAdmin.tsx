import { useEffect, useState } from 'react';
import { Check, Youtube } from 'lucide-react';
import type { HomeVideoConfig } from '../types';
import { apiFetch } from '../lib/api';
import { toEmbed } from '../lib/videoEmbed';

// Backoffice: YouTube-Video auf der Startseite. Der normale YouTube-Link reicht,
// das Einbetten (ohne fremde Vorschläge) macht die Website selbst.
const EMPTY: HomeVideoConfig = { active: false, url: '', kicker: '', title: '', text: '' };

export default function HomeVideoAdmin({ inputClass }: { inputClass: string }) {
  const [cfg, setCfg] = useState<HomeVideoConfig>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    apiFetch<HomeVideoConfig>('/api/twitch?resource=home-video')
      .then((d) => {
        setCfg({ ...EMPTY, ...d });
        setLoaded(true);
      })
      .catch(() => { /* ohne geladenen Stand bleibt Speichern gesperrt */ });
  }, []);

  const embed = toEmbed(cfg.url);
  const valid = embed?.provider === 'youtube';

  const save = async (next: HomeVideoConfig) => {
    setSaving(true);
    try {
      const saved = await apiFetch<HomeVideoConfig>('/api/twitch?resource=home-video', { method: 'POST', body: JSON.stringify(next) });
      setCfg({ ...EMPTY, ...saved });
      setDone(true);
      setTimeout(() => setDone(false), 3000);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Fehler beim Speichern.');
    } finally {
      setSaving(false);
    }
  };

  const field = (key: 'url' | 'kicker' | 'title' | 'text', label: string, placeholder: string, wide = false) => (
    <div className={wide ? 'md:col-span-2' : ''}>
      <label htmlFor={`home-video-${key}`} className="block text-xs font-mono text-gray-400 mb-1.5 uppercase tracking-wider">{label}</label>
      <input
        id={`home-video-${key}`}
        type="text"
        value={cfg[key]}
        onChange={(e) => setCfg({ ...cfg, [key]: e.target.value })}
        placeholder={placeholder}
        className={inputClass}
      />
    </div>
  );

  return (
    <div className="mt-8 pt-6 border-t border-white/10">
      <div className="flex items-center gap-2 mb-1.5">
        <Youtube className="w-4 h-4 text-brand-accent-light" />
        <h4 className="text-sm font-bold text-white font-sans">YouTube-Video auf der Startseite</h4>
      </div>
      <p className="text-xs text-gray-400 font-sans mb-5">
        Einfach den normalen YouTube-Link einfügen, den Rest macht die Website. Das Video muss auf YouTube
        „Öffentlich“ oder „Nicht gelistet“ sein.
      </p>

      <div className="flex items-center justify-between gap-4 mb-5 p-4 rounded-xl bg-white/[.03] border border-white/10">
        <div className="min-w-0">
          <div className="text-sm font-bold text-white font-sans">Video anzeigen</div>
          <div className="text-xs text-gray-400 font-sans">{valid ? 'Unter den Zahlen auf der Startseite' : 'Erst einen YouTube-Link einfügen'}</div>
        </div>
        <button
          type="button"
          onClick={() => save({ ...cfg, active: !cfg.active })}
          disabled={!loaded || saving || (!valid && !cfg.active)}
          aria-pressed={cfg.active}
          aria-label="Video anzeigen"
          className={`relative w-12 h-[26px] rounded-full transition-colors shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-default ${cfg.active ? 'bg-brand-accent-light' : 'bg-white/15'}`}
        >
          <span className={`absolute top-[3px] w-5 h-5 rounded-full bg-white shadow transition-all ${cfg.active ? 'left-[25px]' : 'left-[3px]'}`} />
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {field('url', 'YouTube-Link', 'https://youtu.be/…', true)}
        {cfg.url.trim() && !valid && <p className="md:col-span-2 -mt-2 text-xs text-hl-red-soft">Das ist kein YouTube-Video-Link.</p>}
        {field('title', 'Überschrift', 'z.B. Unser Jahr 2026')}
        {field('kicker', 'Kleine Zeile darüber', 'z.B. Der Film zur Hero League')}
        {field('text', 'Kurzer Text darunter', 'Ein bis zwei Sätze (leer = kein Text)', true)}
      </div>

      <div className="flex items-center justify-end gap-3 mt-5">
        {done && <span className="text-xs text-emerald-400 uppercase tracking-wider font-mono mr-2">✓ Gespeichert!</span>}
        <button
          type="button"
          onClick={() => save(cfg)}
          disabled={!loaded || saving}
          className="px-6 py-3 bg-brand-accent hover:bg-brand-accent/80 border border-brand-accent-light/30 rounded-full text-xs font-bold uppercase tracking-wider transition-all text-white flex items-center gap-1.5 cursor-pointer shadow-lg shadow-brand-accent-light/10 disabled:opacity-40"
        >
          <Check className="w-4 h-4" />
          <span>Video speichern</span>
        </button>
      </div>
    </div>
  );
}
