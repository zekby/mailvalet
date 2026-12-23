// The panel's controls as the browser calls them: the browsers signed in and ending them, a mailbox's live check, and the activity
// record as a CSV or JSON Lines file with formulas escaped and nothing of a mail in it.
import { expect, test } from "bun:test";
import { handlers as app } from "../index.ts";
import { json, signIn, SITE, type World, world } from "../testing/app.ts";
import { PASSWORD } from "../testing/jmap.ts";
import { mcpClient } from "../testing/mcp.ts";
import type { AsksPage, MailboxesPage, NewAgent, Sessions } from "./types.ts";

const EMAIL = "sam@example.com";
const sessionsOf = async (w: World, cookie: string) => (await (await w.ask("/api/panel/sessions", { headers: { cookie } })).json()) as Sessions;
const stateStatus = async (w: World, cookie: string) => (await w.ask("/api/panel/state", { headers: { cookie } })).status;

test("the browsers signed in are listed by id and times only, and another one is ended, or all the others at once", async () => {
	const w = world();
	const here = await signIn(w, EMAIL);
	const there = await signIn(w, EMAIL);
	const listed = await sessionsOf(w, here);
	expect(listed.rows).toHaveLength(2);
	expect(listed.rows.map((row) => Object.keys(row).sort())).toEqual([["createdAt", "current", "expiresAt", "id", "updatedAt"], ["createdAt", "current", "expiresAt", "id", "updatedAt"]]);
	const [current, other] = listed.rows;
	expect(current?.current).toBe(true);
	expect(other?.current).toBe(false);
	const tokens = (w.db.sqlite.prepare("SELECT token FROM session").all() as { token: string }[]).map((row) => row.token);
	for (const token of tokens) expect(JSON.stringify(listed)).not.toContain(token);
	expect((await w.ask(`/api/panel/sessions/${current?.id}`, json(here, "DELETE"))).status).toBe(409);
	expect((await w.ask("/api/panel/sessions/nobody", json(here, "DELETE"))).status).toBe(404);
	expect((await w.ask(`/api/panel/sessions/${other?.id}`, json(here, "DELETE"))).status).toBe(204);
	expect(await stateStatus(w, there)).toBe(302);
	expect(await stateStatus(w, here)).toBe(200);
	const third = await signIn(w, EMAIL);
	const fourth = await signIn(w, EMAIL);
	expect((await w.ask("/api/panel/sessions/revoke-others", json(here, "POST"))).status).toBe(204);
	expect([await stateStatus(w, third), await stateStatus(w, fourth), await stateStatus(w, here)]).toEqual([302, 302, 200]);
	expect((await sessionsOf(w, here)).rows).toHaveLength(1);
});

test("a mailbox's live check counts its folders and addresses, marks a refused login, and clears the mark once it works", async () => {
	const w = world();
	const cookie = await signIn(w, EMAIL);
	const { id } = (await (await w.ask("/api/panel/mailboxes", json(cookie, "POST", { address: "me@example.com", password: PASSWORD, approved: "JMAP example.com:443" }))).json()) as { id: string };
	const check = () => w.ask(`/api/panel/mailboxes/${id}/test`, json(cookie, "POST"));
	const error = () => w.db.sqlite.prepare("SELECT error FROM mailbox WHERE id = ?").get(id);
	const ok = await check();
	expect(await ok.json()).toEqual({ folders: w.jmap.folders.length, addresses: w.jmap.identities.length });
	w.jmap.password = "changed";
	const refused = await check();
	expect(refused.status).toBe(502);
	expect(((await refused.json()) as { error: string }).error).toBe("refused");
	expect(error()).toEqual({ error: "reconnect" });
	w.jmap.password = PASSWORD;
	expect((await check()).status).toBe(200);
	expect(error()).toEqual({ error: null });
	expect((await w.ask("/api/panel/mailboxes/nope/test", json(cookie, "POST"))).status).toBe(404);
});

test("a mailbox's outreach limits are set whole, by its own person only, and never past what the schema takes", async () => {
	const w = world();
	const cookie = await signIn(w, EMAIL);
	const { id } = (await (await w.ask("/api/panel/mailboxes", json(cookie, "POST", { address: "me@example.com", password: PASSWORD, approved: "JMAP example.com:443" }))).json()) as { id: string };
	const set = (limits: unknown, by = cookie, mailbox = id) => w.ask(`/api/panel/mailboxes/${mailbox}/outreach`, json(by, "PUT", limits));
	const now = async () => ((await (await w.ask("/api/panel/mailboxes", { headers: { cookie } })).json()) as MailboxesPage).rows[0]?.outreach;
	expect(await now()).toEqual({});
	expect((await set({ perDay: 20, links: 0, known: ["*@Team.example"] })).status).toBe(204);
	expect(await now()).toEqual({ perDay: 20, links: 0, known: ["*@team.example"] });
	for (const bad of [{ perDay: -1 }, { perHour: 0 }, { addressDays: 91 }, { perWeek: 1 }, { known: ["team"] }]) expect([bad, (await set(bad)).status]).toEqual([bad, 400]);
	expect((await set({ perDay: 1 }, await signIn(w, "eve@example.com"))).status).toBe(404);
	expect((await set({}, cookie, "nope")).status).toBe(404);
	expect((await set({ perHour: 5 })).status).toBe(204);
	expect(await now()).toEqual({ perHour: 5 });
	// An old sign-in may tighten them, not loosen them.
	const stored = w.db.sqlite.prepare('SELECT "createdAt" AS at FROM session').get() as { at: number | string };
	const hourAgo = new Date(Date.now() - 3_600_000);
	w.db.sqlite.prepare('UPDATE session SET "createdAt" = ?').run(typeof stored.at === "number" ? hourAgo.getTime() : hourAgo.toISOString());
	expect((await set({ perHour: 4 })).status).toBe(204);
	const refused = await set({});
	expect([refused.status, ((await refused.json()) as { error: string }).error]).toEqual([403, "sign_in_again"]);
	expect(await now()).toEqual({ perHour: 4 });
});

