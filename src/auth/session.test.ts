import { expect, test } from "bun:test";
import { isRecent, RECENT_MINUTES, safeNext } from "./session.ts";

const SITE = "https://mailvalet.test";

test("only a path of this site follows a sign-in, however another site's address is spelled", () => {
	for (const stays of ["/panel", "/panel/agents?q=a%20b", "/consent?client_id=x&sig=y", "/panel/settings#keys"]) expect(safeNext(stays, SITE)).toBe(stays);
	const leaves = ["//evil.example", "/\\evil.example", "/\\/evil.example", "/.//evil.example", "/..//evil.example", "/\t/evil.example", "/\n/evil.example", "/\r/evil.example", "https://evil.example/panel", "panel", "", "javascript:alert(1)"];
	for (const asked of leaves) expect(`${JSON.stringify(asked)} ${safeNext(asked, SITE)}`).toBe(`${JSON.stringify(asked)} /panel`);
	expect(safeNext(undefined, SITE)).toBe("/panel");
	expect(safeNext("//evil.example", SITE, "/sign-in")).toBe("/sign-in");
	// A path the parser rewrites is answered as the browser will read it, and that is still this site.
	expect(new URL(safeNext("/panel/../panel/agents", SITE), SITE).origin).toBe(SITE);
});

test("a sign-in is fresh for some minutes and no longer", () => {
	const user = { id: "u1", email: "zoe@example.com", since: 1000 };
	expect(isRecent(user, 1000 + RECENT_MINUTES * 60)).toBe(true);
	expect(isRecent(user, 1001 + RECENT_MINUTES * 60)).toBe(false);
});
