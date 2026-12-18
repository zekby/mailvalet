// Searching over IMAP: the newest mail a filter means, in every folder the filter opens. IMAP finds candidates in one folder at a
// time (src/imap/search.ts); each candidate's date, and its parts when the filter asks for files, decide.
import type { ImapFlow, MailboxObject } from "imapflow";
import type { Folder, Found, Query } from "../mail/model.ts";
import { MailServerError } from "../mail/server.ts";
import { faultOf } from "./fault.ts";
import { mailId } from "./ids.ts";
import { hasFiles, partsOf } from "./mime.ts";
import { heads, timeOf } from "./read.ts";
import { asksFiles, exact, inFolder, names, type Reduced, searchOf } from "./search.ts";
import type { Session } from "./session.ts";

/** Folders that show mail of other folders again: searched only when asked for by name. */
const VIEWS = ["all", "flagged", "important"];
/** The most mails one request reads the dates of. */
const PIECE = 250;
/**
 * The most mails one search looks at beyond the ones it was asked for. IMAP cannot ask for attached files and asks for a time by
 * the day, so candidates may turn out not to match; this bounds how many of those one search reads.
 */
const SPARE = 5_000;
const DAY_MS = 86_400_000;

type Left = Exclude<Reduced, false>;
type Hit = { id: string; at: number; uid: number };
/** `rest`: candidates not looked at. `whole`: the hits are the folder's newest matches, none missing among them. */
type Looked = { hits: Hit[]; candidates: number; cut: number; rest: number; whole: boolean };

const newestFirst = (a: Hit, b: Hit): number => b.at - a.at || b.uid - a.uid;

/** The folders a search looks in, each with what is left to ask there. A folder of all mail is asked alone when it can answer. */
function searched(folders: readonly Folder[], query: Query): { path: string; left: Left }[] {
	const all = folders.find((folder) => folder.role === "all");
	const whole = all ? inFolder(query.filter, all.id) : false;
	if (all && whole !== false) return [{ path: all.id, left: whole }];
	return folders
		.filter((folder) => !VIEWS.includes(folder.role ?? "") || names(query.filter, folder.id))
		.flatMap((folder) => {
			const left = inFolder(query.filter, folder.id);
			return left === false ? [] : [{ path: folder.id, left }];
		});
}

/** The newest `want` mails of the open folder that the filter means, and more when it read more. `spare` is the search's, shared by its folders. */
async function newestIn(client: ImapFlow, box: MailboxObject, path: string, left: Left, want: number, spare: { rows: number }): Promise<Looked> {
	const asked = { ...searchOf(left), deleted: false };
	const uids = ((await client.search(asked, { uid: true })) || []).sort((a, b) => a - b);
	const files = asksFiles(left);
	const hits: Hit[] = [];
	const seen = new Set<number>();
	let cut = 0;
	const read = async (some: readonly number[]): Promise<void> => {
		for (let from = 0; from < some.length; from += PIECE) {
			for (const row of await client.fetchAll(some.slice(from, from + PIECE).join(","), { uid: true, internalDate: true, bodyStructure: files }, { uid: true })) {
				if (seen.has(row.uid)) continue;
				seen.add(row.uid);
				const at = timeOf(row.internalDate);
				if (exact(left, at, () => hasFiles(partsOf(row.bodyStructure).files))) hits.push({ id: mailId(path, box.uidValidity, row.uid), at, uid: row.uid });
				else cut += 1;
			}
		}
	};
	// A folder numbers its mail as it arrives, so its newest mail has the highest numbers.
	let end = Math.max(0, uids.length - want);
	await read(uids.slice(end));
	// Candidates that did not match leave the page short: read further back until the folder gave enough.
	while (end > 0 && hits.length < want && spare.rows > 0) {
		const start = Math.max(0, end - Math.min(PIECE, spare.rows));
		await read(uids.slice(start, end));
		spare.rows -= end - start;
		end = start;
	}
	let whole = end === 0 || hits.length >= want;
	if (end > 0 && hits.length >= want) {
		// A mail copied or imported into a folder keeps its older date under a new number, so mail further back may be newer than
		// the last mail found. The server is asked for it by date: by the day, in its own time zone (RFC 3501 6.4.4), so a day wider.
		const last = hits.sort(newestFirst)[want - 1] as Hit;
		const since = new Date(Math.max(asked.since instanceof Date ? asked.since.getTime() : 0, last.at - DAY_MS));
		const first = uids[end] as number;
		const late = ((await client.search({ ...asked, since }, { uid: true })) || []).filter((uid) => uid < first).sort((a, b) => a - b);
		const taken = spare.rows > 0 ? late.slice(-spare.rows) : [];
		await read(taken);
		spare.rows -= taken.length;
		whole = taken.length === late.length;
	}
	return { hits, candidates: uids.length, cut, rest: uids.slice(0, end).filter((uid) => !seen.has(uid)).length, whole };
}

export async function search(session: Session, query: Query): Promise<Found> {
	const want = query.position + query.limit;
	const spare = { rows: SPARE };
	const looked: Looked[] = [];
	for (const { path, left } of searched((await session.shape()).folders, query)) {
		await session
			.within(path, true, async (client, box) => {
				looked.push(await newestIn(client, box, path, left, want, spare));
			})
			.catch((error: unknown) => {
				// A folder the server lists and then will not open hides no mail of the others.
				const fault = faultOf(error);
				if (!(fault instanceof MailServerError) || fault.fault !== "method") throw error;
			});
	}
	const hits = looked.flatMap((one) => one.hits).sort(newestFirst);
	const page = hits.slice(query.position, want);
	const mails = await heads(session, page.map((hit) => hit.id), query.withHeaders);
	// A folder with candidates left gave a full page: more may match further back, and the next page reads further.
	const deeper = looked.some((one) => one.whole && one.rest > 0);
	const most = looked.reduce((sum, one) => sum + one.candidates - one.cut, 0);
	return { mails, total: deeper ? Math.max(most, want + 1) : hits.length, partial: looked.some((one) => !one.whole) };
}
