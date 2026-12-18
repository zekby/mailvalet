// /docs "Managers": an AI app that works on the panel over MCP, its tools (read from src/manage/registry.ts), and what stays in the browser.
import { MANAGERS_MAX } from "../manage/keys.ts";
import { MANAGE_TOOLS } from "../manage/registry.ts";
import { Code } from "./ui/bits.tsx";
import { LEVEL_TEXT } from "./ui/site.ts";

/** Who a tool is open to, as src/manage/call.ts decides it: making an agent, or a new key for one, takes a manager that issues keys. */
function openTo(tool: (typeof MANAGE_TOOLS)[number]): string {
	if (tool.reads) return "Every manager";
	if (tool.name === "create_agent") return "One that issues keys";
	if (tool.name === "update_agent") return "One that manages; a new key: one that issues keys";
	return "One that manages";
}

export function ManagersSection({ mcp }: { mcp: string }) {
	return (
		<>
			<h2 id="managers">Managers</h2>
			<p>
				A manager is an AI app that runs your panel for you: it sets what each agent may do in each mailbox, takes access away, pauses every agent and reads the
				record. It works on your account, never on your mail. Make one under Settings in your panel and pick whether it only looks, manages access, or also
				issues keys: only then does it make agents and give them new keys, which can read your mail and keep working after the manager is removed. Its
				key starts with <code>mvm_</code>, is shown once, and can end at a time you pick. You can have {MANAGERS_MAX} managers.
			</p>
			<p>A manager has its own MCP address, apart from the one your agents use:</p>
			<Code>{`${mcp}/manage`}</Code>
			<p>It sends its key on every request:</p>
			<Code>{"Authorization: Bearer mvm_your_key"}</Code>
			<p>
				The key opens only that address. An agent's key or sign-in never opens it, so an agent that read a mail written to fool it has no tool that changes
				access.
			</p>
			<div class="table-wrap">
				<table>
					<thead>
						<tr>
							<th>Tool</th>
							<th>What it does</th>
							<th>Open to</th>
						</tr>
					</thead>
					<tbody>
						{MANAGE_TOOLS.map((tool) => (
							<tr>
								<td class="font-mono text-xs whitespace-nowrap text-foreground">{tool.name}</td>
								<td>{tool.description}</td>
								<td class="whitespace-nowrap">{openTo(tool)}</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
			<p>These stay with you, in your browser, whatever a manager is told:</p>
			<ul>
				<li>Saying yes to a send that waits. A manager sees that a send waits, never the mail, and can only decline it.</li>
				<li>
					The {LEVEL_TEXT.full.label} level, which sends without asking. A manager gives up to {LEVEL_TEXT.ask.label}.
				</li>
				<li>Resuming after a pause. While every agent is paused, a manager only looks and takes away.</li>
				<li>Connecting or removing a mailbox, making or removing a manager, how you sign in, and deleting your account.</li>
			</ul>
			<p>
				Every call of a manager goes on your record under its name. Give its key to an app that does not read your mail in the same chat: mail from strangers can
				carry instructions aimed at an AI.
			</p>
		</>
	);
}
