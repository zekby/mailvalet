// Responses the mock panel API answers with (mock.ts).
import type { ApiError } from "../../../src/panel/types.ts"

export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
export const refuse = (error: string, said: string, status: number) => json({ error, said } satisfies ApiError, status)
export const gone = () => refuse("not_found", "That is no longer here.", 404)
export const empty = () => new Response(null, { status: 204 })
