// Interactive terminal setup: configures wrangler.jsonc, makes the TOKEN_KEY and AUTH_SECRET the Worker lacks, ensures D1, uploads
// secrets, and deploys. A second run keeps the keys the Worker has: `--rotate` makes both anew.
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { cancel, confirm, intro, isCancel, log, note, outro, password, text } from "@clack/prompts";
import { applyEdits, modify } from "jsonc-parser";
import { isSiteAddress } from "../src/core/setup.ts";
import { askBotToken } from "./telegram.ts";

const ROOT = join(import.meta.dirname, "..");
const WRANGLER_PATH = join(ROOT, "wrangler.jsonc");
const D1_NAME = "mailvalet";
const WRANGLER_FORMAT = { insertSpaces: false, tabSize: 4, eol: "\n" };
/** What wrangler says of a Worker that was never deployed (wrangler 4): it has no secrets yet. */
const NO_WORKER = /Worker "[^"]*" not found|\b10007\b|script_not_found/i;
const KEYS = ["TOKEN_KEY", "AUTH_SECRET"] as const;
type Key = (typeof KEYS)[number];

export type SetupVars = {
	PUBLIC_URL: string;
	CONTACT_EMAIL: string;
	MAIL_FROM: string;
	SMTP_HOST: string;
	OPERATOR: string;
};

/** Generates base64-encoded random secrets matching src/core/setup.ts requirements. */
export function generateSecrets(): { TOKEN_KEY: string; AUTH_SECRET: string } {
	return {
		TOKEN_KEY: randomBytes(32).toString("base64"),
		AUTH_SECRET: randomBytes(48).toString("base64"),
	};
}

/** Sets each value in the top-level `vars` of wrangler.jsonc, whatever it holds, and leaves every comment and other line as it is. */
export function applySetupVars(wranglerText: string, nextVars: Partial<SetupVars>): string {
	let text = wranglerText;
	for (const [name, value] of Object.entries(nextVars)) {
		if (value === undefined) continue;
		text = applyEdits(text, modify(text, ["vars", name], value, { formattingOptions: WRANGLER_FORMAT }));
	}
	return text;
}

/** The names in the answer of `wrangler secret list`. */
export function secretNames(listed: string): string[] {
	const list = JSON.parse(listed.slice(listed.indexOf("["), listed.lastIndexOf("]") + 1)) as { name?: unknown }[];
	return list.map((item) => item.name).filter((name): name is string => typeof name === "string");
}

/** Which of TOKEN_KEY and AUTH_SECRET this run makes: the ones the Worker lacks, or both with `--rotate`. */
export function keysToMake(existing: ReadonlySet<string>, rotate: boolean): Key[] {
	return KEYS.filter((name) => rotate || !existing.has(name));
}

function runCommand(cmd: string[], stdinText?: string): string {
	if (stdinText === undefined) {
		const result = Bun.spawnSync(cmd, { cwd: ROOT, stdin: "inherit", stdout: "inherit", stderr: "inherit" });
		if (result.exitCode !== 0) throw new Error(`Command failed (${result.exitCode}): ${cmd.join(" ")}`);
		return "";
	}
	const result = Bun.spawnSync(cmd, {
		cwd: ROOT,
		stdin: new TextEncoder().encode(stdinText),
		stdout: "pipe",
		stderr: "inherit",
	});
	if (result.exitCode !== 0) throw new Error(`Command failed (${result.exitCode}): ${cmd.join(" ")}`);
	return result.stdout ? new TextDecoder().decode(result.stdout) : "";
}

