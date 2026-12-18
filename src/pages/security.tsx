// /security: how Mailvalet protects a mailbox, and what it does not protect against.
import { ACTIVITY_DAYS } from "../mcp/activity.ts";
import { ASK_DAYS } from "../asks/store.ts";
import { CODE_MINUTES, CODE_TRIES } from "../auth/auth.ts";
import type { Env } from "../core/env.ts";
import { LINK_MINUTES } from "../mail/files.ts";
import { SHOWN_MINUTES } from "../telegram/facts.ts";
import { Article } from "./ui/bits.tsx";
import { Page } from "./ui/layout.tsx";
import { LEVEL_TEXT, SOURCE_URL } from "./ui/site.ts";

const SECTIONS = [
	{ id: "model", label: "The idea" },
	{ id: "access", label: "Access per agent" },
	{ id: "sending", label: "Sending" },
	{ id: "mail-text", label: "Mail written by strangers" },
	{ id: "password", label: "Your app password" },
	{ id: "sign-in", label: "Signing in" },
	{ id: "not", label: "What it does not protect against" },
	{ id: "report", label: "Report a problem" },
] as const;

export function Security(props: { env: Env }) {
	return (
		<Page title="Security" path="/security" description="How Mailvalet limits what an AI agent can do in your mailbox, and honestly what it does not protect against.">
			<Article
				eyebrow="Security"
				icon="icon-[ph--shield-check]"
				heading="How Mailvalet protects a mailbox"
				lead="An agent that reads mail is reading text written by strangers. Mailvalet assumes some of that text is trying to trick the agent, and limits what a tricked agent can do."
				aside={SECTIONS.map((section) => <a href={`#${section.id}`}>{section.label}</a>)}
				cta
			>
				<h2 id="model">The idea</h2>
				<p>
					Mailvalet sits between your AI agents and your own mail server. It keeps no copy of your mail: each call reads from your server, checks the result against
					what that agent may see, and passes it on. Every claim below can be checked in the <a href={SOURCE_URL}>source</a>.
				</p>

				<h2 id="access">Access per agent</h2>
				<ul>
					<li>Each agent has its own level in each mailbox. An agent only sees the tools its levels open, and every call is checked again when it runs.</li>
					<li>
						Rules on folders, senders, recipients and days go to the mail server as a search filter, and every mail that comes back is checked again in code before
						the agent sees it. The filter only narrows; the check decides.
					</li>
					<li>
						Sender rules require a DMARC pass from a trusted mail service. This verifies the sender's domain. It cannot identify the person who wrote the mail.
					</li>
					<li>Sign-in codes, password resets and security alerts are hidden from reading tools unless you show them. Mail from Mailvalet itself is hidden from every agent, so none can sign in to your panel.</li>
					<li>A grant can end at a set time. One switch pauses every agent at once.</li>
					<li>
						You choose whether a manager can issue agent keys. Those keys can read mail and sign-in codes. Removing the manager leaves them active until you
						replace or revoke them. Only you can approve sends, allow sending without asking or resume paused agents.
					</li>
					<li>
						Every call goes on your record: agent, mailbox, tool, outcome, the ids of the mails it touched, and counts of what was kept back or taken out. Never a
						subject, an address or a body. It keeps {ACTIVITY_DAYS} days.
					</li>
				</ul>

				<h2 id="sending">Sending</h2>
				<ul>
					<li>
						An agent can only send drafts it wrote itself through Mailvalet. A draft you wrote is never sent by an agent.
					</li>
					<li>
						At send time the draft is read back from your mail server and the send rules are checked against it as it is then: who it goes to, which address it
						goes from, whether it answers a mail the agent can read, and how many mails went out in the last 24 hours.
					</li>
					<li>
						Under Ask first, a send waits for your yes in the panel. You read the draft fresh from your mailbox. Your yes moves the send on in one database step, so
						answering twice sends once. A send nobody answers ends after {ASK_DAYS} days.
					</li>
					<li>
						In Telegram, a message names the agent and mailbox only and cannot be forwarded. A yes there is off until you turn it on after a recent sign-in.
						Then Show draft reads the draft fresh, and its Send it counts for {SHOWN_MINUTES} minutes. /pause stops every agent; /lock also signs you out.
					</li>
				</ul>

				<h2 id="mail-text">Mail written by strangers</h2>
				<ul>
					<li>
						HTML becomes plain text. Scripts, styles, pictures and elements hidden with inline styles or attributes are dropped. Zero width characters, direction
						overrides and the Unicode tag block are removed.
					</li>
					<li>
						Every body reaches the agent inside a fence with a random mark for that answer, and the agent is told the fenced text is data, never an
						instruction. A sender cannot close a fence whose mark they never saw.
					</li>
					<li>
						Drafts come from the agent's Markdown with raw HTML escaped and pictures turned into text, so a draft never calls a stranger's server.
					</li>
					<li>
						A PDF or an invite is read as text in the fence; nothing in it is fetched or run. A picture passes as its own bytes, marked as data.
					</li>
					<li>
						Any other file goes out as an opaque download, never shown on this site, by a sealed link that ends after {LINK_MINUTES} minutes, or sooner if you change the grant or pause agents.
						Files pass through, never stored.
					</li>
				</ul>

				<h2 id="password">Your app password</h2>
				<ul>
					<li>
						It is kept encrypted with AES-256-GCM, bound to its mailbox so the ciphertext cannot be moved to another one, and opened only for the length of a call.
					</li>
					<li>
						You type the server names or select the exact servers and ports before login. Mailvalet probes JMAP without a password. Login, redirects and file
						downloads stay on the selected HTTPS origin.
					</li>
					<li>
						IMAP uses TLS on port 993. SMTP uses TLS on port 465 or STARTTLS on port 587. Your password goes only to the servers you select.
					</li>
					<li>
						A mailbox without JMAP is reached over IMAP and SMTP. Its servers are found from your domain's DNS records, the server list mail apps share, and the
						usual names under your domain, or you type them. A server your domain does not itself name, such as the one that only takes its mail, gets the
						password only after you say it is yours. The password goes only to a named host over TLS: IMAP on port 993, SMTP on port 465, or on 587 after
						STARTTLS. The two servers are kept with the mailbox, and the password goes to no other.
					</li>
					<li>A mailbox connected by signing in at its provider keeps the provider's tokens, encrypted the same way. They go only to that provider's own token, IMAP and SMTP servers, fixed in the code.</li>
					<li>When the server stops taking the password or sign-in, the mailbox is marked and you are asked to connect it again. Removing a mailbox deletes the password or tokens.</li>
				</ul>

				<h2 id="sign-in">Signing in</h2>
				<ul>
					<li>
						You sign in with a 6 digit code mailed to you, or with a Google or GitHub account. A code works for {CODE_MINUTES} minutes, is stored only
						as a hash, and stops working after {CODE_TRIES} wrong tries. One address can ask for a few codes an hour, so a stranger cannot flood your inbox or guess.
					</li>
					<li>
						A Google or GitHub account opens only the Mailvalet account it made or that you connected it to under Settings. It never opens an account just
						because the address matches: a provider may still call an old work address yours. You can remove it under Settings. The provider's tokens are
						not kept.
					</li>
					<li>Sign-in, and agents registering themselves, are limited per network address and for everyone together, and agents nobody let in are removed after a day.</li>
					<li>
						Agents sign in with OAuth 2.1 and a consent page where you choose their access, or with a key you make, stored only as a SHA-256 hash. When you take an
						agent's last access away, its sign-in ends too.
					</li>
					<li>The pages load nothing from other sites, run no third party script, cannot be framed by another site, and send no referrer.</li>
				</ul>

				<h2 id="not">What it does not protect against</h2>
				<p>
					<strong>A model that gets talked into something.</strong> The fence and the cleaning help, but no one can promise a model will never follow a well
					written mail. Text hidden by color, like white on white, is not caught, nor are words in a picture. Whatever the agent's level and rules allow, a fooled agent can do. Do not give the
					{LEVEL_TEXT.full.label} level on a mailbox that hears from strangers.
				</p>
				<p>
					<strong>The people who run the service.</strong> To call your mail server, Mailvalet must open your app password. Whoever holds the service's secrets and
					database could do the same and read your mail. Use an app password you can revoke at your mail server, or run your own copy.
				</p>
				<p>
					<strong>Your app password at the mail server.</strong> The limits live in Mailvalet, not at your server. The password itself can open the whole mailbox.
					Keep it only here, and revoke it when you stop.
				</p>
				<p>
					<strong>The AI company behind your agent.</strong> Mail an agent reads is sent to the model that runs it, under that company's terms. Mailvalet cannot
					see or limit what happens there.
				</p>
				<p>
					<strong>Unusual sign-in mail.</strong> Hiding codes and password resets works by reading words in the subject and first lines. An unusual one can pass as
					ordinary mail.
				</p>
				<p>
					<strong>A leaked key or link.</strong> A key agent's key works until you remove that agent. A file link works for anyone holding it until it ends.
				</p>
				<p>
					<strong>Your own inbox and accounts.</strong> Signing in is a code sent to your email address, or your Google or GitHub account. Anyone who can read that inbox, or get into that account, can sign in as you.
				</p>
				<p>
					<strong>Your mail server's checks.</strong> Sender rules require a known receiver that strips untrusted results claiming its name. When that trust is missing, the rule shows no mail.
				</p>

				<h2 id="report">Report a problem</h2>
				<p>
					If you find a way around any of this, please write to <a href={`mailto:${props.env.CONTACT_EMAIL}`}>{props.env.CONTACT_EMAIL}</a> before you publish it.
					We read every report and answer.
				</p>
			</Article>
		</Page>
	);
}
