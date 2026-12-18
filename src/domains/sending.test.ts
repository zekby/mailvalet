// Setting how an own domain's inboxes send: an SMTP login tried once at the exact host typed over TLS and kept sealed, a login the
// server refuses at a send stopping the domain's sending, a Resend key, the test mail, and going back to this copy's Cloudflare.
import { afterEach, beforeEach, expect, test } from "bun:test";
import type { Env } from "../core/env.ts";
import { smtpTransport, type Submit } from "../gate/carriers/smtp.ts";
import type { SmtpLogin } from "../imap/smtp.ts";
import { MailServerError } from "../mail/server.ts";
import { addUser, createD1, type Shim } from "../testing/d1.ts";
import { testEnv } from "../testing/mcp.ts";
import { RESEND_TEST_KEY, type ResendFake, resendFake } from "../testing/resend.ts";
import { openCarrier, sealCarrier } from "./config.ts";
import { dropSending, type Probe, setSending, testSending } from "./sending.ts";
import { setProvider } from "./setup.ts";
import { addDomain } from "./store.ts";

const NOW = 1_800_000_000;
const USER = "u1";
const SMTP = { kind: "smtp" as const, host: "Smtp.Example.com", port: 465 as const, user: "bot@agents.example.com", password: "app-password" };
let db: Shim;
let env: Env;
let id: string;
let resend: ResendFake;
let logins: SmtpLogin[];
const real = globalThis.fetch;
const probe: Probe = async (login) => {
	logins.push(login);
};

beforeEach(async () => {
	db = createD1();
	addUser(db, USER);
	env = testEnv(db);
	const added = await addDomain(env, USER, "agents.example.com", NOW);
	id = "id" in added ? added.id : "";
	db.sqlite.prepare("UPDATE inbox_domain SET ownership = 'verified', provider = 'relay' WHERE id = ?1").run(id);
	logins = [];
	resend = resendFake();
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => resend.handle(new Request(input, init)) ?? new Response(null, { status: 404 })) as typeof fetch;
});

afterEach(() => {
	globalThis.fetch = real;
});

const state = () => db.sqlite.prepare("SELECT carrier, sending, carrier_enc AS sealed FROM inbox_domain WHERE id = ?1").get(id) as { carrier: string; sending: string; sealed: string | null };

test("an SMTP login is tried once at the exact host typed, over TLS on its port, then kept sealed and the domain sends", async () => {
	expect(await setSending(env, USER, id, SMTP, NOW, probe)).toEqual({ ready: true });
	expect(logins).toEqual([{ smtp: { host: "smtp.example.com", port: 465, secure: true }, user: SMTP.user, secret: { pass: SMTP.password }, ehlo: "mailvalet.test" }]);
	expect(state()).toMatchObject({ carrier: "smtp", sending: "ready" });
	expect(state().sealed).not.toContain(SMTP.password);
	expect(await openCarrier(env, id, state().sealed)).toEqual({ ...SMTP, host: "smtp.example.com" });
	await setSending(env, USER, id, { ...SMTP, port: 587 }, NOW, probe);
	expect(logins[1]?.smtp).toEqual({ host: "smtp.example.com", port: 587, secure: false });
});

test("a host that is no host name, a refused login and a server that does not answer keep nothing", async () => {
	for (const host of ["192.0.2.25", "localhost", "smtp.example.com:25", "smtp.example"]) expect(await setSending(env, USER, id, { ...SMTP, host }, NOW, probe)).toMatchObject({ error: "bad_host" });
	expect(logins).toEqual([]);
	const refusing: Probe = async () => {
		throw Object.assign(new Error("Invalid login"), { code: "EAUTH", responseCode: 535 });
	};
	expect(await setSending(env, USER, id, SMTP, NOW, refusing)).toMatchObject({ error: "refused" });
	const silent: Probe = async () => {
		throw Object.assign(new Error("timeout"), { code: "ETIMEDOUT" });
	};
	expect(await setSending(env, USER, id, SMTP, NOW, silent)).toMatchObject({ error: "unreachable" });
	expect(state()).toEqual({ carrier: "cloudflare", sending: "off", sealed: null });
	expect(await setSending(env, USER, id, { kind: "cloudflare" }, NOW, probe)).toMatchObject({ error: "not_cloudflare" });
});

