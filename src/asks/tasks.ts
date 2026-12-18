// A send that waits for the person's yes, as an MCP task (src/mcp/tasks.ts). The task is the ask itself: its id, its state, and
// the answer send_mail would give. Nothing else is kept, so a task ends when its ask does.
import { ProtocolError, ProtocolErrorCode } from "@modelcontextprotocol/server";
import type { DetailedTask, TaskStore } from "@modelcontextprotocol/server/ext/tasks";
import { rememberCall } from "../mcp/activity.ts";
import type { Env } from "../core/env.ts";
import { type Caller, panelUrl } from "../tools/kit.ts";
import { askAnswer } from "./answer.ts";
import { type Ask, askOf, settleAsks, WITHDRAWN, withdraw } from "./store.ts";

/** A person answers in minutes, not seconds. */
const POLL_MS = 15_000;
const WAITING = "Waiting for the person's yes in their Mailvalet panel.";
const SENDING = "The person said yes. Sending.";

const at = (seconds: number): string => new Date(seconds * 1000).toISOString();

export function taskOf(ask: Ask, approvals: string): DetailedTask {
	const base = { taskId: ask.id, createdAt: at(ask.createdAt), lastUpdatedAt: at(ask.decidedAt ?? ask.createdAt), ttlMs: (ask.expiresAt - ask.createdAt) * 1000, pollIntervalMs: POLL_MS };
	if (ask.state === "waiting") return { ...base, status: "working", statusMessage: WAITING };
	if (ask.state === "running") return { ...base, status: "working", statusMessage: SENDING };
	if (ask.withdrawnAt !== null) return { ...base, status: "cancelled", ...(ask.reason ? { statusMessage: ask.reason } : {}) };
	const { answer } = askAnswer(ask, approvals);
	return { ...base, status: "completed", result: { content: [{ type: "text", text: JSON.stringify(answer) }], structuredContent: answer } };
}

/** The asks of one agent, as its tasks. */
export function askTasks(env: Env, caller: Caller, now: number): TaskStore {
	const db = env.DB;
	const get = async (id: string): Promise<DetailedTask | undefined> => {
		await settleAsks(db, caller.userId, now);
		const ask = await askOf(db, id, caller.userId, caller.clientId);
		return ask ? taskOf(ask, panelUrl(env, "approvals")) : undefined;
	};
	return {
		create: async ({ context }) => {
			const task = typeof context?.askId === "string" ? await get(context.askId) : undefined;
			if (!task) throw new ProtocolError(ProtocolErrorCode.InvalidParams, "Task not found");
			return task;
		},
		get,
		// The panel decides the send. A client update can only check ownership.
		update: async (id) => (await get(id)) !== undefined,
		cancel: async (id) => {
			const taken = await withdraw(db, id, caller.userId, caller.clientId, now);
			if (taken) await rememberCall(db, { ...caller, mailboxId: taken.mailboxId, tool: "send_mail", outcome: "done", note: WITHDRAWN, detail: { draft: taken.emailId }, at: now, ms: null });
			return taken !== null || (await get(id)) !== undefined;
		},
	};
}
