// Refreshes that race, and the reconnect mark each piece of work makes: only against the bundle it last held.
import { afterEach, expect, test } from "bun:test";
import { nowSeconds } from "../../core/env.ts";
import { USER } from "../../testing/mcp.ts";
import { connected, type FakeProvider, fakeProvider, heldBundle, tokens } from "../../testing/oauth.ts";
import { markMailbox } from "../open.ts";
import { mailboxOf } from "../store.ts";
import { tokenSource } from "./tokens.ts";

let provider: FakeProvider | null = null;
afterEach(() => provider?.restore());

test("of two refreshes at once the first write stays, and the second call works on from it", async () => {
	provider = fakeProvider([tokens("a2", "r2"), tokens("a3", "r3")]);
	const { env, box } = await connected("microsoft", { refresh: "r1", access: "a1", expiresAt: nowSeconds() - 1 });
	const seen: string[] = [];
	expect(await tokenSource(env, box)()).toBe("a2");
	const first = (await mailboxOf(env.DB, USER, box.id))?.secretEnc ?? "";
	// This call read the mailbox before the first refresh was written.
	expect(await tokenSource(env, box, (sealed) => seen.push(sealed))()).toBe("a2");
	expect(provider.calls).toHaveLength(2);
	expect(await heldBundle(env, box.id)).toMatchObject({ refresh: "r2", access: "a2" });
	expect(seen).toEqual([first]);
});

test("a call whose refresh lost the race never signs in with its own token, so a refusal of that token marks no healthy mailbox", async () => {
	provider = fakeProvider([tokens("a2", "r2"), tokens("a3", "r3")]);
	const { env, box } = await connected("microsoft", { refresh: "r1", access: "a1", expiresAt: nowSeconds() - 1 });
	const loser = { ...box };
	expect(await tokenSource(env, box)()).toBe("a2");
	const winner = (await mailboxOf(env.DB, USER, box.id))?.secretEnc ?? "";
	// The loser's own a3 never reaches a mail server: the token it signs in with and the bundle a mark would name are both the winner's.
	expect(await tokenSource(env, loser, (sealed) => (loser.secretEnc = sealed))()).toBe("a2");
	expect(loser.secretEnc).toBe(winner);
	expect(await mailboxOf(env.DB, USER, box.id)).toMatchObject({ secretEnc: winner, error: null });
	// Had it signed in with a3 and been refused, the mark it makes against the bundle it read first would leave the winner healthy.
	expect(await markMailbox(env.DB, box)).toBe(false);
});

test("a reconnect mark names the bundle the work last held: a newer one in D1 stays healthy", async () => {
	provider = fakeProvider([tokens("a2", "r2")]);
	const { env, box } = await connected("microsoft", { refresh: "r1", access: "a1", expiresAt: nowSeconds() - 1 });
	const stale = { ...box };
	const work = { ...box };
	expect(await tokenSource(env, work, (sealed) => (work.secretEnc = sealed))()).toBe("a2");
	expect(work.secretEnc === box.secretEnc).toBe(false);
	// A call that read the mailbox before the refresh, and whose own refresh lost the race, marks nothing.
	expect(await markMailbox(env.DB, stale)).toBe(false);
	// The work whose mail server then refused the fresh token does mark it.
	expect(await markMailbox(env.DB, work)).toBe(true);
});

test("a refresh from the bundle a losing call marked lifts the mark", async () => {
	provider = fakeProvider([tokens("a2", "r2")]);
	const { env, box } = await connected("microsoft", { refresh: "r1", access: "a1", expiresAt: nowSeconds() - 1 });
	expect(await markMailbox(env.DB, box)).toBe(true);
	expect(await tokenSource(env, box)()).toBe("a2");
	expect((await mailboxOf(env.DB, USER, box.id))?.error).toBeNull();
});
