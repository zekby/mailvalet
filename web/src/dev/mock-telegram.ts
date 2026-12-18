// The mock's Telegram: a link that counts as opened a few seconds after it is made, and the switches.
import type { SwitchesBody, TelegramLink, TelegramState } from "../../../src/panel/types.ts"
import { now } from "./mock-data.ts"
import { empty, json } from "./mock-http.ts"

const OPENED_AFTER_MS = 4000

const telegram: TelegramState = { on: true, linked: false, linkedAt: null, asks: true, approve: false, alerts: true }

export const telegramState = (): TelegramState => ({ ...telegram })

export function telegramAnswer(method: string, path: string, body: unknown): Response | null {
  if (method === "POST" && path === "/telegram/link") {
    setTimeout(() => Object.assign(telegram, { linked: true, linkedAt: now(), approve: false }), OPENED_AFTER_MS)
    return json({ link: "https://t.me/mailvalet_example_bot?start=mock-link-token", minutes: 30 } satisfies TelegramLink)
  }
  if (method === "PUT" && path === "/telegram") {
    Object.assign(telegram, body as SwitchesBody)
    return empty()
  }
  if (method === "DELETE" && path === "/telegram") {
    Object.assign(telegram, { linked: false, linkedAt: null })
    return empty()
  }
  return null
}
