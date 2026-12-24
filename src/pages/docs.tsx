// /docs: the access model, approvals and events. More sections: docs-*.tsx.
import { ASK_DAYS } from "../asks/store.ts";
import { CODE_MINUTES } from "../auth/auth.ts";
import type { Env } from "../core/env.ts";
import { LEVELS, type Level } from "../grants/rules.ts";
import { CHECK_BYTES_MAX, CHECKS_MAX } from "../mail/sender-check.ts";
import { ACTIVITY_DAYS } from "../mcp/activity.ts";
import { TOOLS } from "../tools/registry.ts";
import { ClientsSection } from "./docs-clients.tsx";
import { InboxesSection } from "./docs-inboxes.tsx";
import { ManagersSection } from "./docs-managers.tsx";
import { PanelSection } from "./docs-panel.tsx";
import { LimitsSection, ToolsSection } from "./docs-reference.tsx";
import { RulesSection } from "./docs-rules.tsx";
import { SelfHostSection } from "./docs-self-host.tsx";
import { SettingsSection } from "./docs-settings.tsx";
import { Article, Code } from "./ui/bits.tsx";
import { Page } from "./ui/layout.tsx";
import { LEVEL_TEXT, levelsFor } from "./ui/site.ts";

const SECTIONS = [
	{ id: "self-host", label: "Host your own" },
	{ id: "settings", label: "Settings" },
	{ id: "start", label: "Before you start" },
	{ id: "clients", label: "Add it to your AI app" },
	{ id: "keys", label: "Key agents" },
	{ id: "levels", label: "Access levels" },
	{ id: "rules", label: "Rules" },
	{ id: "tools", label: "Tools" },
	{ id: "approvals", label: "Approvals and the record" },
	{ id: "panel", label: "Your panel" },
	{ id: "events", label: "Tasks and events" },
	{ id: "inboxes", label: "Agent inboxes and domains" },
	{ id: "managers", label: "Managers" },
	{ id: "limits", label: "Limits" },
] as const;

const toolsOf = (level: Level): string => TOOLS.filter((tool) => tool.need === "list" || levelsFor(tool.need).includes(level)).map((tool) => tool.name).join(", ");

