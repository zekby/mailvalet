import { expect, test } from "bun:test";
import { blobId, blobOf, byFolder, keysOf, mailId, refOf, threadId, threadOf, uidsOf } from "./ids.ts";

const LONG = "受信".repeat(35);
const keys = keysOf(["INBOX", "Arşiv/2026 [x]", LONG]);

test("a mail's id says its folder, the folder's validity and its number, and nothing else passes", () => {
	const id = mailId("Arşiv/2026 [x]", 1699n, 42);
	expect(id).toMatch(/^[\w-]{12}\.1699\.42$/);
	const ref = { id, path: "Arşiv/2026 [x]", validity: "1699", uid: 42 };
	expect(refOf(id, keys)).toEqual(ref);
	expect(blobOf(blobId(id, "1.2"), keys)).toEqual({ ref, part: "1.2" });
	const inbox = mailId("INBOX", 1n, 1).split(".")[0];
	for (const bad of ["", "abc", `${inbox}.1.0`, `${inbox}.x.1`, `${inbox}.1.1.1`, `${inbox}.1.1 OR ALL`, "%%%.1.1"]) expect(refOf(bad, keys)).toBeNull();
	for (const bad of [`${id}:1 2`, `${id}:HEADER`, id]) expect(blobOf(bad, keys)).toBeNull();
	const thread = threadId("INBOX", 7n, "T123");
	expect(threadOf(thread, keys)).toEqual({ path: "INBOX", validity: "7", thread: "T123" });
	expect(blobOf(blobId(thread, "1"), keys)).toBeNull();
	expect(refOf(thread, keys)).toBeNull();
	expect(threadOf(id, keys)).toBeNull();
});

test("an id is short whatever the folder is called, and names no folder the mailbox does not have", () => {
	const id = mailId(LONG, 1699n, 42);
	expect(id).toHaveLength(mailId("INBOX", 1699n, 42).length);
	expect(refOf(id, keys)?.path).toBe(LONG);
	// The longest id: a validity and a number of ten digits each.
	expect(blobId(mailId(LONG, 4294967295n, 4294967295), "1.2.3").length).toBeLessThan(50);
	expect(refOf(mailId("Removed", 1n, 1), keys)).toBeNull();
	expect(refOf(id, keysOf(["INBOX"]))).toBeNull();
});

test("refs are grouped by folder in the order given", () => {
	const refs = [mailId("INBOX", 1n, 5), mailId(LONG, 1n, 2), mailId("INBOX", 1n, 3)].flatMap((id) => refOf(id, keys) ?? []);
	const groups = byFolder(refs);
	expect([...groups.keys()]).toEqual(["INBOX", LONG]);
	expect(uidsOf(groups.get("INBOX") ?? [])).toBe("5,3");
});
