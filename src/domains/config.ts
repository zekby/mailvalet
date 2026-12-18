// A domain's sealed settings (migrations/0004, 0005): its receiving provider's in `config_enc`, sealed to the row's id, and its
// carrier's in `carrier_enc`, sealed to `carrier:` and the id, both with TOKEN_KEY (src/core/crypto.ts). A relay's secret, a
// person's Resend key and what Resend made for the domain, an SMTP login. Opened only for the work that needs it, never answered.
import * as z from "zod";
import { open, seal, tokenKey } from "../core/crypto.ts";
import type { Env } from "../core/env.ts";

/** A DNS record the person adds at their DNS host, and what it is for. */
export const DNS_RECORD = z.object({
	type: z.enum(["TXT", "MX", "CNAME"]),
	name: z.string().max(253),
	value: z.string().max(4096),
	priority: z.number().int().min(0).max(65535).nullable(),
	purpose: z.enum(["ownership", "receiving", "sending"]),
});
export type DnsRecord = z.infer<typeof DNS_RECORD>;

/** A Resend API key as Resend writes it. */
export const RESEND_KEY = /^re_[A-Za-z0-9_-]{8,200}$/;
/** The SMTP ports a carrier signs in on: TLS from the start (465), or STARTTLS before the password (587). */
export const SMTP_PORTS = [465, 587] as const;

const RELAY = z.object({ kind: z.literal("relay"), secret: z.string().min(32).max(200) });
const RESEND = z.object({
	kind: z.literal("resend"),
	key: z.string().regex(RESEND_KEY),
	domainId: z.string().min(1).max(200),
	webhookId: z.string().min(1).max(200),
	webhookSecret: z.string().min(1).max(400),
	records: z.array(DNS_RECORD).max(20),
});
export const PROVIDER_CONFIG = z.discriminatedUnion("kind", [RELAY, RESEND]);
export type ProviderConfig = z.infer<typeof PROVIDER_CONFIG>;
export type ResendConfig = z.infer<typeof RESEND>;

const SMTP = z.object({
	kind: z.literal("smtp"),
	host: z.string().min(4).max(253),
	port: z.union([z.literal(SMTP_PORTS[0]), z.literal(SMTP_PORTS[1])]),
	user: z.string().min(1).max(320),
	password: z.string().min(1).max(1024),
});
const RESEND_CARRIER = z.object({ kind: z.literal("resend"), key: z.string().regex(RESEND_KEY), domainId: z.string().min(1).max(200), records: z.array(DNS_RECORD).max(20) });
export const CARRIER_CONFIG = z.discriminatedUnion("kind", [SMTP, RESEND_CARRIER]);
export type CarrierConfig = z.infer<typeof CARRIER_CONFIG>;
export type SmtpConfig = z.infer<typeof SMTP>;

const carrierContext = (domainId: string): string => `carrier:${domainId}`;

async function sealedOf(env: Pick<Env, "TOKEN_KEY">, value: unknown, context: string): Promise<string> {
	return seal(await tokenKey(env.TOKEN_KEY), JSON.stringify(value), context);
}

/** The sealed settings opened and read; null when there are none, or they do not open or fit (a copied or old value). */
async function openedOf<S extends z.ZodType>(env: Pick<Env, "TOKEN_KEY">, sealed: string | null, context: string, schema: S): Promise<z.output<S> | null> {
	if (!sealed) return null;
	try {
		const parsed = schema.safeParse(JSON.parse(await open(await tokenKey(env.TOKEN_KEY), sealed, context)));
		return parsed.success ? parsed.data : null;
	} catch {
		return null;
	}
}

export const sealProvider = (env: Pick<Env, "TOKEN_KEY">, domainId: string, config: ProviderConfig): Promise<string> => sealedOf(env, config, domainId);
export const openProvider = (env: Pick<Env, "TOKEN_KEY">, domainId: string, sealed: string | null): Promise<ProviderConfig | null> => openedOf(env, sealed, domainId, PROVIDER_CONFIG);
export const sealCarrier = (env: Pick<Env, "TOKEN_KEY">, domainId: string, config: CarrierConfig): Promise<string> => sealedOf(env, config, carrierContext(domainId));
export const openCarrier = (env: Pick<Env, "TOKEN_KEY">, domainId: string, sealed: string | null): Promise<CarrierConfig | null> => openedOf(env, sealed, carrierContext(domainId), CARRIER_CONFIG);
