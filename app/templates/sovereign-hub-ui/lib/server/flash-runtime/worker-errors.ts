// Public error mapping for Flash. Preserve error identity across callers.
export class FlashBrowserError extends Error {
  constructor(public readonly code: string, message: string, public readonly status = 503) {
    super(message)
    this.name = "FlashBrowserError"
  }
}

const publicWorkerErrors: Record<string, [string, number]> = {
  GOOGLE_AUTOMATION_RESTRICTED: ["Google AI Mode в MalikLLM Flash пока недоступен.", 503],
  GOOGLE_LOGIN_REQUIRED: ["Для Flash нужна подтверждённая сессия Google этого аккаунта.", 409],
  GOOGLE_CONSENT_REQUIRED: ["Google открыл экран согласия. Завершите настройку в своей сессии Google и повторите запрос.", 409],
  GOOGLE_VERIFICATION_REQUIRED: ["Google требует подтвердить доступ в браузере.", 409],
  GOOGLE_CONVERSATION_UNAVAILABLE: ["Сессия Google для этого чата недоступна. История MALIKII сохранена.", 409],
  GOOGLE_ANSWER_INCOMPLETE: ["Google AI Mode не подтвердил завершение ответа. Попробуйте ещё раз.", 503],
  GOOGLE_IMAGE_UPLOAD_UNVERIFIED: ["Google AI Mode не подтвердил загрузку фотографии. Прикрепите её повторно.", 422],
  IMAGE_MIME_MISMATCH: ["Тип фотографии не совпадает с содержимым.", 422],
  HOURLY_LIMIT: ["Достигнут часовой лимит Flash. Повторите позже.", 429],
  WORKER_CAPACITY: ["Flash сейчас занят. Повторите немного позже.", 429],
  WORKER_TIMEOUT: ["Google AI Mode не успел завершить запрос. Попробуйте ещё раз.", 504],
  USER_BUSY: ["Дождитесь завершения другого запроса Flash в вашем аккаунте.", 409],
  REQUEST_ABORTED: ["Запрос Flash остановлен.", 499],
}

export function workerError(value: unknown) {
  const code = typeof value === "string" && Object.hasOwn(publicWorkerErrors, value) ? value : "FLASH_WORKER_FAILED"
  const [message, status] = publicWorkerErrors[code] || ["Не удалось завершить запрос к Google AI Mode. Попробуйте позже.", 503]
  return new FlashBrowserError(code, message, status)
}

