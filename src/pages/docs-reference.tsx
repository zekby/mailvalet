// /docs reference sections: generated tool specs and limits table.
import * as z from "zod";
import { KEY_AGENTS_MAX } from "../auth/agent-keys.ts";
import type { Env } from "../core/env.ts";
import { HOOKS_MAX } from "../events/hooks.ts";
import { READER_BYTES } from "../files/kind.ts";
import { SEND_PER_DAY } from "../grants/rules.ts";
import { dailyCalls, dailyCallsAll } from "../guards/quota.ts";
import { FILE_BYTES_MAX, LINK_MINUTES } from "../mail/files.ts";
import { MAILBOXES_MAX } from "../mailboxes/limits.ts";
import { type Tool, WAIT_MAX } from "../tools/kit.ts";
import { TOOLS } from "../tools/registry.ts";
import { Code } from "./ui/bits.tsx";
import { LEVEL_TEXT, levelsFor } from "./ui/site.ts";

type JsonField = { type?: string; items?: JsonField; description?: string; enum?: unknown[]; default?: unknown };

const typeOf = (field: JsonField): string => {
	if (field.enum) return field.enum.map((one) => JSON.stringify(one)).join(" | ");
	if (field.type === "array") return `${field.items ? typeOf(field.items) : "value"}[]`;
	return field.type ?? "value";
};

/** A tool's parameters, as its input schema tells an agent. */
function paramsOf(tool: Tool): { name: string; type: string; required: boolean; description: string }[] {
	const schema = z.toJSONSchema(tool.input, { unrepresentable: "any", io: "input" }) as { properties?: Record<string, JsonField>; required?: string[] };
	return Object.entries(schema.properties ?? {}).map(([name, field]) => ({
		name,
		type: typeOf(field),
		required: schema.required?.includes(name) ?? false,
		description: name === "mailbox" ? "An id or address from list_mailboxes" : [field.description, field.default === undefined ? null : `Default ${field.default}.`].filter(Boolean).join(". "),
	}));
}

const levelNames = (levels: ReturnType<typeof levelsFor>): string => levels.map((level) => LEVEL_TEXT[level].label).join(", ");

function opensAt(tool: Tool): string {
	if (tool.need === "list") return "Every level";
	if (tool.need === "codes") return `${levelNames(levelsFor("codes"))}, or any reading level with sign-in mail shown`;
	return levelNames(levelsFor(tool.need));
}

function effectOf(tool: Tool): string {
	if (tool.openWorld) return "Mail leaves the mailbox";
	if (tool.access === "read") return "Reads only";
	return tool.destructive ? "Changes what you see in the mailbox" : "Writes into the mailbox";
}

function ToolDoc({ tool }: { tool: Tool }) {
	const params = paramsOf(tool);
	return (
		<section class="tool-card">
			<h3 id={`tool-${tool.name}`}>
				<code>{tool.name}</code>
			</h3>
			<p>{tool.description}</p>
			<p class="text-sm">
				<strong>Opens at:</strong> {opensAt(tool)}. <strong>Effect:</strong> {effectOf(tool)}.
			</p>
			{params.length > 0 ? (
				<div class="table-wrap">
					<table>
						<thead>
							<tr>
								<th>Parameter</th>
								<th>Type</th>
								<th>About</th>
							</tr>
						</thead>
						<tbody>
							{params.map((param) => (
								<tr>
									<td>
										<code>{param.name}</code>
										{param.required ? <span class="ml-1 text-xs text-foreground">required</span> : null}
									</td>
									<td class="font-mono text-xs">{param.type}</td>
									<td>{param.description}</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			) : (
				<p class="text-sm">No parameters.</p>
			)}
			<p class="text-sm">
				<strong>Answers:</strong>{" "}
				{Object.keys(tool.output.shape).map((field, index) => (
					<>
						{index > 0 ? ", " : ""}
						<code>{field}</code>
					</>
				))}
				.
			</p>
		</section>
	);
}

export function ToolsSection() {
	return (
		<>
			<h2 id="tools">Tools</h2>
			<p>
				These are the {TOOLS.length} tools, in the order an agent sees them, with the parameters it is given and the fields it answers. Every tool but{" "}
				<code>list_mailboxes</code> takes <code>mailbox</code>. An answer comes as JSON text and as structured content in the shape the tool's output schema names.
				A field with nothing to say is left out.
			</p>
			{TOOLS.map((tool) => (
				<ToolDoc tool={tool} />
			))}
		</>
	);
}

export function LimitsSection({ env }: { env: Env }) {
	return (
		<>
			<h2 id="limits">Limits</h2>
			<div class="table-wrap">
				<table>
					<tbody>
						<tr>
							<td>Tool calls a day, one person's agents together</td>
							<td>{dailyCalls(env).toLocaleString("en-US")}</td>
						</tr>
						<tr>
							<td>Tool calls a day, everyone together</td>
							<td>{dailyCallsAll(env).toLocaleString("en-US")}</td>
						</tr>
						<tr>
							<td>Mailboxes a person can connect</td>
							<td>{MAILBOXES_MAX}</td>
						</tr>
						<tr>
							<td>Key agents a person can make</td>
							<td>{KEY_AGENTS_MAX}</td>
						</tr>
						<tr>
							<td>Mails one agent sends from one mailbox in 24 hours, unless a rule says otherwise</td>
							<td>{SEND_PER_DAY}</td>
						</tr>
						<tr>
							<td>Largest attached file an agent can get</td>
							<td>{FILE_BYTES_MAX / 1_000_000} MB</td>
						</tr>
						<tr>
							<td>Largest PDF and picture read inline (larger ones come as a link)</td>
							<td>
								{READER_BYTES.pdf / 1_000_000} MB, {READER_BYTES.image / 1_000_000} MB
							</td>
						</tr>
						<tr>
							<td>How long a file download link works</td>
							<td>{LINK_MINUTES} minutes</td>
						</tr>
						<tr>
							<td>
								Longest <code>wait_seconds</code>
							</td>
							<td>{WAIT_MAX} seconds</td>
						</tr>
						<tr>
							<td>Webhooks one person's agents hold at once</td>
							<td>{HOOKS_MAX}</td>
						</tr>
					</tbody>
				</table>
			</div>
			<p>The daily counts start again at midnight UTC.</p>
		</>
	);
}
