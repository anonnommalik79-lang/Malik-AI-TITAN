import type { Metadata, Viewport } from "next"
import Script from "next/script"
import { AuthKitProvider } from "@workos-inc/authkit-nextjs/components"
import { NoBlueUiGuard } from "@/components/sovereign/NoBlueUiGuard"
import { MalikSearchMotion } from "@/components/sovereign/MalikSearchMotion"
import { MalikTurnRuntime } from "@/components/sovereign/MalikTurnRuntime"
import { RequestMotionKeeper } from "@/components/sovereign/RequestMotionKeeper"
import { MalikStopPolish } from "@/components/sovereign/MalikStopPolish"
import { FounderConsoleRuntime } from "@/components/sovereign/FounderConsoleRuntime"
import { FounderShortcut } from "@/components/sovereign/FounderShortcut"
import { FounderMessageHistoryRuntime } from "@/components/sovereign/FounderMessageHistoryRuntime"
import { VideoCancelRuntime } from "@/components/sovereign/VideoCancelRuntime"
import { MalikVideoModelRuntime } from "@/components/sovereign/MalikVideoModelRuntime"
import { SitesRouteFixRuntime } from "@/components/sovereign/SitesRouteFixRuntime"
import { ImageResultExperience } from "@/components/sovereign/ImageResultExperience"
import { ImageQualityRuntime } from "@/components/sovereign/ImageQualityRuntime"
import { ImageJobRuntime } from "@/components/sovereign/ImageJobRuntime"
import { ChatHistoryQuotaGuard } from "@/components/sovereign/ChatHistoryQuotaGuard"
import { MalikCognitiveResponseRuntime } from "@/components/sovereign/MalikCognitiveResponseRuntime"
import { ChatTurnScrollRuntime } from "@/components/sovereign/ChatTurnScrollRuntime"
import { SidebarSectionRuntime } from "@/components/sovereign/SidebarSectionRuntime"
import { ReleaseFixRuntime } from "@/components/sovereign/ReleaseFixRuntime"
import { BusinessModelUiRuntime } from "@/components/sovereign/business/BusinessModelUiRuntime"
import "./globals.css"
import "./mobile-polish.css"
import "./legendary-aurora.css"
import "./chat-layout-fix.css"
import "./creator-home-polish.css"
import "./creator-clone-safe.css"
import "./malik-hybrid-ui.css"
import "./malik-final-fixes.css"
import "./malik-mobile-worldclass.css"
// Gold surface rules; must beat creator-clone-safe.css, so it loads after it.
import "./theme-titan.css"
import "./titan-home.css"
import "./malik-model-selector.css"
import "./titan-templates.css"
import "./titan-chat.css"
// Strips the effects that cost the most per frame on phones.
import "./mobile-performance.css"
// Final workspace geometry/background pass.
import "./home-viewport-fix.css"
// Absolute last mobile pass: matches the compact native phone reference and
// intentionally wins over every legacy mobile/home/chat rule above.
import "./mobile-reference-final.css"
// Product-nav correction layered after the visual pass.
import "./mobile-reference-nav-patch.css"
// True product-wide phone shell. This MUST stay last so legacy mobile rules
// cannot squeeze desktop geometry back into the phone viewport.
import "./mobile-app-shell-v3.css"
// Final surface authority: true black app/auth backgrounds and no right rail.
import "./malik-pure-black-final.css"
// Final phone welcome geometry: larger mark/type and a higher hero position.
import "./mobile-welcome-final.css"
// Final attachment/menu authority: native media inputs and foreground tools.
import "./malik-attachment-tools-final.css"
// Plugins must stay pure black even when Titan gold surface rules are active.
import "./plugin-pure-black-final.css"
// Absolute final authority: OLED black canvases + neutral non-blue controls.
import "./malik-black-neutral-ultimate.css"
// Last of all: eliminate blue/navy UI paint on desktop and mobile.
import "./malik-zero-blue-final.css"
// Exact user-provided Uber wordmark for Taxi. Must load last so no legacy SVG paint can win.
import "./uber-wordmark-final.css"
// Final desktop sidebar brand mark size. Must load after all legacy sidebar rules.
import "./sidebar-brand-mark-final.css"
// Final MalikVideo phone geometry. Loaded last so the mobile reference wins.
import "./video-mobile-reference-final.css"
// Absolute final MalikVideo phone pass: one-line title, premium controls, clean autoplay cards.
import "./video-mobile-worldclass-final.css"
// Last authority for MalikVideo top section: no overlap, no clipped title, clean controls.
import "./video-mobile-top-clean-final.css"
// Final MalikVideo model catalog: own mark + Pro model icons, with the repo's 8 videos locked into place.
import "./video-model-selector-final.css"
// Absolute final Sites pass: exact reference geometry + local template previews.
import "./sites-world-final.css"
// Final chat authority: user messages are plain text, no bubble/card surface.
import "./chat-user-message-clean-final.css"
// Final phone-only surface cleanup: one composer shell and a pure-black translator.
import "./mobile-black-surface-final.css"
// Absolute chat authority: pure-black messages and a white chat scrollbar.
import "./chat-black-surface-final.css"
// Final image result authority: no raw metadata cards, fullscreen viewer + pro tools.
import "./image-result-experience.css"
// Malik Image Ultra: 2K quality selector, library and favorites.
import "./image-ultra-stack.css"
// Absolute final surface authority: remove every legacy gold/yellow background glow.
import "./malik-oled-black-no-gold-final.css"
// Zero-token MALIK response DNA + requested ⚡ reaction. Pure black/neutral surfaces only.
import "./malik-cognitive-response-final.css"
// Absolute final chat icon authority: crisp Malik mark + centered response model badge.
import "./chat-icon-alignment-final.css"
// Absolute last Sites/Library mobile pass: OLED black + 5 category chips and paging arrow.
import "./mobile-sites-library-oled-final.css"
// Final home authority: approved cinematic Malik scene + reflective floor + compact controls.
import "./mobile-unicorn-home-final.css"
import "./mobile-viewport.css"
// Final Autonomous Company model selector reference pass.
import "./business-model-reference-final.css"
// Absolute last: the phone drawer. Every section pinned to the top, the chat
// history elastic at the bottom, and nothing grey left on the panel.
import "./mobile-drawer-final.css"
// Final MalikVideo refinement must load before the product-wide monochrome pass.
import "./video-mobile-refinement.css"
import "./workspace-mode.css"
// The cosmos chat home: after every earlier home sheet (its selectors carry
// html[data-malik-chat-home], so they win only while the home is on screen).
import "./malik-cosmos-home.css"
// After the motion freezes above: the performance passes freeze all motion on
// phones, including the spinners that show a request is alive. This brings
// back only those request indicators, so a phone moves like the computer.
// (It sets no colours, so the monochrome pass below can stay truly last.)
import "./request-motion-final.css"
// Truly last: loading, analysis, sources and status surfaces in black and
// white only. It has to follow every accent rule above to strip their gold.
import "./chat-monochrome-final.css"
// Product-wide interaction feedback; no geometry or palette changes.
import "./malik-interaction-polish.css"

