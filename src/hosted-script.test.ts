// scripts/hosted.ts: which deploy settings stop a run, and what it writes into wrangler.jsonc.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { hostedWrangler, settingsOf } from "../scripts/hosted.ts";

const WRANGLER = readFileSync(join(import.meta.dirname, "../wrangler.jsonc"), "utf8");
const ENV = {
	CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
	D1_DATABASE_ID: "01234567-89ab-cdef-0123-456789abcdef",
	PUBLIC_URL: " https://mail.example ",
	CONTACT_EMAIL: "hi@mail.example",
	MAIL_FROM: "codes@mail.example",
	SMTP_HOST: "smtp.mail.example",
	OPERATOR: "Example LLC",
	SIGN_IN_ALLOW: "hi@mail.example, *@team.example",
};

test("settingsOf names what is missing and what is malformed, never a value", () => {
	expect(settingsOf({ ...ENV, MAIL_FROM: "  ", PUBLIC_URL: "http://mail.example", SIGN_IN_ALLOW: "*, nobody", SENTRY_DSN: "" })).toEqual({ missing: ["MAIL_FROM"], malformed: ["PUBLIC_URL", "SIGN_IN_ALLOW"] });
	expect(settingsOf({ ...ENV, OPERATOR: "two\nlines", PLACEMENT_REGION: "nowhere" })).toEqual({ missing: [], malformed: ["OPERATOR", "PLACEMENT_REGION"] });
	expect(settingsOf({ ...ENV, SIGN_IN_ALLOW: "*" })).toMatchObject({ settings: { SIGN_IN_ALLOW: "*", PUBLIC_URL: "https://mail.example" } });
});

test("hostedWrangler writes the settings and keeps every comment", () => {
	const read = settingsOf({ ...ENV, SENTRY_DSN: "https://key@errors.example/1", PLACEMENT_REGION: "aws:us-east-1" });
	if (!("settings" in read)) throw new Error("settings did not read");
	const written = hostedWrangler(WRANGLER, read.settings);
	const config = Bun.JSONC.parse(written) as Record<string, unknown> & { d1_databases: { database_id: string }[]; vars: Record<string, string> };
	expect(written).toContain("// global_fetch_strictly_public");
	expect(config.d1_databases[0]?.database_id).toBe(ENV.D1_DATABASE_ID);
	expect(config.build).toBeUndefined();
	expect(config).toMatchObject({ workers_dev: false, preview_urls: false, placement: { region: "aws:us-east-1" } });
	expect(config.vars).toEqual({ PUBLIC_URL: "https://mail.example", CONTACT_EMAIL: ENV.CONTACT_EMAIL, MAIL_FROM: ENV.MAIL_FROM, SMTP_HOST: ENV.SMTP_HOST, OPERATOR: ENV.OPERATOR, SIGN_IN_ALLOW: ENV.SIGN_IN_ALLOW, SENTRY_DSN: "https://key@errors.example/1" });
	expect(written).not.toContain(ENV.CLOUDFLARE_ACCOUNT_ID);
});

test("hostedWrangler binds the counts dataset only when one is named, and checks its name", () => {
	const named = settingsOf({ ...ENV, METRICS_DATASET: "usage_counts" });
	if (!("settings" in named)) throw new Error("settings did not read");
	const counted = Bun.JSONC.parse(hostedWrangler(WRANGLER, named.settings)) as { analytics_engine_datasets?: unknown; vars: Record<string, string> };
	expect(counted.analytics_engine_datasets).toEqual([{ binding: "METRICS", dataset: "usage_counts" }]);
	expect(counted.vars.METRICS_DATASET).toBeUndefined();
	const unnamed = settingsOf(ENV);
	if (!("settings" in unnamed)) throw new Error("settings did not read");
	expect((Bun.JSONC.parse(hostedWrangler(WRANGLER, unnamed.settings)) as { analytics_engine_datasets?: unknown }).analytics_engine_datasets).toBeUndefined();
	expect(settingsOf({ ...ENV, METRICS_DATASET: "x; DROP" })).toEqual({ missing: [], malformed: ["METRICS_DATASET"] });
});

test("the file a copy deploys binds no counts dataset", () => {
	expect((Bun.JSONC.parse(WRANGLER) as { analytics_engine_datasets?: unknown }).analytics_engine_datasets).toBeUndefined();
});
