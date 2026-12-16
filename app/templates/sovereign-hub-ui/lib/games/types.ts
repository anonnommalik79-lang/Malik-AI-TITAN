/**
 * Malik Game Studio: a request for a game becomes a playable HTML5 game in
 * the chat — not a page about a game and not a code dump that stops halfway.
 *
 * The work is split so that no single model reply has to be long:
 *   plan    — the model designs the game (a small JSON);
 *   runtime — Malik's own engine supplies everything every game needs and a
 *             model tends to get wrong or run out of room for: the loop,
 *             menus, pause, restart, HUD, lives, levels, sound, touch
 *             controls, scaling, particles, error reporting;
 *   logic   — the model writes only this game's rules and drawing, in one
 *             file with an explicit end marker, so a cut-off reply is known
 *             and continued from the exact point;
 *   QA      — syntax, a safety policy and a real run of the game in an
 *             isolated process; failures go back to the model to fix.
 */

export type GameLocale = "ru" | "kk" | "en"

export const GAME_BACKDROPS = ["space", "sky", "night", "forest", "ocean", "desert", "dungeon", "neon", "grid", "snow", "lava", "candy", "plain"] as const
export type GameBackdrop = typeof GAME_BACKDROPS[number]

export const GAME_FONTS = ["display", "pixel", "round", "tech", "serif"] as const
export type GameFont = typeof GAME_FONTS[number]

export const GAME_MOODS = ["upbeat", "tense", "calm", "epic", "none"] as const
export type GameMood = typeof GAME_MOODS[number]

export type GameInput = "keyboard" | "pointer" | "both"

export type GamePalette = {
  bg: string
  bg2: string
  fg: string
  muted: string
  accent: string
  accent2: string
  danger: string
  good: string
}

export type GameControl = { keys: string; action: string }
export type TouchButton = { id: "action" | "action2"; label: string }

export type GameEngine = "2d" | "3d"
export type GameCamera = "first" | "third" | "chase" | "top"

export type GamePlan = {
  version: 1
  /** 2D canvas runtime or the three.js runtime (lib/games/engine.ts decides). */
  engine?: GameEngine
  /** 3D only: how the player sees the world. */
  camera?: GameCamera
  /** The game systems this design needs (lib/games/skills.ts): combat, npc, zone, world, vehicles... */
  systems?: string[]
  title: string
  tagline: string
  locale: GameLocale
  /** Short genre label in the person's language («космический шутер»). */
  genre: string
  input: GameInput
  width: number
  height: number
  lives: number
  /** 0 means endless: levels keep coming until the player loses. */
  levels: number
  goal: string
  lose: string
  controls: GameControl[]
  touch: { joystick: boolean; buttons: TouchButton[] }
  theme: {
    palette: GamePalette; backdrop: GameBackdrop; font: GameFont; mood: GameMood
    /** Art style from lib/games/recipe.ts; the runtime presets post-processing from fx. */
    style?: import("./recipe").GameStyle
    fx?: import("./recipe").GameFx
    ambient?: string
  }
  /** Rules, enemies and levels in plain words, written for the programmer model. */
  mechanics: string[]
  entities: string[]
  levelPlan: string[]
  art: string
}

export type GameCheck = { status: "pass" | "fail" | "not_run"; details: string[] }

export type GameQa = {
  syntax: GameCheck
  policy: GameCheck
  contract: GameCheck
  /** The game really ran: frames simulated, input applied, errors caught. */
  run: GameCheck & { frames?: number; drawOpsPerFrame?: number; reactsToInput?: boolean; drawProblems?: string[]; ended?: string }
}

export type GameResult = {
  /** What was really checked, with the status derived from it (lib/proof/passport.ts). */
  passport: import("@/lib/proof/passport").ProofPassport
  plan: GamePlan
  logic: string
  html: string
  qa: GameQa
  /** Model calls spent: plan, writing, continuations of a cut reply, repairs. */
  calls: { plan: boolean; author: number; continuations: number; repairs: number; polish: number }
  delivery?: "full" | "compact" | "basic" | "quiz" | "quiz-warmup"
  ok: boolean
}
