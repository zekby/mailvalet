// The person's notices: a webhook only on a public https host, every post signed with Standard Webhooks and naming ids only, its
// secret sealed, and the mail switches holding back mail while Telegram and the webhook go on.
import { afterEach, expect, test } from "bun:test";
import { Webhook } from "standardwebhooks";
import { noticeAsk } from "../asks/notice.ts";
import { asksOf } from "../asks/store.ts";
import type { Mail } from "../mail/send.ts";
import { needsReconnect } from "../mailboxes/reconnect.ts";
import { NOW, type Rig, rig, USER } from "../testing/mcp.ts";
import { hookUrl, tellHook } from "./hook.ts";
import { hookOf, mailSwitches, setHook, setMailSwitches } from "./settings.ts";

const HOOK = "https://hooks.example.com/mailvalet";
const SUBJECT = "Quarterly numbers";
const TO = "ada@there.example";

type Post = { url: string; init: RequestInit };
let restore: (() => void) | null = null;

afterEach(() => {
	restore?.();
	restore = null;
});

/** Catches posts to the webhook's host; every other fetch goes on to the fake mail server. */
function catchPosts(): Post[] {
	const posts: Post[] = [];
	const before = globalThis.fetch;
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = input instanceof Request ? input.url : String(input);
		if (!url.startsWith("https://hooks.example.com/")) return before(input, init);
		posts.push({ url, init: init ?? {} });
		return new Response(null, { status: 204 });
	}) as typeof fetch;
	restore = () => {
		globalThis.fetch = before;
	};
	return posts;
}

const mails = () => {
	const sent: Mail[] = [];
	return { sent, send: async (mail: Mail) => void sent.push(mail) };
};

async function waitingAsk(r: Rig) {
	const draft = String((await r.call("draft_mail", { mailbox: r.mailbox, to: [TO], subject: SUBJECT, body: "Body" })).draft);
	await r.call("send_mail", { mailbox: r.mailbox, draft });
	const ask = (await asksOf(r.db, USER))[0];
	if (!ask) throw new Error("no ask");
	return ask;
}

test("a webhook address is https on a public host name, with no login or odd port", () => {
	expect(hookUrl(` ${HOOK} `)).toBe(HOOK);
	for (const bad of ["http://hooks.example.com/x", "https://localhost/x", "https://10.0.0.1/x", "https://[::1]/x", "https://printer.local/x", "https://me:pw@hooks.example.com/x", "https://hooks.example.com:8443/x", "not a url"]) {
		expect(hookUrl(bad)).toBeNull();
	}
});

test("a notice is signed, names its kind and ids only, and never follows a redirect", async () => {
	const r = await rig("ask");
	const posts = catchPosts();
	const secret = await setHook(r.env, USER, HOOK, NOW);
	expect(secret.startsWith("whsec_")).toBe(true);
	const sealed = (r.db.sqlite.prepare("SELECT hook_enc AS sealed FROM notify_setting").get() as { sealed: string }).sealed;
	expect(sealed).not.toContain("hooks.example.com");
	expect(sealed).not.toContain(secret);
	expect(await hookOf(r.env, USER)).toMatchObject({ url: HOOK, secret, since: NOW });
	const ask = await waitingAsk(r);
	expect(posts).toHaveLength(1);
	const post = posts[0] as Post;
	expect(post.init.redirect).toBe("manual");
	const body = String(post.init.body);
	const signed = new Webhook(secret).verify(body, post.init.headers as Record<string, string>) as { type: string; data: Record<string, string> };
	expect(signed.type).toBe("ask_waiting");
	expect(signed.data).toEqual({ ask: ask.id, agent: ask.clientId, mailbox: r.mailbox, panel: "https://mailvalet.test/panel/approvals" });
	for (const kept of [SUBJECT, TO, "me@example.com"]) expect(body).not.toContain(kept);
	expect(() => new Webhook(`whsec_${Buffer.alloc(32, 9).toString("base64")}`).verify(body, post.init.headers as Record<string, string>)).toThrow();
});

test("a mail switch turned off holds back that mail, while the webhook is still told", async () => {
	const r = await rig("ask");
	const posts = catchPosts();
	const ask = await waitingAsk(r);
	const { sent, send } = mails();
	expect(await mailSwitches(r.db, USER)).toEqual({ asks: true, reconnect: true, domains: true });
	await noticeAsk(r.env, ask, "me@example.com", NOW, send);
	expect(sent).toHaveLength(1);
	await setMailSwitches(r.db, USER, { asks: false });
	expect(await mailSwitches(r.db, USER)).toEqual({ asks: false, reconnect: true, domains: true });
	await setHook(r.env, USER, HOOK, NOW);
	await noticeAsk(r.env, ask, "me@example.com", NOW, send);
	expect(sent).toHaveLength(1);
	expect(posts).toHaveLength(1);
	await setMailSwitches(r.db, USER, { reconnect: false });
	const box = r.db.sqlite.prepare("SELECT server_id AS serverId, auth_revision AS authRevision, secret_enc AS secretEnc FROM mailbox_seen WHERE id = ?").get(r.mailbox) as { serverId: string; authRevision: string; secretEnc: string };
	await needsReconnect(r.env, box, NOW, send);
	expect(sent).toHaveLength(1);
	expect(JSON.parse(String(posts[1]?.init.body))).toMatchObject({ type: "mailbox_reconnect", data: { mailbox: r.mailbox } });
});

test("a webhook that fails to answer stops nothing", async () => {
	const r = await rig("ask");
	const before = globalThis.fetch;
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		if (String(input instanceof Request ? input.url : input).startsWith("https://hooks.example.com/")) throw new TypeError("network");
		return before(input, init);
	}) as typeof fetch;
	restore = () => {
		globalThis.fetch = before;
	};
	await setHook(r.env, USER, HOOK, NOW);
	await tellHook(r.env, USER, { kind: "test" }, NOW);
	const ask = await waitingAsk(r);
	const { sent, send } = mails();
	await noticeAsk(r.env, ask, "me@example.com", NOW, send);
	expect(sent).toHaveLength(1);
});
