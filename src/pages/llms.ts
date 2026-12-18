// /llms.txt: concise machine-readable overview and self-hosting guide for coding agents. The levels and tools are read from the
// code that enforces them, so this page cannot say another thing than the server does.
import type { Env } from "../core/env.ts";
import { ENV_KEYS, namesOf } from "../core/env-keys.ts";
import { LEVELS, type Level } from "../grants/rules.ts";
import type { Tool } from "../tools/kit.ts";
import { TOOLS } from "../tools/registry.ts";
import { dailyCalls } from "../guards/quota.ts";
import { CHECK_BYTES_MAX, CHECKS_MAX } from "../mail/sender-check.ts";
import { DEPLOY_URL, LEVEL_TEXT, levelsFor, SOURCE_URL } from "./ui/site.ts";

const code = (name: string): string => `\`${name}\``;

/** The levels that open a tool with no rules set. `list_mailboxes` is open to every grant. */
const opensAt = (tool: Tool): Level[] => (tool.need === "list" ? [...LEVELS] : levelsFor(tool.need));

const levelLine = (level: Level): string => {
	const tools = TOOLS.filter((tool) => opensAt(tool).includes(level)).map((tool) => code(tool.name));
	return `- ${code(level)} (${LEVEL_TEXT[level].label}): ${LEVEL_TEXT[level].says} Tools: ${tools.join(", ")}.`;
};

const settingLine = (name: keyof typeof ENV_KEYS): string => `- ${code(name)} (${ENV_KEYS[name].kind}${ENV_KEYS[name].server ? "" : ", Cloudflare only"}): ${ENV_KEYS[name].says}`;

const toolLine = (tool: Tool): string => `- ${code(tool.name)} (${tool.need === "list" ? "any level" : opensAt(tool).map(code).join(", ")}): ${tool.description}`;

export function llmsText(env: Pick<Env, "PUBLIC_URL" | "DAILY_CALLS">): string {
	const site = env.PUBLIC_URL;
	const calls = dailyCalls(env).toLocaleString("en-US");
	return `# Mailvalet

> Open-source MCP server giving AI agents scoped access to JMAP or IMAP/SMTP mailboxes and their own agent inboxes, with per-agent rules, human send approvals, and zero mail storage.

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

Every setting (${site}/docs#settings). A var goes in \`wrangler.jsonc\` \`vars\`, a secret is a Worker secret; with Docker both are lines of \`.env\` (\`.dev.vars.example\` names each):

${[...namesOf("var"), ...namesOf("secret")].map(settingLine).join("\n")}

## Agent inboxes and domains

An agent inbox is an address of its own for agents. Its mail is stamped by the gate and written into a folder of a connected mailbox; its agents read only stamped mail there and send only as it. A person proves a domain with a \`_mailvalet\` TXT record (checked daily; 3 days gone lapses it). Mail comes in through the person's own Cloudflare account (free Email Routing and a relay Worker), their Resend account, this copy's Cloudflare Email Routing where the copy offers it (\`INBOX_COPY_ROUTING\`), or this copy's MTA (MTA Hooks, \`INBOX_MX\`); it goes out through \`MAIL_OUT\`, their SMTP login, or their Resend key. Shared domains (\`INBOX_DOMAINS\`) give a few reply-only inboxes a person. Inboxes pause and move to another landing mailbox. Guide: ${site}/docs#inboxes

## Panel

Agent webhooks listed by host and ended; browser sessions listed and signed out; activity exported as CSV or JSON Lines (ids and counts); a mailbox's login checked now with its folders and addresses; a waiting send's subject and text edited before the yes, guarded by its revision; each notice mail switched on or off, and a notice webhook signed as Standard Webhooks (kinds and ids only).

## Sender rules

A sender rule counts only a DMARC pass: the mailbox server's own \`Authentication-Results\` under a trusted authserv-id, or, for Microsoft 365, Outlook.com and other servers, Mailvalet's own DKIM and DMARC check over DNS over HTTPS (mail up to ${CHECK_BYTES_MAX / 1_048_576} MiB, ${CHECKS_MAX} mails a call; a search goes on by \`next_offset\`, events tell the rest on a later run).

## Access levels

Each level opens the tools named with it, narrowed by the grant's rules.

${LEVELS.map(levelLine).join("\n")}

## Tools

${TOOLS.map(toolLine).join("\n")}
`;
}
