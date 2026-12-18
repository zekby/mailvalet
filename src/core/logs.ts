// A failure of ours goes two places: one JSON line in the Worker's logs, and one report to Sentry when SENTRY_DSN is set. Both hold
// what the code chose to say, never an error's message: a message can carry a person's mail, an address or a token.
import { captureException, type CloudflareOptions, type ErrorEvent } from "@sentry/cloudflare";
import type { Env } from "./env.ts";

type Fields = Record<string, string | number | boolean>;

/** A failure as log fields: its class, and an HTTP status or code when it has one. */
export function failureOf(error: unknown): Fields {
	if (!(error instanceof Error)) return { error: "unknown" };
	const { status, code } = error as { status?: unknown; code?: unknown };
	return { error: error.name, ...(typeof status === "number" ? { status } : {}), ...(typeof code === "string" || typeof code === "number" ? { code } : {}) };
}

/** What a report may be tagged with: names and numbers the code chose. A route is the pattern the code wrote; a path is left out: it can hold a link's token. */
const SAFE_TAGS = new Set(["failure", "tool", "route", "status"]);
const SAFE_CONTEXTS = new Set(["runtime", "cloud_resource", "trace"]);

/** The SDK collects all of these unless told not to (v11). */
const COLLECT_NOTHING = {
	userInfo: false,
	cookies: false,
	httpHeaders: false,
	httpBodies: [] as [],
	urlQueryParams: false,
	graphQL: { document: false, variables: false },
	genAI: { inputs: false, outputs: false },
	mcp: { inputs: false, outputs: false },
	databaseQueryData: false,
	queues: false,
	stackFrameVariables: false,
} as const;

/** Left out of the SDK's own integrations: Console copies every log line into the next report, and Fetch adds Sentry's trace headers to every
 * request we make, so to a person's mail server too. */
const UNWANTED_INTEGRATIONS = new Set(["Console", "Fetch"]);

const kept = <V>(record: Record<string, V> | undefined, allowed: Set<string>): Record<string, V> => Object.fromEntries(Object.entries(record ?? {}).filter(([key]) => allowed.has(key)));

/** What leaves for Sentry: where in the code it failed (the stack), the failure's name and safe tags. No request, no person, no message, no free text. */
export function scrub(event: ErrorEvent): ErrorEvent {
	const failure = typeof event.tags?.failure === "string" ? event.tags.failure : "unhandled";
	delete event.request;
	delete event.user;
	delete event.breadcrumbs;
	delete event.extra;
	delete event.message;
	// A transaction is named after the request's path, and a file link's path is its token.
	delete event.transaction;
	for (const item of event.exception?.values ?? []) {
		item.value = failure;
		for (const frame of item.stacktrace?.frames ?? []) delete frame.vars;
	}
	event.contexts = kept(event.contexts as Record<string, Record<string, unknown>> | undefined, SAFE_CONTEXTS);
	event.tags = kept(event.tags, SAFE_TAGS);
	event.sdk = { ...event.sdk, settings: { ...event.sdk?.settings, infer_ip: "never" } };
	return event;
}

/** A failure that is part of normal work, such as a mail the gate asks to be handed over again later: thrown for its caller, never reported. */
export class TryLater extends Error {
	override name = "TryLater";
}

/** Sentry for the Worker: errors only, nothing collected by itself, every report through `scrub`. Off without SENTRY_DSN. */
export const sentryOptions = (env: Pick<Env, "SENTRY_DSN" | "CF_VERSION_METADATA">): CloudflareOptions => ({
	dsn: env.SENTRY_DSN,
	enabled: Boolean(env.SENTRY_DSN),
	release: env.CF_VERSION_METADATA?.id,
	environment: "production",
	dataCollection: COLLECT_NOTHING,
	integrations: (defaults) => defaults.filter((integration) => !UNWANTED_INTEGRATIONS.has(integration.name)),
	tracePropagationTargets: [],
	beforeBreadcrumb: () => null,
	beforeSend: (event, hint) => (hint.originalException instanceof TryLater ? null : scrub(event)),
	tracesSampleRate: 0,
});

/** Logs the failure and reports it. `fields` are names and numbers the code chose, never text from a person or a mail. */
export function logFailure(failure: string, error: unknown, fields: Fields = {}): void {
	const told = failureOf(error);
	console.error(JSON.stringify({ failure, ...fields, ...told }));
	captureException(error instanceof Error ? error : new Error(failure), { tags: { ...fields, ...(told.status === undefined ? {} : { status: String(told.status) }), failure } });
}