test("a login the server refuses at a send stops the domain's sending, and is no reconnect of a mailbox", async () => {
	await setSending(env, USER, id, SMTP, NOW, probe);
	const sealed = state().sealed;
	if (!sealed) throw new Error("not kept");
	const config = await openCarrier(env, id, sealed);
	if (config?.kind !== "smtp") throw new Error("not kept");
	const seen: SmtpLogin[] = [];
	const refusing: Submit = async (login) => {
		seen.push(login);
		throw Object.assign(new Error("Invalid login"), { code: "EAUTH", responseCode: 535 });
	};
	const out = { from: "bot@agents.example.com", to: ["a@shop.example"], cc: [], bcc: [], subject: "Hi", text: "Hello", html: null, headers: {}, files: [] };
	const failed = await smtpTransport(env, id, config, sealed, refusing)
		.send(out)
		.catch((error: unknown) => error);
	expect(failed).toBeInstanceOf(MailServerError);
	expect(failed).toMatchObject({ fault: "method", type: "carrierRefused" });
	expect(seen[0]?.smtp.host).toBe("smtp.example.com");
	expect(state().sending).toBe("off");
	expect(db.sqlite.prepare("SELECT outcome FROM domain_operation WHERE domain_id = ?1 ORDER BY id DESC LIMIT 1").get(id)).toEqual({ outcome: "refused" });
	// Refusal of a replaced login leaves the newer ready carrier on.
	await setSending(env, USER, id, { ...SMTP, password: "next-password" }, NOW, probe);
	const stale = await smtpTransport(env, id, config, sealed, refusing)
		.send(out)
		.catch((error: unknown) => error);
	expect(stale).toMatchObject({ fault: "method", type: "carrierRefused" });
	expect(state().sending).toBe("ready");
	expect(db.sqlite.prepare("SELECT count(*) AS n FROM domain_operation WHERE domain_id = ?1 AND outcome = 'refused'").get(id)).toEqual({ n: 1 });
});

test("a Resend key must reach the domain in that account; the test mail goes to the person and sets sending ready", async () => {
	expect(await setSending(env, USER, id, { kind: "resend" }, NOW)).toMatchObject({ error: "no_key" });
	expect(await setSending(env, USER, id, { kind: "resend", key: "re_wrongkey_0123456789" }, NOW)).toMatchObject({ error: "provider_refused" });
	resend.verified = false;
	expect(await setSending(env, USER, id, { kind: "resend", key: RESEND_TEST_KEY }, NOW)).toEqual({ ready: false });
	expect(state()).toMatchObject({ carrier: "resend", sending: "off" });
	// The domain's mail comes through a relay: Resend sends only, so it asks for no MX of its own.
	expect(resend.domains[0]?.capabilities).toEqual({ receiving: "disabled", sending: "enabled" });
	expect(await testSending(env, USER, "me@example.com", id, NOW)).toEqual({ sent: true });
	expect(resend.sent).toMatchObject([{ from: "test@agents.example.com", to: ["me@example.com"], subject: "Mailvalet sending test" }]);
	expect(state().sending).toBe("ready");
	resend.sendFails = 403;
	expect(await testSending(env, USER, "me@example.com", id, NOW)).toMatchObject({ error: "failed", said: "Resend did not take the domain's key." });
	expect(state().sending).toBe("off");
	expect(await testSending({ ...env, INBOX_SENDING: "off" }, USER, "me@example.com", id, NOW)).toMatchObject({ error: "not_ready" });
});

test("Resend as provider and carrier: both on there, and sending ready once its sending records are, while receiving still waits", async () => {
	await setProvider(env, USER, id, { provider: "resend", key: RESEND_TEST_KEY }, NOW);
	expect(resend.domains[0]?.capabilities).toEqual({ receiving: "enabled", sending: "disabled" });
	resend.receives = false;
	resend.verified = false;
	expect(await setSending(env, USER, id, { kind: "resend" }, NOW)).toEqual({ ready: false });
	expect(resend.domains[0]?.capabilities).toEqual({ receiving: "enabled", sending: "enabled" });
	resend.verified = true;
	expect(await setSending(env, USER, id, { kind: "resend" }, NOW)).toEqual({ ready: true });
	expect(state()).toMatchObject({ carrier: "resend", sending: "ready" });
	expect(resend.seen.filter((one) => one.startsWith("POST /domains/"))).toEqual([]);
});

test("going back to this copy's Cloudflare forgets the login, and a domain not yet proven sends no test", async () => {
	await setSending(env, USER, id, SMTP, NOW, probe);
	expect(await dropSending(db, USER, id, NOW)).toBe(true);
	expect(state()).toEqual({ carrier: "cloudflare", sending: "off", sealed: null });
	expect(await dropSending(db, "u2", id, NOW)).toBe(false);
	await setSending(env, USER, id, SMTP, NOW, probe);
	db.sqlite.prepare("UPDATE inbox_domain SET ownership = 'pending' WHERE id = ?1").run(id);
	expect(await testSending(env, USER, "me@example.com", id, NOW)).toMatchObject({ error: "not_ready" });
});

test("a concurrent carrier change during a test send is not marked ready by the old send", async () => {
	resend.verified = false;
	await setSending(env, USER, id, { kind: "resend", key: RESEND_TEST_KEY }, NOW);
	const replacement = await sealCarrier(env, id, { kind: "resend", key: RESEND_TEST_KEY, domainId: "rd2", records: [] });
	const wrapped = globalThis.fetch;
	let swapped = false;
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = new Request(input, init);
		const url = new URL(request.url);
		const response = await wrapped(request);
		if (!swapped && request.method === "POST" && url.pathname === "/emails") {
			swapped = true;
			db.sqlite.prepare("UPDATE inbox_domain SET carrier_enc = ?2, sending = 'off' WHERE id = ?1").run(id, replacement);
		}
		return response;
	}) as typeof fetch;
	expect(await testSending(env, USER, "me@example.com", id, NOW)).toEqual({ sent: true });
	expect(swapped).toBe(true);
	expect(state()).toMatchObject({ sending: "off", sealed: replacement });
});
