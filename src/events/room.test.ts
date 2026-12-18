// New mail listed no further than a piece of work can check (src/events/room.ts): what is past it stays new for the next look.
import { expect, test } from "bun:test";
import type { News } from "../mail/model.ts";
import type { MailServer } from "../mail/server.ts";
import { newsWithin } from "./room.ts";

/** A folder of `count` new mails, numbered from 1, whose cursor is the number of the last mail listed. Each batch asked for. */
function folderOf(count: number) {
	const asked: { cursor: string | null; max: number }[] = [];
	const news: MailServer["news"] = async (_folderId, cursor, max): Promise<News> => {
		asked.push({ cursor, max });
		if (cursor === null) return { ids: [], cursor: "0", more: false, lost: false };
		const ids = Array.from({ length: count }, (_, at) => String(at + 1)).slice(Number(cursor), Number(cursor) + max);
		return { ids, cursor: ids.at(-1) ?? cursor, more: Number(cursor) + max < count, lost: false };
	};
	return { server: { news }, asked };
}

test("a batch past the room is asked again for the room, and its cursor ends there", async () => {
	const { server, asked } = folderOf(12);
	expect(await newsWithin(server, "inbox", "0", 100, 5)).toEqual({ ids: ["1", "2", "3", "4", "5"], cursor: "5", more: true, lost: false });
	expect(asked).toEqual([{ cursor: "0", max: 100 }, { cursor: "0", max: 5 }]);
});

test("a batch within the room is asked once", async () => {
	const { server, asked } = folderOf(3);
	expect(await newsWithin(server, "inbox", "0", 100, 5)).toMatchObject({ ids: ["1", "2", "3"], cursor: "3", more: false });
	expect(await newsWithin(server, "inbox", "0", 100, Number.POSITIVE_INFINITY)).toMatchObject({ ids: ["1", "2", "3"] });
	expect(asked).toHaveLength(2);
});

test("with no room the cursor stays and more is said to come; a first look still goes ahead", async () => {
	const { server, asked } = folderOf(3);
	expect(await newsWithin(server, "inbox", "0", 100, 0)).toEqual({ ids: [], cursor: "0", more: true, lost: false });
	expect(asked).toEqual([]);
	expect(await newsWithin(server, "inbox", null, 100, 0)).toEqual({ ids: [], cursor: "0", more: false, lost: false });
});