function listD1Names(): string[] {
	const result = Bun.spawnSync(["bunx", "wrangler", "d1", "list", "--json"], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
	if (result.exitCode !== 0) return [];
	try {
		const list = JSON.parse(new TextDecoder().decode(result.stdout)) as { name?: string }[];
		return list.map((item) => item.name).filter((name): name is string => typeof name === "string");
	} catch {
		return [];
	}
}

/** The secrets the Worker holds. Stops when wrangler cannot tell: a guess of "none" would replace keys that seal stored passwords. */
function workerSecrets(): Set<string> {
	const result = Bun.spawnSync(["bunx", "wrangler", "secret", "list", "--format", "json"], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
	const said = new TextDecoder().decode(result.stdout);
	if (result.exitCode === 0) return new Set(secretNames(said));
	const failure = `${said}\n${new TextDecoder().decode(result.stderr)}`;
	if (NO_WORKER.test(failure)) return new Set();
	throw new Error(`Could not read the Worker's secrets. Check \`bunx wrangler whoami\`, then run setup again.\n${failure.trim()}`);
}

/** The flags of a run. One it does not know stops it: `--dryrun` must not deploy. */
export function flagsOf(args: string[]): { dryRun: boolean; rotate: boolean } {
	const { values } = parseArgs({ args, options: { "dry-run": { type: "boolean", default: false }, rotate: { type: "boolean", default: false } }, strict: true });
	return { dryRun: values["dry-run"], rotate: values.rotate };
}

/** The answer, or the run ends at once: a prompt left with Ctrl+C changes nothing. */
function answered<T>(answer: T): Exclude<T, symbol> {
	if (isCancel(answer)) {
		cancel("Nothing was changed.");
		process.exit(0);
	}
	return answer as Exclude<T, symbol>;
}

/** A typed line, trimmed. `fallback` is taken when nothing is typed; `say` tells why an answer is not taken. */
async function ask(message: string, fallback = "", say?: (typed: string) => string | undefined): Promise<string> {
	const typed = await text({ message, placeholder: fallback || undefined, defaultValue: fallback, validate: say && ((value) => say((value ?? "").trim() || fallback)) });
	return answered(typed).trim();
}

async function main(): Promise<void> {
	const { dryRun, rotate } = flagsOf(process.argv.slice(2));
	intro(dryRun ? "Mailvalet setup (dry run)" : "Mailvalet setup");
	const publicUrl = await ask("PUBLIC_URL (https://..., or http://localhost:8787)", "", (typed) => (isSiteAddress(typed) ? undefined : "Enter a clean origin with no path, like https://mail.example.com"));
	const contactEmail = await ask("CONTACT_EMAIL (shown on docs and legal pages)", "", (typed) => (typed ? undefined : "CONTACT_EMAIL is required."));
	const mailFrom = await ask("MAIL_FROM (sender address for sign-in codes, optional)");
	const smtpHost = mailFrom ? await ask("SMTP_HOST (TLS port 465 server for MAIL_FROM)") : "";
	const smtpPassword = mailFrom && smtpHost ? answered(await password({ message: "SMTP_PASSWORD (optional if using Google/GitHub only)" })).trim() : "";
	const operator = await ask("OPERATOR (shown on /privacy and /terms, optional)");
	const signInAllow = await ask("SIGN_IN_ALLOW (emails, *@domain, or * for anyone)", contactEmail);
	// Telegram posts only to https (src/telegram/bot.ts).
	const telegramToken = publicUrl.startsWith("https://") && answered(await confirm({ message: "Connect a Telegram bot for alerts and approvals? (optional)", initialValue: false })) ? await askBotToken() : "";

	const nextVars: SetupVars = { PUBLIC_URL: publicUrl, CONTACT_EMAIL: contactEmail, MAIL_FROM: mailFrom, SMTP_HOST: smtpHost, OPERATOR: operator };
	const updated = applySetupVars(readFileSync(WRANGLER_PATH, "utf8"), nextVars);

	if (dryRun) {
		const keys = rotate ? "new TOKEN_KEY and AUTH_SECRET" : "the TOKEN_KEY and AUTH_SECRET the Worker lacks";
		outro(`Dry run complete. Would update wrangler.jsonc vars, ensure D1 database '${D1_NAME}', upload secrets (${keys}, SIGN_IN_ALLOW${smtpPassword ? ", SMTP_PASSWORD" : ""}${telegramToken ? ", TELEGRAM_BOT_TOKEN" : ""}), and run \`bun run deploy\`.`);
		return;
	}

	const existing = workerSecrets();
	const making = keysToMake(existing, rotate);
	for (const name of KEYS) if (!making.includes(name)) log.info(`Keeping the Worker's ${name}.`);
	if (rotate && existing.has("TOKEN_KEY")) {
		log.warn("--rotate replaces TOKEN_KEY: every connected mailbox must be connected again. A new AUTH_SECRET signs everyone out.");
		if ((await ask("Type rotate to go on")) !== "rotate") throw new Error("Nothing was changed.");
	}
	const made = generateSecrets();
	if (making.includes("TOKEN_KEY")) {
		note(made.TOKEN_KEY, "TOKEN_KEY: back this up offline; losing it requires reconnecting all mailboxes");
		let saved = false;
		while (!saved) saved = answered(await confirm({ message: "Have you saved TOKEN_KEY safely?", initialValue: false }));
	}

	writeFileSync(WRANGLER_PATH, updated);
	log.success("Updated wrangler.jsonc.");

	if (!listD1Names().includes(D1_NAME)) {
		log.step(`Creating D1 database '${D1_NAME}'...`);
		runCommand(["bunx", "wrangler", "d1", "create", D1_NAME]);
	}

	const secrets: [string, string][] = [
		...making.map((name): [string, string] => [name, made[name]]),
		["SIGN_IN_ALLOW", signInAllow],
		...(smtpPassword ? ([["SMTP_PASSWORD", smtpPassword]] as [string, string][]) : []),
		...(telegramToken ? ([["TELEGRAM_BOT_TOKEN", telegramToken]] as [string, string][]) : []),
	];
	for (const [name, value] of secrets) {
		log.step(`Uploading secret ${name}...`);
		runCommand(["bunx", "wrangler", "secret", "put", name], value);
	}

	log.step("Building panel, applying D1 migrations, and deploying Worker...");
	runCommand(["bun", "run", "deploy"]);
	outro(telegramToken ? "Deployed. To connect your chat, open Settings in the panel and choose Connect under Telegram." : "Deployed.");
}

if (import.meta.main) {
	await main();
}
