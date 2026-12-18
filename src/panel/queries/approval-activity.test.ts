import { expect, test } from "bun:test";
import { runAsk } from "../../asks/run.ts";
import { asksOf, decide } from "../../asks/store.ts";
import { callsToday } from "../../guards/quota.ts";
import { activityOf } from "../../mcp/activity.ts";
import { AGENT, NOW, rig, USER } from "../../testing/mcp.ts";
import { agentSeen } from "./agent.ts";
import { countedOf } from "./overview.ts";

test("a reviewed reply shows one send across the agent, overview and filtered activity without a second quota charge", async () => {
	const r = await rig("ask", { folders: ["inbox"], days: 7, send: { replyOnly: true } });
	r.jmap.add({ id: "question", subject: "Print run" });
	const { draft } = await r.call("draft_mail", { mailbox: r.mailbox, reply_to: "question", body: "Please print 500 copies." });
	expect((await r.call("send_mail", { mailbox: r.mailbox, draft })).state).toBe("waiting_for_person");
	const usage = await callsToday(r.env, USER, NOW);
	expect((await agentSeen(r.db, USER, AGENT, NOW, "UTC"))?.sent).toBe(0);

	const [ask] = await asksOf(r.db, USER);
	const running = await decide(r.db, USER, ask.id, true, NOW);
	if (!running) throw new Error("Expected a waiting reply");
	expect((await runAsk(r.env, running, NOW)).state).toBe("sent");

	const filter = { clientId: AGENT, mailboxId: r.mailbox };
	const rows = await activityOf(r.db, USER, null, filter);
	expect(rows.map((row) => [row.tool, row.outcome, row.detail?.sent === true])).toEqual([
		["send_mail", "done", true],
		["send_mail", "asked", false],
		["draft_mail", "done", false],
	]);
	expect((await agentSeen(r.db, USER, AGENT, NOW, "UTC"))?.sent).toBe(1);
	expect((await countedOf(r.db, USER, 7, NOW, "UTC")).byDay.at(-1)?.sent).toBe(1);
	expect(await callsToday(r.env, USER, NOW)).toEqual(usage);
});
