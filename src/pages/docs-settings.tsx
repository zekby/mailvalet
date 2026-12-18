// /docs section listing every setting of a copy, read from src/core/env-keys.ts so the page says what the code takes.
import { ENV_KEYS, type EnvKind, type EnvName, namesOf } from "../core/env-keys.ts";

const KIND_TEXT: Record<EnvKind, string> = { var: "Var", secret: "Secret", binding: "Binding" };
const ORDER: readonly EnvKind[] = ["var", "secret", "binding"];

function Row({ name }: { name: EnvName }) {
	const key = ENV_KEYS[name];
	return (
		<tr>
			<td>
				<code>{name}</code>
			</td>
			<td class="whitespace-nowrap">{key.server ? KIND_TEXT[key.kind] : `${KIND_TEXT[key.kind]}, Cloudflare only`}</td>
			<td>{key.says}</td>
		</tr>
	);
}

export function SettingsSection() {
	return (
		<>
			<h2 id="settings">Settings</h2>
			<p>
				Every setting a copy reads. On Cloudflare a var goes under <code>vars</code> in <code>wrangler.jsonc</code>, a secret is a Worker secret (
				<code>wrangler secret put</code>), and a binding is a line of <code>wrangler.jsonc</code>. With Docker a var or a secret is a line of <code>.env</code>,
				and the server makes its own bindings: SQLite, files, and limits counted in memory. <code>.dev.vars.example</code> names each var and secret.
			</p>
			<p>
				A copy needs <code>PUBLIC_URL</code>, <code>CONTACT_EMAIL</code>, <code>TOKEN_KEY</code>, <code>AUTH_SECRET</code> and <code>SIGN_IN_ALLOW</code>, and
				for codes by mail <code>MAIL_FROM</code>, <code>SMTP_HOST</code> and <code>SMTP_PASSWORD</code>. The rest are off, or at their default, until set.
			</p>
			<div class="table-wrap">
				<table>
					<thead>
						<tr>
							<th>Name</th>
							<th>Kind</th>
							<th>What it does</th>
						</tr>
					</thead>
					<tbody>
						{ORDER.flatMap(namesOf).map((name) => (
							<Row name={name} />
						))}
					</tbody>
				</table>
			</div>
		</>
	);
}
