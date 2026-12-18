export type Env = {
	DB: D1Database;
	ASSETS: Fetcher;
	/** This copy's address, set by whoever deploys it and never read from a request (src/core/setup.ts). */
	PUBLIC_URL: string;
	CONTACT_EMAIL: string;
	/** Seals each mailbox's app password or tokens (src/core/crypto.ts): 32 random bytes, base64. */
	TOKEN_KEY: string;
	AUTH_SECRET: string;
	/** Who may sign in: addresses or `*@domain`, comma separated, or `*` for anyone. Unset: nobody. */
	SIGN_IN_ALLOW?: string;
	/** Exact login host and trusted Authentication-Results service pairs, separated by commas. */
	TRUSTED_AUTHSERV_IDS?: string;
	/** Who runs this copy, as /privacy and /terms name them. Unset: "the operator of this copy". */
	OPERATOR?: string;
	/** The address sign-in codes and approval notices come from, and the mail server that sends them (src/mail/send.ts). */
	MAIL_FROM?: string;
	SMTP_HOST?: string;
	/** Password of MAIL_FROM on SMTP_HOST. Unset: no email is sent, and a local run prints the sign-in code to the log. */
	SMTP_PASSWORD?: string;
	/** `off`: get_attachment gives a PDF as a link and never parses it, for a Worker whose CPU limit a parse would pass. */
	PDF_TEXT?: string;
	/** Tool calls one person's agents may make a day, and all people's together. Unset: DAILY_CALLS and DAILY_CALLS_ALL of src/guards/quota.ts. */
	DAILY_CALLS?: string;
	DAILY_CALLS_ALL?: string;
	/**
	 * Shared domains this copy routes itself, comma separated: anyone who signs in may make a few reply-only agent inboxes on them
	 * (src/domains/names.ts). Unset: inboxes only on domains people prove as their own.
	 */
	INBOX_DOMAINS?: string;
	/** `off`: no new domain and no new agent inbox. Unset: on. */
	INBOX_PROVISIONING?: string;
	/** `off`: no agent inbox sends, whatever its domain's carrier. Unset: on. */
	INBOX_SENDING?: string;
	/**
	 * Cloudflare `send_email` binding (src/gate/carriers/cloudflare.ts): how shared domains' inboxes send, and own domains whose
	 * sending is `cloudflare`. Unbound: those read and draft only.
	 */
	MAIL_OUT?: SendEmail;
	/**
	 * The mail exchangers of this copy's own MTA, comma separated, and the key its MTA Hook signs in with (src/gate/doors/mta.ts).
	 * Both set: own domains may take the `mta` provider. Either unset: no such provider and no hook.
	 */
	INBOX_MX?: string;
	GATE_HOOK_KEY?: string;
	/**
	 * `on`: own domains may take the `cloudflare` provider, this copy's own Cloudflare Email Routing to the Worker's `email` handler,
	 * and its MAIL_OUT carrier (src/domains/names.ts). The Worker only. Unset: off; a domain already on it keeps it.
	 */
	INBOX_COPY_ROUTING?: string;
	/** Sign-in with a provider: each works once both of its values are set. */
	GOOGLE_CLIENT_ID?: string;
	GOOGLE_CLIENT_SECRET?: string;
	GITHUB_CLIENT_ID?: string;
	GITHUB_CLIENT_SECRET?: string;
	/** Connecting a mailbox by signing in at its provider (src/mailboxes/oauth/): each works once both of its values are set. Kept apart from sign-in's clients. */
	GOOGLE_MAIL_CLIENT_ID?: string;
	GOOGLE_MAIL_CLIENT_SECRET?: string;
	MICROSOFT_MAIL_CLIENT_ID?: string;
	MICROSOFT_MAIL_CLIENT_SECRET?: string;
	/** The Microsoft tenant id a copy's app is registered in, for a single-tenant app. Unset: `common`, any work or personal account. */
	MICROSOFT_MAIL_TENANT?: string;
	/** The Telegram bot this copy talks through (src/telegram/README.md), from BotFather. Unset, or PUBLIC_URL not https: no Telegram. */
	TELEGRAM_BOT_TOKEN?: string;
	/** Where failures of the Cloudflare Worker are reported (src/core/logs.ts); the standalone server only logs them. A DSN only lets a sender add reports, so it is not a secret. Unset: no reports. */
	SENTRY_DSN?: string;
	/** The deployed version (wrangler.jsonc `version_metadata`), named in each report. */
	CF_VERSION_METADATA?: WorkerVersionMetadata;
	/** Anonymous usage counts (src/core/metrics.ts). Bound only by the hosted service's deploy (scripts/hosted.ts); unbound: nothing is counted. */
	METRICS?: AnalyticsEngineDataset;
	/** Per IP address (wrangler.jsonc `ratelimits`): sign-in posts, and agents registering themselves. */
	SIGN_IN_LIMIT: RateLimit;
	REGISTER_LIMIT: RateLimit;
};

export const nowSeconds = (): number => Math.floor(Date.now() / 1000);

export const DAY_SECONDS = 86_400;

/** The UTC day of a time, as `2026-12-16`. */
export const dayString = (seconds: number): string => new Date(seconds * 1000).toISOString().slice(0, 10);

/** Seconds as ISO 8601; unknown stays null. */
export const iso = (seconds: number | null | undefined): string | null => (typeof seconds === "number" ? new Date(seconds * 1000).toISOString() : null);
