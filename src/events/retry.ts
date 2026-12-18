// Posts that got no yes and wait to go again (`hook_retry` in migrations/0000_init.sql). The grant may have changed since the
// first try, so a post goes again only while its agent's grant still shows the mail it names: a pause holds it back, and a
// grant that hides the mail, or a webhook that ended, drops it. A mail a sender rule has Mailvalet check itself is checked only
// within what the run can check (src/mail/sender-check.ts): a post past that waits, unchecked, for a later run.
import type { Env } from "../core/env.ts";
import type { MailServer } from "../mail/server.ts";
import { type Room, withServer } from "../mailboxes/open.ts";
import type { GrantedMailbox } from "../grants/store.ts";
import { needsHeaders, readable } from "../tools/view.ts";
import { eventsFor } from "./events.ts";
import { failed, type Held } from "./held.ts";
import { deferRetries, dropRetry, dueRetries, type Retry } from "./hooks.ts";

/** A post that cannot go now, because its webhook is quiet or the mail server did not answer, is looked at again after this long. */
const PUT_OFF_MS = 600_000;

/** A post that waits, and the mail it names when it tells of one. */
type Waiting = { retry: Retry; box: GrantedMailbox; mail: string | null };

function mailOf(body: string): string | null {
	const mail = (JSON.parse(body) as { data?: { mail?: unknown } }).data?.mail;
	return typeof mail === "string" ? mail : null;
}

/** The mails the posts name, each once, in the order of the posts. */
const mailsOf = (waiting: readonly Waiting[]): string[] => [...new Set(waiting.flatMap((one) => (one.mail === null ? [] : [one.mail])))];

/** A post whose mail is read with its headers, for a sender rule: the one kind that takes room to check. */
const checked = (one: Waiting): one is Waiting & { mail: string } => one.mail !== null && needsHeaders(one.box.rules);

/**
 * One mailbox's waiting posts: each mail is read again, and its post goes only if the grant shows it. Mails for a sender rule
 * come first in the order the posts were due, as many as the work can check; the others are read without headers.
 */
async function sendAgain(env: Env, waiting: Waiting[], now: number): Promise<void> {
	const { extension } = eventsFor(env);
	const first = waiting[0] as Waiting;
	const reread = async (server: MailServer, room: Room) => {
		const folders = (await server.shape()).folders;
		const looked = mailsOf(waiting.filter(checked)).slice(0, room());
		const plain = mailsOf(waiting.filter((one) => !checked(one))).filter((id) => !looked.includes(id));
		const heads = [...(looked.length > 0 ? await server.heads(looked, true) : []), ...(plain.length > 0 ? await server.heads(plain, false) : [])];
		return { folders, heads, looked: new Set(looked) };
	};
	const read = mailsOf(waiting).length === 0 ? null : await withServer(env, first.box, reread);
	const unchecked: string[] = [];
	const notTried: string[] = [];
	for (const one of waiting) {
		if (checked(one) && !read?.looked.has(one.mail)) {
			unchecked.push(one.retry.id);
			continue;
		}
		const shown = one.mail === null || read?.heads.some((head) => head.id === one.mail && readable(one.box.rules, head, read.folders, now, env.MAIL_FROM)) === true;
		if (shown && !(await extension.redeliver(one.retry.redelivery).then(() => true, () => false))) {
			notTried.push(one.retry.id);
			continue;
		}
		await dropRetry(env.DB, one.retry.id);
	}
	// Due again from now: behind every post due before, so a mailbox with more to check than a run leaves the others their turn.
	await deferRetries(env.DB, unchecked, Date.now());
	// A post that could not even be tried is put off, so it does not come first in every run and keep the others waiting.
	await deferRetries(env.DB, notTried, Date.now() + PUT_OFF_MS);
}

/** The due posts go again. One whose webhook ended is dropped; one whose webhook is quiet is put off. */
export async function retries(env: Env, held: ReadonlyMap<string, Held>, now: number): Promise<void> {
	const byMailbox = new Map<string, Waiting[]>();
	const quiet: string[] = [];
	for (const retry of await dueRetries(env.DB, Date.now())) {
		const one = held.get(retry.redelivery.subscriptionId);
		if (!one) await dropRetry(env.DB, retry.id);
		else if (one.quiet) quiet.push(retry.id);
		else byMailbox.set(one.box.id, [...(byMailbox.get(one.box.id) ?? []), { retry, box: one.box, mail: mailOf(retry.redelivery.body) }]);
	}
	await deferRetries(env.DB, quiet, Date.now() + PUT_OFF_MS);
	for (const waiting of byMailbox.values()) {
		await sendAgain(env, waiting, now).catch(async (error: unknown) => {
			await deferRetries(env.DB, waiting.map((one) => one.retry.id), Date.now() + PUT_OFF_MS);
			await failed(env, (waiting[0] as Waiting).box)(error);
		});
	}
}
