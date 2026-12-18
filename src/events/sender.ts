// Posts an event to an agent's webhook address. The MCP SDK signs the post and tries again; this only sends it: to a named host
// over https, following no redirect, for a few seconds, reading a short answer.
import type { WebhookSender } from "@modelcontextprotocol/server/ext/events";
import { textUpTo } from "../core/bounded.ts";

const SEND_MS = 10_000;
/** What is read of an answer: the SDK looks for a short one. */
const ANSWER_BYTES = 65_536;
const REFUSED = { error: "connection_refused" } as const;

/** An address by number, v4 or v6: a webhook is a named host, and a number may be a machine no outsider should reach. */
const isNumbered = (host: string): boolean => host.includes(":") || /^[\d.]+$/.test(host) || /^0x/i.test(host);

export const webhookSender: WebhookSender = async ({ url, headers, body, signal }) => {
	const target = new URL(url);
	if (target.protocol !== "https:" || isNumbered(target.hostname) || !target.hostname.includes(".")) return REFUSED;
	try {
		const response = await fetch(target, { method: "POST", headers, body, redirect: "manual", signal: AbortSignal.any([signal, AbortSignal.timeout(SEND_MS)]) });
		return { status: response.status, body: await textUpTo(response, ANSWER_BYTES) };
	} catch (error) {
		return error instanceof Error && error.name === "TimeoutError" ? { error: "timeout" } : REFUSED;
	}
};
