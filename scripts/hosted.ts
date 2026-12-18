// Writes the hosted service's settings into wrangler.jsonc for one deploy run (.github/workflows/deploy.yml). They live in the
// repository's Actions variables and secrets, never in git. One that is missing or malformed stops the deploy, named but never
// printed: nothing is guessed, and nothing falls back to what the file holds for a copy. It never sees the Cloudflare token.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { applyEdits, type JSONPath, modify, parse } from "jsonc-parser";
import * as z from "zod";
import { isSiteAddress } from "../src/core/setup.ts";
import { domainName } from "../src/domains/names.ts";
import { AUTHSERV_ID } from "../src/mail/verified.ts";
import { TENANT } from "../src/mailboxes/oauth/places.ts";

const FILE = join(import.meta.dirname, "..", "wrangler.jsonc");
const FORMAT = { insertSpaces: false, tabSize: 4, eol: "\n" };

const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;
const HTTPS = z.url({ protocol: /^https$/ });
/** A dataset name the query script (scripts/metrics.ts) can put in SQL as it is. */
export const METRICS_DATASET = /^[a-z][a-z0-9_]{0,62}$/;
/** `*` for anyone, an address, or `*@domain`. */
const ALLOWED = z.union([z.literal("*"), z.email(), z.string().regex(/^\*@[^\s@,]+\.[^\s@,]+$/)]);

/** A set value, trimmed; blank reads as unset. */
const set = <T extends z.ZodType>(schema: T) => z.preprocess((value) => (typeof value === "string" ? value.trim() || undefined : value), schema);
/** Comma separated, each entry trimmed and taken by `ok`. */
const listOf = (ok: (entry: string) => boolean) => z.string().refine((value) => value.split(",").every((entry) => ok(entry.trim())));
const isDomain = (entry: string): boolean => domainName(entry) !== null;
/** `login host=authserv-id`, as `trustOf` (src/mail/verified.ts) takes it. */
const isTrustPair = (entry: string): boolean => {
	const [login, id, ...extra] = entry.toLowerCase().split("=");
	return HOST.test(login ?? "") && AUTHSERV_ID.test(id ?? "") && extra.length === 0;
};
const SWITCH = z.enum(["on", "off"]);
/** A daily limit: a positive whole number (src/guards/quota.ts). */
const DAILY = z.string().regex(/^[1-9][0-9]{0,8}$/);

/** Each setting, and what a value must look like. The optional ones may be unset. */
const SETTINGS = z.object({
	CLOUDFLARE_ACCOUNT_ID: set(z.string().regex(/^[0-9a-f]{32}$/)),
	D1_DATABASE_ID: set(z.guid()),
	PUBLIC_URL: set(HTTPS.refine(isSiteAddress)),
	CONTACT_EMAIL: set(z.email()),
	MAIL_FROM: set(z.email()),
	SMTP_HOST: set(z.string().regex(HOST)),
	OPERATOR: set(z.string().max(200).regex(/^[^\r\n]+$/)),
	SIGN_IN_ALLOW: set(z.string().refine((value) => value.split(",").every((one) => ALLOWED.safeParse(one.trim()).success))),
	SENTRY_DSN: set(HTTPS.optional()),
	PLACEMENT_REGION: set(z.string().regex(/^[a-z]+:[a-z0-9-]+$/).optional()),
	// The Workers Analytics Engine dataset the anonymous counts go to (src/core/metrics.ts). Unset: nothing is counted.
	METRICS_DATASET: set(z.string().regex(METRICS_DATASET).optional()),
	// Optional vars of src/core/env-keys.ts, each as the code reads it. Unset: the Worker's own default.
	TRUSTED_AUTHSERV_IDS: set(listOf(isTrustPair).optional()),
	PDF_TEXT: set(SWITCH.optional()),
	DAILY_CALLS: set(DAILY.optional()),
	DAILY_CALLS_ALL: set(DAILY.optional()),
	INBOX_DOMAINS: set(listOf(isDomain).optional()),
	INBOX_PROVISIONING: set(SWITCH.optional()),
	INBOX_SENDING: set(SWITCH.optional()),
	INBOX_MX: set(listOf(isDomain).optional()),
	INBOX_COPY_ROUTING: set(SWITCH.optional()),
	MICROSOFT_MAIL_TENANT: set(z.string().regex(TENANT).optional()),
});
export type Settings = z.output<typeof SETTINGS>;
/** Every setting the deploy takes, as .github/workflows/deploy.yml passes them. */
export const SETTING_NAMES = Object.keys(SETTINGS.shape) as (keyof Settings)[];

/** The settings in `env`, or the names of the ones that are missing and malformed. A value is never in what this answers. */
export function settingsOf(env: Record<string, string | undefined>): { settings: Settings } | { missing: string[]; malformed: string[] } {
	const read = SETTINGS.safeParse(env);
	if (read.success) return { settings: read.data };
	const names = [...new Set(read.error.issues.map((issue) => String(issue.path[0])))];
	const blank = (name: string): boolean => !env[name]?.trim();
	return { missing: names.filter(blank), malformed: names.filter((name) => !blank(name)) };
}

/** wrangler.jsonc as the hosted service deploys it: every comment and other line stays. */
export function hostedWrangler(text: string, settings: Settings): string {
	const config = parse(text) as { d1_databases: { binding: string }[] };
	const database = config.d1_databases.findIndex((one) => one.binding === "DB");
	if (database < 0) throw new Error("wrangler.jsonc has no D1 binding named DB");
	const { CLOUDFLARE_ACCOUNT_ID: _, D1_DATABASE_ID, PLACEMENT_REGION, METRICS_DATASET, ...vars } = settings;
	const changes: [JSONPath, unknown][] = [
		// The exact database, never one found by its name. The service answers only on its own domain, bound outside this file.
		[["d1_databases", database, "database_id"], D1_DATABASE_ID],
		// The workflow builds before the token is in reach, so the publish step builds nothing.
		[["build"], undefined],
		[["workers_dev"], false],
		[["preview_urls"], false],
		...(PLACEMENT_REGION ? [[["placement"], { region: PLACEMENT_REGION }] as [JSONPath, unknown]] : []),
		...(METRICS_DATASET ? [[["analytics_engine_datasets"], [{ binding: "METRICS", dataset: METRICS_DATASET }]] as [JSONPath, unknown]] : []),
		...Object.entries(vars)
			.filter((entry) => entry[1] !== undefined)
			.map(([name, value]): [JSONPath, unknown] => [["vars", name], value]),
	];
	return changes.reduce((edited, [path, value]) => applyEdits(edited, modify(edited, path, value, { formattingOptions: FORMAT })), text);
}

if (import.meta.main) {
	const read = settingsOf(process.env);
	if (!("settings" in read)) {
		for (const name of read.missing) console.error(`::error title=Missing deploy setting::${name} is not set under Settings, Secrets and variables, Actions.`);
		for (const name of read.malformed) console.error(`::error title=Malformed deploy setting::${name} does not look like what it must be.`);
		process.exit(1);
	}
	writeFileSync(FILE, hostedWrangler(readFileSync(FILE, "utf8"), read.settings));
	console.log(`wrangler.jsonc holds the hosted service's settings for this run: ${Object.keys(read.settings).filter((name) => read.settings[name as keyof Settings] !== undefined).join(", ")}.`);
}
