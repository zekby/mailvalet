// Every key of Env (env.ts), by how a copy is given it: a var (wrangler.jsonc `vars`, the hosted deploy's Actions variables, a line
// of .env for Docker), a secret (a Worker secret, a line of .env), or a binding (wrangler.jsonc; the standalone server makes its
// own or has none). /docs#settings lists them; env-parity.test.ts holds wrangler.jsonc, .dev.vars.example, the standalone server
// and the hosted deploy to this list.
import type { Env } from "./env.ts";

export type EnvKind = "var" | "secret" | "binding";
export type EnvKey = {
	kind: EnvKind;
	/** False: only the Cloudflare Worker has it; the standalone server (src/server/index.ts) has none. */
	server: boolean;
	says: string;
};

export const ENV_KEYS = {
	PUBLIC_URL: { kind: "var", server: true, says: "This copy's https address with nothing after the host. Never read from a request; unset, the copy answers 503." },
	CONTACT_EMAIL: { kind: "var", server: true, says: "The address the pages show for questions and security reports." },
	OPERATOR: { kind: "var", server: true, says: "Who runs this copy, named on /privacy and /terms only." },
	MAIL_FROM: { kind: "var", server: true, says: "The address sign-in codes and notices come from." },
	SMTP_HOST: { kind: "var", server: true, says: "The server that sends as MAIL_FROM: SMTP over TLS on port 465." },
	SENTRY_DSN: { kind: "var", server: false, says: "Where the Worker reports failures. The standalone server writes them to its log." },
	TRUSTED_AUTHSERV_IDS: {
		kind: "var",
		server: true,
		says: "Pairs of login host=authserv-id, comma separated, whose Authentication-Results count for sender rules. Other servers' mail is checked by DKIM and DMARC.",
	},
	PDF_TEXT: { kind: "var", server: true, says: "off: a PDF comes as a link and is never parsed, for a Worker whose CPU limit a parse would pass." },
	DAILY_CALLS: { kind: "var", server: true, says: "Tool calls one person's agents may make a day." },
	DAILY_CALLS_ALL: { kind: "var", server: true, says: "Tool calls everyone's agents together may make a day." },
	INBOX_DOMAINS: { kind: "var", server: true, says: "Shared domains this copy routes, comma separated: anyone who signs in may make a few reply-only agent inboxes there." },
	INBOX_PROVISIONING: { kind: "var", server: true, says: "off: no new domain and no new agent inbox. What exists stays." },
	INBOX_SENDING: { kind: "var", server: true, says: "off: no agent inbox sends, whatever its domain's carrier." },
	INBOX_MX: { kind: "var", server: true, says: "The mail exchangers of this copy's own MTA, comma separated. With GATE_HOOK_KEY, own domains may take the mta provider." },
	INBOX_COPY_ROUTING: {
		kind: "var",
		server: false,
		says: "on: own domains on this copy's Cloudflare account may take its Email Routing to the Worker, and send through MAIL_OUT. Unset: off.",
	},
	MICROSOFT_MAIL_TENANT: { kind: "var", server: true, says: "The tenant id of a single-organization Microsoft app. Unset: common, any work or personal account." },
	TOKEN_KEY: { kind: "secret", server: true, says: "32 random bytes, base64. Seals every mailbox password, token and domain setting: keep a copy." },
	AUTH_SECRET: { kind: "secret", server: true, says: "Long random text that signs sessions." },
	SIGN_IN_ALLOW: { kind: "secret", server: true, says: "Who may sign in: addresses or *@domain, comma separated, or * for anyone. Unset: nobody." },
	SMTP_PASSWORD: { kind: "secret", server: true, says: "The password of MAIL_FROM on SMTP_HOST. Unset: no mail is sent." },
	GATE_HOOK_KEY: { kind: "secret", server: true, says: "The key this copy's MTA Hooks sign in with, as a Basic password or a Bearer token." },
	GOOGLE_CLIENT_ID: { kind: "secret", server: true, says: "Sign-in with Google, with GOOGLE_CLIENT_SECRET." },
	GOOGLE_CLIENT_SECRET: { kind: "secret", server: true, says: "Sign-in with Google, with GOOGLE_CLIENT_ID." },
	GITHUB_CLIENT_ID: { kind: "secret", server: true, says: "Sign-in with GitHub, with GITHUB_CLIENT_SECRET." },
	GITHUB_CLIENT_SECRET: { kind: "secret", server: true, says: "Sign-in with GitHub, with GITHUB_CLIENT_ID." },
	GOOGLE_MAIL_CLIENT_ID: { kind: "secret", server: true, says: "Connecting Gmail mailboxes by Google sign-in, with GOOGLE_MAIL_CLIENT_SECRET." },
	GOOGLE_MAIL_CLIENT_SECRET: { kind: "secret", server: true, says: "Connecting Gmail mailboxes by Google sign-in, with GOOGLE_MAIL_CLIENT_ID." },
	MICROSOFT_MAIL_CLIENT_ID: { kind: "secret", server: true, says: "Connecting Microsoft 365 and Outlook.com mailboxes by Microsoft sign-in, with MICROSOFT_MAIL_CLIENT_SECRET." },
	MICROSOFT_MAIL_CLIENT_SECRET: { kind: "secret", server: true, says: "Connecting Microsoft 365 and Outlook.com mailboxes by Microsoft sign-in, with MICROSOFT_MAIL_CLIENT_ID." },
	TELEGRAM_BOT_TOKEN: { kind: "secret", server: true, says: "A Telegram bot for sends waiting and alerts, from BotFather. Needs an https PUBLIC_URL." },
	DB: { kind: "binding", server: true, says: "The D1 database. The standalone server: SQLite at DB_PATH." },
	ASSETS: { kind: "binding", server: true, says: "The built pages and panel in public/." },
	SIGN_IN_LIMIT: { kind: "binding", server: true, says: "Sign-in posts per IP address. The standalone server counts in memory." },
	REGISTER_LIMIT: { kind: "binding", server: true, says: "Agents registering themselves per IP address." },
	MAIL_OUT: {
		kind: "binding",
		server: false,
		says: "Cloudflare send_email: how shared domains' inboxes, and own domains whose carrier is cloudflare, send. Unbound: those read and draft only.",
	},
	METRICS: { kind: "binding", server: false, says: "Anonymous usage counts in Workers Analytics Engine. Unbound: nothing is counted." },
	CF_VERSION_METADATA: { kind: "binding", server: false, says: "The deployed version, named in error reports." },
} as const satisfies Record<keyof Env, EnvKey>;

export type EnvName = keyof typeof ENV_KEYS;

/** The names of one kind, in the order above. */
export const namesOf = (kind: EnvKind): EnvName[] => (Object.keys(ENV_KEYS) as EnvName[]).filter((name) => ENV_KEYS[name].kind === kind);
