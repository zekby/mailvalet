// /docs sections for connecting MCP clients and key agents.
import { KEY_AGENTS_MAX } from "../auth/agent-keys.ts";
import { cursorInstallUrl, vscodeInstallUrl } from "../core/install-links.ts";
import { Code, Icon } from "./ui/bits.tsx";

export function ClientsSection({ mcp }: { mcp: string }) {
	return (
		<>
			<h2 id="clients">Add it to your AI app</h2>
			<p>
				Most apps sign in with OAuth: they register themselves, open the Mailvalet sign-in, and show you a page where you choose the access for each mailbox and how
				long it lasts. Folders, senders and send rules are set in your panel afterwards.
			</p>
			<div class="install-links">
				<a class="btn btn-outline" href={cursorInstallUrl(mcp)}>
					Add to Cursor
					<Icon class="icon-[ph--arrow-up-right] size-4" />
				</a>
				<a class="btn btn-outline" href={vscodeInstallUrl(mcp)}>
					Add to VS Code
					<Icon class="icon-[ph--arrow-up-right] size-4" />
				</a>
			</div>

			<h3 id="claude">Claude</h3>
			<p>
				In Claude on the web or the desktop app, open <strong>Settings</strong>, then <strong>Connectors</strong>, and choose <strong>Add custom connector</strong>.
				Name it Mailvalet, paste the MCP address, and connect. On a team plan an owner may need to add it first.
			</p>

			<h3 id="chatgpt">ChatGPT</h3>
			<p>
				Custom MCP connectors in ChatGPT live behind developer mode. Turn it on in <strong>Settings</strong>, create a connector with the MCP address, choose OAuth, and
				sign in when it asks.
			</p>

			<h3 id="claude-code">Claude Code</h3>
			<Code>{`claude mcp add --transport http mailvalet ${mcp}`}</Code>
			<p>
				Then run <code>/mcp</code> in a session and pick Mailvalet to sign in.
			</p>

			<h3 id="cursor">Cursor</h3>
			<p>
				<a class="btn btn-outline" href={cursorInstallUrl(mcp)}>Add to Cursor <Icon class="icon-[ph--arrow-up-right] size-4" /></a>
			</p>
			<p>
				Or add it to <code>~/.cursor/mcp.json</code> (or <code>.cursor/mcp.json</code> in a project). Cursor offers the sign-in when it first connects.
			</p>
			<Code>{JSON.stringify({ mcpServers: { mailvalet: { url: mcp } } }, null, 2)}</Code>

			<h3 id="vscode">VS Code</h3>
			<p>
				<a class="btn btn-outline" href={vscodeInstallUrl(mcp)}>Add to VS Code <Icon class="icon-[ph--arrow-up-right] size-4" /></a>
			</p>
			<p>
				Or add it to <code>.vscode/mcp.json</code>:
			</p>
			<Code>{JSON.stringify({ servers: { mailvalet: { type: "http", url: mcp } } }, null, 2)}</Code>

			<h3 id="codex">Codex</h3>
			<Code>{`codex mcp add mailvalet --url ${mcp}\ncodex mcp login mailvalet`}</Code>

			<h3 id="other">Any other client</h3>
			<p>
				Mailvalet speaks MCP over streamable HTTP. Each request is a <code>POST</code> to the MCP address and stands alone; there is no session and no server sent
				stream, so a <code>GET</code> answers 405. A client that follows the MCP authorization spec finds the sign-in on its own. Dynamic client registration and
				client ID metadata documents both work. If yours cannot sign in, use a key agent.
			</p>

			<h2 id="keys">Key agents</h2>
			<p>
				A key agent is for a client that cannot open a sign-in page: a script, a server, a tool with only a header field. Make one in your panel and give it a name.
				Its key starts with <code>mvk_</code> and is shown once. We keep only its SHA-256 hash, so a lost key cannot be shown again; make a new one. A new key agent
				has no mailbox: give it access in the panel. You can have {KEY_AGENTS_MAX} key agents.
			</p>
			<p>The agent sends the key on every request:</p>
			<Code>{"Authorization: Bearer mvk_your_key"}</Code>
			<p>With Claude Code:</p>
			<Code>{`claude mcp add --transport http mailvalet ${mcp} \\\n  --header "Authorization: Bearer $MAILVALET_KEY"`}</Code>
			<p>
				With Cursor, in <code>mcp.json</code>:
			</p>
			<Code>{JSON.stringify({ mcpServers: { mailvalet: { url: mcp, headers: { Authorization: "Bearer mvk_your_key" } } } }, null, 2)}</Code>
			<p>
				With Codex, in <code>~/.codex/config.toml</code>, with the key in the <code>MAILVALET_KEY</code> environment variable:
			</p>
			<Code>{`[mcp_servers.mailvalet]\nurl = "${mcp}"\nbearer_token_env_var = "MAILVALET_KEY"`}</Code>
			<p>Treat the key like a password: anyone holding it acts as that agent, with exactly the access you gave it.</p>
		</>
	);
}
