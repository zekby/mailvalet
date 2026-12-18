// /docs section on agent inboxes and the domains they live on (src/gate/README.md, src/domains/README.md).
import { DOMAINS_MAX, OWN_RECIPIENTS_MAX, SHARED_INBOXES_MAX, SHARED_RECIPIENTS_A_DAY } from "../domains/names.ts";
import { INBOXES_MAX } from "../gate/make.ts";
import { GATE_BYTES_MAX } from "../gate/limits.ts";

const MIB = 1024 * 1024;

export function InboxesSection() {
	return (
		<>
			<h2 id="inboxes">Agent inboxes and domains</h2>
			<p>
				An agent inbox is an address of its own for agents, like <code>billing-bot@agents.example.com</code>. Its mail is written into a folder of a mailbox you
				connected, its landing mailbox: Mailvalet keeps no copy. Each mail is stamped as it comes in, and the inbox's agents read only stamped mail in that
				folder, and send only as that address. Make one under Mailboxes, Agent inboxes.
			</p>
			<h3>Your own domain</h3>
			<ol>
				<li>
					On the Domains page, add the domain and put the TXT record <code>{"_mailvalet.<domain>"}</code> it shows in DNS. It stays yours while the
					record stays; a proof gone for 3 days lapses the domain, and its inboxes close. A domain whose mail already goes elsewhere is offered{" "}
					<code>{"agents.<domain>"}</code> in one click.
				</li>
				<li>Choose how its mail comes in, below, and add the records the panel lists, with copy buttons and setup links.</li>
				<li>Choose how its inboxes send, and send yourself a test mail. Without a way out, its inboxes read and draft only.</li>
			</ol>
			<div class="table-wrap">
				<table>
					<thead>
						<tr>
							<th>Mail comes in by</th>
							<th>What you need</th>
						</tr>
					</thead>
					<tbody>
						<tr>
							<td>Your Cloudflare</td>
							<td>
								Free Email Routing on your own Cloudflare account and a small relay Worker of the domain's own, set up in one go with a one-time
								Cloudflare token (used once, never kept) or deployed by hand. Each post is signed with the domain's secret.
							</td>
						</tr>
						<tr>
							<td>Resend</td>
							<td>Your own Resend key. Mailvalet sets the domain and a signed webhook up there, and fetches each mail again from Resend.</td>
						</tr>
						<tr>
							<td>Same Cloudflare account</td>
							<td>
								The domain on the Cloudflare account that runs this copy, with Email Routing sending it to the Worker. Offered where the copy sets{" "}
								<code>INBOX_COPY_ROUTING</code> to <code>on</code>.
							</td>
						</tr>
						<tr>
							<td>This copy's mail server</td>
							<td>Where the copy runs its own mail server and offers it, through MTA Hooks.</td>
						</tr>
					</tbody>
				</table>
			</div>
			<p>
				Its inboxes send through the same Cloudflare account (for a domain whose mail comes in through it, where the copy has it), your own SMTP login (TLS on 465, or STARTTLS on 587, only to the host you
				type), or your Resend key. A login or key the server turns down stops the domain's sending until you set it again. Mail that comes in by your relay,
				Resend or a mail server has its DKIM and DMARC checked by Mailvalet before it is written.
			</p>
			<h3>Shared domains</h3>
			<p>
				A copy may share domains with everyone who signs in. There you can make up to {SHARED_INBOXES_MAX} inboxes without DNS. They answer only the verified
				sender of the mail they answer, one recipient a mail and {SHARED_RECIPIENTS_A_DAY} a day for all of yours. Names like <code>postmaster</code> are
				kept back, and an address once removed is never given again.
			</p>
			<h3>Pause and move</h3>
			<p>
				A paused inbox turns mail away and sends nothing; its agents still read what came before. Moving an inbox to another landing mailbox keeps its address
				and grants; mail already written stays in the old folder, and its waiting sends are declined. Who may write to it: senders that pass DMARC (the
				default), only the addresses or domains you list, or anyone, with a cap of mails an hour.
			</p>
			<h3>Limits</h3>
			<ul>
				<li>
					{DOMAINS_MAX} own domains and {INBOXES_MAX} inboxes a person. One address is one inbox on the whole copy.
				</li>
				<li>
					A mail up to {GATE_BYTES_MAX / MIB} MiB; an own domain's mail goes to at most {OWN_RECIPIENTS_MAX} recipients. Mail past an hour's share waits and
					comes again later.
				</li>
			</ul>
		</>
	);
}