test("the activity export holds ids, names, outcomes, times and shield counts, with formulas escaped and no mail id or note", async () => {
	const w = world();
	const cookie = await signIn(w, EMAIL);
	const name = '=HYPERLINK("https://evil.example")';
	const { clientId } = (await (await w.ask("/api/panel/agents", json(cookie, "POST", { name }))).json()) as { clientId: string };
	const userId = (w.db.sqlite.prepare('SELECT id FROM "user"').get() as { id: string }).id;
	const detail = JSON.stringify({ mails: ["mail-secret-id"], count: 1, shield: { codes: 2, hidden: 1 } });
	w.db.sqlite.prepare("INSERT INTO activity (user_id, client_id, mailbox_id, tool, outcome, note, detail, at, ms) VALUES (?, ?, NULL, 'search_mail', 'done', 'a kept note', ?, ?, 12)").run(userId, clientId, detail, 1_800_000_000);
	const csv = await w.ask("/api/panel/activity/export?format=csv", { headers: { cookie } });
	expect(csv.headers.get("content-disposition")).toBe('attachment; filename="mailvalet-activity.csv"');
	expect(csv.headers.get("cache-control")).toBe("no-store");
	expect(csv.headers.get("content-type")).toContain("text/csv");
	const text = await csv.text();
	expect(text.split("\r\n")[0]).toBe("id,at,agent_id,agent,mailbox_id,mailbox,tool,outcome,ms,shield");
	expect(text).toContain(`"'=HYPERLINK(""https://evil.example"")"`);
	expect(text).toContain("2027-01-15T08:00:00.000Z");
	expect(text).toContain("codes:2 hidden:1");
	for (const kept of ["mail-secret-id", "a kept note"]) expect(text).not.toContain(kept);
	const lines = (await (await w.ask("/api/panel/activity/export?format=jsonl", { headers: { cookie } })).text()).trim().split("\n");
	expect(lines.map((line) => JSON.parse(line))).toMatchObject([{ at: "2027-01-15T08:00:00.000Z", agent_id: clientId, agent: name, mailbox_id: null, mailbox: null, tool: "search_mail", outcome: "done", ms: 12, shield: { codes: 2, hidden: 1 } }]);
	for (const kept of ["mail-secret-id", "a kept note", '"mails"', '"note"']) expect(lines.join("\n")).not.toContain(kept);
	const narrowed = await (await w.ask("/api/panel/activity/export?format=csv&tool=send_mail", { headers: { cookie } })).text();
	expect(narrowed.trim().split("\r\n")).toHaveLength(1);
});

test("approving a waiting send requires the displayed revision, so a draft edited elsewhere is not sent unseen", async () => {
	const w = world();
	const cookie = await signIn(w, EMAIL);
	const { id: mailbox } = (await (await w.ask("/api/panel/mailboxes", json(cookie, "POST", { address: "me@example.com", password: PASSWORD, approved: "JMAP example.com:443" }))).json()) as { id: string };
	const made = (await (await w.ask("/api/panel/agents", json(cookie, "POST", { name: "Helper" }))).json()) as NewAgent;
	await w.ask(`/api/panel/agents/${made.clientId}/grants/${mailbox}`, json(cookie, "PUT", { level: "ask", rules: { days: 30 }, expiresAt: null }));
	const agent = mcpClient(async (req) => app.fetch(new Request(`${SITE}/mcp`, { method: "POST", headers: req.headers, body: await req.text() }), w.env), { authorization: `Bearer ${made.key}` });
	const draft = await agent.call("draft_mail", { mailbox: "me@example.com", to: ["ada@there.example"], subject: "Old", body: "First body" });
	await agent.call("send_mail", { mailbox: "me@example.com", draft: draft.draft });
	const [waiting] = ((await (await w.ask("/api/panel/asks", { headers: { cookie } })).json()) as AsksPage).rows;
	expect(waiting?.revision).toBe(0);
	const edited = await w.ask(`/api/panel/asks/${waiting?.id}/draft`, json(cookie, "PATCH", { revision: 0, subject: "New", text: "Updated body" }));
	expect(await edited.json()).toEqual({ revision: 1 });
	const stale = await w.ask(`/api/panel/asks/${waiting?.id}`, json(cookie, "POST", { yes: true, revision: 0 }));
	expect(stale.status).toBe(409);
	expect(await stale.json()).toMatchObject({ error: "stale" });
	expect(w.jmap.sent).toEqual([]);
	const ok = await w.ask(`/api/panel/asks/${waiting?.id}`, json(cookie, "POST", { yes: true, revision: 1 }));
	expect(await ok.json()).toEqual({ state: "sent", reason: null });
	expect(w.jmap.sent).toHaveLength(1);
});
