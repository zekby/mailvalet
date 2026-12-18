// An MCP server over the in-memory D1 with one person, one mailbox on the fake JMAP server, and one agent with a grant on it.
import { createMcpHandler } from "@modelcontextprotocol/server";
import type { WebhookSendRequest } from "@modelcontextprotocol/server/ext/events";
import type { Env } from "../core/env.ts";
import { eventsFor } from "../events/events.ts";
import { watch } from "../events/watch.ts";
import type { Level, Rules } from "../grants/rules.ts";
import { setGrants } from "../grants/store.ts";
import { basicAuth, openSession } from "../jmap/client.ts";
import { saveMailbox } from "../mailboxes/store.ts";
import { buildServer } from "../mcp/server.ts";
import { addUser, createD1, type Shim } from "./d1.ts";
import { type Fake, fakeJmap, ORIGIN, PASSWORD } from "./jmap.ts";

/** 2026-11-11T00:00:00Z. The fake server's mails are dated just before it. */
export const NOW = Date.UTC(2026, 10, 11) / 1000;
export const USER = "u1";
export const AGENT = "agent";

/** A rate limiter that lets everything through. */
export const OPEN: RateLimit = { limit: async () => ({ success: true }) };

export const testEnv = (db: Shim, extra: Partial<Env> = {}): Env =>
	({ DB: db, PUBLIC_URL: "https://mailvalet.test", CONTACT_EMAIL: "help@mailvalet.test", TOKEN_KEY: Buffer.alloc(32, 7).toString("base64"), AUTH_SECRET: "test-secret-test-secret-test-secret", SIGN_IN_ALLOW: "*", TRUSTED_AUTHSERV_IDS: "example.com=mx.example.com", SIGN_IN_LIMIT: OPEN, REGISTER_LIMIT: OPEN, ...extra }) as unknown as Env;

/** Connects the fake server's mailbox for `userId`; its id. */
export async function addMailbox(env: Env, userId = USER): Promise<string> {
	const sessionUrl = new URL(`${ORIGIN}/.well-known/jmap`);
	const session = await openSession(sessionUrl, basicAuth("me@example.com", PASSWORD));
	const saved = await saveMailbox(env, { userId, address: "me@example.com", name: "me@example.com", username: "me@example.com", secret: PASSWORD }, { kind: "jmap", sessionUrl: sessionUrl.href, ...session }, NOW);
	if (!("id" in saved)) throw new Error("mailbox not saved");
	return saved.id;
}

/** What the request says its client can do: the tasks extension, for one. */
export type Capabilities = Record<string, unknown>;
export const READS_TASKS: Capabilities = { extensions: { "io.modelcontextprotocol/tasks": {} } };

export type Client = {
	rpc: (method: string, params?: Record<string, unknown>, capabilities?: Capabilities) => Promise<{ result: Record<string, unknown> }>;
	/** The tool's answer, as its structured content, or `{ error }` with the sentence when it refused or failed. */
	call: (name: string, args?: Record<string, unknown>) => Promise<Record<string, unknown>>;
	/** The names tools/list gives this agent. */
	tools: () => Promise<string[]>;
};

/** An MCP client that speaks to whatever `send` reaches: a handler in memory, or the whole Worker with a key. */
export function mcpClient(send: (request: Request) => Promise<Response>, extraHeaders: Record<string, string> = {}): Client {
	let id = 0;
	const rpc: Client["rpc"] = async (method, params = {}, capabilities = {}) => {
		id += 1;
		const meta = { "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" }, "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": capabilities };
		// The header that names what the request is about: a tool or event by name, a task by id.
		const named = params.name ?? params.taskId;
		const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2026-07-28", "mcp-method": method, ...(typeof named === "string" ? { "mcp-name": named } : {}), ...extraHeaders };
		const response = await send(new Request("https://mailvalet.test/mcp", { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id, method, params: { ...params, _meta: meta } }) }));
		const raw = await response.text();
		const json = raw.startsWith("{") ? raw : (raw.split("\n").find((line) => line.startsWith("data: ")) ?? "").slice(6);
		const parsed = JSON.parse(json);
		if (parsed.error) throw new Error(JSON.stringify(parsed.error));
		return parsed;
	};
	const call: Client["call"] = async (name, args = {}) => {
		const result = (await rpc("tools/call", { name, arguments: args })).result as { content: { text: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean };
		if (result.isError) return { error: result.content[0]?.text ?? "" };
		if (!result.structuredContent) throw new Error(`${name} answered without structured content`);
		return result.structuredContent;
	};
	const tools: Client["tools"] = async () => ((await rpc("tools/list")).result.tools as { name: string }[]).map((tool) => tool.name);
	return { rpc, call, tools };
}

export type Rig = Client & {
	db: Shim;
	env: Env;
	jmap: Fake;
	mailbox: string;
	/** Changes the agent's grant on the mailbox; null takes it away. */
	grant: (level: Level | null, rules?: Rules, expiresAt?: number | null) => Promise<void>;
	/** What the agents' webhooks were posted, in order, each with the address it went to. `hookAnswers` is the status they answer with. */
	posts: (Record<string, unknown> & { url: string })[];
	hookAnswers: { status: number };
	/** The addresses asked to prove they are a webhook. */
	challenged: string[];
	/** Another agent of the same person, with this grant on the mailbox. */
	agent: (clientId: string, level: Level, rules?: Rules) => Promise<Client>;
	/** One run of the watcher (src/events/watch.ts). */
	watch: () => Promise<void>;
};

export async function rig(level: Level | null = "full", rules: Rules = {}, extra: Partial<Env> = {}): Promise<Rig> {
	const db = createD1();
	addUser(db, USER);
	const env = testEnv(db, extra);
	const jmap = fakeJmap();
	const mailbox = await addMailbox(env);
	const grant: Rig["grant"] = (to, withRules = {}, expiresAt = null) => setGrants(db, USER, AGENT, to ? [{ mailboxId: mailbox, level: to, rules: withRules, expiresAt }] : [], NOW);
	await grant(level, rules);
	const posts: Rig["posts"] = [];
	const challenged: string[] = [];
	const hookAnswers = { status: 200 };
	// A webhook: it echoes the challenge that proves the address is its agent's, and keeps what it is posted after.
	const receive = async (request: WebhookSendRequest) => {
		const body = JSON.parse(request.body) as Record<string, unknown>;
		if (body.type === "verification") challenged.push(request.url);
		else posts.push({ ...body, url: request.url });
		return { status: body.type === "verification" ? 200 : hookAnswers.status, body: JSON.stringify({ challenge: body.challenge }) };
	};
	eventsFor(env, () => NOW, receive);
	// The caller comes with the request, as on the Worker (src/mcp/route.ts).
	const clientOf = (clientId: string): Client => {
		const handler = createMcpHandler(() => buildServer(env, { userId: USER, clientId }, NOW));
		return mcpClient((request) => handler.fetch(request, { authInfo: { token: "", clientId, scopes: [], extra: { userId: USER } } }));
	};
	const agent: Rig["agent"] = async (clientId, to, withRules = {}) => {
		await setGrants(db, USER, clientId, [{ mailboxId: mailbox, level: to, rules: withRules, expiresAt: null }], NOW);
		return clientOf(clientId);
	};
	return { db, env, jmap, mailbox, grant, posts, hookAnswers, challenged, agent, watch: () => watch(env, NOW), ...clientOf(AGENT) };
}
