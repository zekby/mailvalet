// A calendar invite as events. Read from the parsed properties as written: a repeat rule is told, never expanded (one rule can
// name a time every second), and a sender's time zone is never registered (that registry is shared by every request).
import type { Taken } from "../core/shield.ts";
import { ADDRESS } from "../tools/kit.ts";
import { ATTENDEE_STATES, EVENT_STATES, INVITE_METHODS } from "../tools/states.ts";
import { lineOf, textOfPart } from "../text/clean.ts";
import type { Fence } from "../text/fence.ts";

const EVENTS_PER_CALL = 20;
/** Event blocks parsed in one call to find `EVENTS_PER_CALL` with a start: an invite of many events is never parsed whole. */
const BLOCKS_PER_CALL = 200;
const ATTENDEES_MAX = 50;

type Method = (typeof INVITE_METHODS)[number];
type AttendeeState = (typeof ATTENDEE_STATES)[number];
type EventState = (typeof EVENT_STATES)[number];

export type Attendee = { address: string; state: AttendeeState };
export type Event = {
	summary?: string;
	start_at?: string;
	end_at?: string;
	all_day?: boolean;
	timezone?: string;
	end_timezone?: string;
	location?: string;
	organizer?: string;
	attendees: Attendee[];
	attendees_more?: number;
	repeats?: string;
	state?: EventState;
	description?: string;
	description_more?: number;
};
/** `next`: the index of the event the answer goes on from, null at the end. */
export type Invite = { method?: Method; events: Event[]; next: number | null };

/** jCal (RFC 7265): a component is [name, properties, components]; a property is [name, parameters, type, ...values]. */
type Prop = [string, Record<string, unknown>, string, ...unknown[]];
type Comp = [string, Prop[], Comp[]];

/** Methods that answer or end an invite carry no start of their own (RFC 5546). */
const WITHOUT_START: readonly Method[] = ["reply", "cancel", "refresh", "declinecounter"];
const MARK = /^(BEGIN|END):([A-Z0-9-]+)[ \t]*$/i;
/** A line break followed by one space or tab continues the line before it (RFC 5545, 3.1). */
const FOLD = /\r?\n[ \t]/g;
const WHEN = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(Z)?)?$/;

const propsOf = (comp: Comp, name: string): Prop[] => comp[1].filter((prop) => prop[0] === name);
const firstOf = (comp: Comp, name: string): Prop | undefined => propsOf(comp, name)[0];
const textOf = (prop: Prop | undefined): string => (typeof prop?.[3] === "string" ? prop[3] : "");
const word = <W extends string>(list: readonly W[], said: string): W | undefined => list.find((one) => one === said.toLowerCase().replace(/-/g, "_"));
const some = <K extends string, V>(key: K, value: V | undefined | ""): Partial<Record<K, V>> => (value === undefined || value === "" ? {} : ({ [key]: value } as Record<K, V>));

function addressOf(prop: Prop | undefined): string | undefined {
	const found = ADDRESS.safeParse(textOf(prop).replace(/^mailto:/i, ""));
	return found.success ? found.data : undefined;
}

/** A time as the invite wrote it: `Z` only for UTC, else the wall time and its zone's name. */
function timeOf(prop: Prop | undefined, taken?: Taken): { at: string; allDay: boolean; zone: string } | null {
	const at = textOf(prop);
	if (!prop || !WHEN.test(at)) return null;
	const zone = typeof prop[1].tzid === "string" && !at.endsWith("Z") ? lineOf(prop[1].tzid, taken) : "";
	return { at, allDay: prop[2] === "date", zone };
}

/** The rule as one line, `FREQ=WEEKLY;BYDAY=MO`. */
function ruleOf(prop: Prop | undefined, taken?: Taken): string {
	const rule = prop?.[3];
	if (!rule || typeof rule !== "object") return "";
	const parts = Object.entries(rule as Record<string, unknown>).map(([key, value]) => `${key.toUpperCase()}=${Array.isArray(value) ? value.join(",") : String(value)}`);
	return lineOf(parts.join(";"), taken);
}

function attendeesOf(comp: Comp): { attendees: Attendee[]; more: number } {
	const all = propsOf(comp, "attendee").flatMap((prop) => {
		const address = addressOf(prop);
		const said = typeof prop[1].partstat === "string" ? prop[1].partstat : "";
		return address ? [{ address, state: word(ATTENDEE_STATES, said) ?? "needs_action" }] : [];
	});
	return { attendees: all.slice(0, ATTENDEES_MAX), more: Math.max(0, all.length - ATTENDEES_MAX) };
}

