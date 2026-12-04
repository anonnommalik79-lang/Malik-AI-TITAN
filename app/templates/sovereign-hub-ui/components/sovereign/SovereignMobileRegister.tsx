"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Mail, Play } from "lucide-react";

/**
 * Phone sign-in: the Malik AI mark rises from dark water behind the screen;
 * the greeting and the sign-in buttons sit on the black below it. Every
 * button opens the existing WorkOS AuthKit flow. Classes are mmr-* so the
 * older sma-* sheets (pure-black, zero-blue, mobile-polish) cannot reach it.
 */

const WATER_STILL = "/images/malik-auth-water-mobile-still.jpg";
const VIDEO_REVEAL_TIME = 2; // The original clip fades in from black over its first two seconds.

function AppleIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="currentColor"
        d="M16.7 12.7c0-2.1 1.7-3.1 1.8-3.2-1-1.4-2.5-1.6-3-1.7-1.3-.1-2.5.8-3.1.8-.7 0-1.7-.8-2.7-.7-1.4 0-2.7.8-3.4 2.1-1.5 2.5-.4 6.3 1.1 8.4.7 1 1.6 2.2 2.7 2.1 1.1 0 1.5-.7 2.8-.7s1.7.7 2.8.7c1.2 0 1.9-1 2.6-2.1.8-1.2 1.2-2.4 1.2-2.4s-2.8-1.1-2.8-4.3ZM14.6 6.4c.6-.7 1-1.7.9-2.7-.9 0-1.9.6-2.5 1.3-.6.6-1 1.6-.9 2.6 1 .1 1.9-.5 2.5-1.2Z"
      />
    </svg>
  );
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M21.6 12.2c0-.8-.1-1.5-.2-2.2H12v4.2h5.4c-.2 1.2-.9 2.3-2 3v2.8h3.2c1.9-1.8 3-4.3 3-7.8Z" />
      <path fill="#34A853" d="M12 22c2.7 0 5-.9 6.6-2.5l-3.2-2.8c-.9.6-2 .9-3.4.9-2.6 0-4.8-1.8-5.6-4.1H3.1v2.9C4.7 19.7 8.1 22 12 22Z" />
      <path fill="#FBBC05" d="M6.4 13.5c-.2-.6-.3-1.2-.3-1.9s.1-1.3.3-1.9V6.9H3.1C2.4 8.3 2 9.9 2 11.6s.4 3.3 1.1 4.7l3.3-2.8Z" />
      <path fill="#EA4335" d="M12 5.6c1.5 0 2.8.5 3.8 1.5l2.9-2.9C17 2.6 14.7 1.6 12 1.6 8.1 1.6 4.7 3.9 3.1 6.9l3.3 2.8c.8-2.3 3-4.1 5.6-4.1Z" />
    </svg>
  );
}

function MalikMark() {
  return (
    <svg viewBox="8.5 14.5 30 15" aria-hidden="true">
      <path d="M9 29 L22 15 L22 29 Z" fill="currentColor" />
      <path d="M24 15 H38 L24 29 Z" fill="currentColor" />
    </svg>
  );
}

