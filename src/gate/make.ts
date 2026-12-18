// Making an agent inbox: on a domain the person proved as their own (src/domains/), or on one of the copy's shared domains
// (INBOX_DOMAINS) within the shared limits. Made only in the browser (src/panel/routes/inboxes.ts); no tool of an agent or a manager
// makes one.
import { macKey, macOf, randomId } from "../core/crypto.ts";
import type { Env } from "../core/env.ts";
import { domainOf, localOf, provisioningOn, RESERVED_LOCAL, SHARED_INBOXES_MAX, sharedDomains, underShared } from "../domains/names.ts";
import { MailServerError } from "../mail/server.ts";
import { withServer } from "../mailboxes/open.ts";
import { type Mailbox, mailboxColumns } from "../mailboxes/store.ts";
import type { Accept } from "./accept.ts";
import { folderNameOf, inboxAddress } from "./address.ts";

export const INBOXES_MAX = 50;
const ID_BYTES = 12;

export type MadeInbox =
	| { id: string }
	| { error: "provisioning_off" | "bad_address" | "not_your_domain" | "reserved" | "retired" | "taken" | "too_many" | "no_landing" | "landing_failed"; said: string };

/** Where an address may be made: a shared domain, or the person's own proven domain by id. Null: neither. */
type Place = { shared: string; domainId: null } | { shared: null; domainId: string };

async function placeOf(env: Pick<Env, "DB" | "INBOX_DOMAINS">, userId: string, address: string): Promise<Place | null> {
	const domain = domainOf(address);
	const shared = sharedDomains(env);
	if (shared.includes(domain)) return { shared: domain, domainId: null };
	if (underShared(shared, domain)) return null;
	const id = await env.DB.prepare("SELECT id FROM inbox_domain WHERE user_id = ?1 AND name = ?2 AND ownership = 'verified'").bind(userId, domain).first<string>("id");
	return id ? { shared: null, domainId: id } : null;
}

/** The key that retires a shared address once its inbox goes (`inbox_reservation`): an HMAC, so no address is kept. */
export const reserveKeyOf = async (tokenKey: string, address: string): Promise<string> => macOf(await macKey(tokenKey, "inbox reservation"), address);

const refused = (error: Exclude<MadeInbox, { id: string }>["error"], said: string): MadeInbox => ({ error, said });

/**
 * Makes the inbox: claims the address with its binding in one batch, then its folder on the landing mailbox. Until the folder is
 * there the inbox takes no mail (src/gate/receive.ts asks the sender to try later) and no grant opens it (src/gate/scope.ts). When
 * the folder fails the address is free again, and a shared one is not retired: it never was an inbox.
 */
export async function makeInbox(env: Env, owner: { id: string }, address: string, landingId: string, accept: Accept, now: number): Promise<MadeInbox> {
	if (!provisioningOn(env)) return refused("provisioning_off", "This copy of Mailvalet makes no new agent inboxes now.");
	const asked = address.trim().toLowerCase();
	if (!inboxAddress(asked)) return refused("bad_address", "Use letters, digits, dots, dashes or underscores before the @, and no +.");
	const place = await placeOf(env, owner.id, asked);
	if (!place) return refused("not_your_domain", "Add the domain under Domains and prove it is yours first, or pick a shared domain of this copy.");
	const reserveKey = place.shared ? await reserveKeyOf(env.TOKEN_KEY, asked) : null;
	if (place.shared) {
		if (RESERVED_LOCAL.has(localOf(asked))) return refused("reserved", "That name is kept on shared domains. Pick another.");
		if (await env.DB.prepare("SELECT 1 FROM inbox_reservation WHERE key = ?1").bind(reserveKey).first()) return refused("retired", "That address was an agent inbox before, and is never given again. Pick another.");
		const held = await env.DB.prepare("SELECT count(*) AS n FROM inbox_binding WHERE user_id = ?1 AND shared IS NOT NULL").bind(owner.id).first<number>("n");
		if ((held ?? 0) >= SHARED_INBOXES_MAX) return refused("too_many", `One person can hold ${SHARED_INBOXES_MAX} agent inboxes on shared domains.`);
	}
	const landing = await env.DB.prepare(`SELECT ${mailboxColumns("m")} FROM mailbox_seen m WHERE m.id = ?1 AND m.user_id = ?2 AND m.via_id IS NULL`).bind(landingId, owner.id).first<Mailbox>();
	if (!landing) return refused("no_landing", "Pick one of your connected mailboxes for its mail to land in.");
	if (landing.error) return refused("no_landing", "That mailbox needs connecting again first.");
	const taken = await env.DB.prepare("SELECT 1 FROM mailbox WHERE address = ?1 AND (via_id IS NOT NULL OR user_id = ?2)").bind(asked, owner.id).first();
	if (taken) return refused("taken", "That address is already an agent inbox, or one of your connected mailboxes.");
	const id = randomId(ID_BYTES);
	// Each limit is read again inside the insert, so two makes at once cannot pass one together.
	const [claimed] = await env.DB.batch<{ id: string }>([
		env.DB.prepare(
			`INSERT INTO mailbox (id, user_id, address, name, session_url, api_url, download_url, account_id, username, secret_enc, created_at, kind, smtp_url, via_id, folder_id, accept)
			 SELECT ?1, ?2, ?3, ?3, 'inbox:' || ?1, '', '', '', ?3, '', ?4, l.kind, NULL, l.id, NULL, ?5 FROM mailbox l
			 WHERE l.id = ?6 AND l.user_id = ?2 AND l.via_id IS NULL AND (SELECT count(*) FROM mailbox WHERE user_id = ?2 AND via_id IS NOT NULL) < ?7
			 AND (?8 IS NULL OR EXISTS (SELECT 1 FROM inbox_domain WHERE id = ?8 AND user_id = ?2 AND ownership = 'verified'))
			 AND (?9 IS NULL OR ((SELECT count(*) FROM inbox_binding WHERE user_id = ?2 AND shared IS NOT NULL) < ?10 AND NOT EXISTS (SELECT 1 FROM inbox_reservation WHERE key = ?9)))
			 ON CONFLICT DO NOTHING RETURNING id`,
		).bind(id, owner.id, asked, now, JSON.stringify(accept), landing.id, INBOXES_MAX, place.domainId, reserveKey, SHARED_INBOXES_MAX),
		env.DB.prepare("INSERT INTO inbox_binding (mailbox_id, user_id, domain_id, shared, reserve_key) SELECT ?1, ?2, ?3, ?4, ?5 WHERE EXISTS (SELECT 1 FROM mailbox WHERE id = ?1)").bind(
			id,
			owner.id,
			place.domainId,
			place.shared,
			reserveKey,
		),
	]);
	if (!claimed?.results[0]) return refused("too_many", `One person can make ${INBOXES_MAX} agent inboxes, and each address is one inbox.`);
	try {
		const name = folderNameOf(asked, id);
		const folderId = await withServer(env, landing, async (server) => (await server.shape()).folders.find((folder) => folder.name === name)?.id ?? (await server.makeFolder(name)));
		await env.DB.prepare("UPDATE mailbox SET folder_id = ?2 WHERE id = ?1").bind(id, folderId).run();
		return { id };
	} catch (error) {
		await env.DB.batch([env.DB.prepare("UPDATE inbox_binding SET reserve_key = NULL WHERE mailbox_id = ?1").bind(id), env.DB.prepare("DELETE FROM mailbox WHERE id = ?1").bind(id)]);
		if (!(error instanceof MailServerError)) throw error;
		return refused("landing_failed", `The landing mailbox did not make the inbox's folder. ${error.whole}`);
	}
}
