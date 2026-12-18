// Posts that got no yes and wait to go again (`hook_retry` in migrations/0000_init.sql). The grant may have changed since the
// first try, so a post goes again only while its agent's grant still shows the mail it names: a pause holds it back, and a
// grant that hides the mail, or a webhook that ended, drops it.
import type { Env } from "../core/env.ts";
import type { GrantedMailbox } from "../grants/store.ts";
import { withServer } from "../mailboxes/store.ts";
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

/** One mailbox's waiting posts: each mail is read again, and its post goes only if the grant shows it. */
async function sendAgain(env: Env, waiting: Waiting[], now: number): Promise<void> {
	const { extension } = eventsFor(env);
	const first = waiting[0] as Waiting;
	const named = [...new Set(waiting.flatMap((one) => (one.mail === null ? [] : [one.mail])))];
	const withHeaders = waiting.some((one) => needsHeaders(one.box.rules));
	const read = named.length === 0 ? null : await withServer(env, first.box, async (server) => ({ folders: (await server.shape()).folders, heads: await server.heads(named, withHeaders) }));
	for (const one of waiting) {
		const shown = one.mail === null || read?.heads.some((head) => head.id === one.mail && readable(one.box.rules, head, read.folders, now, env.MAIL_FROM)) === true;
		// A post that could not even be tried stays for the next run.
		if (shown && !(await extension.redeliver(one.retry.redelivery).then(() => true, () => false))) continue;
		await dropRetry(env.DB, one.retry.id);
	}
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