// Let Next emit one viewport tag. Read the visible area separately on iOS,
// where the keyboard does not resize dvh. Home gestures are locked separately; other pages retain browser zoom.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-visual",
  themeColor: "#000000",
}

const SITE_URL = "https://malikaiworld.world"
const SITE_NAME = "Malik AI"
const SITE_DESCRIPTION =
  "Malik AI — AI-платформа для текста, кода, веб-поиска, изображений, видео и презентаций. Общайтесь с ИИ, создавайте контент и работайте с проектами в одном месте."

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    absolute: SITE_NAME,
  },
  description: SITE_DESCRIPTION,
  generator: SITE_NAME,
  applicationName: SITE_NAME,
  creator: SITE_NAME,
  publisher: SITE_NAME,
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml", sizes: "any" },
      { url: "/icon", type: "image/png", sizes: "512x512" },
    ],
    shortcut: [{ url: "/favicon.svg", type: "image/svg+xml" }],
    apple: [{ url: "/apple-icon", type: "image/png", sizes: "180x180" }],
  },
  keywords: [
    "Malik AI",
    "MalikAI",
    "AI ассистент",
    "искусственный интеллект",
    "AI Казахстан",
    "генерация изображений",
    "генерация видео",
    "AI для кода",
  ],
  alternates: {
    canonical: "/",
  },
  openGraph: {
    type: "website",
    locale: "ru_RU",
    url: `${SITE_URL}/`,
    siteName: SITE_NAME,
    title: SITE_NAME,
    description: SITE_DESCRIPTION,
  },
  twitter: {
    card: "summary",
    title: SITE_NAME,
    description: SITE_DESCRIPTION,
  },
  appleWebApp: {
    capable: true,
    title: SITE_NAME,
    statusBarStyle: "black",
  },
}

const websiteJsonLd = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  "@id": `${SITE_URL}/#website`,
  name: SITE_NAME,
  alternateName: ["MalikAI", "Malik AI World"],
  url: `${SITE_URL}/`,
  description: SITE_DESCRIPTION,
  inLanguage: ["ru", "kk", "en"],
}

