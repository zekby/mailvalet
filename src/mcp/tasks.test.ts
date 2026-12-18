// A send that waits for the person, as an MCP task: what a host that reads tasks gets in place of the words, how the task follows
// the person's answer, how the agent takes it back, and that no other agent reaches it.
import { expect, test } from "bun:test";
import { runAsk } from "../asks/run.ts";
import { asksOf, decide } from "../asks/store.ts";
import { type Client, NOW, READS_TASKS, rig, USER } from "../testing/mcp.ts";

const TASK_NOT_FOUND = "Task not found";

/** An ask-first agent whose send waits, asked as a host that reads tasks. */
async function waitingSend() {
	const r = await rig("ask");
	const draft = String((await r.call("draft_mail", { mailbox: r.mailbox, to: ["ada@there.example"], subject: "Hi", body: "Hello" })).draft);
	const task = (await r.rpc("tools/call", { name: "send_mail", arguments: { mailbox: r.mailbox, draft } }, READS_TASKS)).result;
	return { r, draft, task, taskId: String(task.taskId) };
}

const taskOf = async (client: Client, taskId: string) => (await client.rpc("tasks/get", { taskId }, READS_TASKS)).result;
/** What the task ended with: the answer send_mail gives. */
const answerOf = (task: Record<string, unknown>) => (task.result as { structuredContent: Record<string, unknown> }).structuredContent;

test("a host that reads tasks gets a task for a send that waits; any other gets the words", async () => {
	const { r, draft, task, taskId } = await waitingSend();
	expect(task).toMatchObject({ resultType: "task", status: "working", pollIntervalMs: 15_000, ttlMs: 7 * 86_400_000 });
	expect(String(task.statusMessage)).toContain("Waiting for the person");
	// The task comes with the answer it stands for, in send_mail's own shape.
	expect(task.structuredContent).toMatchObject({ draft, state: "waiting_for_person", open_this: "https://mailvalet.test/panel/approvals" });
	expect((await asksOf(r.db, USER))[0]?.id).toBe(taskId);
	// The same call again is the same task, and without the capability the same wait in words.
	expect((await r.rpc("tools/call", { name: "send_mail", arguments: { mailbox: r.mailbox, draft } }, READS_TASKS)).result.taskId).toBe(taskId);
	expect(await r.call("send_mail", { mailbox: r.mailbox, draft })).toMatchObject({ draft, state: "waiting_for_person" });
	expect(await taskOf(r, taskId)).toMatchObject({ resultType: "complete", taskId, status: "working" });
});

test("a send that goes at once is no task", async () => {
	const r = await rig("full");
	const draft = String((await r.call("draft_mail", { mailbox: r.mailbox, to: ["ada@there.example"], subject: "Hi", body: "Hello" })).draft);
	const sent = (await r.rpc("tools/call", { name: "send_mail", arguments: { mailbox: r.mailbox, draft } }, READS_TASKS)).result as { resultType: string; structuredContent: Record<string, unknown> };
	expect(sent.resultType).toBe("complete");
	expect(sent.structuredContent).toMatchObject({ draft, state: "sent" });
});

test("the task ends as the person answers: sent after a yes, not sent after a no", async () => {
	const yes = await waitingSend();
	const running = await decide(yes.r.db, USER, yes.taskId, true, NOW);
	if (!running) throw new Error("the ask did not start");
	expect(await taskOf(yes.r, yes.taskId)).toMatchObject({ status: "working", statusMessage: "The person said yes. Sending." });
	await runAsk(yes.r.env, running, NOW);
	const done = await taskOf(yes.r, yes.taskId);
	expect(done.status).toBe("completed");
	expect(answerOf(done)).toEqual({ draft: yes.draft, state: "sent" });
	expect(yes.r.jmap.sent).toEqual([{ emailId: yes.draft, to: ["ada@there.example"] }]);

	const no = await waitingSend();
	await decide(no.r.db, USER, no.taskId, false, NOW);
	const declined = await taskOf(no.r, no.taskId);
	expect(declined.status).toBe("completed");
	expect(answerOf(declined)).toEqual({ draft: no.draft, state: "declined" });
	expect(no.r.jmap.sent).toEqual([]);
});

test("tasks/cancel takes the ask back: nothing is sent, and it stays cancelled", async () => {
	const { r, taskId } = await waitingSend();
	expect((await r.rpc("tasks/cancel", { taskId }, READS_TASKS)).result.resultType).toBe("complete");
	expect(await taskOf(r, taskId)).toMatchObject({ status: "cancelled", statusMessage: "The agent took it back." });
	expect((await asksOf(r.db, USER))[0]).toMatchObject({ state: "declined", reason: "The agent took it back." });
	// The person's yes comes too late, and a second cancel changes nothing.
	expect(await decide(r.db, USER, taskId, true, NOW)).toBeNull();
	await r.rpc("tasks/cancel", { taskId }, READS_TASKS);
	expect((await taskOf(r, taskId)).status).toBe("cancelled");
	expect(r.jmap.sent).toEqual([]);
	const record = r.db.sqlite.prepare("SELECT tool, outcome, note FROM activity ORDER BY id DESC LIMIT 1").get();
	expect(record).toEqual({ tool: "send_mail", outcome: "done", note: "The agent took it back." });
});

test("a task is its own agent's, and only for a request that says it reads tasks", async () => {
	const { r, taskId } = await waitingSend();
	const other = await r.agent("other", "ask");
	await expect(taskOf(other, taskId)).rejects.toThrow(TASK_NOT_FOUND);
	await expect(other.rpc("tasks/cancel", { taskId }, READS_TASKS)).rejects.toThrow(TASK_NOT_FOUND);
	await expect(taskOf(r, "no-such-task")).rejects.toThrow(TASK_NOT_FOUND);
	await expect(r.rpc("tasks/get", { taskId })).rejects.toThrow("io.modelcontextprotocol/tasks");
	expect((await taskOf(r, taskId)).status).toBe("working");
});
