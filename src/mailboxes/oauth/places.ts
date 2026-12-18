// Where a mailbox that signs in at its provider is reached: fixed data, nothing found at run time. The access token goes only to
// these IMAP and SMTP hosts; the refresh token and the client secret go only to the token address.
import type { Env } from "../../core/env.ts";
import type { SmtpServer } from "../../imap/login.ts";
import { MAIL_SIGN_INS, type MailSignIn } from "../providers.ts";

export type SignInPlace = {
	authorize: string;
	token: string;
	/** Where a refresh token is taken back; null when the provider has no such address. */
	revoke: string | null;
	scopes: readonly string[];
	/** The scopes the token answer must name: without them the mailbox cannot be reached. */
	needed: readonly string[];
	/** Parameters of the consent page beyond the standard ones. */
	extra: Record<string, string>;
	imapHost: string;
	/** Tried in order at connect time; the first that signs in is kept. */
	smtp: readonly SmtpServer[];
	/** The provider files a copy of each mail its SMTP server sends. */
	keepsSent: boolean;
};

const MICROSOFT_SCOPES = ["https://outlook.office.com/IMAP.AccessAsUser.All", "https://outlook.office.com/SMTP.Send"];
const SUBMISSION = { port: 587, secure: false };

/** Scopes and hosts: each provider's own pages on IMAP and SMTP with OAuth 2.0, read on 2026-12-17. */
const PLACES: Record<MailSignIn, (tenant: string) => SignInPlace> = {
	google: () => ({
		authorize: "https://accounts.google.com/o/oauth2/v2/auth",
		token: "https://oauth2.googleapis.com/token",
		revoke: "https://oauth2.googleapis.com/revoke",
		scopes: ["https://mail.google.com/"],
		needed: ["https://mail.google.com/"],
		// A refresh token comes only with offline access, and again on a later consent only when consent is asked for.
		extra: { access_type: "offline", prompt: "consent" },
		imapHost: "imap.gmail.com",
		smtp: [{ host: "smtp.gmail.com", port: 465, secure: true }],
		keepsSent: true,
	}),
	microsoft: (tenant) => ({
		authorize: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`,
		token: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
		revoke: null,
		scopes: [...MICROSOFT_SCOPES, "offline_access"],
		needed: MICROSOFT_SCOPES,
		extra: { prompt: "select_account" },
		imapHost: "outlook.office365.com",
		smtp: [
			{ host: "smtp.office365.com", ...SUBMISSION },
			{ host: "smtp-mail.outlook.com", ...SUBMISSION },
		],
		keepsSent: true,
	}),
};

/** A tenant id or one of Microsoft's names for many tenants; anything else falls back to `common`. */
export const TENANT = /^[a-z0-9.-]{1,253}$/i;

export type Client = { clientId: string; clientSecret: string };

function clientOf(env: Env, provider: MailSignIn): Client | null {
	const [clientId, clientSecret] = provider === "google" ? [env.GOOGLE_MAIL_CLIENT_ID, env.GOOGLE_MAIL_CLIENT_SECRET] : [env.MICROSOFT_MAIL_CLIENT_ID, env.MICROSOFT_MAIL_CLIENT_SECRET];
	return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/** The providers whose client id and secret are both set. */
export const mailSignInsOn = (env: Env): MailSignIn[] => MAIL_SIGN_INS.filter((provider) => clientOf(env, provider) !== null);

/** The provider's place and this copy's client there; null while the client is not set. */
export function signInOf(env: Env, provider: MailSignIn): { place: SignInPlace; client: Client } | null {
	const client = clientOf(env, provider);
	if (!client) return null;
	const tenant = env.MICROSOFT_MAIL_TENANT?.trim() ?? "";
	return { place: PLACES[provider](TENANT.test(tenant) ? tenant : "common"), client };
}

/** The provider a path names, when this copy takes it. */
export const signInNamed = (env: Env, asked: string): MailSignIn | null => mailSignInsOn(env).find((one) => one === asked) ?? null;

/** Where the provider sends the person back: always under PUBLIC_URL, never read from a request. */
export const callbackOf = (env: Env, provider: MailSignIn): string => `${env.PUBLIC_URL}/connect/${provider}/callback`;
