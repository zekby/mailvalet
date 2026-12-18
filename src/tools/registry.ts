// Every tool an agent can see, in the order it sees them. A request lists only the tools its grants open (src/mcp/server.ts).
import { getAttachment } from "./attachment.ts";
import { getCode } from "./code.ts";
import { draftMail } from "./draft.ts";
import type { Tool } from "./kit.ts";
import { listMailboxes } from "./mailboxes.ts";
import { organizeMail } from "./organize.ts";
import { readMail } from "./read.ts";
import { searchMail } from "./search.ts";
import { sendMail } from "./send.ts";

export const TOOLS: readonly Tool[] = [listMailboxes, searchMail, readMail, getAttachment, getCode, draftMail, sendMail, organizeMail];

/** The MCP hints of a tool, from what it does: read-only exactly when it only reads. */
export const hintsOf = (tool: Tool) => ({
	readOnlyHint: tool.access === "read",
	destructiveHint: tool.destructive,
	openWorldHint: tool.openWorld,
	idempotentHint: tool.access === "read",
});
