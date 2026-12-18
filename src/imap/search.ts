// A search filter (src/mail/model.ts) for IMAP. IMAP searches one folder at a time, compares days and cannot ask for attached
// files, so a filter becomes three things: the folders to look in, a search that finds at least what the filter means, and a check
// of each found mail that cuts it to exactly that.
import type { SearchObject } from "imapflow";
import type { Condition, Filter } from "../mail/model.ts";

/** A filter with some of its conditions answered: all of it true, all of it false, or what is left to ask. */
export type Reduced = Filter | boolean;

/** Answers conditions and folds what follows from the answers. `answer` gives null for a condition it leaves in. */
export function reduce(filter: Filter, answer: (condition: Condition) => boolean | null): Reduced {
	if (!("operator" in filter)) return answer(filter) ?? filter;
	const and = filter.operator === "AND";
	const left: Filter[] = [];
	for (const one of filter.conditions) {
		const got = reduce(one, answer);
		if (got === !and) return !and;
		if (got !== and) left.push(got as Filter);
	}
	return left.length === 0 ? and : left.length === 1 ? (left[0] as Filter) : { operator: filter.operator, conditions: left };
}

const some = (filter: Reduced, test: (condition: Condition) => boolean): boolean =>
	typeof filter === "boolean" ? false : "operator" in filter ? filter.conditions.some((one) => some(one, test)) : test(filter);

/** What the filter asks of a mail that lives in this folder: the folder conditions are answered. */
export const inFolder = (filter: Filter | null, path: string): Reduced =>
	filter === null ? true : reduce(filter, (one) => ("inMailbox" in one ? one.inMailbox === path : "inMailboxOtherThan" in one ? !one.inMailboxOtherThan.includes(path) : null));

/** Whether the filter asks for this folder by name. */
export const names = (filter: Filter | null, path: string): boolean => filter !== null && some(filter, (one) => "inMailbox" in one && one.inMailbox === path);

export const asksFiles = (filter: Reduced): boolean => some(filter, (one) => "hasAttachment" in one);

const DAY_MS = 86_400_000;
const FLAGS: Record<string, "seen" | "flagged" | "draft" | "answered"> = { $seen: "seen", $flagged: "flagged", $draft: "draft", $answered: "answered" };

function keyOf(condition: Condition): SearchObject {
	if ("from" in condition) return { from: condition.from };
	if ("to" in condition) return { to: condition.to };
	if ("cc" in condition) return { cc: condition.cc };
	if ("subject" in condition) return { subject: condition.subject };
	if ("text" in condition) return { text: condition.text };
	// IMAP compares the day a mail arrived, in the server's own time zone (RFC 3501 6.4.4): ask a day wider on each side.
	if ("after" in condition) return { since: new Date(Date.parse(condition.after) - DAY_MS) };
	if ("before" in condition) return { before: new Date(Date.parse(condition.before) + 2 * DAY_MS) };
	if ("hasKeyword" in condition) {
		const flag = FLAGS[condition.hasKeyword];
		return flag ? { [flag]: true } : { keyword: condition.hasKeyword };
	}
	if ("notKeyword" in condition) {
		const flag = FLAGS[condition.notKeyword];
		return flag ? { [flag]: false } : { unKeyword: condition.notKeyword };
	}
	// Attached files, and a folder condition that was not answered: IMAP has no search key for them.
	return { all: true };
}

const isAll = (search: SearchObject): boolean => Object.keys(search).length === 1 && search.all === true;

function both(a: SearchObject, b: SearchObject): SearchObject {
	if (isAll(a)) return b;
	if (isAll(b)) return a;
	if (!Object.keys(b).some((key) => key in a)) return { ...a, ...b };
	// A search object holds each key once, so two conditions of one kind are joined as NOT (NOT a OR NOT b).
	return { not: { or: [{ not: a }, { not: b }] } };
}

/** The IMAP search of what is left of a filter in one folder. It finds every mail the filter means and may find more. */
export function searchOf(filter: Filter | true): SearchObject {
	if (filter === true) return { all: true };
	if (!("operator" in filter)) return keyOf(filter);
	const each = filter.conditions.map(searchOf);
	return filter.operator === "OR" ? (each.some(isAll) ? { all: true } : { or: each }) : each.reduce(both);
}

/** Whether a found mail is what the filter means: the conditions IMAP could only ask roughly are checked on the mail itself. */
export function exact(filter: Filter | true, receivedMs: number, hasFiles: () => boolean): boolean {
	if (filter === true) return true;
	const got = reduce(filter, (one) => ("after" in one ? receivedMs >= Date.parse(one.after) : "before" in one ? receivedMs < Date.parse(one.before) : "hasAttachment" in one ? hasFiles() === one.hasAttachment : true));
	return got === true;
}
