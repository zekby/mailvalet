// The ids of an IMAP mailbox. IMAP names a mail by its folder, the folder's UIDVALIDITY and the mail's UID there (RFC 3501 2.3.1.1),
// so an id says all three. The folder is said by a short key made from its path: an id is short whatever the folder is called, and
// it carries no folder name into a record. A mail that moves to another folder gets a new id.
import { createHash } from "node:crypto";

export type Ref = { id: string; path: string; validity: string; uid: number };
/** A mailbox's folder paths by their key: what turns an id back into a folder. */
export type Keys = ReadonlyMap<string, string>;

/** 72 bits of the path's SHA-256: enough that no two folders of one mailbox share a key. */
const KEY_CHARS = 12;

const folderKey = (path: string): string => createHash("sha256").update(path).digest().toString("base64url").slice(0, KEY_CHARS);

export const keysOf = (paths: readonly string[]): Keys => new Map(paths.map((path) => [folderKey(path), path]));

export const mailId = (path: string, validity: bigint | string, uid: number): string => `${folderKey(path)}.${validity}.${uid}`;

/** The conversation a server names itself (OBJECTID or Gmail), inside the folder it was read in. */
export const threadId = (path: string, validity: bigint | string, thread: string): string => `${folderKey(path)}.${validity}.t${thread}`;

function parts(id: string, keys: Keys): { path: string; validity: string; last: string } | null {
	const [folder, validity, last, ...more] = id.split(".");
	const path = keys.get(folder ?? "");
	if (path === undefined || !validity || !last || more.length > 0 || !/^\d+$/.test(validity)) return null;
	return { path, validity, last };
}

/** Null for an id that is none, and for one of a folder the mailbox no longer has. */
export function refOf(id: string, keys: Keys): Ref | null {
	const got = parts(id, keys);
	return got && /^[1-9]\d{0,9}$/.test(got.last) ? { id, path: got.path, validity: got.validity, uid: Number(got.last) } : null;
}

export function threadOf(id: string, keys: Keys): { path: string; validity: string; thread: string } | null {
	const got = parts(id, keys);
	return got && /^t[\w-]+$/.test(got.last) ? { path: got.path, validity: got.validity, thread: got.last.slice(1) } : null;
}

/** A file of a mail: the mail's id and the number of the part that holds it. */
export const blobId = (mail: string, part: string): string => `${mail}:${part}`;

export function blobOf(id: string, keys: Keys): { ref: Ref; part: string } | null {
	const at = id.lastIndexOf(":");
	const ref = at < 0 ? null : refOf(id.slice(0, at), keys);
	const part = id.slice(at + 1);
	return ref && /^\d+(\.\d+)*$/.test(part) ? { ref, part } : null;
}

/** Refs by folder, each folder's in the order given. */
export function byFolder(refs: readonly Ref[]): Map<string, Ref[]> {
	const groups = new Map<string, Ref[]>();
	for (const ref of refs) groups.set(ref.path, [...(groups.get(ref.path) ?? []), ref]);
	return groups;
}

/** The numbers of refs of one folder, as IMAP takes them. */
export const uidsOf = (refs: readonly Ref[]): string => refs.map((ref) => ref.uid).join(",");
