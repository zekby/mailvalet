// The mail providers people connect most, known by the end of a host name: an address's domain, or a server that takes or
// serves its mail. Shared by discovery (src/mailboxes/provider.ts) and the panel app (web/), so nothing here may use the Worker.

export const MAIL_PROVIDERS = ["google", "apple", "yahoo", "fastmail", "microsoft", "proton"] as const;
export type MailProvider = (typeof MAIL_PROVIDERS)[number];

/** A name under any country ending: yahoo.com, yahoo.de, yahoo.co.uk, yahoo.com.au. */
const anyEnding = (names: string): string => `(${names})\\.(com|[a-z]{2}|(co|com)\\.[a-z]{2})`;

/**
 * Host endings by provider: the domains of their addresses, their mail exchangers and their IMAP and JMAP servers. Domains: the
 * list mail clients share (autoconfig.thunderbird.net) and each provider's own setup pages, read on 2026-12-17.
 */
const ENDINGS: [MailProvider, RegExp][] = [
	["google", /(^|\.)(gmail|googlemail|google)\.com$/],
	["apple", /(^|\.)(icloud|me|mac)\.com$/],
	["yahoo", new RegExp(`(^|\\.)(${anyEnding("yahoo")}|(ymail|myyahoo|rocketmail)\\.com|yahoodns\\.net)$`)],
	["fastmail", /(^|\.)(fastmail\.(com|fm)|messagingengine\.com)$/],
	["microsoft", new RegExp(`(^|\\.)(${anyEnding("outlook|hotmail|live")}|(msn|windowslive|office365)\\.com|livemail\\.tw)$`)],
	["proton", /(^|\.)(proton\.me|protonmail\.(com|ch)|pm\.me)$/],
];

/** `host`: a host name or a domain, with its port when it names one. */
export function providerOfHost(host: string): MailProvider | null {
	const name = host
		.trim()
		.toLowerCase()
		.replace(/:\d+$/, "")
		.replace(/\.$/, "");
	return ENDINGS.find(([, ends]) => ends.test(name))?.[0] ?? null;
}

/** The providers a mailbox can be connected at by signing in there (src/mailboxes/oauth/), instead of with an app password. */
export const MAIL_SIGN_INS = ["google", "microsoft"] as const satisfies readonly MailProvider[];
export type MailSignIn = (typeof MAIL_SIGN_INS)[number];
/** How a mailbox signs in at its mail server: an app password, or a provider's sign-in. */
export type MailboxAuth = "password" | MailSignIn;
