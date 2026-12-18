// What stops an own domain's SMTP sending: only a login the server turns down. A recipient or mail it refuses, like Cloudflare Email
// Sending on Workers Free turning away an address that is no verified destination, or a sign-in answered "not now", fails that send
// and leaves sending on. The errors are shaped as nodemailer throws them.
import { beforeEach, expect, test } from "bun:test";
import type { Env } from "../../core/env.ts";
import { openCarrier, type SmtpConfig } from "../../domains/config.ts";
import { type Probe, setSending } from "../../domains/sending.ts";
import { addDomain } from "../../domains/store.ts";
import { MailServerError } from "../../mail/server.ts";
import { addUser, createD1, type Shim } from "../../testing/d1.ts";
import { testEnv } from "../../testing/mcp.ts";
import type { Outbound } from "./message.ts";
import { smtpTransport, type Submit } from "./smtp.ts";

const NOW = 1_800_000_000;
const USER = "u1";
const CLOUDFLARE = { kind: "smtp" as const, host: "smtp.mx.cloudflare.net", port: 465 as const, user: "api_token", password: "cloudflare-api-token" };
const OUT: Outbound = { from: "bot@agents.example.com", to: ["stranger@shop.example"], cc: [], bcc: [], subject: "Hi", text: "Hello", html: null, headers: {}, files: [] };
const signsIn: Probe = async () => undefined;

let db: Shim;
let env: Env;
let id: string;
let config: SmtpConfig;
let sealed: string;

beforeEach(async () => {
	db = createD1();
	addUser(db, USER);
	env = testEnv(db);
	const added = await addDomain(env, USER, "agents.example.com", NOW);
	id = "id" in added ? added.id : "";
	db.sqlite.prepare("UPDATE inbox_domain SET ownership = 'verified', provider = 'relay' WHERE id = ?1").run(id);
	expect(await setSending(env, USER, id, CLOUDFLARE, NOW, signsIn)).toEqual({ ready: true });
	sealed = (db.sqlite.prepare("SELECT carrier_enc AS sealed FROM inbox_domain WHERE id = ?1").get(id) as { sealed: string }).sealed;
	const opened = await openCarrier(env, id, sealed);
	if (opened?.kind !== "smtp") throw new Error("not kept");
	config = opened;
});

/** One send whose server answers with `thrown`, and what the carrier threw. */
async function sendThrowing(thrown: Record<string, unknown>): Promise<unknown> {
	const submit: Submit = async () => {
		throw Object.assign(new Error(String(thrown.message)), thrown);
	};
	return smtpTransport(env, id, config, sealed, submit)
		.send(OUT)
		.catch((error: unknown) => error);
}

const sending = (): string => (db.sqlite.prepare("SELECT sending FROM inbox_domain WHERE id = ?1").get(id) as { sending: string }).sending;
const refusals = (): unknown => db.sqlite.prepare("SELECT count(*) AS n FROM domain_operation WHERE domain_id = ?1 AND outcome = 'refused'").get(id);

test("a recipient or mail the server refuses fails the send and leaves the domain's sending on", async () => {
	const refused = [
		// Workers Free: a recipient that is no verified destination, at RCPT TO.
		{ message: "Can't send mail - all recipients were rejected", code: "EENVELOPE", response: "550 5.7.1 Recipient not allowed", responseCode: 550, command: "RCPT TO" },
		// Workers Free: DATA after a refused recipient refuses the whole mail.
		{ message: "Message failed", code: "EMESSAGE", response: "554 5.7.1 Transaction failed", responseCode: 554, command: "DATA" },
		{ message: "Data command failed", code: "EENVELOPE", response: "554 5.7.1 Transaction failed", responseCode: 554, command: "DATA" },
		{ message: "Mail command failed", code: "EENVELOPE", response: "451 4.7.1 Sending rate or daily sending limit exceeded", responseCode: 451, command: "MAIL FROM" },
	];
	for (const thrown of refused) {
		const failed = await sendThrowing(thrown);
		expect(failed).toBeInstanceOf(MailServerError);
		expect(failed).toMatchObject({ fault: "method", type: thrown.code });
		expect(sending()).toBe("ready");
	}
	expect(refusals()).toEqual({ n: 0 });
});

test("a sign-in answered with a 4xx is the server busy, not the login refused", async () => {
	const failed = await sendThrowing({ message: "Invalid login", code: "EAUTH", response: "454 4.7.0 Cannot authenticate now", responseCode: 454, command: "AUTH PLAIN" });
	expect(failed).toMatchObject({ fault: "unreachable" });
	expect(sending()).toBe("ready");
	expect(refusals()).toEqual({ n: 0 });
});

test("a login the server turns down still stops the domain's sending", async () => {
	const failed = await sendThrowing({ message: "Invalid login", code: "EAUTH", response: "535 5.7.8 Authentication failed", responseCode: 535, command: "AUTH PLAIN" });
	expect(failed).toMatchObject({ fault: "method", type: "carrierRefused" });
	expect(sending()).toBe("off");
	expect(refusals()).toEqual({ n: 1 });
});
