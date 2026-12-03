"use client";

import { useEffect, useState } from "react";
import { ArrowRight, Globe, ShieldCheck } from "lucide-react";
import SovereignMobileRegister from "@/components/sovereign/SovereignMobileRegister";

type Provider = "google" | "apple" | "github" | "microsoft";
const VIDEO = "/videos/malik-auth-original.mp4";
const copy = {
  en: { create: "Create your account", login: "Welcome back", intro: "Join Malik AI and unlock the next generation of intelligence.", google: "Continue with Google", apple: "Continue with Apple", existing: "Already have an account?", fresh: "New to Malik AI?", signIn: "Log in", signUp: "Create account", or: "or", security: "Security and privacy", error: "Unable to sign in. Please try again.", pause: "Pause background", play: "Play background" },
  ru: { create: "Создайте аккаунт", login: "С возвращением", intro: "Откройте новое поколение интеллекта с Malik AI.", google: "Продолжить с Google", apple: "Продолжить с Apple", existing: "Уже есть аккаунт?", fresh: "Впервые в Malik AI?", signIn: "Войти", signUp: "Создать аккаунт", or: "или", security: "Безопасность и конфиденциальность", error: "Не удалось войти. Попробуйте снова.", pause: "Приостановить фон", play: "Воспроизвести фон" },
  kk: { create: "Аккаунт жасаңыз", login: "Қош келдіңіз", intro: "Malik AI арқылы интеллектінің жаңа буынын ашыңыз.", google: "Google арқылы жалғастыру", apple: "Apple арқылы жалғастыру", existing: "Аккаунтыңыз бар ма?", fresh: "Malik AI-да жаңасыз ба?", signIn: "Кіру", signUp: "Аккаунт жасау", or: "немесе", security: "Қауіпсіздік және құпиялылық", error: "Кіру мүмкін болмады. Қайталап көріңіз.", pause: "Фонды тоқтату", play: "Фонды ойнату" },
};
type Language = keyof typeof copy;

function ProviderIcon({ type }: { type: Provider }) {
  if (type === "google") {
    return (
      <svg viewBox="0 0 24 24" className="sva-provider-svg" aria-hidden="true">
        <path fill="#4285F4" d="M21.6 12.2c0-.8-.1-1.5-.2-2.2H12v4.2h5.4c-.2 1.2-.9 2.3-2 3v2.8h3.2c1.9-1.8 3-4.3 3-7.8Z" />
        <path fill="#34A853" d="M12 22c2.7 0 5-.9 6.6-2.5l-3.2-2.8c-.9.6-2 .9-3.4.9-2.6 0-4.8-1.8-5.6-4.1H3.1v2.9C4.7 19.7 8.1 22 12 22Z" />
        <path fill="#FBBC05" d="M6.4 13.5c-.2-.6-.3-1.2-.3-1.9s.1-1.3.3-1.9V6.9H3.1C2.4 8.3 2 9.9 2 11.6s.4 3.3 1.1 4.7l3.3-2.8Z" />
        <path fill="#EA4335" d="M12 5.6c1.5 0 2.8.5 3.8 1.5l2.9-2.9C17 2.6 14.7 1.6 12 1.6 8.1 1.6 4.7 3.9 3.1 6.9l3.3 2.8c.8-2.3 3-4.1 5.6-4.1Z" />
      </svg>
    );
  }

  if (type === "github") {
    return (
      <svg viewBox="0 0 24 24" className="sva-provider-svg" aria-hidden="true">
        <path fill="currentColor" d="M12 2.3c-5.5 0-10 4.5-10 10 0 4.4 2.9 8.2 6.9 9.5.5.1.7-.2.7-.5v-1.7c-2.8.6-3.4-1.2-3.4-1.2-.5-1.1-1.1-1.4-1.1-1.4-.9-.6.1-.6.1-.6 1 0 1.6 1.1 1.6 1.1.9 1.5 2.4 1.1 2.9.8.1-.7.4-1.1.7-1.4-2.2-.3-4.6-1.1-4.6-5 0-1.1.4-2 1-2.7-.1-.3-.4-1.3.1-2.7 0 0 .8-.3 2.8 1 .8-.2 1.6-.3 2.5-.3s1.7.1 2.5.3c1.9-1.3 2.8-1 2.8-1 .5 1.4.2 2.4.1 2.7.6.7 1 1.6 1 2.7 0 3.9-2.4 4.7-4.6 5 .4.3.8 1 .8 2v2.9c0 .3.2.6.7.5 4-1.3 6.9-5.1 6.9-9.5 0-5.5-4.5-10-10-10Z" />
      </svg>
    );
  }

  if (type === "apple") {
    return (
      <svg viewBox="0 0 24 24" className="sva-provider-svg" aria-hidden="true">
        <path fill="currentColor" d="M16.7 12.7c0-2.1 1.7-3.1 1.8-3.2-1-1.4-2.5-1.6-3-1.7-1.3-.1-2.5.8-3.1.8-.7 0-1.7-.8-2.7-.7-1.4 0-2.7.8-3.4 2.1-1.5 2.5-.4 6.3 1.1 8.4.7 1 1.6 2.2 2.7 2.1 1.1 0 1.5-.7 2.8-.7s1.7.7 2.8.7c1.2 0 1.9-1 2.6-2.1.8-1.2 1.2-2.4 1.2-2.4 0 0-2.7-1-2.8-3.3ZM14.7 6.5c.6-.8 1.1-1.8.9-2.9-.9 0-2 .6-2.7 1.4-.6.7-1.1 1.8-1 2.8 1.1.1 2.1-.5 2.8-1.3Z" />
      </svg>
    );
  }

  if (type === "microsoft") {
    return (
      <svg viewBox="0 0 24 24" className="sva-provider-svg" aria-hidden="true">
        <path fill="#F25022" d="M1 1h10v10H1z" />
        <path fill="#7FBA00" d="M13 1h10v10H13z" />
        <path fill="#00A4EF" d="M1 13h10v10H1z" />
        <path fill="#FFB900" d="M13 13h10v10H13z" />
      </svg>
    );
  }

  return null;
}


