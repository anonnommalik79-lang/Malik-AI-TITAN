// Explicit limits on memory scope are not permission to create device-wide
// memory. The ordinary message already travels in the current chat history.
const CHAT_ONLY = [
  /(?<![\p{L}\p{N}])только\s+(?:(?:для|в\s+рамках)\s+(?:(?:этого|текущего)\s+(?:чата|диалога|разговора)|этой\s+беседы)|в\s+(?:этом|текущем)\s+(?:чате|диалоге|разговоре)|в\s+этой\s+беседе)(?![\p{L}\p{N}])/iu,
  /(?<![\p{L}\p{N}])(?:only\s+(?:in|for|within)\s+(?:this|the\s+current)\s+(?:chat|conversation|dialogue|thread)|(?:this|the\s+current)\s+(?:chat|conversation|dialogue|thread)\s+only)(?![\p{L}\p{N}])/iu,
  /(?<![\p{L}\p{N}])тек\s+осы\s+(?:чатта|диалогта|әңгімеде|чат\s+үшін)(?![\p{L}\p{N}])/iu,
  /(?<![\p{L}\p{N}])не\s+(?:сохраняй|сохрани|записывай)\s+(?:(?:это|его|её)\s+)?в\s+(?:(?:общую|долговременную)\s+)?память(?![\p{L}\p{N}])/iu,
  /(?<![\p{L}\p{N}])(?:don't|don’t|do\s+not)\s+(?:save|store)\s+(?:(?:it|this)\s+)?(?:to|in)\s+(?:(?:long-term|persistent)\s+)?memory(?![\p{L}\p{N}])/iu,
]

export function isChatOnlyMemoryText(value: string): boolean {
  return CHAT_ONLY.some((pattern) => pattern.test(value))
}
