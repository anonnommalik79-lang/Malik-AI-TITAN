import type { SearchResult } from "./types"
import { classifyFreshness } from "../ai/freshness-intent"
import { runLiveSearch } from "../live-intelligence/search-engine"
import { registeredSearchProviders } from "../live-intelligence/providers"

export async function searchWeb(query: string, limit = 8): Promise<SearchResult[]> {
  const intent = classifyFreshness(query)
  const result = await runLiveSearch({ prompt: query, queries: [query], mode: "fast", intent, providers: registeredSearchProviders(intent) })
  return result.sources.slice(0, limit)
}

/** Voice shares bounded provider selection with other search entry points. */
export async function searchVoiceWeb(query: string, limit = 4): Promise<SearchResult[]> {
  return searchWeb(query, limit)
}
