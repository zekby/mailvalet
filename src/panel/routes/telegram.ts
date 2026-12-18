// /api/panel/telegram: the person's Telegram chat (src/telegram/README.md). Linking a chat and letting a yes be said in it are new
// ways in: each takes a recent sign-in. Turning anything off never does.
import { Hono } from "hono";
import * as z from "zod";
import { isRecent, recent, SIGN_IN_AGAIN } from "../../auth/session.ts";
import { nowSeconds } from "../../core/env.ts";
import { logFailure } from "../../core/logs.ts";
import { ensureBot, telegramOn } from "../../telegram/bot.ts";
import { LINK_MINUTES, makeLink, setSwitches, unlinkChat } from "../../telegram/link.ts";
import { body, NOT_FOUND, type PanelEnv, refuse } from "./http.ts";
import type { TelegramLink } from "../types.ts";

export const SWITCHES = z.object({ asks: z.boolean().optional(), approve: z.boolean().optional(), alerts: z.boolean().optional() });

const OFF = refuse("telegram_off", "This copy of Mailvalet has no Telegram bot.");
const UNREACHABLE = refuse("unreachable", "Telegram did not answer. Try again in a moment.");

export const telegramRoutes = new Hono<PanelEnv>()
	/** A one-use link to the bot. The bot's webhook and profile are set first, so a copy needs no other step. */
	.post("/telegram/link", recent, async (c) => {
		if (!telegramOn(c.env)) return c.json(OFF, 404);
		const username = await ensureBot(c.env).catch((error: unknown) => {
			logFailure("telegram_setup_failed", error);
			return null;
		});
		if (!username) return c.json(UNREACHABLE, 502);
		const token = await makeLink(c.env.DB, c.get("user").id, nowSeconds());
		return c.json({ link: `https://t.me/${username}?start=${token}`, minutes: LINK_MINUTES } satisfies TelegramLink);
	})
	.put("/telegram", body(SWITCHES), async (c) => {
		const sent = c.req.valid("json");
		if (sent.approve === true && !isRecent(c.get("user"), nowSeconds())) return c.json(SIGN_IN_AGAIN, 403);
		if (!(await setSwitches(c.env.DB, c.get("user").id, sent))) return c.json(NOT_FOUND, 404);
		return c.body(null, 204);
	})
	.delete("/telegram", async (c) => {
		await unlinkChat(c.env.DB, c.get("user").id);
		return c.body(null, 204);
	});
