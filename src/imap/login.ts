// What it takes to reach one mailbox over IMAP and SMTP.

export type SmtpServer = { host: string; port: number; secure: boolean };

/** An app password, or a provider's short-lived access token (XOAUTH2), asked for again by each line that signs in. */
export type Secret = { pass: string } | { token: () => Promise<string> };

export type ImapLogin = {
	host: string;
	port: number;
	smtp: SmtpServer;
	user: string;
	secret: Secret;
	/** The mailbox's address: the one address it sends as. */
	address: string;
	/** The name Mailvalet gives itself to the SMTP server. */
	ehlo: string;
	/** The provider files a copy of each mail its SMTP server sends, so none is added to Sent. */
	keepsSent?: boolean;
	/** Optional PEM trust anchor for the TLS peer. The CI mail server has a private CA. */
	ca?: string;
};

export const CONNECT_MS = 10_000;
export const SOCKET_MS = 45_000;
