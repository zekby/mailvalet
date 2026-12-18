import { TasksExtension } from "@modelcontextprotocol/server/ext/tasks";
import { askTasks } from "../asks/tasks.ts";
import type { Env } from "../core/env.ts";
import type { Caller } from "../tools/kit.ts";

export { declaresTasksExtension as readsTasks } from "@modelcontextprotocol/server/ext/tasks";

/** An OAuth client can serve many users. The store also scopes every query to this pair. */
export function tasksFor(env: Env, caller: Caller, now: number): TasksExtension {
	const principal = JSON.stringify([caller.userId, caller.clientId]);
	return new TasksExtension(askTasks(env, caller, now), { principal: () => principal });
}
