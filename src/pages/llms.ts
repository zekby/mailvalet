// /llms.txt: concise machine-readable overview and self-hosting guide for coding agents. The levels and tools are read from the
// code that enforces them, so this page cannot say another thing than the server does.
import type { Env } from "../core/env.ts";
import { LEVELS, type Level } from "../grants/rules.ts";
import type { Tool } from "../tools/kit.ts";
import { TOOLS } from "../tools/registry.ts";
import { dailyCalls } from "../guards/quota.ts";
import { DEPLOY_URL, LEVEL_TEXT, levelsFor, SOURCE_URL } from "./ui/site.ts";

const code = (name: string): string => `\`${name}\``;

/** The levels that open a tool with no rules set. `list_mailboxes` is open to every grant. */
const opensAt = (tool: Tool): Level[] => (tool.need === "list" ? [...LEVELS] : levelsFor(tool.need));

const levelLine = (level: Level): string => {
	const tools = TOOLS.filter((tool) => opensAt(tool).includes(level)).map((tool) => code(tool.name));
	return `- ${code(level)} (${LEVEL_TEXT[level].label}): ${LEVEL_TEXT[level].says} Tools: ${tools.join(", ")}.`;
};

const toolLine = (tool: Tool): string => `- ${code(tool.name)} (${tool.need === "list" ? "any level" : opensAt(tool).map(code).join(", ")}): ${tool.description}`;

export function llmsText(env: Pick<Env, "PUBLIC_URL" | "DAILY_CALLS">): string {
	const site = env.PUBLIC_URL;
	const calls = dailyCalls(env).toLocaleString("en-US");
	return `# Mailvalet

> Open-source MCP server giving AI agents scoped access to JMAP or IMAP/SMTP mailboxes, with per-agent rules, human send approvals, and zero mail storage.

- Source: ${SOURCE_URL}
- Deploy to Cloudflare (1-click): ${DEPLOY_URL}
- Docs: ${site}/docs
- Self-hosting guide: ${site}/docs#self-host
- Security model: ${site}/security
- MCP endpoint (this deployment): ${site}/mcp
- Manager MCP endpoint (this deployment): ${site}/mcp/manage
- Default daily call limit: ${calls} calls/user/day

## Self-hosting

Mailvalet is licensed under AGPL-3.0 and built to run in your own account or server:

1. **Cloudflare Workers (free plan):** Click the Deploy to Cloudflare button or clone ${SOURCE_URL} and run \`bun install && bun run setup\`. Uses 1 Worker and 1 D1 database. A second \`bun run setup\` keeps the Worker's \`TOKEN_KEY\` and \`AUTH_SECRET\`; \`--rotate\` makes new ones.
2. **Docker / VPS:** Clone ${SOURCE_URL}, copy \`.dev.vars.example\` to \`.env\`, set \`PUBLIC_URL\`, \`CONTACT_EMAIL\`, \`TOKEN_KEY\`, \`AUTH_SECRET\`, \`SIGN_IN_ALLOW\`, and SMTP settings, then run \`docker compose up -d\`. Persists SQLite in \`/data\`, serves \`/healthz\` (200 once set up, else 503), and reaches mail servers and webhooks at public addresses only. Behind a reverse proxy, set \`CLIENT_IP_HEADER\` to the header it writes the visitor's address in.
3. **Upgrade:** Run \`bun run upgrade\` to fetch and merge \`upstream/main\`.

Required settings:
- \`PUBLIC_URL\`: Clean https origin (never derived from Host headers).
- \`TOKEN_KEY\`: 32 random bytes, base64 (\`openssl rand -base64 32\`). Seals mailbox app passwords via AES-256-GCM. Keep a backup.
- \`AUTH_SECRET\`: 48+ random chars (\`openssl rand -base64 48\`). Signs OAuth and browser sessions.
- \`SIGN_IN_ALLOW\`: Comma-separated emails, \`*@domain\`, or \`*\` for open sign-in. Empty closes sign-in.

## Access levels

Each level opens the tools named with it, narrowed by the grant's rules.

${LEVELS.map(levelLine).join("\n")}

## Tools

${TOOLS.map(toolLine).join("\n")}
`;
}
