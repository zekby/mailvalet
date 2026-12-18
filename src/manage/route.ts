// POST /mcp/manage: a manager's key is looked up in D1, then one stateless MCP request runs. No other credential opens it: an
// agent's key or token, which may have read mail a stranger wrote, never reaches a tool that changes access. A manager of a
// person whose address left SIGN_IN_ALLOW has no key that holds.
import { createMcpHandler } from "@modelcontextprotocol/server";
import { type Env, nowSeconds } from "../core/env.ts";
import { stillAllowed } from "../auth/allow.ts";
import { answered, bearerOf, guarded, noToken, outsider } from "../mcp/route.ts";
import { type Manager, MAYS, managerOfKey } from "./keys.ts";
import { buildManageServer } from "./server.ts";

export function manageRoute(env: Env): (request: Request) => Promise<Response> {
	const handler = createMcpHandler(({ authInfo }) => {
		const userId = authInfo?.extra?.userId;
		const may = MAYS.find((one) => one === authInfo?.extra?.may);
		if (typeof userId !== "string" || !may || !authInfo?.clientId) throw new Error("no manager");
		return buildManageServer(env, { id: authInfo.clientId, userId, may, agentKeys: authInfo.extra?.agentKeys === true }, nowSeconds());
	});
	const served = async (request: Request): Promise<Response> => {
		const key = bearerOf(request);
		const manager: Manager | null = key ? await managerOfKey(env.DB, key, nowSeconds()) : null;
		if (!manager || !(await stillAllowed(env, manager.userId))) return noToken();
		return answered(request, (read) => handler.fetch(read, { authInfo: { token: "", clientId: manager.id, scopes: [], extra: { userId: manager.userId, may: manager.may, agentKeys: manager.agentKeys } } }));
	};
	return async (asked) => outsider(env, asked) ?? (await guarded(served(asked)));
}
