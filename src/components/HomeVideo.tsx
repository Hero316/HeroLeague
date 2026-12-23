import { useEffect, useRef, useState } from 'react';
import { MessageCircle, RotateCcw, Ticket, Youtube } from 'lucide-react';
import type { HomeVideoConfig, SocialLinks } from '../types';
import { apiFetch } from '../lib/api';
import { toEmbed } from '../lib/videoEmbed';
import { loadYouTubeApi } from '../lib/youtubeApi';
import { Reveal } from './anim';

// ===========================================================================
// Startseite: großes YouTube-Video (Link kommt aus dem Backoffice).
//
// - Der ECHTE YouTube-Player mit seinem eigenen Play-Knopf: Nur so zählt
//   YouTube den Aufruf sicher mit. Darum kein eigenes Vorschaubild davor und
//   kein automatischer Start. Auch nichts über den Player legen (YouTube-Regeln).
// - Am Ende wird der Player durch unseren eigenen Abschluss ERSETZT, damit dort
//   keine Video-Vorschläge stehen.
// - YouTube wird erst geladen, wenn der Abschnitt in die Nähe kommt.
// ===========================================================================

const DEFAULT_CHANNEL = 'https://www.youtube.com/@heroleaguede';

interface Props {
  config: HomeVideoConfig;
  onTickets?: () => void; // Taste im Abschluss, solange eine Ticket-Anmeldung läuft
}

export default function HomeVideo({ config, onTickets }: Props) {
  const embed = toEmbed(config.url);
  const id = config.active && embed?.provider === 'youtube' ? embed.youtubeId : undefined;
  const portrait = embed?.aspect === 'portrait';

  const boxRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [near, setNear] = useState(false);
  const [ended, setEnded] = useState(false);
  const [channel, setChannel] = useState(DEFAULT_CHANNEL);

  useEffect(() => {
    const el = boxRef.current;
    if (!id || !el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        setNear(true);
        io.disconnect();
      },
      { rootMargin: '400px 0px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [id]);

  // Kanal-Link aus den Social-Media-Einstellungen
  useEffect(() => {
    if (!near) return;
    apiFetch<SocialLinks>('/api/twitch?resource=social')
      .then((s) => {
        if (/^https?:\/\/(www\.|m\.)?youtube\.com\//i.test(s.youtube || '')) setChannel(s.youtube.split(/[?#]/)[0].replace(/\/$/, ''));
      })
      .catch(() => { /* Standard-Kanal bleibt */ });
  }, [near]);

  // Nur mithören, wann das Video zu Ende ist. Klappt das nicht (z. B. Blocker),
  // läuft das Video trotzdem ganz normal.
  useEffect(() => {
    if (!near || ended || !id) return;
    let alive = true;
    loadYouTubeApi()
      .then((YT) => {
        if (!alive || !frameRef.current) return;
        new YT.Player(frameRef.current, {
          events: {
            onStateChange: (e: { data: number }) => {
              if (alive && e.data === YT.PlayerState.ENDED) setEnded(true);
            },
          },
        });
      })
      .catch(() => { /* egal */ });
    return () => {
      alive = false;
    };
  }, [near, ended, id]);

  if (!id) return null;

  const watchUrl = `https://www.youtube.com/watch?v=${id}`;
  const src = `https://www.youtube-nocookie.com/embed/${id}?rel=0&playsinline=1&enablejsapi=1&hl=de&origin=${encodeURIComponent(window.location.origin)}`;
  const words = (config.title || '').trim().split(/\s+/).filter(Boolean);
  const last = words.pop();
  const btn = 'inline-flex items-center justify-center gap-2 rounded-full font-sans font-extrabold transition-transform active:scale-[.97] hover:-translate-y-0.5 whitespace-nowrap';

  return (
    <section className="relative max-w-[1320px] mx-auto px-4 sm:px-10 pt-6 sm:pt-10 pb-12 sm:pb-20" aria-label={config.title || 'Video'}>
      <Reveal y={26}>
        {config.kicker && (
          <div className="font-sans font-bold text-[13px] sm:text-sm text-brand-accent-light mb-2">{config.kicker}</div>
        )}
        {last && (
          <h2 className="font-display font-black uppercase leading-[.92] tracking-[-.012em] text-white text-[clamp(42px,11.5vw,104px)] text-balance">
            {words.join(' ')} <span className="text-brand-accent-light">{last}</span>
          </h2>
        )}
        {config.text && (
          <p className="mt-3 sm:mt-4 max-w-[60ch] font-sans text-[15px] sm:text-lg leading-relaxed text-hl-soft">{config.text}</p>
        )}
      </Reveal>

      <div
        ref={boxRef}
        data-no-snow
        className={`relative mt-6 sm:mt-8 overflow-hidden rounded-[18px] sm:rounded-[26px] bg-black border border-white/10 shadow-[0_30px_90px_-30px_rgba(34,223,201,.45)] ${
          portrait ? 'aspect-[9/16] max-w-[420px] mx-auto' : 'aspect-video'
        }`}
      >
        {ended ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 sm:gap-6 px-2 text-center" style={{ background: 'radial-gradient(75% 95% at 50% 0%, rgba(34,223,201,.24), transparent 72%), #0A1415' }}>
            <div className="font-display font-black uppercase text-white leading-none text-[clamp(28px,6vw,72px)]">Und, wie war’s?</div>
            <div className="flex items-center justify-center gap-2 sm:gap-3">
              <a href={watchUrl} target="_blank" rel="noopener" className={`${btn} h-11 sm:h-13 px-3 sm:px-7 text-xs min-[375px]:text-[13px] sm:text-base bg-brand-accent-light text-[#08120a]`}>
                <MessageCircle className="w-4 h-4" /> Kommentieren
              </a>
              {onTickets && (
                <button type="button" onClick={onTickets} className={`${btn} h-11 sm:h-13 px-3 sm:px-7 text-xs min-[375px]:text-[13px] sm:text-base bg-[#E9C46A] text-[#1a1406] cursor-pointer`}>
                  <Ticket className="w-4 h-4" /> Tickets sichern
                </button>
              )}
            </div>
            <button type="button" onClick={() => setEnded(false)} className="inline-flex items-center gap-1.5 min-h-10 px-3 font-sans font-semibold text-[13px] text-hl-soft hover:text-white cursor-pointer">
              <RotateCcw className="w-3.5 h-3.5" /> Nochmal ansehen
            </button>
          </div>
        ) : (
          near && (
            <iframe
              ref={frameRef}
              src={src}
              title={config.title || 'Hero League Video'}
              className="absolute inset-0 w-full h-full"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
              referrerPolicy="strict-origin-when-cross-origin"
              allowFullScreen
            />
          )
        )}
      </div>

      <div className="mt-5 sm:mt-6 flex flex-col sm:flex-row sm:justify-center gap-3">
        <a href={`${channel}?sub_confirmation=1`} target="_blank" rel="noopener" className={`${btn} h-13 px-7 text-[15px] bg-[#E3002B] text-white`}>
          <Youtube className="w-5 h-5" /> Kanal abonnieren
        </a>
        <a href={watchUrl} target="_blank" rel="noopener" className={`${btn} h-13 px-7 text-[15px] bg-white/[.06] border border-white/15 text-white hover:bg-white/10`}>
          <MessageCircle className="w-5 h-5" /> Liken &amp; kommentieren
        </a>
      </div>
    </section>
  );
}
