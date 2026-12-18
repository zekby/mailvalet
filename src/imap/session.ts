// One IMAP connection for one piece of work: opened when first needed, closed after the work. Its folder list is read once.
import { ImapFlow, type MailboxObject } from "imapflow";
import { addressOf } from "../core/dial.ts";
import type { Folder, Shape } from "../mail/model.ts";
import { gone } from "./fault.ts";
import { type Keys, keysOf, type Ref } from "./ids.ts";
import { CONNECT_MS, type ImapLogin, SOCKET_MS } from "./login.ts";

/** The largest thing read in one piece: a draft with its files, as it is sent. */
const LITERAL_BYTES = 48_000_000;

const ROLES: Record<string, string> = { "\\Inbox": "inbox", "\\Drafts": "drafts", "\\Sent": "sent", "\\Trash": "trash", "\\Junk": "junk", "\\Archive": "archive", "\\All": "all", "\\Flagged": "flagged", "\\Important": "important" };

export type Session = {
	client: () => Promise<ImapFlow>;
	/** Runs `work` with the folder open. A folder opened for reading marks nothing read. */
	within: <T>(path: string, readOnly: boolean, work: (client: ImapFlow, box: MailboxObject) => Promise<T>) => Promise<T>;
	/** Folders and the sending address, read once. A folder's id is its path. */
	shape: () => Promise<Shape>;
	/** The folders by the key an id names them with (src/imap/ids.ts). */
	keys: () => Promise<Keys>;
	close: () => Promise<void>;
};

/** The refs whose folder is still the one their id was made in. */
export const live = (refs: readonly Ref[], box: MailboxObject): Ref[] => refs.filter((ref) => ref.validity === String(box.uidValidity));

export function imapSession(login: ImapLogin): Session {
	let opened: Promise<ImapFlow> | null = null;
	let kept: Promise<Shape> | null = null;
	let keyed: Promise<Keys> | null = null;

	async function open(): Promise<ImapFlow> {
		const address = await addressOf(login.host);
		const auth = "pass" in login.secret ? { user: login.user, pass: login.secret.pass } : { user: login.user, accessToken: await login.secret.token() };
		const client = new ImapFlow({
			host: address,
			// Dialed at an address it was checked at (src/core/dial.ts): the certificate is still read against the name.
			...(address === login.host ? {} : { servername: login.host }),
			port: login.port,
			secure: true,
			auth,
			clientInfo: { name: "Mailvalet" },
			logger: false,
			disableAutoIdle: true,
			// Squeezing costs our time, not the server's; the mail read here is small.
			disableCompression: true,
			connectionTimeout: CONNECT_MS,
			greetingTimeout: CONNECT_MS,
			socketTimeout: SOCKET_MS,
			maxLiteralSize: LITERAL_BYTES,
			maxResponseSize: LITERAL_BYTES + 1_000_000,
			...(login.ca ? { tls: { ca: login.ca } } : {}),
		});
		// A lost connection also fails the call that waits on it; without a listener the event itself would throw.
		client.on("error", () => undefined);
		await client.connect();
		return client;
	}
	const client = (): Promise<ImapFlow> => (opened ??= open());

	async function within<T>(path: string, readOnly: boolean, work: (client: ImapFlow, box: MailboxObject) => Promise<T>): Promise<T> {
		const line = await client();
		const again = line.mailbox !== false && line.mailbox.path === path;
		const lock = await line.getMailboxLock(path, { readOnly });
		try {
			// An open folder shows new mail only after the server was asked again.
			if (again) await line.noop();
			if (line.mailbox === false) throw gone();
			return await work(line, line.mailbox);
		} finally {
			lock.release();
		}
	}

	async function read(): Promise<Shape> {
		const folders: Folder[] = (await (await client()).list())
			.filter((one) => !one.flags.has("\\Noselect") && !one.flags.has("\\NonExistent"))
			.map((one) => ({ id: one.path, name: one.delimiter ? one.path.split(one.delimiter).join("/") : one.path, role: ROLES[one.specialUse ?? ""] ?? null, parentId: null }));
		return { folders, identities: [{ id: login.address, email: login.address, name: "" }] };
	}
	const shape = (): Promise<Shape> => (kept ??= read());

	async function close(): Promise<void> {
		const line = opened ? await opened.catch(() => null) : null;
		opened = null;
		if (line?.usable) await line.logout().catch(() => line.close());
	}

	return { client, within, shape, keys: () => (keyed ??= shape().then((mail) => keysOf(mail.folders.map((folder) => folder.id)))), close };
}