const organizationJsonLd = {
  "@context": "https://schema.org",
  "@type": "Organization",
  "@id": `${SITE_URL}/#organization`,
  name: SITE_NAME,
  url: SITE_URL,
  logo: `${SITE_URL}/icon`,
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ru" translate="no" suppressHydrationWarning className="bg-black notranslate">
      <head>
        <Script id="malik-home-gesture-lock" strategy="beforeInteractive">{`(() => {
  const mobile = window.matchMedia("(max-width: 767px) and (pointer: coarse)");
  const home = () => mobile.matches && !!document.querySelector("#malik-root .thome-mobile-hero");
  const stopGesture = (event) => {
    if (home() && event.cancelable) event.preventDefault();
  };
  const stopMultiTouch = (event) => {
    if (event.touches.length > 1) stopGesture(event);
  };
  const options = { capture: true, passive: false };
  document.addEventListener("touchstart", stopMultiTouch, options);
  document.addEventListener("touchmove", stopMultiTouch, options);
  document.addEventListener("gesturestart", stopGesture, options);
  document.addEventListener("gesturechange", stopGesture, options);
  document.addEventListener("gestureend", stopGesture, options);
})();`}</Script>
        <meta name="google" content="notranslate" />
        <meta name="robots" content="index,follow,max-image-preview:large,max-snippet:-1,max-video-preview:-1" />
        <link rel="preload" as="image" href="/images/malik-mobile-home-lunar-reference.jpg" type="image/jpeg" media="(max-width: 767px)" fetchPriority="high" />
        <meta name="application-name" content={SITE_NAME} />
        <meta name="apple-mobile-web-app-title" content={SITE_NAME} />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="msapplication-TileColor" content="#000000" />
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" sizes="any" />
        <link rel="shortcut icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="apple-touch-icon" href="/apple-icon" sizes="180x180" />
        <link rel="mask-icon" href="/favicon.svg" color="#000000" />
        <link rel="manifest" href="/manifest.webmanifest" />
        <style
          dangerouslySetInnerHTML={{
            __html: `

              /* Lock the approved mobile home against browser pinch zoom and
                 rubber-band scrolling; leave other pages and desktop alone. */
              @media (max-width: 767px) and (pointer: coarse) {
                html:has(#malik-root .thome-mobile-hero),
                html:has(#malik-root .thome-mobile-hero) body,
                html:has(#malik-root .thome-mobile-hero) #malik-root,
                html:has(#malik-root .thome-mobile-hero) #malik-root .malik-dashboard-shell {
                  overscroll-behavior: none !important;
                  touch-action: pan-x pan-y !important;
                }
                html:has(#malik-root .thome-mobile-hero) #malik-root .thome-mobile-hero,
                html:has(#malik-root .thome-mobile-hero) #malik-root .thome-mobile-poster,
                html:has(#malik-root .thome-mobile-hero) #malik-root .thome-mobile-card {
                  touch-action: none !important;
                  overscroll-behavior: none !important;
                }
              }
              #malik-root .mv__header h1 {
                border-right: 0 !important;
                caret-color: transparent !important;
              }
              #malik-root .mv__header h1::before,
              #malik-root .mv__header h1::after,
              #malik-root .mv__header h1 > span {
                content: none !important;
                display: none !important;
                border: 0 !important;
                box-shadow: none !important;
                animation: none !important;
              }
            `,
          }}
        />
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(websiteJsonLd) }} />
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(organizationJsonLd) }} />
      </head>
      <body translate="no" suppressHydrationWarning className="min-h-[100dvh] overflow-x-hidden bg-black font-sans antialiased notranslate">
        <ChatHistoryQuotaGuard />
        <NoBlueUiGuard />
        <MalikSearchMotion />
        <MalikTurnRuntime />
        <RequestMotionKeeper />
        <ChatTurnScrollRuntime />
        <SidebarSectionRuntime />
        <ReleaseFixRuntime />
        <BusinessModelUiRuntime />
        <MalikStopPolish />
        <FounderShortcut />
        <FounderConsoleRuntime />
        <FounderMessageHistoryRuntime />
        <VideoCancelRuntime />
        <MalikVideoModelRuntime />
        <SitesRouteFixRuntime />
        <ImageResultExperience />
        <ImageQualityRuntime />
        <ImageJobRuntime />
        <MalikCognitiveResponseRuntime />
        <AuthKitProvider>
          <div id="malik-root" translate="no" className="min-h-[100dvh] overflow-x-hidden bg-black notranslate">
            {children}
          </div>
        </AuthKitProvider>
      </body>
    </html>
  )
}
