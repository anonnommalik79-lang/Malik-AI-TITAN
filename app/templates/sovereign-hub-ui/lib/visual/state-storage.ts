export const VISUAL_STORAGE_PREFIX = "malik-visual-v1:"
const LIMIT = 80
const MAX_CHARS = 8_000
type StateStorage = Pick<Storage, "length" | "key" | "setItem" | "removeItem">

/** Commit first: a rejected or quota-blocked write must not erase older choices. */
export function writeVisualState(storage: StateStorage, key: string, entry: Record<string, unknown>) {
  try {
    const raw = JSON.stringify(entry)
    if (raw.length >= MAX_CHARS) return
    const name = VISUAL_STORAGE_PREFIX + key
    const older = Array.from({ length: storage.length }, (_, index) => storage.key(index))
      .filter((item): item is string => typeof item === "string" && item !== name && item.startsWith(VISUAL_STORAGE_PREFIX))
    storage.setItem(name, raw)
    for (const outdated of older.slice(0, Math.max(0, older.length - LIMIT + 1))) storage.removeItem(outdated)
  } catch { /* Browsing without storage does not disable interactive controls. */ }
}
