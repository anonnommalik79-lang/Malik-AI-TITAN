"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, ChevronDown, Globe, ShieldCheck } from "lucide-react";

/**
 * Desktop sign-up: the Malik AI mark rising from dark water fills the screen,
 * the words and the two sign-in buttons sit on its dark left side. Every
 * button opens the same WorkOS AuthKit flow the mobile screen uses.
 */

type Lang = "ru" | "en";

const COPY: Record<Lang, {
  title: string; subtitle: string; google: string; apple: string; or: string;
  haveAccount: string; logIn: string; guest: string; privacy: string; security: string;
  opening: string; language: string;
}> = {
  ru: {
    title: "Создайте аккаунт",
    subtitle: "Присоединяйтесь к Malik AI и откройте интеллект нового поколения.",
    google: "Продолжить с Google",
    apple: "Продолжить с Apple",
    or: "или",
    haveAccount: "Уже есть аккаунт?",
    logIn: "Войти",
    guest: "Попробовать без регистрации",
    privacy: "Конфиденциальность",
    security: "Безопасность",
    opening: "Открываю…",
    language: "Язык",
  },
  en: {
    title: "Create your account",
    subtitle: "Join Malik AI and unlock the next generation of intelligence.",
    google: "Continue with Google",
    apple: "Continue with Apple",
    or: "or",
    haveAccount: "Already have an account?",
    logIn: "Log in",
    guest: "Try without an account",
    privacy: "Privacy Policy",
    security: "Security",
    opening: "Opening…",
    language: "Language",
  },
};

const LANG_KEY = "malik-auth-lang";
const SEGMENTS = 3;

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="mda-provider-icon" aria-hidden="true">
      <path fill="#4285F4" d="M21.6 12.2c0-.8-.1-1.5-.2-2.2H12v4.2h5.4c-.2 1.2-.9 2.3-2 3v2.8h3.2c1.9-1.8 3-4.3 3-7.8Z" />
      <path fill="#34A853" d="M12 22c2.7 0 5-.9 6.6-2.5l-3.2-2.8c-.9.6-2 .9-3.4.9-2.6 0-4.8-1.8-5.6-4.1H3.1v2.9C4.7 19.7 8.1 22 12 22Z" />
      <path fill="#FBBC05" d="M6.4 13.5c-.2-.6-.3-1.2-.3-1.9s.1-1.3.3-1.9V6.9H3.1C2.4 8.3 2 9.9 2 11.6s.4 3.3 1.1 4.7l3.3-2.8Z" />
      <path fill="#EA4335" d="M12 5.6c1.5 0 2.8.5 3.8 1.5l2.9-2.9C17 2.6 14.7 1.6 12 1.6 8.1 1.6 4.7 3.9 3.1 6.9l3.3 2.8c.8-2.3 3-4.1 5.6-4.1Z" />
    </svg>
  );
}

