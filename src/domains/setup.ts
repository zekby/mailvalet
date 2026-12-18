// Setting how an own domain gets its mail (README.md, Providers): the person's relay Worker, their Resend account, this copy's
// Cloudflare (INBOX_COPY_ROUTING on), or this copy's MTA. No one sets `none`, the state a new domain starts in. A relay gets a new
// secret, shown once; setting the relay again turns the old one away. Resend gets the domain made in that account, receiving there
// and sending too when Resend is also its carrier, and a webhook to this copy. A new provider resets receiving until the next
// check, and stops sending through this copy's Cloudflare, which only a `cloudflare` domain uses.
import * as z from "zod";
import { randomId } from "../core/crypto.ts";
import type { Env } from "../core/env.ts";
import { logFailure } from "../core/logs.ts";
import { openProvider, type ProviderConfig, RESEND_KEY, sealProvider } from "./config.ts";
import { type CarrierKind, type ChosenProvider, type DomainProvider, providersOn } from "./names.ts";
import { record, REVISION_BYTES } from "./operations.ts";
import { dropHook, ProviderError, type ProviderFault, resendDomain, resendHook } from "./resend.ts";

/** A relay secret's random bytes. */
export const SECRET_BYTES = 32;

export const PROVIDER_BODY = z.discriminatedUnion("provider", [
	z.object({ provider: z.literal("cloudflare") }),
	z.object({ provider: z.literal("relay") }),
	z.object({ provider: z.literal("resend"), key: z.string().trim().regex(RESEND_KEY) }),
	z.object({ provider: z.literal("mta") }),
]);
export type ProviderBody = z.output<typeof PROVIDER_BODY>;

export type ProviderSetError = "not_found" | "provider_off" | ProviderFault;
/** `secret`: a relay's new secret, shown this once. */
export type ProviderSet = { secret: string | null } | { error: ProviderSetError; said: string };

export type ProviderHeld = { id: string; sealed: string | null };
export type Owned = ProviderHeld & { name: string; provider: DomainProvider; carrier: CarrierKind };

export async function ownedDomain(db: D1Database, userId: string, id: string): Promise<Owned | null> {
	return db.prepare("SELECT id, name, provider, carrier, config_enc AS sealed FROM inbox_domain WHERE id = ?1 AND user_id = ?2").bind(id, userId).first<Owned>();
}

/** Where Resend tells this copy of a domain's mail (src/gate/doors/resend.ts). */
export const resendEndpoint = (env: Pick<Env, "PUBLIC_URL">, domainId: string): string => `${env.PUBLIC_URL}/api/inbound/resend/${domainId}`;

async function configOf(env: Pick<Env, "PUBLIC_URL">, row: Owned, body: ProviderBody): Promise<ProviderConfig | null> {
	if (body.provider === "relay") return { kind: "relay", secret: randomId(SECRET_BYTES) };
	if (body.provider !== "resend") return null;
	const domain = await resendDomain(body.key, row.name, { receiving: "enabled", sending: row.carrier === "resend" ? "enabled" : "disabled" });
	const hook = await resendHook(body.key, resendEndpoint(env, row.id));
	return { kind: "resend", key: body.key, domainId: domain.id, webhookId: hook.id, webhookSecret: hook.secret, records: domain.records };
}

const dropResendHook = (key: string, webhookId: string): Promise<void> => dropHook(key, webhookId).catch((error: unknown) => logFailure("resend_hook_left", error));

/** Takes out what a provider left in the person's own account: a Resend webhook. Best effort: the domain changes all the same. */
export async function releaseProvider(env: Pick<Env, "TOKEN_KEY">, row: ProviderHeld): Promise<void> {
	const old = await openProvider(env, row.id, row.sealed);
	if (old?.kind !== "resend") return;
	await dropResendHook(old.key, old.webhookId);
}

export async function setProvider(env: Env, userId: string, id: string, body: ProviderBody, now: number): Promise<ProviderSet> {
	const row = await ownedDomain(env.DB, userId, id);
	if (!row) return { error: "not_found", said: "That is no longer here." };
	if (!providersOn(env).includes(body.provider)) return { error: "provider_off", said: "This copy of Mailvalet does not take mail that way." };
	let config: ProviderConfig | null;
	try {
		config = await configOf(env, row, body);
	} catch (error) {
		if (error instanceof ProviderError) return { error: error.code, said: error.message };
		throw error;
	}
	if (!(await storeProvider(env, userId, row, body.provider, config, now))) {
		if (config?.kind === "resend") await dropResendHook(config.key, config.webhookId);
		return { error: "not_found", said: "That is no longer here." };
	}
	return { secret: config?.kind === "relay" ? config.secret : null };
}

/**
 * Keeps `provider` and its sealed settings for the row, resets receiving, and takes out what the old provider left in the
 * person's account. False: the domain is no longer the person's.
 */
export async function storeProvider(env: Env, userId: string, row: Owned, provider: ChosenProvider, config: ProviderConfig | null, now: number): Promise<boolean> {
	const sealed = config ? await sealProvider(env, row.id, config) : null;
	const saved = await env.DB.prepare(
		`UPDATE inbox_domain SET provider = ?3, config_enc = ?4, receiving = 'unchecked', revision = ?5,
		 sending = CASE WHEN sending = 'suspended' THEN 'suspended' WHEN carrier = 'cloudflare' THEN 'off' ELSE sending END WHERE id = ?1 AND user_id = ?2 RETURNING id`,
	)
		.bind(row.id, userId, provider, sealed, randomId(REVISION_BYTES))
		.first();
	if (!saved) return false;
	await releaseProvider(env, row);
	await record(env.DB, row.id, "provider", provider, now);
	return true;
}
