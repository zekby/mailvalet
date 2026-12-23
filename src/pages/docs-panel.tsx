// /docs section on what the panel lets a person see, end and change, and the notices it sends (src/notifications/).
import { HOLD_SECONDS } from "../asks/edit.ts";
import { EXPORT_ROWS_MAX } from "../panel/queries/export.ts";

export function PanelSection() {
	return (
		<>
			<h2 id="panel">Your panel</h2>
			<ul>
				<li>
					<strong>Webhooks:</strong> an agent's page lists the new mail webhooks it holds, by host. End one and its waiting posts go with it.
				</li>
				<li>
					<strong>Browsers:</strong> Settings lists the browsers signed in to your account. Sign out one, or all but this one.
				</li>
				<li>
					<strong>Export:</strong> Activity saves the record as you filtered it, up to {EXPORT_ROWS_MAX.toLocaleString("en-US")} rows, as CSV (cells that
					start like a formula are escaped) or JSON Lines. Ids, the names you gave agents and mailboxes, tools, outcomes and counts. Nothing of a mail.
				</li>
				<li>
					<strong>Check a mailbox:</strong> its menu signs in to the mail server now and tells how it went, with the folders and addresses it found. The menu also
					sets the mailbox's <a href="#outreach">outreach limits</a>.
				</li>
				<li>
					<strong>Edit a waiting send:</strong> change its subject and text before your yes. A new draft with the same people, thread and files takes the old
					one's place in one step. An edit names the version it started from: one made from an older view is refused, and no yes counts while an edit runs (at
					most {HOLD_SECONDS} seconds). In Telegram, Send it counts only for the version Show draft showed: after an edit, show the draft again.
				</li>
			</ul>
			<h3>Notices</h3>
			<p>
				Settings turns each notice mail on or off: a send waiting, a mailbox to connect again, a domain that lapsed. You can also add an https webhook that is
				told the same, signed as Standard Webhooks with a secret shown once. A post names the kind of notice and ids only, never a subject, an address or text.
			</p>
		</>
	);
}