export function SovereignMobileRegister() {
  const [navigating, setNavigating] = useState(false);
  const [showVideo, setShowVideo] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  const playVideo = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    setAutoplayBlocked(false);
    video.muted = true;
    void video.play().catch((error: DOMException) => {
      if (error.name === "NotAllowedError") setAutoplayBlocked(true);
    });
  }, []);

  useEffect(() => {
    // Safari can restore this exact page from its back/forward cache.
    const restore = () => setNavigating(false);
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || typeof window.matchMedia !== "function") return;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const desktop = window.matchMedia("(min-width: 981px)");
    const apply = () => {
      if (reduceMotion.matches || desktop.matches) {
        video.pause();
        setShowVideo(false);
        setAutoplayBlocked(false);
      } else {
        playVideo();
      }
    };
    apply();
    reduceMotion.addEventListener("change", apply);
    desktop.addEventListener("change", apply);
    window.addEventListener("pageshow", apply);
    return () => {
      reduceMotion.removeEventListener("change", apply);
      desktop.removeEventListener("change", apply);
      window.removeEventListener("pageshow", apply);
    };
  }, [playVideo]);

  const go = useCallback((path: string) => {
    if (navigating) return;
    setNavigating(true);
    window.location.assign(path);
  }, [navigating]);

  return (
    <main className="mmr-root" data-preserve-brand-color="true" data-video-visible={showVideo} aria-label="Вход в Malik AI">
      <video
        ref={videoRef}
        className="mmr-video"
        muted
        loop
        playsInline
        preload="metadata"
        poster={WATER_STILL}
        aria-hidden="true"
        tabIndex={-1}
        disablePictureInPicture
        onTimeUpdate={({ currentTarget: video }) => setShowVideo(!video.paused && video.currentTime >= VIDEO_REVEAL_TIME)}
        onPause={() => setShowVideo(false)}
        onError={() => setShowVideo(false)}
      >
        <source src="/videos/malik-auth-water-mobile.mp4" type="video/mp4" />
      </video>
      <img className="mmr-still" src={WATER_STILL} fetchPriority="high" alt="" />
      <div className="mmr-shade" aria-hidden="true" />

      {/* A div, not <header>: the global phone sheets paint every header as a 54px top bar. */}
      <div className="mmr-brand" aria-label="Malik AI">
        <MalikMark />
        <span>MALIK AI</span>
      </div>

      {autoplayBlocked && (
        <div className="mmr-play-slot">
          <button className="mmr-play" type="button" onClick={playVideo} aria-label="Воспроизвести видео">
            <Play aria-hidden="true" />
          </button>
        </div>
      )}

      <section className="mmr-panel" aria-labelledby="mmr-title" aria-busy={navigating}>
        <h1 id="mmr-title">Добро пожаловать</h1>
        <p className="mmr-subtitle">Войдите, чтобы продолжить</p>

        <div className="mmr-actions">
          <button className="mmr-button is-primary" type="button" disabled={navigating} onClick={() => go("/sign-in?provider=google")}>
            <span className="mmr-icon"><GoogleIcon /></span>
            <span>Продолжить с Google</span>
          </button>
          <button className="mmr-button" type="button" disabled={navigating} onClick={() => go("/sign-in?provider=apple")}>
            <span className="mmr-icon"><AppleIcon /></span>
            <span>Продолжить с Apple</span>
          </button>
          <button className="mmr-button" type="button" disabled={navigating} onClick={() => go("/sign-in?provider=email")}>
            <span className="mmr-icon"><Mail aria-hidden="true" /></span>
            <span>Продолжить с email</span>
          </button>
        </div>

        <button className="mmr-guest" type="button" disabled={navigating} onClick={() => go("/guest")}>
          Войти как гость
        </button>
        <p className="mmr-status" role="status">{navigating ? "Открываю…" : ""}</p>
      </section>

      <style>{styles}</style>
    </main>
  );
}

export default SovereignMobileRegister;

