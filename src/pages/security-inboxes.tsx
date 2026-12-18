// /security sections on agent inboxes and their domains (src/gate/README.md, src/domains/README.md), and on the panel's controls
// and notices.
import { SHARED_INBOXES_MAX, SHARED_RECIPIENTS_A_DAY } from "../domains/names.ts";

export function InboxesSecuritySection() {
	return (
		<>
			<h2 id="inboxes">Agent inboxes and domains</h2>
			<ul>
				<li>
					Only the gate writes mail an inbox's agents can read. It stamps each mail with an HMAC over the inbox, the sender's signed headers and the body. A
					mail without a valid stamp, moved into the folder by hand or by a filter, is in no answer, and a stamp copied from another mail fails.
				</li>
				<li>
					Each way in proves its caller and delivers only to its own domains: a relay post is signed with that domain's secret and must be fresh, a Resend
					webhook is signed and the mail is fetched again from Resend, and an MTA hook signs in with the copy's key. Mail that comes in by those is checked by
					DKIM and DMARC before a sender rule counts it.
				</li>
				<li>
					A domain is proven by a TXT record, checked over DNS over HTTPS when you ask and again every day. A proof gone for 3 days lapses the domain and
					closes its inboxes; another person takes the name only once your record is gone.
				</li>
				<li>
					A relay secret only signs. A Resend key goes only to Resend, and an SMTP password only to the exact host you typed, over TLS. Each is sealed with
					AES-256-GCM to its domain and never shown again after setup.
				</li>
				<li>
					A Cloudflare token you give to set up a domain goes only to api.cloudflare.com, in that one request, and is never kept: not in the database, a
					log, an error report or your browser's storage. Every check runs before the first change, only records Mailvalet marked are changed, and a
					catch-all already in use is replaced only when you say so. Delete the token after setup; the panel links to it.
				</li>
				<li>
					On a shared domain an inbox answers only the verified sender of the mail it answers, one recipient a mail and {SHARED_RECIPIENTS_A_DAY} a day, and a
					person holds at most {SHARED_INBOXES_MAX}. An address once removed is never given to anyone again.
				</li>
				<li>Of each mail Mailvalet keeps its new id in your record, and a delivery claim (an HMAC) for two days. Never its text, subject or addresses.</li>
			</ul>

			<h2 id="panel">Your panel and notices</h2>
			<ul>
				<li>
					Settings lists every browser signed in to your account by when it signed in and was last seen, and after a recent sign-in signs out one or all but
					yours. No IP address and no browser name is kept.
				</li>
				<li>An agent's page lists the webhooks it holds by host only, and ends any of them.</li>
				<li>An activity export holds ids, names you gave, tools, outcomes and counts. CSV cells that start like a formula are escaped.</li>
				<li>
					A waiting send you edit becomes a new draft in one step, and an edit from an older view is refused, so a yes always sends what you last saw.
				</li>
				<li>
					A notice webhook goes only to an https host by public name, follows no redirect, and is signed as Standard Webhooks with a secret shown once. It is
					told a kind and ids, never a subject, an address or text.
				</li>
			</ul>
		</>
	);
}
