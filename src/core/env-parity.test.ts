// Every key of Env is told the same way everywhere a copy is set up: src/core/env-keys.ts says how, and each place is held to it.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { hostedWrangler, SETTING_NAMES, settingsOf } from "../../scripts/hosted.ts";
import { publicPages } from "../pages/public.tsx";
import { createServerEnv } from "../server/index.ts";
import { ENV_KEYS, type EnvName, namesOf } from "./env-keys.ts";

const read = (path: string): string => readFileSync(join(import.meta.dirname, "../..", path), "utf8");
const WRANGLER = read("wrangler.jsonc");
const DEV_VARS = read(".dev.vars.example");
const DEPLOY = read(".github/workflows/deploy.yml");
const NAMES = Object.keys(ENV_KEYS) as EnvName[];
const SETTABLE = [...namesOf("var"), ...namesOf("secret")];
/** What the hosted deploy takes that is not a key of Env: where it deploys, and how. */
const DEPLOY_ONLY = ["CLOUDFLARE_ACCOUNT_ID", "D1_DATABASE_ID", "PLACEMENT_REGION", "METRICS_DATASET"];
/** The hosted service keeps its allow list as an Actions variable, so scripts/hosted.ts writes it as a var. */
const HOSTED_AS_VAR: EnvName[] = ["SIGN_IN_ALLOW"];

const named = (text: string, name: string): boolean => new RegExp(`\\b${name}\\b`).test(text);

/** The keys of `export type Env = { ... }` as src/core/env.ts writes them. */
function envKeys(): string[] {
	const text = read("src/core/env.ts");
	const start = text.indexOf("export type Env = {");
	const body = text.slice(start, text.indexOf("\n};", start));
	return [...body.matchAll(/^\t([A-Z][A-Z0-9_]*)\??:/gm)].map((match) => match[1] ?? "");
}

test("env-keys.ts names every key of Env, and nothing else", () => {
	const keys = envKeys();
	expect(keys.length).toBeGreaterThan(30);
	expect([...NAMES].sort() as string[]).toEqual([...keys].sort());
});

test("the standalone server reads every var and secret it has from its environment, and has every key but the Worker's own", () => {
	const raw = Object.fromEntries(SETTABLE.map((name) => [name, `set-${name}`]));
	const env = createServerEnv(raw, {} as D1Database, {} as Fetcher) as unknown as Record<string, unknown>;
	expect(Object.keys(env).sort()).toEqual(NAMES.filter((name) => ENV_KEYS[name].server).sort());
	for (const name of SETTABLE.filter((one) => ENV_KEYS[one].server)) expect(env[name]).toBe(raw[name]);
});

test("wrangler.jsonc names every var and secret, binds every binding, and holds no secret in vars", () => {
	for (const name of SETTABLE) expect({ name, named: named(WRANGLER, name) }).toEqual({ name, named: true });
	const vars = Object.keys((Bun.JSONC.parse(WRANGLER) as { vars: Record<string, string> }).vars);
	expect(vars.filter((name) => ENV_KEYS[name as EnvName]?.kind !== "var")).toEqual([]);

	// The hosted file binds METRICS too, and keeps every other binding of the file a copy deploys.
	const taken = settingsOf({
		CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
		D1_DATABASE_ID: "01234567-89ab-cdef-0123-456789abcdef",
		PUBLIC_URL: "https://mail.example",
		CONTACT_EMAIL: "hi@mail.example",
		MAIL_FROM: "codes@mail.example",
		SMTP_HOST: "smtp.mail.example",
		OPERATOR: "Example",
		SIGN_IN_ALLOW: "*",
		METRICS_DATASET: "usage_counts",
	});
	if (!("settings" in taken)) throw new Error("settings did not read");
	const hosted = hostedWrangler(WRANGLER, taken.settings);
	for (const name of namesOf("binding")) expect({ name, bound: hosted.includes(`"${name}"`) }).toEqual({ name, bound: true });
});

test(".dev.vars.example names every var and secret the standalone server reads", () => {
	const lines = new Set([...DEV_VARS.matchAll(/^(?:# )?([A-Z][A-Z0-9_]*)=/gm)].map((match) => match[1]));
	expect(SETTABLE.filter((name) => ENV_KEYS[name].server && !lines.has(name))).toEqual([]);
});

test("the hosted deploy takes every var, takes no secret, and the workflow passes each setting it takes", () => {
	const keys = SETTING_NAMES.filter((name) => !DEPLOY_ONLY.includes(name));
	expect([...keys].sort() as string[]).toEqual([...namesOf("var"), ...HOSTED_AS_VAR].sort() as string[]);
	for (const name of SETTING_NAMES) {
		const passed = new RegExp(`^\\s+${name}: \\$\\{\\{ (?:vars|secrets)\\.${name} \\}\\}$`, "m").test(DEPLOY);
		expect({ name, passed }).toEqual({ name, passed: true });
	}
	for (const name of namesOf("secret").filter((one) => !HOSTED_AS_VAR.includes(one))) expect({ name, named: named(DEPLOY, name) }).toEqual({ name, named: false });
});

test("/docs#settings lists every var and secret with its kind", async () => {
	const html = await (await publicPages.request("/docs", {}, { PUBLIC_URL: "https://mail.example", CONTACT_EMAIL: "help@mail.example" })).text();
	expect(html).toContain('id="settings"');
	for (const name of SETTABLE) expect({ name, listed: html.includes(`<code>${name}</code>`) }).toEqual({ name, listed: true });
});
