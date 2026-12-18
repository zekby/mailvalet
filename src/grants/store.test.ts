import { expect, test } from "bun:test";
import { addUser, createD1 } from "../testing/d1.ts";
import { addGrant, addMailbox, addSignedIn, signedIn } from "../testing/grants.ts";
import { agentsOf, changeGrant } from "./store.ts";

const NOW = 2_000_000_000;

test("taking away an agent's last live grant ends its sign-in, though a grant past its end time is still stored", async () => {
	const db = createD1();
	addUser(db, "ada");
	addMailbox(db, "ada", "m1");
	addMailbox(db, "ada", "m2");
	addSignedIn(db, "ada", "c1");
	addGrant(db, "ada", "c1", "m1", NOW - 1);
	addGrant(db, "ada", "c1", "m2", null);

	expect(await changeGrant(db, "ada", "c1", "m2", null, NOW)).toBe(true);
	expect(signedIn(db, "ada", "c1")).toBe(false);
	expect(await agentsOf(db, "ada")).toEqual([]);
});
