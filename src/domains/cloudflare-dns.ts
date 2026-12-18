// The DNS records a Cloudflare setup writes in the person's zone (cloudflare-setup.ts), each marked as Mailvalet's. A record that
// is there already is kept; one of Mailvalet's own with another value is changed; any other is never touched. A record that would
// clash with one that is not Mailvalet's (another MX at the name, a second SPF, a CNAME at a taken name) stops the setup before
// anything is written.
import * as z from "zod";
import { hostOf, txtOf } from "../core/dns.ts";
import { CF_ID, type Cloudflare } from "./cloudflare-api.ts";
import type { DnsRecord } from "./config.ts";

/** The comment on each record a setup writes: how a later setup knows the record is Mailvalet's to change. */
export const MARK = "Mailvalet";
const LISTED = 100;
/** A TXT character-string holds at most 255 bytes (RFC 1035 3.3); a longer value is written as several. */
const TXT_STRING = 255;

const ZONE_RECORD = z.object({
	id: CF_ID,
	type: z.string(),
	name: z.string().max(253),
	content: z.string().max(4096),
	priority: z.number().int().optional(),
	comment: z.string().max(500).nullable().optional(),
});
export type ZoneRecord = z.infer<typeof ZONE_RECORD>;

/** A value as quoted TXT strings, each at most TXT_STRING long. */
function quoted(value: string): string {
	const strings: string[] = [];
	for (let at = 0; at < value.length; at += TXT_STRING) strings.push(`"${value.slice(at, at + TXT_STRING).replace(/["\\]/g, "\\$&")}"`);
	return strings.join(" ");
}

/** The record as Cloudflare takes it: TXT quoted, a CNAME never proxied (DNS only), and marked. */
function bodyOf(one: DnsRecord): Record<string, unknown> {
	return {
		type: one.type,
		name: one.name,
		content: one.type === "TXT" ? quoted(one.value) : one.value,
		ttl: 1,
		comment: MARK,
		...(one.priority === null ? {} : { priority: one.priority }),
		...(one.type === "CNAME" ? { proxied: false } : {}),
	};
}

/** The zone's records of one type at one name. */
export const recordsAt = (cf: Cloudflare, zoneId: string, type: DnsRecord["type"], name: string): Promise<ZoneRecord[]> =>
	cf({ path: `/zones/${zoneId}/dns_records?type=${type}&name.exact=${encodeURIComponent(name)}&per_page=${LISTED}`, need: "dns" }, z.array(ZONE_RECORD).max(LISTED));

/** Whether the zone's record holds what `want` asks. */
function holds(want: DnsRecord, one: ZoneRecord): boolean {
	if (want.type === "TXT") return txtOf(one.content) === want.value;
	const sameHost = hostOf(one.content) === hostOf(want.value);
	return want.type === "MX" ? sameHost && one.priority === want.priority : sameHost;
}

const isSpf = (text: string): boolean => /^v=spf1(\s|$)/i.test(text);

/** A write: a new record, or one of Mailvalet's own changed to the value asked now. */
export type Write = { add: DnsRecord } | { change: string; to: DnsRecord };
/** What writing `wants` at one type and name does. `clashes`: what cannot be written without touching a record not Mailvalet's. */
export type Plan = { writes: Write[]; clashes: DnsRecord[] };

/** The plan for `wants`, all of one type and name, against the zone's records `found` there. Pure. */
export function planAt(wants: readonly DnsRecord[], found: readonly ZoneRecord[]): Plan {
	const used = new Set<string>();
	const left = wants.filter((want) => {
		const same = found.find((one) => !used.has(one.id) && holds(want, one));
		if (same) used.add(same.id);
		return !same;
	});
	const writes: Write[] = [];
	const toAdd: DnsRecord[] = [];
	for (const want of left) {
		const ours = found.find((one) => !used.has(one.id) && one.comment === MARK);
		if (ours) {
			used.add(ours.id);
			writes.push({ change: ours.id, to: want });
		} else {
			toAdd.push(want);
		}
	}
	const extra = found.filter((one) => !used.has(one.id));
	const first = wants[0];
	if (first && extra.length > 0) {
		if (first.type === "TXT") {
			const spf = wants.find((one) => isSpf(one.value));
			if (spf && extra.some((one) => isSpf(txtOf(one.content)))) return { writes: [], clashes: [spf] };
		} else {
			return { writes: [], clashes: [first] };
		}
	}
	for (const want of toAdd) writes.push({ add: want });
	return { writes, clashes: [] };
}

/** The plan for every record in `wants`, read from the zone one type and name at a time. Reads only. */
export async function planRecords(cf: Cloudflare, zoneId: string, wants: readonly DnsRecord[]): Promise<Plan> {
	const groups = new Map<string, DnsRecord[]>();
	for (const want of wants) groups.set(`${want.type} ${want.name}`, [...(groups.get(`${want.type} ${want.name}`) ?? []), want]);
	const plan: Plan = { writes: [], clashes: [] };
	for (const group of groups.values()) {
		const [first] = group;
		if (!first) continue;
		const one = planAt(group, await recordsAt(cf, zoneId, first.type, first.name));
		plan.writes.push(...one.writes);
		plan.clashes.push(...one.clashes);
	}
	return plan;
}

/** Writes the plan, one record at a time. Answers how many records it wrote. */
export async function writeRecords(cf: Cloudflare, zoneId: string, writes: readonly Write[]): Promise<number> {
	for (const write of writes) {
		if ("add" in write) await cf({ method: "POST", path: `/zones/${zoneId}/dns_records`, json: bodyOf(write.add), need: "dns" }, ZONE_RECORD);
		else await cf({ method: "PATCH", path: `/zones/${zoneId}/dns_records/${write.change}`, json: bodyOf(write.to), need: "dns" }, ZONE_RECORD);
	}
	return writes.length;
}