function AppleMark() {
  return (
    <svg viewBox="0 0 24 24" className="mda-provider-icon" aria-hidden="true">
      <path fill="currentColor" d="M16.7 12.7c0-2.1 1.7-3.1 1.8-3.2-1-1.4-2.5-1.6-3-1.7-1.3-.1-2.5.8-3.1.8-.7 0-1.7-.8-2.7-.7-1.4 0-2.7.8-3.4 2.1-1.5 2.5-.4 6.3 1.1 8.4.7 1 1.6 2.2 2.7 2.1 1.1 0 1.5-.7 2.8-.7s1.7.7 2.8.7c1.2 0 1.9-1 2.6-2.1.8-1.2 1.2-2.4 1.2-2.4s-2.8-1.1-2.8-4.3ZM14.6 6.4c.6-.7 1-1.7.9-2.7-.9 0-1.9.6-2.5 1.3-.6.6-1 1.6-.9 2.6 1 .1 1.9-.5 2.5-1.2Z" />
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

export function SovereignDesktopAuth() {
  const [lang, setLang] = useState<Lang>("ru");
  const [langOpen, setLangOpen] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);
  const [segment, setSegment] = useState(0);
  const videoRef = useRef<HTMLVideoElement>(null);
  const langRef = useRef<HTMLDivElement>(null);
  const t = COPY[lang];

  // The language the browser asks for, unless the visitor picked one here before.
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(LANG_KEY);
      if (saved === "ru" || saved === "en") { setLang(saved); return; }
    } catch { /* storage unavailable */ }
    const browser = (navigator.language || "ru").toLowerCase();
    setLang(/^(?:ru|kk|uk|be|uz|ky|tg)/u.test(browser) ? "ru" : "en");
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    if (!langOpen) return;
    const close = (event: MouseEvent) => {
      if (!langRef.current?.contains(event.target as Node)) setLangOpen(false);
    };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setLangOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", escape); };
  }, [langOpen]);

  // CSS hides the desktop screen on phones, but display:none does not stop
  // a video from fetching or playing. Only the active screen may start it.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const desktop = window.matchMedia("(min-width: 981px)");
    const apply = () => {
      if (query.matches || !desktop.matches) video.pause();
      else void video.play().catch(() => { /* autoplay refused: the poster stays */ });
    };
    apply();
    query.addEventListener("change", apply);
    desktop.addEventListener("change", apply);
    const restore = (event: PageTransitionEvent) => { if (event.persisted) { setOpening(null); apply(); } };
    window.addEventListener("pageshow", restore);
    return () => {
      query.removeEventListener("change", apply);
      desktop.removeEventListener("change", apply);
      window.removeEventListener("pageshow", restore);
    };
  }, []);

  const pickLang = useCallback((next: Lang) => {
    setLang(next);
    setLangOpen(false);
    try { window.localStorage.setItem(LANG_KEY, next); } catch { /* storage unavailable */ }
  }, []);

  const go = useCallback((key: string, path: string) => {
    if (opening) return;
    setOpening(key);
    window.location.assign(path);
  }, [opening]);

  const onTime = useCallback(() => {
    const video = videoRef.current;
    if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return;
    setSegment(Math.min(SEGMENTS - 1, Math.floor((video.currentTime / video.duration) * SEGMENTS)));
  }, []);

  return (
    <main className="mda-root" data-preserve-brand-color="true" lang={lang}>
      <video
        ref={videoRef}
        className="mda-video"
        muted
        loop
        playsInline
        preload="none"
        poster="/images/malik-auth-water-poster.jpg"
        aria-hidden="true"
        tabIndex={-1}
        onTimeUpdate={onTime}
        disablePictureInPicture
      >
        <source src="/videos/malik-auth-water.webm" type="video/webm" />
        <source src="/videos/malik-auth-water.mp4" type="video/mp4" />
      </video>
      <div className="mda-shade" aria-hidden="true" />

      <header className="mda-header">
        <div className="mda-brand">
          <span className="mda-brand-tile"><MalikMark /></span>
          <span className="mda-brand-name">Malik AI</span>
          <span className="mda-brand-rule" aria-hidden="true" />
          <span className="mda-brand-tag">AI SUPERSYSTEM</span>
        </div>

        <div className="mda-lang" ref={langRef}>
          <button
            type="button"
            className="mda-lang-button"
            aria-haspopup="listbox"
            aria-expanded={langOpen}
            aria-label={`${t.language}: ${lang.toUpperCase()}`}
            onClick={() => setLangOpen((value) => !value)}
          >
            <Globe aria-hidden="true" />
            <span>{lang.toUpperCase()}</span>
            <ChevronDown aria-hidden="true" className={langOpen ? "is-open" : undefined} />
          </button>
          {langOpen ? (
            <ul className="mda-lang-menu" role="listbox" aria-label={t.language}>
              {(["ru", "en"] as const).map((code) => (
                <li key={code}>
                  <button type="button" role="option" aria-selected={lang === code} onClick={() => pickLang(code)}>
                    <span>{code === "ru" ? "Русский" : "English"}</span>
                    <small>{code.toUpperCase()}</small>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </header>

      <section className="mda-panel" aria-labelledby="mda-title">
        <h1 id="mda-title">{t.title}</h1>
        <p className="mda-subtitle">{t.subtitle}</p>

        <div className="mda-actions">
          <button type="button" className="mda-provider" disabled={Boolean(opening)} onClick={() => go("google", "/sign-in?provider=google")}>
            <GoogleMark />
            <span>{opening === "google" ? t.opening : t.google}</span>
            <ArrowRight className="mda-provider-arrow" aria-hidden="true" />
          </button>
          <button type="button" className="mda-provider" disabled={Boolean(opening)} onClick={() => go("apple", "/sign-in?provider=apple")}>
            <AppleMark />
            <span>{opening === "apple" ? t.opening : t.apple}</span>
            <ArrowRight className="mda-provider-arrow" aria-hidden="true" />
          </button>
        </div>

        <div className="mda-divider" aria-hidden="true"><i /><span>{t.or}</span><i /></div>

        <p className="mda-login">
          <span>{t.haveAccount}</span>
          <button type="button" disabled={Boolean(opening)} onClick={() => go("login", "/sign-in")}>
            {opening === "login" ? t.opening : t.logIn}
            <ArrowRight aria-hidden="true" />
          </button>
        </p>
        <button type="button" className="mda-guest" disabled={Boolean(opening)} onClick={() => go("guest", "/guest")}>
          {opening === "guest" ? t.opening : t.guest}
        </button>
      </section>

      <footer className="mda-footer">
        <ShieldCheck aria-hidden="true" />
        <a href="/security">{t.privacy}</a>
        <span aria-hidden="true">•</span>
        <a href="/security">{t.security}</a>
      </footer>

      <div className="mda-progress" aria-hidden="true">
        {Array.from({ length: SEGMENTS }, (_, index) => <i key={index} className={index === segment ? "is-active" : undefined} />)}
      </div>

      <style>{styles}</style>
    </main>
  );
}

export default SovereignDesktopAuth;

const styles = `
#malik-root .mda-root, .mda-root {
  position: fixed;
  inset: 0;
  z-index: 40;
  overflow: hidden;
  background: #000;
  color: #fff;
  font-family: inherit;
  -webkit-font-smoothing: antialiased;
}
.mda-root *, .mda-root *::before, .mda-root *::after { box-sizing: border-box; }
.mda-root .mda-video {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: 62% 50%;
  /* The mark sits further right and a little larger, as on the design. */
  transform: scale(1.08);
  transform-origin: 0% 58%;
  pointer-events: none;
}
.mda-root .mda-shade {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background:
    linear-gradient(90deg, rgba(0,0,0,.9) 0%, rgba(0,0,0,.74) 26%, rgba(0,0,0,.32) 46%, rgba(0,0,0,0) 62%),
    linear-gradient(180deg, rgba(0,0,0,.55) 0%, rgba(0,0,0,0) 22%, rgba(0,0,0,0) 74%, rgba(0,0,0,.6) 100%);
}

.mda-root .mda-header {
  position: absolute;
  z-index: 3;
  top: clamp(28px, 5.2vh, 50px);
  left: clamp(40px, 5.1vw, 86px);
  right: clamp(40px, 3.5vw, 60px);
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.mda-root .mda-brand { display: flex; align-items: center; gap: clamp(12px, 1vw, 16px); }
.mda-root .mda-brand-tile {
  display: grid;
  place-items: center;
  width: clamp(48px, 3.6vw, 60px);
  height: clamp(48px, 3.6vw, 60px);
  border-radius: 14px;
  background: #fff;
  color: #000;
  box-shadow: 0 0 22px rgba(255,255,255,.18);
}
.mda-root .mda-brand-tile svg { width: 56%; height: auto; }
.mda-root .mda-brand-name { font-size: clamp(26px, 2vw, 34px); font-weight: 650; letter-spacing: -.02em; }
.mda-root .mda-brand-rule { width: 1px; height: clamp(26px, 2.2vw, 34px); margin: 0 clamp(6px, .9vw, 14px); background: rgba(255,255,255,.4); }
.mda-root .mda-brand-tag { font-size: clamp(12px, .95vw, 16px); font-weight: 500; letter-spacing: .32em; color: #e4e4e7; }

.mda-root .mda-lang { position: relative; }
.mda-root .mda-lang-button {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 46px;
  padding: 0 16px 0 14px;
  border: 1.5px solid rgba(255,255,255,.88);
  border-radius: 999px;
  background: rgba(0,0,0,.45);
  color: #fff;
  font-size: 16px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: 0 0 14px rgba(255,255,255,.12);
  transition: background-color .18s ease, box-shadow .18s ease;
}
.mda-root .mda-lang-button:hover { background: rgba(255,255,255,.1); box-shadow: 0 0 18px rgba(255,255,255,.22); }
.mda-root .mda-lang-button svg { width: 18px; height: 18px; }
.mda-root .mda-lang-button svg.is-open { transform: rotate(180deg); }
.mda-root .mda-lang-menu {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  min-width: 180px;
  margin: 0;
  padding: 6px;
  list-style: none;
  border: 1px solid rgba(255,255,255,.22);
  border-radius: 14px;
  background: #111113;
  box-shadow: 0 16px 40px rgba(0,0,0,.6);
}
.mda-root .mda-lang-menu button {
  display: flex;
  width: 100%;
  align-items: center;
  justify-content: space-between;
  min-height: 40px;
  padding: 0 12px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: #f4f4f5;
  font-size: 14px;
  cursor: pointer;
}
.mda-root .mda-lang-menu button:hover, .mda-root .mda-lang-menu button[aria-selected="true"] { background: #232326; }
.mda-root .mda-lang-menu small { color: #a1a1aa; font-size: 12px; }

.mda-root .mda-panel {
  position: absolute;
  z-index: 3;
  left: clamp(40px, 5.1vw, 86px);
  top: 50%;
  width: min(660px, 46vw);
  transform: translateY(-44%);
}
.mda-root .mda-panel h1 {
  margin: 0;
  font-size: clamp(40px, 3.7vw, 62px);
  font-weight: 600;
  line-height: 1.06;
  letter-spacing: -.035em;
  color: #fff;
  text-shadow: 0 4px 30px rgba(0,0,0,.6);
}
.mda-root .mda-subtitle {
  margin: clamp(10px, 1.4vh, 16px) 0 0;
  font-size: clamp(15px, 1.12vw, 19px);
  line-height: 1.45;
  color: #d4d4d8;
}
.mda-root .mda-actions, .mda-root .mda-divider, .mda-root .mda-login { width: min(560px, 100%); }
.mda-root .mda-guest { width: min(560px, 100%); margin-left: 0 !important; text-align: center; }
.mda-root .mda-actions { display: grid; gap: clamp(14px, 2.2vh, 22px); margin-top: clamp(36px, 6.4vh, 76px); }
.mda-root .mda-provider {
  position: relative;
  display: flex;
  align-items: center;
  gap: clamp(16px, 1.5vw, 26px);
  width: 100%;
  height: clamp(64px, 8.6vh, 88px);
  padding: 0 clamp(26px, 2.6vw, 44px);
  border: 1.5px solid rgba(255,255,255,.88);
  border-radius: clamp(18px, 1.6vw, 26px);
  background: linear-gradient(180deg, rgba(30,30,33,.88), rgba(8,8,10,.92));
  color: #fff;
  font-size: clamp(18px, 1.45vw, 24px);
  font-weight: 500;
  letter-spacing: -.01em;
  text-align: left;
  cursor: pointer;
  box-shadow: 0 0 0 1px rgba(255,255,255,.05), 0 0 22px rgba(255,255,255,.12), inset 0 1px 0 rgba(255,255,255,.14);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  transition: transform .18s ease, box-shadow .18s ease, background-color .18s ease, border-color .18s ease;
}
.mda-root .mda-provider:hover:not(:disabled) {
  transform: translateY(-2px);
  border-color: #fff;
  box-shadow: 0 0 0 1px rgba(255,255,255,.1), 0 0 30px rgba(255,255,255,.24), inset 0 1px 0 rgba(255,255,255,.2);
}
.mda-root .mda-provider:focus-visible, .mda-root .mda-lang-button:focus-visible, .mda-root .mda-login button:focus-visible, .mda-root .mda-guest:focus-visible {
  outline: 2px solid #fff;
  outline-offset: 4px;
}
.mda-root .mda-provider:disabled { cursor: progress; opacity: .8; }
.mda-root .mda-provider > span { flex: 1; }
.mda-root .mda-provider-icon { width: clamp(28px, 2.3vw, 38px); height: clamp(28px, 2.3vw, 38px); flex-shrink: 0; }
.mda-root .mda-provider-arrow { width: clamp(22px, 1.8vw, 30px); height: clamp(22px, 1.8vw, 30px); flex-shrink: 0; }

.mda-root .mda-divider { display: flex; align-items: center; gap: 18px; margin: clamp(22px, 4vh, 40px) 0 clamp(16px, 3vh, 30px); color: #d4d4d8; font-size: clamp(16px, 1.2vw, 20px); }
.mda-root .mda-divider i { flex: 1; height: 1px; background: rgba(255,255,255,.28); }
.mda-root .mda-login { display: flex; align-items: center; justify-content: center; gap: 14px; margin: 0; font-size: clamp(16px, 1.2vw, 20px); color: #d4d4d8; }
.mda-root .mda-login button {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 4px 2px;
  border: 0;
  border-bottom: 1.5px solid transparent;
  background: none;
  color: #fff;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
.mda-root .mda-login button:hover { border-bottom-color: #fff; }
.mda-root .mda-login button svg { width: 22px; height: 22px; }
.mda-root .mda-guest {
  display: block;
  margin: clamp(12px, 2vh, 20px) auto 0;
  padding: 4px 6px;
  border: 0;
  background: none;
  color: #a1a1aa;
  font-size: 14px;
  cursor: pointer;
}
.mda-root .mda-guest:hover { color: #fff; }

.mda-root .mda-footer {
  position: absolute;
  z-index: 3;
  left: clamp(40px, 5.1vw, 86px);
  bottom: clamp(24px, 4.6vh, 56px);
  display: flex;
  align-items: center;
  gap: 18px;
  font-size: 15px;
  color: #d4d4d8;
}
.mda-root .mda-footer svg { width: 22px; height: 22px; color: #fff; }
.mda-root .mda-footer a { color: inherit; text-decoration: none; }
.mda-root .mda-footer a:hover { color: #fff; text-decoration: underline; text-underline-offset: 4px; }

.mda-root .mda-progress {
  position: absolute;
  z-index: 3;
  left: 50%;
  bottom: clamp(24px, 4.6vh, 50px);
  display: flex;
  gap: 12px;
  transform: translateX(-50%);
}
.mda-root .mda-progress i { display: block; width: 28px; height: 5px; border-radius: 3px; background: rgba(255,255,255,.28); transition: background-color .4s ease, width .4s ease; }
.mda-root .mda-progress i.is-active { width: 30px; background: #fff; }

@media (max-width: 980px) {
  #malik-root .mda-root, .mda-root { display: none !important; }
}
@media (prefers-reduced-motion: reduce) {
  .mda-root .mda-video { display: none; }
  .mda-root { background: #000 url("/images/malik-auth-water-still.jpg") 62% 50% / cover no-repeat; }
  .mda-root .mda-provider, .mda-root .mda-progress i { transition: none; }
}
`;
