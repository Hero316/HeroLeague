import React, { useEffect, useRef, useState } from 'react';
import { MessageCircle, RotateCcw, Ticket, Youtube } from 'lucide-react';
import type { HomeVideoConfig, SocialLinks } from '../types';
import { apiFetch } from '../lib/api';
import { toEmbed } from '../lib/videoEmbed';
import { loadYouTubeApi } from '../lib/youtubeApi';
import { LightString, SnowDrift } from './Winter';

// ===========================================================================
// Startbild mit großem YouTube-Video. Eingeschaltet (Backoffice → Startseite)
// ersetzt es „DEINE KLEINFELD-LIGA" ganz oben; der Countdown (children) sitzt wie
// dort im Verlauf darunter. Ausgeschaltet ist die Startseite wie immer.
//
// - Der ECHTE YouTube-Player mit seinem eigenen Play-Knopf: Nur so zählt
//   YouTube den Aufruf sicher mit. Darum kein eigenes Vorschaubild davor und
//   kein automatischer Start. Auch nichts über den Player legen (YouTube-Regeln).
// - Am Ende wird der Player durch unseren eigenen Abschluss ERSETZT, damit dort
//   keine Video-Vorschläge stehen.
// ===========================================================================

// Eingeschaltet UND mit gültigem YouTube-Link?
export const showsHomeVideo = (c: HomeVideoConfig | null | undefined): c is HomeVideoConfig =>
  Boolean(c?.active && toEmbed(c.url)?.provider === 'youtube');

const DEFAULT_CHANNEL = 'https://www.youtube.com/@heroleaguede';

interface Props {
  config: HomeVideoConfig;
  onTickets?: () => void; // Taste im Abschluss, solange eine Ticket-Anmeldung läuft
  winter?: boolean; // Lichterkette und Schneewehe
  children?: React.ReactNode; // der Countdown
}