export function SovereignVideoAuth() {
  const [desktop, setDesktop] = useState(false);
  const [motion, setMotion] = useState(false);
  const [paused, setPaused] = useState(false);
  const [language, setLanguage] = useState<Language>("en");
  const [login, setLogin] = useState(false);
  const [failed, setFailed] = useState(false);
  const [authError, setAuthError] = useState(false);

  useEffect(() => {
    const wide = window.matchMedia("(min-width: 981px)");
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => { setDesktop(wide.matches); setMotion(!reduced.matches); };
    sync();
    wide.addEventListener("change", sync);
    reduced.addEventListener("change", sync);
    setAuthError(new URLSearchParams(window.location.search).has("error"));
    return () => { wide.removeEventListener("change", sync); reduced.removeEventListener("change", sync); };
  }, []);
  const t = copy[language];

  return (
    <>
      <SovereignMobileRegister />
      <main className="malik-cinema-auth" data-preserve-brand-color="true" lang={language}>
        <div className="mca-art" aria-hidden="true">
          {desktop && !failed && <video key="original" className="mca-video" src={VIDEO} autoPlay={motion && !paused} loop muted playsInline preload="auto" onError={() => setFailed(true)} ref={(el) => { if (!el) return; if (!motion || paused) el.pause(); else void el.play().catch(() => {}); }} />}
        </div>
        <div className="mca-shade" aria-hidden="true" />
        <header className="mca-header">
          <div className="mca-brand"><svg viewBox="0 0 42 26" aria-hidden="true"><path fill="currentColor" d="M0 26 26 0v26Zm29 0L42 0v26Z"/></svg><strong>Malik AI</strong><span>AI SUPERSYSTEM</span></div>
          <label className="mca-language"><Globe size={20}/><select aria-label="Language" value={language} onChange={e => setLanguage(e.target.value as Language)}><option value="en">EN</option><option value="ru">RU</option><option value="kk">KK</option></select></label>
        </header>
        <section className="mca-content" aria-labelledby="mca-title">
          <h1 id="mca-title">{login ? t.login : t.create}</h1>
          <p className="mca-intro">{t.intro}</p>
          <div className="mca-providers">
            <a href="/sign-in?provider=google" className="mca-provider"><ProviderIcon type="google"/><span>{t.google}</span><ArrowRight aria-hidden="true"/></a>
            <a href="/sign-in?provider=apple" className="mca-provider"><ProviderIcon type="apple"/><span>{t.apple}</span><ArrowRight aria-hidden="true"/></a>
          </div>
          <div className="mca-divider"><i/><span>{t.or}</span><i/></div>
          <div className="mca-switch"><span>{login ? t.fresh : t.existing}</span><button type="button" onClick={() => setLogin(v => !v)}>{login ? t.signUp : t.signIn}<ArrowRight size={19}/></button></div>
          {authError && <p role="alert" className="mca-error">{t.error}</p>}
        </section>
        <footer className="mca-footer"><a href="/security"><ShieldCheck size={20}/>{t.security}</a>{desktop && motion && !failed && <button type="button" onClick={() => setPaused(v => !v)} aria-label={paused ? t.play : t.pause}>{paused ? "▶" : "Ⅱ"}</button>}</footer>
      </main>
      <style>{styles}</style>
    </>
  );
}
export default SovereignVideoAuth;

