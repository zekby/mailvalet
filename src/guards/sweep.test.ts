import { expect, test } from "bun:test";
import { addUser, createD1 } from "../testing/d1.ts";
import { addGrant, addMailbox, addSignedIn, signedIn } from "../testing/grants.ts";
import { sweep } from "./sweep.ts";

const NOW = 2_000_000_000;

test("the daily sweep drops grants past their end time and ends the sign-in of an agent left with none", async () => {
	const db = createD1();
	addUser(db, "ada");
	addMailbox(db, "ada", "m1");
	addMailbox(db, "ada", "m2");
	addSignedIn(db, "ada", "ran-out");
	addGrant(db, "ada", "ran-out", "m1", NOW - 1);
	addSignedIn(db, "ada", "one-left");
	addGrant(db, "ada", "one-left", "m1", NOW - 1);
	addGrant(db, "ada", "one-left", "m2", NOW + 1);
	// Inside its consent: no grant row yet.
	addSignedIn(db, "ada", "consenting");

	expect(await sweep(db, NOW)).toMatchObject({ grants: 2 });
	expect(signedIn(db, "ada", "ran-out")).toBe(false);
	expect(signedIn(db, "ada", "one-left")).toBe(true);
	expect(signedIn(db, "ada", "consenting")).toBe(true);
	expect(db.sqlite.prepare(`SELECT client_id AS clientId FROM "grant"`).all()).toEqual([{ clientId: "one-left" }]);
});
