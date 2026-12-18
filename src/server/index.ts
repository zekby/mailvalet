// Standalone Bun + SQLite HTTP server for Docker and VPS deployments (no Cloudflare account required).
import { isIP } from "node:net";
import { join } from "node:path";
import type { ExecutionContext } from "hono";
import { dialThrough } from "../core/dial.ts";
import type { Env } from "../core/env.ts";
import { logFailure } from "../core/logs.ts";
import { isSiteAddress, notSetUp } from "../core/setup.ts";
import { handlers } from "../index.ts";
import { PUBLIC_PAGES, publicPages } from "../pages/public.tsx";
import { type AssetFetcher, createAssetFetcher, type RenderedPage } from "./assets.ts";
import { publicAddressOf, publicFetch } from "./egress.ts";
import { memoryRateLimit } from "./rate-limit.ts";
import { openSqliteD1 } from "./sqlite-d1.ts";

const DEFAULT_PORT = 8787;
const DEFAULT_HOST = "0.0.0.0";
const DEFAULT_DB_PATH = "/data/mailvalet.sqlite";
const PUBLIC_DIR = join(import.meta.dirname, "../../public");
const WATCH_INTERVAL_MS = 60_000;
/** Under the 10 seconds Docker waits between SIGTERM and SIGKILL, so the database is closed first. */
const SHUTDOWN_TIMEOUT_MS = 8_000;
const DAY_MS = 86_400_000;
/** The crons of wrangler.jsonc `triggers`: the daily sweep at 03:17 UTC, and the watcher every minute. */
const SWEEP_CRON = "17 3 * * *";
const SWEEP_HOUR = 3;
const SWEEP_MINUTE = 17;
const WATCH_CRON = "* * * * *";
const FORWARDED_FOR = "x-forwarded-for";
/** The address this server's requests to its own origin count as (src/server/egress.ts). */
const OWN_IP = "127.0.0.1";
const PLAIN_TEXT = { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" };

/**
 * The visitor's address. `header` is CLIENT_IP_HEADER: the one header the reverse proxy in front writes that address in. Unset, or
 * with no address in it: the address of the connection. Of `x-forwarded-for` the last entry counts, the one the nearest proxy
 * added: every entry before it is the visitor's own word.
 */
export function clientIpOf(request: Request, socketIp: string | undefined, header?: string): string {
	const socket = socketIp?.trim() || "unknown";
	if (!header) return socket;
	const said = request.headers.get(header);
	const value = (header.toLowerCase() === FORWARDED_FOR ? said?.split(",").at(-1) : said)?.trim();
	return value && isIP(value) ? value : socket;
}

/** Whether the daily sweep is due: it never ran in this process, or 03:17 UTC has passed since it last did. A missed minute still runs. */
export function sweepDue(sweptAt: number | null, now: number): boolean {
	if (sweptAt === null) return true;
	const today = new Date(now);
	const at = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate(), SWEEP_HOUR, SWEEP_MINUTE);
	return sweptAt < (at <= now ? at : at - DAY_MS);
}

/** /healthz: 200 for a copy that is set up, 503 for one that answers nothing else (src/core/setup.ts). */
export const health = (setUp: boolean): Response => new Response(setUp ? "ok" : "not set up", { status: setUp ? 200 : 503, headers: PLAIN_TEXT });

export function createServerEnv(rawEnv: Record<string, string | undefined>, db: D1Database, assets: AssetFetcher | Fetcher): Env {
	return {
		DB: db,
		ASSETS: assets as unknown as Fetcher,
		PUBLIC_URL: rawEnv.PUBLIC_URL ?? "",
		CONTACT_EMAIL: rawEnv.CONTACT_EMAIL ?? "",
		TOKEN_KEY: rawEnv.TOKEN_KEY ?? "",
		AUTH_SECRET: rawEnv.AUTH_SECRET ?? "",
		SIGN_IN_ALLOW: rawEnv.SIGN_IN_ALLOW,
		TRUSTED_AUTHSERV_IDS: rawEnv.TRUSTED_AUTHSERV_IDS,
		OPERATOR: rawEnv.OPERATOR,
		MAIL_FROM: rawEnv.MAIL_FROM,
		SMTP_HOST: rawEnv.SMTP_HOST,
		SMTP_PASSWORD: rawEnv.SMTP_PASSWORD,
		DAILY_CALLS: rawEnv.DAILY_CALLS,
		PDF_TEXT: rawEnv.PDF_TEXT,
		DAILY_CALLS_ALL: rawEnv.DAILY_CALLS_ALL,
		GOOGLE_CLIENT_ID: rawEnv.GOOGLE_CLIENT_ID,
		GOOGLE_CLIENT_SECRET: rawEnv.GOOGLE_CLIENT_SECRET,
		GITHUB_CLIENT_ID: rawEnv.GITHUB_CLIENT_ID,
		GITHUB_CLIENT_SECRET: rawEnv.GITHUB_CLIENT_SECRET,
		GOOGLE_MAIL_CLIENT_ID: rawEnv.GOOGLE_MAIL_CLIENT_ID,
		GOOGLE_MAIL_CLIENT_SECRET: rawEnv.GOOGLE_MAIL_CLIENT_SECRET,
		MICROSOFT_MAIL_CLIENT_ID: rawEnv.MICROSOFT_MAIL_CLIENT_ID,
		MICROSOFT_MAIL_CLIENT_SECRET: rawEnv.MICROSOFT_MAIL_CLIENT_SECRET,
		MICROSOFT_MAIL_TENANT: rawEnv.MICROSOFT_MAIL_TENANT,
		TELEGRAM_BOT_TOKEN: rawEnv.TELEGRAM_BOT_TOKEN,
		INBOX_DOMAINS: rawEnv.INBOX_DOMAINS,
		INBOX_PROVISIONING: rawEnv.INBOX_PROVISIONING,
		INBOX_SENDING: rawEnv.INBOX_SENDING,
		INBOX_MX: rawEnv.INBOX_MX,
		GATE_HOOK_KEY: rawEnv.GATE_HOOK_KEY,
		// SENTRY_DSN is the Cloudflare Worker's (`withSentry` in src/index.ts). Here a failure is one line in this process's log.
		SIGN_IN_LIMIT: memoryRateLimit({ limit: 10, periodSeconds: 60 }),
		REGISTER_LIMIT: memoryRateLimit({ limit: 30, periodSeconds: 60 }),
	};
}

