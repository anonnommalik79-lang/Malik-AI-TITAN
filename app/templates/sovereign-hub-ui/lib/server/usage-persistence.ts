import { durablePostgresConfigured, readPostgresQuota, incrementPostgresQuota, sweepPostgresQuotas } from "@/lib/server/durable-postgres"

export type UsageEventType = "chat" | "upload" | "video" | "image" | "image4k"

type MalikPersistedUsageGlobal = typeof globalThis & {
  __malikPersistedUsageMemory?: Map<string, number>
}

function usageCache() {
  const scope = globalThis as MalikPersistedUsageGlobal
  if (!scope.__malikPersistedUsageMemory) scope.__malikPersistedUsageMemory = new Map<string, number>()
  return scope.__malikPersistedUsageMemory
}

function dateKey(date: Date, timeZone: string) {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date)
    const value = Object.fromEntries(parts.map((part) => [part.type, part.value]))
    return `${value.year}-${value.month}-${value.day}`
  } catch {
    return date.toISOString().slice(0, 10)
  }
}

function today(eventType?: UsageEventType) {
  const imageEvent = eventType === "image" || eventType === "image4k"
  const zone = imageEvent ? (process.env.IMAGE_RESET_TIMEZONE?.trim() || "UTC") : "UTC"
  return dateKey(new Date(), zone)
}

function cacheKey(userId: string, eventType: UsageEventType) {
  return `${today(eventType)}:${userId}:${eventType}`
}

export async function resolveAuthUserUuid(userId: string): Promise<string | null> {
  const value = userId.trim()
  return value && value !== "guest" && !value.startsWith("guest:") ? value : null
}

export async function getPersistedUsage(userId: string, eventType: UsageEventType): Promise<number> {
  const key = cacheKey(userId, eventType)
  if (durablePostgresConfigured()) {
    const count = await readPostgresQuota("daily:" + key, Math.floor(Date.parse(today(eventType) + "T00:00:00Z") / 60_000))
    if (eventType === "chat") {
      const store = usageCache()
      const known = Math.max(store.get(key) || 0, count)
      if (known) store.set(key, known)
      return known
    }
    return count
  }
  return usageCache().get(key) || 0
}

export function getLocalChatUsage(userId: string) {
  return usageCache().get(cacheKey(userId, "chat")) || 0
}

export async function incrementPersistedUsage(userId: string, eventType: UsageEventType, delta = 1) {
  const store = usageCache()
  const key = cacheKey(userId, eventType)
  if (!Number.isSafeInteger(delta) || delta <= 0) return
  const recordInDatabase = async () => {
    if (!durablePostgresConfigured()) return
    await incrementPostgresQuota("daily:" + key, Math.floor(Date.parse(today(eventType) + "T00:00:00Z") / 60_000), delta)
    sweepPostgresQuotas()
  }
  if (eventType !== "chat") await recordInDatabase()
  for (const old of store.keys()) {
    if (old.slice(0, 10) < new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10)) store.delete(old)
  }
  store.set(key, (store.get(key) || 0) + delta)
  if (eventType === "chat") {
    // The in-process counter remains available if PostgreSQL drops the write.
    await recordInDatabase().catch(() => console.warn("[MALIK_CHAT_USAGE] shared counter unavailable"))
  }
}

export function getPersistedUsageOverview() {
  const date = today()
  const prefix = `${date}:`
  const totals: Record<UsageEventType, number> = { chat: 0, upload: 0, video: 0, image: 0, image4k: 0 }
  const users = new Set<string>()

  for (const [key, value] of usageCache().entries()) {
    if (!key.startsWith(prefix)) continue
    const rest = key.slice(prefix.length)
    const separator = rest.lastIndexOf(":")
    if (separator < 0) continue
    const userId = rest.slice(0, separator)
    const eventType = rest.slice(separator + 1) as UsageEventType
    if (!(eventType in totals)) continue
    totals[eventType] += Number(value) || 0
    if (userId && userId !== "guest" && !userId.startsWith("guest:")) users.add(userId)
  }

  return {
    date,
    userCount: users.size,
    chatCount: totals.chat,
    uploadCount: totals.upload,
    videoCount: totals.video,
    imageCount: totals.image,
  }
}
