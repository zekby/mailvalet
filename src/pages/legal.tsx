// /privacy, in plain words, and the date both legal pages were changed (/terms: terms.tsx). They describe what the code keeps and
// does (migrations/0000_init.sql, ARCHITECTURE.md).
import { ACTIVITY_DAYS } from "../mcp/activity.ts";
import type { Env } from "../core/env.ts";
import { Article } from "./ui/bits.tsx";
import { Page } from "./ui/layout.tsx";
import { operatorOf } from "./ui/site.ts";
import { OUTREACH_KEEP_DAYS } from "../grants/outreach.ts";

export const UPDATED = "December 23, 2026";

export function Privacy(props: { env: Env }) {
	const contact = props.env.CONTACT_EMAIL;
	return (
		<Page title="Privacy" path="/privacy" description="What Mailvalet keeps, what passes through it, and how to delete it.">
			<Article eyebrow={`Updated ${UPDATED}`} icon="icon-[ph--lock-key]" heading="Privacy" lead={`Mailvalet is run by ${operatorOf(props.env)} at ${props.env.PUBLIC_URL}. The short version: we keep no mail, no ads, no tracking, and you can delete everything from your panel.`}>
				<h2>Your mail</h2>
				<p>
					Mailvalet does not store your mail or attached files. When an agent searches or reads, the request goes to your mail server during the call and the
					answer passes through to the agent. A file an agent asks for passes through the same way.
				</p>
				<p>
					Mail an agent reads goes on to the company that runs the agent's model, such as Anthropic, OpenAI or Cursor. What happens there follows that company's
					terms, not ours.
				</p>

				<h2>What we keep</h2>
				<ul>
					<li>
						<strong>Your account:</strong> your email address, and your signed in sessions. A session does not keep your IP address or your browser.
					</li>
					<li>
						<strong>Your mailboxes:</strong> each address, the name you gave it, its server address, username, and its app password, or the tokens your mail provider gave when you connected it by signing in there, encrypted.
					</li>
					<li>
						<strong>Your agents:</strong> the name each AI app registers with, the keys you make (as hashes only), the access you gave each one, and the rules you
						set, which can include addresses and folder ids you type.
					</li>
					<li>
						<strong>Drafts and approvals:</strong> the ids of drafts agents wrote, and of sends waiting for your yes, with their state. Answered sends are dropped
						after 30 days.
					</li>
					<li>
						<strong>Outreach limits:</strong> the limits you set on a mailbox, with the addresses you list as known. While one of them counts past sends, whom your
						agents wrote to, only as keyed hashes of the address and its domain, with the agent and the time. Kept {OUTREACH_KEEP_DAYS} days.
					</li>
					<li>
						<strong>Webhooks:</strong> when an agent subscribes to new mail events, the agent, mailbox, encrypted webhook address and signing secret, folder
						cursor, and mail ids waiting to retry. A subscription ends after one hour unless renewed.
					</li>
					<li>
						<strong>The record:</strong> each tool call, with the agent, mailbox, tool, outcome, time, and the ids and count of the mails it touched. When a call is
						refused, the reason in words Mailvalet chose, with no address, folder or file name in it. How many mails it kept back and how many it cleaned of
						hidden text, by kind, as numbers only. Kept {ACTIVITY_DAYS} days.
					</li>
					<li>
						<strong>Counters:</strong> calls per day, kept a week, and tries per hour by address, so nobody can flood an inbox with codes or guess a password
						through us, kept about a day.
					</li>
					<li>
						<strong>Your domains and agent inboxes:</strong> each domain's name, its proof token and states, how its mail comes in and goes out with the relay
						secret, Resend key or SMTP login you gave (encrypted), and the outcome of each check as a code, kept 30 days. Each inbox's address, the mailbox it
						lands in and who may write to it. A removed shared address only as a keyed hash, so it is never given again; a delivery claim, also a hash, two days.
						A Cloudflare token you give to set up a domain is used for that one request and never kept.
					</li>
					<li>
						<strong>Notices:</strong> which notice mails you turned off, and the address and secret of a notice webhook you add, encrypted.
					</li>
					<li>
						<strong>Telegram, if you connect it:</strong> your chat's id and switches, and for each send it told you of, the message's id and when its draft was
						shown.
					</li>
					<li>
						<strong>A Google or GitHub sign-in:</strong> which account at that provider is yours, so it finds your account again. We ask only for your
						address and name, keep no picture, and keep none of the provider's tokens: we cannot act in that account.
					</li>
				</ul>

				<h2>Mail we send you</h2>
				<p>
					Sign-in codes, a notice when an agent asks to send a mail (naming the agent and the mailbox, never the mail), a notice when a mailbox's mail server
					stops taking its app password or sign-in (naming only the mailbox address), and a notice when a domain of yours lapses (naming only the domain).
					Nothing else: no newsletters, no marketing. You can turn each notice off in Settings. With Telegram connected, these notices go there instead. A
					notice webhook you add is told the kind of notice and ids only.
				</p>

				<h2>Cookies</h2>
				<p>One cookie keeps you signed in. The pages run no analytics, no advertising, and no script from any other site.</p>
				{props.env.METRICS ? (
					<>
						<h2>Counts we keep</h2>
						<p>
							Our server adds to a few totals as things happen: an agent registered, by the kind of app it says it is; an account made, by how you signed in; a
							mailbox connected, by its kind; an access level given; a tool called, by name and how it ended. A total names none of these: you, your account, an
							agent, a mailbox, an address, an id, your IP address or any mail. Kept 90 days in Cloudflare Analytics Engine.
						</p>
					</>
				) : null}

				<h2>Who else is involved</h2>
				<ul>
					<li>
						<strong>Cloudflare</strong> runs the service and its database. Its logs see the requests that reach us, and our error logs, which name what failed but
						never include mail.
					</li>
					{props.env.SENTRY_DSN ? (
						<li>
							<strong>Sentry</strong> gets a report when something fails on our side: where in our code it failed and which tool was called. Never a mail, an
							address, a cookie, a link or your IP address.
						</li>
					) : null}
					<li>
						<strong>Cloudflare Email Routing</strong>, or the Resend account or mail server you set for your domain, carries agent inbox mail. We keep only
						each mail's id.
					</li>
					<li>
						<strong>The Cloudflare API</strong> gets the token you give for a one-time domain setup, and on your own account the DNS records, relay Worker and
						routing it sets. Nothing else.
					</li>
					<li>
						<strong>Cloudflare DNS</strong> is asked where your mail server is, and for a sender's DKIM and DMARC keys when an agent inbox gets mail or a
						sender rule is checked on a mailbox whose server's results we do not trust, such as Microsoft 365. It gets the sender's domain, never the mail.
					</li>
					<li>
						<strong>The Thunderbird mail server list</strong> (autoconfig.thunderbird.net) is asked the same when your mailbox has no JMAP server. It gets your mail
						domain or the domain of the server that takes your mail, never your address or password.
					</li>
					<li>
						<strong>Our own mail server</strong> sends the sign-in codes and notices.
					</li>
					<li>
						<strong>Telegram</strong>, only if you connect a chat: agent and mailbox names, counts, alerts, and a draft only after Show draft with Approve on.
					</li>
					<li>
						<strong>Google or GitHub</strong>, only if you sign in with one of them. They learn that you signed in to Mailvalet.
					</li>
					<li>
						<strong>Microsoft or Google</strong>, only if you connect a mailbox by signing in there. They learn that Mailvalet reaches that mailbox for you.
					</li>
					<li>
						<strong>Your mail server</strong> and <strong>the AI apps you connect</strong>, as described above.
					</li>
				</ul>
				<p>We do not sell or share your data with anyone else, and we do not use it to train models.</p>

				<h2>Deleting</h2>
				<p>
					Removing a mailbox deletes its stored password or tokens, the access agents had to it, its webhooks and folder cursors, and its drafts and approvals records.
					Removing a domain removes its inboxes and their access. Deleting your account in the panel removes your account, mailboxes, domains, agent inboxes,
					agents, access, webhooks, approvals, notices, record and counters at once. Revoke the app
					password at your mail server too, since only your server can cancel it. Access given by signing in at your provider is taken back there where the
					provider allows it; you can also end it in your account's settings at the provider.
				</p>

				<h2>Your rights</h2>
				<p>
					You can ask what we hold about you, ask us to correct or delete it, or ask anything else about this page at <a href={`mailto:${contact}`}>{contact}</a>.
					Most of it you can see and delete yourself in your panel. Mailvalet is not meant for children under 16.
				</p>

				<h2>Changes</h2>
				<p>When this page changes, the date at the top changes.</p>
			</Article>
		</Page>
	);
}
