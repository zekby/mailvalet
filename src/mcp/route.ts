// POST /mcp: an agent key (src/auth/agent-keys.ts) is looked up in D1; any other token is checked by better-auth against our JWKS.
// Then one stateless MCP request runs. In that order: a request from another site's page, or without a key or token that holds,
// is answered before any of its body is read.
import { requireMcpAuth } from "@better-auth/mcp";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { callerOfKey, isAgentKey } from "../auth/agent-keys.ts";
import { authFor, mcpResource } from "../auth/auth.ts";
import { stillAllowed } from "../auth/allow.ts";
import { textWithin } from "../core/bounded.ts";
import { type Env, nowSeconds } from "../core/env.ts";
import { eventsFor } from "../events/events.ts";
import { later } from "../core/later.ts";
import { logFailure } from "../core/logs.ts";
import { isManagerKey } from "../manage/keys.ts";
import { buildServer } from "./server.ts";

/** JSON-RPC 2.0 "Internal error" and "Invalid Request". */
const INTERNAL_ERROR = -32603;
const INVALID_REQUEST = -32600;
/** The most bytes of one MCP request. The longest draft an agent may write (src/tools/draft.ts) fits several times. */
export const REQUEST_BYTES_MAX = 1_000_000;
/** What a webhook request leaves to do after its answer (a post that tells the webhook it ended, say) gets this long. */
const SETTLE_MS = 25_000;
/** RFC 9110 11.6.2 and RFC 6750 2.1: the scheme is case-insensitive and may be followed by more than one space. */
const BEARER = /^bearer[ \t]+(\S+)[ \t]*$/i;

/** The bearer token a request carries, when it carries one. */
export const bearerOf = (request: Request): string | undefined => BEARER.exec(request.headers.get("authorization") ?? "")?.[1];

/** No key or token this endpoint takes. */
export const noToken = (): Response => Response.json({ error: "invalid_token" }, { status: 401, headers: { "www-authenticate": 'Bearer error="invalid_token"' } });

/** The id of a JSON-RPC request, when its body names one. */
function idOf(body: string): string | number | null {
	try {
		const id = (JSON.parse(body) as { id?: unknown } | null)?.id;
		return typeof id === "string" || typeof id === "number" ? id : null;
	} catch {
		return null;
	}
}

/**
 * Why a request is not for this endpoint, before anything of it is used; null when it is. An agent is a program, which sends no
 * Origin. A browser adds one to every POST a page makes, so a page of another site cannot make a person's browser call here.
 * The host must be this copy's own (PUBLIC_URL), so a name that was pointed at this server reaches nothing.
 */
export function outsider(env: Pick<Env, "PUBLIC_URL">, request: Request): Response | null {
	const site = new URL(env.PUBLIC_URL);
	const origin = request.headers.get("origin");
	if (origin !== null && origin !== site.origin) return Response.json({ error: "forbidden_origin" }, { status: 403 });
	if (new URL(request.url).host !== site.host) return Response.json({ error: "wrong_host" }, { status: 421 });
	return null;
}

const failure = (status: number, code: number, message: string, id: string | number | null): Response => Response.json({ jsonrpc: "2.0", error: { code, message }, id }, { status });

/** A failure of ours is answered as JSON-RPC, since an HTML error page would be noise to an agent. */
export const guarded = (work: Promise<Response>, id: string | number | null = null): Promise<Response> =>
	work.catch((error: unknown) => {
		logFailure("mcp_unhandled", error);
		return failure(500, INTERNAL_ERROR, "Internal error", id);
	});

/** One MCP request of a caller that signed in, served: its body is read here, no further than REQUEST_BYTES_MAX. */
export async function answered(asked: Request, served: (request: Request) => Promise<Response>): Promise<Response> {
	if (asked.method !== "POST") return guarded(served(asked));
	// Read once, so a failure of ours can still name the request it answers.
	const body = await textWithin(asked, REQUEST_BYTES_MAX);
	if (body === null) return failure(413, INVALID_REQUEST, "The request is too large.", null);
	return guarded(served(new Request(asked, { body })), idOf(body));
}

export function mcpRoute(env: Env): (request: Request) => Promise<Response> {
	// No `legacy` option: agents that still speak a 2025 protocol version are served too, one stateless request each.
	const handler = createMcpHandler(({ authInfo }) => {
		const userId = authInfo?.extra?.userId;
		if (typeof userId !== "string" || !authInfo?.clientId) throw new Error("no caller");
		return buildServer(env, { userId, clientId: authInfo.clientId }, nowSeconds());
	});
	const serve = async (request: Request, userId: string, clientId: string, scopes: string[]): Promise<Response> =>
		userId && clientId && (await stillAllowed(env, userId))
			? answered(request, (read) => handler.fetch(read, { authInfo: { token: "", clientId, scopes, extra: { userId } } }))
			: noToken();
	const verified = (request: Request, claims: Record<string, unknown>): Promise<Response> =>
		serve(request, typeof claims.sub === "string" ? claims.sub : "", typeof claims.azp === "string" ? claims.azp : "", String(claims.scope ?? "").split(" "));
	// Built only on the token path, so an agent key never starts better-auth at all.
	const tokened = async (request: Request): Promise<Response> => requireMcpAuth(await authFor(env), verified, { resource: mcpResource(env) })(request);
	const keyed = async (request: Request, key: string): Promise<Response> => {
		const caller = await callerOfKey(env.DB, key);
		return caller ? serve(request, caller.userId, caller.clientId, []) : noToken();
	};
	const served = (request: Request): Promise<Response> => {
		const token = bearerOf(request);
		// A manager's key works on the panel (src/manage/route.ts) and opens no mail tool.
		if (token && isManagerKey(token)) return Promise.resolve(noToken());
		return token && isAgentKey(token) ? keyed(request, token) : tokened(request);
	};
	return async (asked) => {
		const response = outsider(env, asked) ?? (await guarded(served(asked)));
		if (asked.headers.get("mcp-method")?.startsWith("events/")) await later(eventsFor(env).extension.settled({ signal: AbortSignal.timeout(SETTLE_MS) }).catch(() => undefined));
		return response;
	};
}
