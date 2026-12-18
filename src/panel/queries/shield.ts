// What the shield kept from the person's agents since a time, by kind: the sums of `detail.shield` in the activity record
// (src/core/shield.ts). Kinds count in units of their own, so they are never summed into one number.
import { type Shield, SHIELD_KINDS, type ShieldKind } from "../../core/shield.ts";

export async function shieldOf(db: D1Database, userId: string, from: number): Promise<Shield> {
	const { results } = await db
		.prepare(
			// Served by the index activity_of_user (user_id, at).
			"SELECT j.key AS kind, sum(j.value) AS n FROM activity, json_each(activity.detail, '$.shield') AS j WHERE activity.user_id = ?1 AND activity.at >= ?2 AND j.type = 'integer' GROUP BY 1",
		)
		.bind(userId, from)
		.all<{ kind: string; n: number }>();
	const known = (kind: string): kind is ShieldKind => (SHIELD_KINDS as readonly string[]).includes(kind);
	return Object.fromEntries(results.filter((row) => known(row.kind) && row.n > 0).map((row) => [row.kind, row.n])) as Shield;
}