export function Docs(props: { env: Env }) {
	const mcp = `${props.env.PUBLIC_URL}/mcp`;
	return (
		<Page title="Docs" path="/docs" description="How to deploy your own Mailvalet on Cloudflare, add it to Claude, ChatGPT, Claude Code, Cursor, Codex and other MCP clients, and set access levels and rules.">
			<Article
				eyebrow="Docs"
				icon="icon-[ph--book-open-text]"
				heading="Host Mailvalet and connect an agent"
				lead="Everything you need to run your own copy on Cloudflare, add it to an AI app, and decide what each agent may do."
				aside={SECTIONS.map((section) => <a href={`#${section.id}`}>{section.label}</a>)}
				cta
			>
				<SelfHostSection site={props.env.PUBLIC_URL} />
				<SettingsSection />

				<h2 id="start">Before you start</h2>
				<ol>
					<li>
						<a href="/sign-in">Sign in</a> with a Google or GitHub account, or with your email address and a {CODE_MINUTES} minute code we mail you. There is no password. To use Google or
						GitHub with an account you made by code, connect it under Settings.
					</li>
					<li>
						In your <a href="/panel">panel</a>, connect a mailbox: its address and an app password, or a sign-in at Microsoft or Google where this copy offers
						one. Mailvalet finds your mail server from the address. You can also type the server names.
					</li>
					<li>Add Mailvalet to your AI app, below. When it signs in, you pick its level in each mailbox.</li>
				</ol>
				<p>Your mail server must take an app password and speak one of these:</p>
				<ul>
					<li>
						<strong>JMAP.</strong> Looked for first: the <code>_jmap._tcp</code> SRV record, then the domain itself, then your MX hosts. The password only goes to
						an https server that answers like a JMAP server first. A server that takes its calls on another name is offered by that name.
					</li>
					<li>
						<strong>IMAP and SMTP.</strong> Used when there is no JMAP server. Mail is read over IMAP with TLS on port 993 and sent over SMTP with TLS on port 465,
						or on port 587 with STARTTLS. The servers come from your domain's SRV records, then from the server list mail apps share, then from the usual names
						under your domain.
					</li>
				</ul>
				<p>
					A provider that gives no app password for mail connects only where this copy offers a sign-in at that provider in the connect dialog. Over IMAP a mail that moves to another
					folder gets a new id, and a mailbox sends as its own address only. A rule on senders shows a mail only when its sender passed DMARC: as your provider
					wrote at the top of the mail's headers, or, with a server whose results Mailvalet does not trust, such as Microsoft 365, Outlook.com or your own server, as
					Mailvalet checks the mail's DKIM and DMARC itself: mail up to {CHECK_BYTES_MAX / 1_048_576} MiB, {CHECKS_MAX} mails a call. A search past that
					answers a <code>next_offset</code> to go on from, and events tell of the rest on a later run.
				</p>
				<p>The MCP address is:</p>
				<Code label="MCP address">{mcp}</Code>

				<ClientsSection mcp={mcp} />

				<h2 id="levels">Access levels</h2>
				<p>
					Each agent has one level per mailbox. A request lists only the tools a live grant opens, and every call is checked again when it runs.{" "}
					<code>list_mailboxes</code> is open to every agent.
				</p>
				<div class="table-wrap">
					<table>
						<thead>
							<tr>
								<th>Level</th>
								<th>What it may do</th>
								<th>Tools</th>
							</tr>
						</thead>
						<tbody>
							{LEVELS.map((level) => (
								<tr>
									<td class="whitespace-nowrap text-foreground">{LEVEL_TEXT[level].label}</td>
									<td>{LEVEL_TEXT[level].says}</td>
									<td class="font-mono text-xs">{toolsOf(level)}</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
				<p>
					A grant can end at a time you choose: after 1, 7 or 30 days on the sign-in page, or at a time you set in the panel. Past it the agent sees nothing of that mailbox.
				</p>

				<RulesSection />
				<ToolsSection />

				<h2 id="approvals">Approvals and the record</h2>
				<p>
					Under Ask first, <code>send_mail</code> answers the state <code>waiting_for_person</code> and the send waits in your panel. An agent with a higher level
					can ask for the same wait itself with <code>ask_first</code>. We mail you a notice that names the agent
					and the mailbox, never the mail, at most three in an hour. You read the draft as it is in your mailbox now, and say yes or no. Your yes sends it once,
					even if you press it twice. A send nobody answers ends after {ASK_DAYS} days.
				</p>
				<p>
					Every tool call is written to your record: the agent, the mailbox, the tool, how it ended, how long it took, and the ids and count of the mails it
					touched. No subject and no body. When a call is refused, the reason the agent was given is kept with it. The record keeps {ACTIVITY_DAYS} days.
				</p>
				<p>One switch in the panel pauses every agent at once. While paused, every call is refused; the access you gave stays as it was.</p>

				<PanelSection />

				<h2 id="events">Tasks and events</h2>
				<p>Two MCP extensions, for an app that speaks them. An app that does not uses the tools as they are.</p>
				<h3>Tasks</h3>
				<p>
					Under Ask first, <code>send_mail</code> answers a task in place of <code>waiting_for_person</code>. <code>tasks/get</code> tells the app when you answered
					and what came of it. <code>tasks/cancel</code> takes the send back: it leaves your panel, and the draft stays in Drafts.
				</p>
				<h3>Events</h3>
				<p>
					An event tells an agent that mail came into a folder, by the mailbox's id and the mail's id. No subject, no address and no body: the agent reads the mail
					with <code>read_mail</code>, under the same rules. Both events need Read or more, take <code>mailbox</code> and an optional <code>folder</code> (the inbox
					when left out), and tell only of mail the rules show.
				</p>
				<ul>
					<li>
						<code>mail.received</code>: the app asks with <code>events/poll</code>. Each ask counts as a tool call.
					</li>
					<li>
						<code>mail.received.webhook</code>: the app names an https address with <code>events/subscribe</code>, and we post there within about a minute of the
						mail. A webhook lasts one hour unless the app asks for it again.
					</li>
				</ul>
				<p>
					The agent picks the webhook address. That address learns that mail came and its id, nothing more. While agents are paused nothing is posted, and taking
					the access back ends the webhook. Events that told an agent of mail are on your record.
				</p>

				<InboxesSection />
				<ManagersSection mcp={mcp} />
				<LimitsSection env={props.env} />
			</Article>
		</Page>
	);
}
