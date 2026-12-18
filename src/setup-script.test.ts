// scripts/setup.ts: the parts of `bun run setup` that decide what is written and which keys are made.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { applySetupVars, flagsOf, generateSecrets, keysToMake, secretNames } from "../scripts/setup.ts";
import { notSetUp } from "./core/setup.ts";

const WRANGLER = readFileSync(join(import.meta.dirname, "../wrangler.jsonc"), "utf8");
const DESCRIPTION_MAX = 199;
const varsOf =(text: string): Record<string, string> => (Bun.JSONC.parse(text) as { vars: Record<string, string> }).vars;

test("generateSecrets makes keys a copy counts as set up", () => {
	const secrets = generateSecrets();
	expect(Buffer.from(secrets.TOKEN_KEY, "base64").length).toBe(32);
	expect(secrets.AUTH_SECRET.length).toBeGreaterThanOrEqual(32);
	expect(notSetUp({ PUBLIC_URL: "https://mail.example", ...secrets })).toEqual([]);
});

test("applySetupVars sets vars and keeps every comment of wrangler.jsonc", () => {
	const updated = applySetupVars(WRANGLER, { PUBLIC_URL: "https://mail.example", CONTACT_EMAIL: "hi@mail.example" });
	expect(updated).toContain("// global_fetch_strictly_public");
	expect(updated).toContain("// Secrets are never here");
	expect(varsOf(updated)).toEqual({ PUBLIC_URL: "https://mail.example", CONTACT_EMAIL: "hi@mail.example", MAIL_FROM: "", SMTP_HOST: "", OPERATOR: "" });
	expect(updated.replace('"PUBLIC_URL": "https://mail.example"', '"PUBLIC_URL": ""').replace('"CONTACT_EMAIL": "hi@mail.example"', '"CONTACT_EMAIL": ""')).toBe(WRANGLER);
});

test("applySetupVars writes and replaces values that hold $ and }", () => {
	const hard = { CONTACT_EMAIL: "a$&b}c$1@mail.example", OPERATOR: "Curly } and $' {LLC} \"quoted\"" };
	const first = applySetupVars(WRANGLER, { PUBLIC_URL: "https://mail.example", ...hard });
	expect(varsOf(first)).toEqual({ PUBLIC_URL: "https://mail.example", MAIL_FROM: "", SMTP_HOST: "", ...hard });

	// A second run over a file whose values already hold them.
	const second = applySetupVars(first, { OPERATOR: "$& again }" });
	expect(varsOf(second)).toEqual({ PUBLIC_URL: "https://mail.example", MAIL_FROM: "", SMTP_HOST: "", CONTACT_EMAIL: hard.CONTACT_EMAIL, OPERATOR: "$& again }" });
	expect(second).toContain("// global_fetch_strictly_public");

	expect(Bun.JSONC.parse(applySetupVars('{\n\t"name": "x"\n}\n', { PUBLIC_URL: "https://a.example" }))).toEqual({ name: "x", vars: { PUBLIC_URL: "https://a.example" } });
});

test("the Deploy to Cloudflare page gets words for every setting, with nothing it reads as a tag", () => {
	const read = (name: string): string => readFileSync(join(import.meta.dirname, "..", name), "utf8");
	const { bindings } = (JSON.parse(read("package.json")) as { cloudflare: { bindings: Record<string, { description: string }> } }).cloudflare;
	const secrets = [...read(".dev.vars.example").matchAll(/^([A-Z_][A-Z0-9_]*)=/gm)].map((line) => line[1]);
	expect(Object.keys(bindings).sort()).toEqual([...Object.keys(varsOf(WRANGLER)), ...secrets].sort());
	// The page takes `<worker name>` for a tag and shows nothing in its place.
	for (const { description } of Object.values(bindings)) expect(description).toMatch(/^[^<>]*\S[^<>]*$/);
	// Measured on the page: it shows a description of 199 characters and drops one of 200 whole.
	expect(Object.keys(bindings).filter((name) => (bindings[name]?.description.length ?? 0) > DESCRIPTION_MAX)).toEqual([]);
	// The page lets no field stay empty, so no description may say one can.
	for (const { description } of Object.values(bindings)) expect(description).not.toMatch(/stay empty|leave empty/i);
});

test("setup keeps the keys a Worker has, and makes both only when told to rotate", () => {
	expect(secretNames('[\n  { "name": "TOKEN_KEY", "type": "secret_text" },\n  { "name": "SIGN_IN_ALLOW", "type": "secret_text" }\n]\n')).toEqual(["TOKEN_KEY", "SIGN_IN_ALLOW"]);
	expect(secretNames("[]")).toEqual([]);

	expect(keysToMake(new Set(), false)).toEqual(["TOKEN_KEY", "AUTH_SECRET"]);
	expect(keysToMake(new Set(["TOKEN_KEY", "SIGN_IN_ALLOW"]), false)).toEqual(["AUTH_SECRET"]);
	expect(keysToMake(new Set(["TOKEN_KEY", "AUTH_SECRET"]), false)).toEqual([]);
	expect(keysToMake(new Set(["TOKEN_KEY", "AUTH_SECRET"]), true)).toEqual(["TOKEN_KEY", "AUTH_SECRET"]);
});

test("setup knows its flags and stops at one it does not know", () => {
	expect(flagsOf([])).toEqual({ dryRun: false, rotate: false });
	expect(flagsOf(["--dry-run", "--rotate"])).toEqual({ dryRun: true, rotate: true });
	expect(() => flagsOf(["--dryrun"])).toThrow();
});
