// Draws the public pages into public/ (built, not committed) with what this copy is told about itself: the vars of
// wrangler.jsonc, and for the ones it leaves empty process env or a developer's .dev.vars. The pages read only those, never
// a secret or a session, so every visitor gets the same file.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseEnv } from "node:util";
import type { Env } from "../src/core/env.ts";
import { isSiteAddress } from "../src/core/setup.ts";
import { PUBLIC_PAGES, publicPages } from "../src/pages/public.tsx";

const ROOT = join(import.meta.dirname, "..");
const DEV_VARS = join(ROOT, ".dev.vars");
const PAGE_VARS = ["PUBLIC_URL", "CONTACT_EMAIL", "OPERATOR", "DAILY_CALLS", "DAILY_CALLS_ALL", "SENTRY_DSN", "INBOX_DOMAINS", "INBOX_PROVISIONING"] as const;

type Vars = Partial<Record<(typeof PAGE_VARS)[number], string>>;
const config = Bun.JSONC.parse(readFileSync(join(ROOT, "wrangler.jsonc"), "utf8")) as { vars: Vars; analytics_engine_datasets?: { binding: string }[] };
const { vars } = config;
/** Stands for the counts binding (src/core/metrics.ts) the deploy adds, so /privacy says what the Worker counts. Pages write nothing. */
const COUNTED: AnalyticsEngineDataset = { writeDataPoint: () => {} };
const local = (existsSync(DEV_VARS) ? parseEnv(readFileSync(DEV_VARS, "utf8")) : {}) as Vars;
const env = Object.fromEntries(
	PAGE_VARS.flatMap((name) => {
		const value = vars[name] || process.env[name] || local[name];
		return value ? [[name, value]] : [];
	}),
) as Partial<Env>;
if (config.analytics_engine_datasets?.some((dataset) => dataset.binding === "METRICS")) env.METRICS = COUNTED;

const SAYS = "Set it under vars in wrangler.jsonc (on your own machine: in .dev.vars). README, Host your own.";
if (!isSiteAddress(env.PUBLIC_URL)) throw new Error(`PUBLIC_URL must be this copy's address, like https://mail.example.com with nothing after the host. ${SAYS}`);
if (!env.CONTACT_EMAIL) throw new Error(`CONTACT_EMAIL is not set. ${SAYS}`);

for (const page of PUBLIC_PAGES) {
	const answer = await publicPages.request(page.path, {}, env);
	if (!answer.ok) throw new Error(`${page.path} answered ${answer.status}`);
	const dest = join(ROOT, "public", page.file);
	mkdirSync(dirname(dest), { recursive: true });
	writeFileSync(dest, await answer.text());
}