const styles = `
.malik-cinema-auth{display:none}
@media(min-width:981px){
.malik-cinema-auth{display:block;position:fixed;inset:0;z-index:5;isolation:isolate;overflow:hidden;background:#000;color:#f7f7f7;font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
.mca-art,.mca-shade{position:absolute;inset:0;pointer-events:none}
.mca-art{background:#000}
.mca-video{position:absolute;left:10%;top:0;width:100%;height:100%;object-fit:cover;object-position:center;filter:none}
.mca-shade{background:linear-gradient(90deg,#000 0%,rgba(0,0,0,.98) 17%,rgba(0,0,0,.88) 31%,rgba(0,0,0,.48) 41%,transparent 55%)}
.mca-header,.mca-footer{position:absolute;left:5.1%;right:3.3%;display:flex;align-items:center;justify-content:space-between}
.mca-header{top:5.5%}
.mca-brand{display:flex;align-items:center;gap:13px;white-space:nowrap}
.mca-brand svg{width:42px;height:26px}
.mca-brand strong{font-size:clamp(22px,1.9vw,34px);font-weight:650;letter-spacing:-.05em}
.mca-brand span{border-left:1px solid #4a4a4a;padding-left:25px;margin-left:13px;font-size:clamp(9px,.8vw,13px);letter-spacing:.28em;color:#aaa}
.mca-language{display:flex;align-items:center;gap:8px;border:1px solid #555;border-radius:999px;padding:10px 15px;background:#090909;color:white}
.mca-language select{font:inherit;background:#090909;color:white;border:0;cursor:pointer}
.mca-content{position:absolute;left:5.1%;top:25%;width:32.6%;max-width:640px}
.mca-content h1{margin:0;font-size:clamp(30px,3.35vw,64px);font-weight:520;line-height:1.08;letter-spacing:-.055em;color:#fafafa}
.mca-intro{margin:20px 0 0;color:#a1a1a1;font-size:clamp(14px,1.26vw,23px);line-height:1.45;letter-spacing:-.025em}
.mca-providers{display:grid;gap:clamp(12px,2.2vh,22px);margin-top:clamp(30px,8vh,85px)}
.mca-provider{display:flex;align-items:center;gap:clamp(14px,1.7vw,30px);padding:0 clamp(18px,2.6vw,45px);height:clamp(57px,9.5vh,100px);border:1px solid #777;border-radius:clamp(16px,1.7vw,29px);background:linear-gradient(180deg,#171717 0%,#080808 24%,#090909 79%,#191919 100%);box-shadow:inset 0 1px 3px #fff8,0 0 20px #ffffff12;color:#fff;text-decoration:none;font-size:clamp(16px,1.5vw,26px);font-weight:560;letter-spacing:-.035em;transition:transform .18s ease,box-shadow .2s ease,border-color .2s ease}
.mca-provider:hover{border-color:#fff;box-shadow:inset 0 1px 5px #fff8,0 0 25px #ffffff36;transform:translateY(-2px)}
.mca-provider:active{transform:scale(.985)}
.mca-provider .sva-provider-svg{width:clamp(26px,2.6vw,43px);height:clamp(26px,2.6vw,43px);flex-shrink:0}
.mca-provider>svg:last-child{margin-left:auto;width:25px;flex-shrink:0}
.mca-divider{display:flex;align-items:center;gap:clamp(15px,2.7vw,45px);margin:clamp(20px,4.5vh,48px) 3% 0;color:#aaa;font-size:clamp(14px,1.25vw,21px)}
.mca-divider i{height:1px;background:#3e3e3e;flex:1}
.mca-switch{display:flex;justify-content:center;align-items:center;gap:18px;margin-top:clamp(16px,3.3vh,34px);font-size:clamp(13px,1.15vw,20px);color:#aaa;flex-wrap:wrap}
.mca-switch button,.mca-footer button{border:0;background:transparent;color:#fff;font:inherit;cursor:pointer}
.mca-switch button{display:flex;align-items:center;gap:10px;padding:6px 0}
.mca-footer{bottom:5.6%;font-size:clamp(12px,.9vw,16px)}
.mca-footer a{display:flex;align-items:center;gap:10px;color:#aaa;text-decoration:none}
.mca-footer a:hover,.mca-switch button:hover{color:white;text-decoration:underline}
.mca-footer button{font-size:18px;min-width:32px;min-height:32px}
.mca-error{color:#f4a6a6;font-size:14px}
.malik-cinema-auth :is(a,button,select):focus-visible{outline:2px solid #fff;outline-offset:5px}
}
@media(min-width:981px) and (max-height:650px){.mca-content{top:20%}.mca-intro{margin-top:12px}.mca-providers{margin-top:25px}.mca-provider{height:50px}.mca-divider{margin-top:18px}.mca-switch{margin-top:12px}.mca-footer{bottom:3%}}
@media(prefers-reduced-motion:reduce){.mca-provider{transition:none}}
`;
