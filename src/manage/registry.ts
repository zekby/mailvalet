// Every tool a manager can see, in the order it sees them. One that only looks gets the first five (call.ts `listedFor`).
import { listAccess, setAccess } from "./access.ts";
import { listActivity } from "./activity.ts";
import { createAgent, listAgents, pauseAgents, removeAgentTool, updateAgent } from "./agents.ts";
import type { ManageTool } from "./kit.ts";
import { listConnectedMailboxes } from "./mailboxes.ts";
import { declineSend, listSends } from "./sends.ts";

export const MANAGE_TOOLS: readonly ManageTool[] = [listAgents, listConnectedMailboxes, listAccess, listSends, listActivity, createAgent, updateAgent, setAccess, removeAgentTool, declineSend, pauseAgents];