async function renderPublicPages(env: Env): Promise<Map<string, RenderedPage>> {
	const rendered = new Map<string, RenderedPage>();
	if (notSetUp(env).length > 0 || !isSiteAddress(env.PUBLIC_URL)) return rendered;
	for (const page of PUBLIC_PAGES) {
		const answer = await publicPages.request(page.path, {}, env);
		if (!answer.ok) throw new Error(`Failed to render ${page.path}: ${answer.status}`);
		rendered.set(page.file, {
			body: await answer.text(),
			contentType: answer.headers.get("content-type") ?? "text/html; charset=utf-8",
		});
	}
	return rendered;
}

function withClientIp(request: Request, ip: string): Request {
	const headers = new Headers(request.headers);
	headers.set("cf-connecting-ip", ip);
	return new Request(request, { headers });
}

async function start(): Promise<void> {
	const dbPath = process.env.DB_PATH || DEFAULT_DB_PATH;
	const port = Number(process.env.PORT) || DEFAULT_PORT;
	const hostname = process.env.HOST || DEFAULT_HOST;
	const clientIpHeader = process.env.CLIENT_IP_HEADER?.trim().toLowerCase() || undefined;

	const db = openSqliteD1(dbPath);
	const placeholderEnv = createServerEnv(process.env, db, createAssetFetcher(PUBLIC_DIR));
	const missing = notSetUp(placeholderEnv);
	if (missing.length > 0) {
		console.warn(`Mailvalet is not configured yet (missing or invalid: ${missing.join(", ")}). Answering 503 until configured.`);
	} else if (!placeholderEnv.CONTACT_EMAIL) {
		console.warn("CONTACT_EMAIL is unset; legal and error pages will show an empty contact address.");
	}

	const rendered = await renderPublicPages(placeholderEnv);
	const assets: AssetFetcher = createAssetFetcher(PUBLIC_DIR, rendered);
	const env = createServerEnv(process.env, db, assets);

	const pending = new Set<Promise<unknown>>();
	const ctx: ExecutionContext = {
		props: {},
		waitUntil(promise: Promise<unknown>) {
			const tracked: Promise<unknown> = Promise.resolve(promise)
				.catch(() => undefined)
				.finally(() => {
					pending.delete(tracked);
				});
			pending.add(tracked);
		},
		passThroughOnException() {},
	};

	const answer = async (request: Request, ip: string): Promise<Response> => {
		const url = new URL(request.url);
		if (missing.length === 0 && (request.method === "GET" || request.method === "HEAD") && assets.has(url.pathname)) {
			const asset = await assets.fetch(request);
			return request.method === "HEAD" ? new Response(null, { status: asset.status, headers: asset.headers }) : asset;
		}
		return handlers.fetch(withClientIp(request, ip), env, ctx);
	};

	// Before anything is served: from here on every fetch and every mail socket reaches public addresses only.
	const own = missing.length === 0 ? { origin: env.PUBLIC_URL, answer: (request: Request) => answer(request, OWN_IP) } : undefined;
	globalThis.fetch = publicFetch({ own }) as unknown as typeof fetch;
	dialThrough((host) => publicAddressOf(host));

	const server = Bun.serve({
		port,
		hostname,
		async fetch(request, bunServer) {
			if (request.method === "GET" && new URL(request.url).pathname === "/healthz") return health(missing.length === 0);
			return answer(request, clientIpOf(request, bunServer.requestIP(request)?.address, clientIpHeader));
		},
	});

	const scheduled = (cron: string): Promise<void> => handlers.scheduled({ cron, scheduledTime: Date.now(), noRetry() {} } as ScheduledController, env);
	let sweptAt: number | null = null;
	let cronRunning = false;
	const tick = async (): Promise<void> => {
		if (cronRunning) return;
		cronRunning = true;
		try {
			const now = Date.now();
			if (sweepDue(sweptAt, now)) {
				sweptAt = now;
				await scheduled(SWEEP_CRON);
			}
			await scheduled(WATCH_CRON);
		} catch (error) {
			logFailure("cron_failed", error);
		} finally {
			cronRunning = false;
		}
	};
	// Once at the start too: a copy that was down at 03:17 sweeps as soon as it is up.
	void tick();
	const timer = setInterval(tick, WATCH_INTERVAL_MS);

	const shutdown = async () => {
		clearInterval(timer);
		server.stop();
		await Promise.race([Promise.allSettled([...pending]), new Promise((resolve) => setTimeout(resolve, SHUTDOWN_TIMEOUT_MS))]);
		db.close();
		process.exit(0);
	};
	process.on("SIGTERM", shutdown);
	process.on("SIGINT", shutdown);

	console.log(`Mailvalet listening on http://${hostname}:${port}`);
}

if (import.meta.main) {
	await start();
}