/** `share`: the most characters of its description; what is left out is counted in `description_more`. */
function eventOf(comp: Comp, fence: Fence, share: number, taken: Taken | undefined): Event {
	const start = timeOf(firstOf(comp, "dtstart"), taken);
	const end = timeOf(firstOf(comp, "dtend"), taken);
	const { attendees, more } = attendeesOf(comp);
	const whole = textOfPart(textOf(firstOf(comp, "description")), "text/plain", taken);
	const about = whole.slice(0, share);
	return {
		...some("summary", lineOf(textOf(firstOf(comp, "summary")), taken)),
		...some("start_at", start?.at),
		...some("end_at", end?.at),
		...(start?.allDay ? { all_day: true } : {}),
		...some("timezone", start?.zone),
		...some("end_timezone", end?.zone === start?.zone ? undefined : end?.zone),
		...some("location", lineOf(textOf(firstOf(comp, "location")), taken)),
		...some("organizer", addressOf(firstOf(comp, "organizer"))),
		attendees,
		...(more > 0 ? { attendees_more: more } : {}),
		...some("repeats", ruleOf(firstOf(comp, "rrule"), taken)),
		...some("state", word(EVENT_STATES, textOf(firstOf(comp, "status")))),
		...some("description", about ? fence.wrap(about) : undefined),
		...(whole.length > about.length ? { description_more: whole.length - about.length } : {}),
	};
}

/** The unfolded lines of the first calendar: its own properties, and each top-level event as a range of lines. Found by BEGIN and END lines alone. */
type Layout = { lines: string[]; head: string[]; events: [number, number][] };

/** Null when no calendar begins or the first one never ends. */
function layoutOf(text: string): Layout | null {
	const lines = text.replace(FOLD, "").split(/\r?\n/);
	const head: string[] = [];
	const events: [number, number][] = [];
	let depth = 0;
	let event = -1;
	for (const [at, line] of lines.entries()) {
		const mark = MARK.exec(line);
		const begins = mark?.[1]?.toUpperCase() === "BEGIN";
		const name = mark?.[2]?.toUpperCase();
		if (depth === 0) {
			if (begins && name === "VCALENDAR") depth = 1;
			continue;
		}
		if (mark) depth += begins ? 1 : -1;
		if (depth === 0) return { lines, head, events };
		if (begins && depth === 2 && name === "VEVENT") event = at;
		if (!mark && depth === 1) head.push(line);
		if (mark && !begins && depth === 1 && event >= 0) {
			events.push([event, at + 1]);
			event = -1;
		}
	}
	return null;
}

/** One component parsed; null when it is not one. */
function componentOf(parse: (text: string) => unknown, lines: string[]): Comp | null {
	let parsed: unknown;
	try {
		parsed = parse(lines.join("\r\n"));
	} catch {
		return null;
	}
	return Array.isArray(parsed) && typeof parsed[0] === "string" && Array.isArray(parsed[1]) && Array.isArray(parsed[2]) ? (parsed as Comp) : null;
}

/**
 * The events of an invite from the `from`th event block on; null when it is no calendar or holds no event. A block that does not
 * parse is passed over. `taken`: what cleaning took out of the events given.
 */
export async function inviteOf(text: string, from: number, fence: Fence, charsMax: number, taken?: Taken): Promise<Invite | null> {
	const layout = layoutOf(text);
	if (!layout || from >= layout.events.length) return null;
	const { default: ICAL } = await import("ical.js");
	const parse = (one: string): unknown => ICAL.parse(one);
	const calendar = componentOf(parse, ["BEGIN:VCALENDAR", ...layout.head, "END:VCALENDAR"]);
	if (calendar?.[0] !== "vcalendar") return null;
	const method = word(INVITE_METHODS, textOf(firstOf(calendar, "method")));
	const startless = method !== undefined && WITHOUT_START.includes(method);
	const chosen: Comp[] = [];
	const stop = Math.min(layout.events.length, from + BLOCKS_PER_CALL);
	let at = from;
	for (; at < stop && chosen.length < EVENTS_PER_CALL; at++) {
		const [first, end] = layout.events[at] ?? [0, 0];
		const comp = componentOf(parse, layout.lines.slice(first, end));
		if (comp?.[0] === "vevent" && (startless || timeOf(firstOf(comp, "dtstart")) !== null)) chosen.push(comp);
	}
	const next = at < layout.events.length ? at : null;
	if (chosen.length === 0 && from === 0 && next === null) return null;
	const share = Math.floor(charsMax / Math.max(chosen.length, 1));
	return { ...some("method", method), events: chosen.map((comp) => eventOf(comp, fence, share, taken)), next };
}
