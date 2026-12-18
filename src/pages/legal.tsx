// /privacy and /terms, in plain words. They describe what the code keeps and does (migrations/0000_init.sql, ARCHITECTURE.md).
import { ACTIVITY_DAYS } from "../mcp/activity.ts";
import type { Env } from "../core/env.ts";
import { Article } from "./ui/bits.tsx";
import { Page } from "./ui/layout.tsx";
import { dailyCalls } from "../guards/quota.ts";
import { operatorOf, SOURCE_URL } from "./ui/site.ts";

const UPDATED = "December 18, 2026";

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
					Sign-in codes, a notice when an agent asks to send a mail (naming the agent and the mailbox, never the mail), and a notice when a mailbox's mail server
					stops taking its app password or sign-in (naming only the mailbox address). Nothing else: no newsletters, no marketing. With Telegram connected, these
					notices go there instead.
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
					{props.env.INBOX_DOMAINS ? (
						<li>
							<strong>Cloudflare Email Routing</strong> receives the mail of agent inboxes. Mailvalet writes each mail into the mailbox you chose and keeps no
							copy, only the new mail's id.
						</li>
					) : null}
					<li>
						<strong>Cloudflare DNS</strong> is asked where your mail server is, by your mail domain, when you connect a mailbox.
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
						<strong>Your mail server</strong> and <strong>the AI apps you connect</strong>, as described above.
					</li>
				</ul>
				<p>We do not sell or share your data with anyone else, and we do not use it to train models.</p>

				<h2>Deleting</h2>
				<p>
					Removing a mailbox deletes its stored password or tokens, the access agents had to it, its webhooks and folder cursors, and its drafts and approvals records.
					Deleting your account in the panel removes your account, mailboxes, agents, access, webhooks, approvals, record and counters at once. Revoke the app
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

export function Terms(props: { env: Env }) {
	const contact = props.env.CONTACT_EMAIL;
	return (
		<Page title="Terms" path="/terms" description="The terms for using Mailvalet.">
			<Article eyebrow={`Updated ${UPDATED}`} icon="icon-[ph--file-text]" heading="Terms" lead={`These terms are between you and ${operatorOf(props.env)}, which runs Mailvalet at ${props.env.PUBLIC_URL}. By signing in you agree to them.`}>
				<h2>The service</h2>
				<p>
					Mailvalet lets AI agents you choose reach mailboxes you connect, within the access you give them. Its source is public under AGPL-3.0
					at
				</p>
				<p>
					<a href={SOURCE_URL}>{SOURCE_URL}</a>
				</p>
				<p>
					Sign-in may be by invitation. To stay inside its free allowance, one person's agents may make {dailyCalls(props.env).toLocaleString("en-US")} tool calls a
					day, and all use together has a daily limit too. We may change these limits.
				</p>

				<h2>Your part</h2>
				<ul>
					<li>Connect only mailboxes that are yours, or that you are allowed to give access to.</li>
					<li>
						You choose which agents get in and what they may do. What an agent does inside that access, including mail it sends, is on you and on the agent, not on
						us.
					</li>
					<li>Keep your email account, agent keys and app passwords safe. Anyone holding them can act as you or as that agent.</li>
					<li>
						Do not use Mailvalet to send spam or unwanted bulk mail, to break the law, to get into mailboxes that are not yours, or to overload or attack the service.
					</li>
				</ul>

				<h2>No guarantee</h2>
				<p>
					Mailvalet is provided as it is, without any warranty. It may have bugs, be down, or lose data, and an agent may misread or mishandle mail. Read the{" "}
					<a href="/security">security page</a> to understand what it does and does not protect against before giving an agent access.
				</p>

				<h2>Limits on liability</h2>
				<p>
					As far as the law allows, {operatorOf(props.env)} is not liable for any indirect or consequential loss, or for anything an agent did with access you gave it.
				</p>

				<h2>Ending</h2>
				<p>
					You can stop at any time by deleting your account in the panel. We may suspend or close an account that breaks these terms, and we may change or end the
					service.
				</p>

				<h2>Changes and contact</h2>
				<p>
					When these terms change, the date at the top changes. Keeping on using Mailvalet after that means you accept the new terms. Questions go to{" "}
					<a href={`mailto:${contact}`}>{contact}</a>.
				</p>
			</Article>
		</Page>
	);
}