export default function HomeVideo({ config, onTickets, winter = false, children }: Props) {
  const embed = toEmbed(config.url);
  const id = config.active && embed?.provider === 'youtube' ? embed.youtubeId : undefined;
  const portrait = embed?.aspect === 'portrait';

  const frameRef = useRef<HTMLIFrameElement>(null);
  const [ended, setEnded] = useState(false);
  const [channel, setChannel] = useState(DEFAULT_CHANNEL);

  // Kanal-Link aus den Social-Media-Einstellungen
  useEffect(() => {
    apiFetch<SocialLinks>('/api/twitch?resource=social')
      .then((s) => {
        if (/^https?:\/\/(www\.|m\.)?youtube\.com\//i.test(s.youtube || '')) setChannel(s.youtube.split(/[?#]/)[0].replace(/\/$/, ''));
      })
      .catch(() => { /* Standard-Kanal bleibt */ });
  }, []);

  // Nur mithören, wann das Video zu Ende ist. Klappt das nicht (z. B. Blocker),
  // läuft das Video trotzdem ganz normal.
  useEffect(() => {
    if (ended || !id) return;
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
  }, [ended, id]);

  if (!id) return null;

  const watchUrl = `https://www.youtube.com/watch?v=${id}`;
  const src = `https://www.youtube-nocookie.com/embed/${id}?rel=0&playsinline=1&enablejsapi=1&hl=de&origin=${encodeURIComponent(window.location.origin)}`;
  const btn = 'inline-flex items-center justify-center gap-2 rounded-full font-sans font-extrabold transition-transform active:scale-[.97] hover:-translate-y-0.5 whitespace-nowrap';

  // Überschrift: möglichst über die ganze Breite, Buchstabe für Buchstabe
  // eingeblendet; das letzte Wort („2026") trägt den Farbverlauf.
  const title = (config.title || '').trim();
  const words = title.split(/\s+/).filter(Boolean);
  let n = 0;

  return (
    <header className="relative overflow-hidden">
      <div className="absolute inset-x-0 top-0 bottom-10 overflow-hidden hl-intro-imgfade" aria-hidden="true">
        <img src="/assets/home-hero.webp" alt="" className="w-full h-full object-cover object-[50%_20%] opacity-35" />
      </div>
      <div
        className="absolute inset-0 pointer-events-none hl-edge-fade hl-edge-notop"
        aria-hidden="true"
        style={{
          background:
            'radial-gradient(60% 38% at 50% 34%, rgba(34,223,201,.20), transparent 72%), linear-gradient(180deg, rgba(7,10,8,.6) 0%, rgba(10,20,21,.62) 40%, rgba(10,20,21,.94) 66%, #0A1415 80%, #0A1415 100%)',
        }}
      />

      <div className="relative z-[2] max-w-[1320px] mx-auto px-4 sm:px-10 pt-[clamp(58px,7vw,84px)] pb-6 sm:pb-8 text-center">
        {title && (
          <h1
            aria-label={title}
            className="font-display font-black uppercase leading-[.9] tracking-[-.012em] text-white text-balance"
            style={{ fontSize: `max(34px, min(${(90 / (Math.max(8, title.length) * 0.44)).toFixed(1)}vw, 132px, 17svh))` }}
          >
            {words.map((word, wi) => (
              <React.Fragment key={wi}>
                {wi > 0 && ' '}
                <span aria-hidden="true" className="inline-block whitespace-nowrap">
                  {[...word].map((ch, ci, all) => (
                    <span
                      key={ci}
                      className={`hl-video-letter ${wi === words.length - 1 ? 'bg-clip-text text-transparent' : ''}`}
                      style={{
                        animationDelay: `${0.1 + n++ * 0.045}s`,
                        ...(wi === words.length - 1
                          ? {
                              backgroundImage: 'linear-gradient(100deg, #22DFC9 0%, #8FFFF0 60%, #E9C46A 115%)',
                              backgroundSize: `${all.length * 100}% 100%`,
                              backgroundPosition: `${all.length > 1 ? (ci / (all.length - 1)) * 100 : 0}% 0`,
                            }
                          : {}),
                      }}
                    >
                      {ch}
                    </span>
                  ))}
                </span>
              </React.Fragment>
            ))}
          </h1>
        )}

      <div className="hl-video-stage">
      <div
        data-no-snow
        className="relative mx-auto mt-5 sm:mt-7 overflow-hidden rounded-[16px] sm:rounded-[24px] bg-black border border-white/12 shadow-[0_30px_110px_-20px_rgba(34,223,201,.5)]"
        style={
          portrait
            ? { aspectRatio: '9 / 16', width: 'min(100%, 420px)' }
            : { aspectRatio: '16 / 9', width: 'min(100%, max(560px, calc((100svh - 370px) * 1.778)))' }
        }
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
          <iframe
              ref={frameRef}
              src={src}
              title={config.title || 'Hero League Video'}
              className="absolute inset-0 w-full h-full"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
              referrerPolicy="strict-origin-when-cross-origin"
              allowFullScreen
            />
        )}
      </div>

      <div className="mt-4 sm:mt-5 flex flex-wrap justify-center gap-2 sm:gap-3">
        <a href={`${channel}?sub_confirmation=1`} target="_blank" rel="noopener" className={`${btn} h-11 sm:h-12 px-3 min-[375px]:px-4 sm:px-6 text-xs min-[375px]:text-[13px] sm:text-[15px] bg-[#E3002B] text-white`}>
          <Youtube className="w-[18px] h-[18px]" /> Abonnieren
        </a>
        <a href={watchUrl} target="_blank" rel="noopener" className={`${btn} h-11 sm:h-12 px-3 min-[375px]:px-4 sm:px-6 text-xs min-[375px]:text-[13px] sm:text-[15px] bg-white/[.08] border border-white/15 text-white hover:bg-white/12`}>
          <MessageCircle className="w-[18px] h-[18px]" /> Liken &amp; kommentieren
        </a>
      </div>
      </div>
      </div>

      {children && <div className="relative z-[2]">{children}</div>}
      {winter && <LightString />}
      {winter && <SnowDrift />}
    </header>
  );
}