const styles = `
#malik-root .mmr-root, .mmr-root {
  position: fixed;
  inset: 0;
  z-index: 40;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: #000;
  color: #fff;
  font-family: inherit;
  -webkit-font-smoothing: antialiased;
}
.mmr-root *, .mmr-root *::before, .mmr-root *::after { box-sizing: border-box; }
.mmr-root :is(.mmr-video, .mmr-still) {
  position: absolute;
  /* Lifted a little: the water meets black above the greeting, as on the design. */
  top: -7%;
  left: 0;
  width: 100%;
  height: 107%;
  object-fit: cover;
  object-position: 50% 42%;
  pointer-events: none;
}
.mmr-root .mmr-still { opacity: 1; }
.mmr-root[data-video-visible="true"] .mmr-still { opacity: 0; transition: opacity .24s ease; }
.mmr-root .mmr-shade {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: linear-gradient(180deg, rgba(0,0,0,.35) 0%, rgba(0,0,0,0) 16%, rgba(0,0,0,0) 46%, rgba(0,0,0,.86) 56%, #000 62%);
}
.mmr-root .mmr-brand {
  position: relative;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 14px;
  padding-top: max(46px, calc(env(safe-area-inset-top, 0px) + 30px));
  color: #fff;
}
.mmr-root .mmr-brand svg { width: 28px; height: auto; }
.mmr-root .mmr-brand span { font-size: 15px; font-weight: 600; letter-spacing: .24em; }

.mmr-root .mmr-play-slot {
  position: relative;
  z-index: 2;
  flex: 1 1 0;
  min-height: 0;
  display: grid;
  place-items: end center;
  padding-bottom: 12px;
}
.mmr-root .mmr-play {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border: 1px solid #575757;
  border-radius: 50%;
  background: #111;
  color: #fff;
  cursor: pointer;
}
.mmr-root .mmr-play svg { width: 18px; height: 18px; }

.mmr-root .mmr-panel {
  position: relative;
  z-index: 2;
  margin-top: auto;
  padding: 0 20px max(26px, calc(env(safe-area-inset-bottom, 0px) + 14px));
  text-align: center;
}
.mmr-root .mmr-panel h1 {
  margin: 0;
  font-size: clamp(28px, 8.4vw, 34px);
  font-weight: 700;
  line-height: 1.1;
  letter-spacing: -.03em;
  color: #fff;
}
.mmr-root .mmr-subtitle { margin: 8px 0 0; font-size: 15px; line-height: 1.4; color: #9a9aa0; }
.mmr-root .mmr-actions { display: grid; gap: 11px; margin-top: 22px; }
.mmr-root .mmr-button {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 52px;
  padding: 0 54px;
  border: 1px solid #2e2e31;
  border-radius: 17px;
  background: #0d0d0e;
  color: #fff;
  font-size: 17px;
  font-weight: 500;
  letter-spacing: -.01em;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  transition: transform .12s ease, background-color .15s ease, border-color .15s ease;
}
.mmr-root .mmr-button.is-primary { border-color: #fff; background: #fff; color: #0a0a0a; }
.mmr-root .mmr-button:active:not(:disabled) { transform: scale(.985); }
.mmr-root .mmr-button:not(.is-primary):active:not(:disabled) { background: #161618; border-color: #48484c; }
.mmr-root .mmr-button:disabled { opacity: .7; }
.mmr-root :is(.mmr-button, .mmr-guest, .mmr-play):focus-visible { outline: 2px solid #fff; outline-offset: 3px; }
.mmr-root .mmr-icon {
  position: absolute;
  left: 20px;
  top: 50%;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  transform: translateY(-50%);
}
.mmr-root .mmr-icon svg { width: 22px; height: 22px; }
.mmr-root .mmr-button:not(.is-primary) .mmr-icon svg { color: #fff; }
.mmr-root .mmr-guest {
  display: inline-block;
  margin-top: 16px;
  padding: 6px 10px;
  border: 0;
  background: none;
  color: #8e8e93;
  font-size: 15px;
  cursor: pointer;
}
.mmr-root .mmr-status { min-height: 0; margin: 0; font-size: 12px; color: #8e8e93; }
.mmr-root .mmr-status:empty { display: none; }

@media (min-width: 981px) {
  #malik-root .mmr-root, .mmr-root { display: none !important; }
}
@media (max-height: 640px) {
  .mmr-root .mmr-brand { padding-top: 22px; }
  .mmr-root .mmr-actions { gap: 8px; margin-top: 16px; }
  .mmr-root .mmr-button { height: 46px; }
}
@media (prefers-reduced-motion: reduce) {
  .mmr-root :is(.mmr-video, .mmr-play-slot) { display: none; }
  .mmr-root[data-video-visible="true"] .mmr-still { opacity: 1; transition: none; }
  .mmr-root .mmr-button { transition: none; }
}
`;
