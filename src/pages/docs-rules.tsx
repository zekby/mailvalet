// /docs section on rules: what an agent may read and what it may send.
import { OUTREACH_KEEP_DAYS } from "../grants/outreach.ts";
import { SEND_PER_DAY } from "../grants/rules.ts";

export function RulesSection() {
	return (
		<>
			<h2 id="rules">Rules</h2>
			<p>Rules narrow what a level opens. They never widen it. Set them per agent and per mailbox in your panel.</p>
			<h3>What it may read</h3>
			<ul>
				<li>
					<strong>Folders:</strong> only these folders. Without the rule, every folder but Trash and Junk.
				</li>
				<li>
					<strong>From:</strong> only mail from these addresses, or a whole domain as <code>*@example.com</code>. It counts a sender only when DMARC passed, as
					your mail server checked it or, where its results are not trusted, as Mailvalet checks the mail itself. A forged From, a mail Mailvalet could not check, or
					one over 1 MiB opens nothing. A domain rule matches that domain exactly, never a subdomain.
				</li>
				<li>
					<strong>To:</strong> only mail written to these addresses, in To or Cc.
				</li>
				<li>
					<strong>Days:</strong> only mail of the last days.
				</li>
				<li>
					<strong>Sign-in mail:</strong> codes, password resets and security alerts are hidden from reading tools unless you turn this on. Turning it on at a
					reading level also opens <code>get_code</code>. Spotting such mail reads words in the subject and first lines, so it is best effort.
				</li>
				<li>
					<strong>Trash</strong> and <strong>Junk:</strong> two rules, each says whether <code>organize_mail</code> may move mail to that folder. Nothing is ever deleted for good.
				</li>
			</ul>
			<p>
				Every search carries these rules to the mail server as a filter, and every mail that comes back is checked again before the agent sees it. Mail outside
				the rules does not exist for the agent.
			</p>
			<h3>What it may send</h3>
			<ul>
				<li>
					<strong>Write to:</strong> addresses or <code>*@domain</code>. Without the rule, anyone.
				</li>
				<li>
					<strong>Answers only:</strong> it may only answer mail it can read, and only to the people already in that mail.
				</li>
				<li>
					<strong>Send as:</strong> which of the mailbox's addresses it may use. Without the rule, all of them.
				</li>
				<li>
					<strong>Per day:</strong> mails in the last 24 hours, for this agent in this mailbox. Without the rule, {SEND_PER_DAY}. Under Ask first, sends that wait
					count too.
				</li>
				<li>
					<strong>Outreach limit:</strong> how many people this agent may reach by outreach in 24 hours, inside the mailbox's own limits below. 0 lets it only answer.
				</li>
			</ul>
			<h3 id="outreach">Outreach limits</h3>
			<p>
				Cold mail harms the address it comes from, whichever agent wrote it. So these limits belong to the mailbox, and all its agents share them. Set them under
				Mailboxes, in the mailbox's menu, or on an agent inbox. A new mailbox has none; turning them on fills in a careful start.
				Loosening them later takes a recent sign-in.
			</p>
			<p>
				<strong>Outreach</strong> is mail to someone who is not in a received mail it answers. Writing again to someone who never wrote back is outreach too, also as an
				answer to your own mail. Your own addresses and the people you list as known are never outreach. Answers to mail others sent you never count. A draft is no mail to answer.
			</p>
			<ul>
				<li>
					<strong>New people in 24 hours</strong> and <strong>in one hour:</strong> people, not mails. A mail to three counts three, and writing to one person twice counts two. With 0 in 24 hours the mailbox sends no outreach: its agents only answer, or write to people you know.
				</li>
				<li>
					<strong>New people on one email:</strong> To, Cc and Bcc together.
				</li>
				<li>
					<strong>Same person again after:</strong> up to {OUTREACH_KEEP_DAYS} days before outreach may reach the same address again.
				</li>
				<li>
					<strong>Same company again after:</strong> the same for anyone at the same domain. Public mail providers, such as gmail.com, do not count as one company.
				</li>
				<li>
					<strong>Links in one email:</strong> different web addresses, in the text or behind a word.
				</li>
			</ul>
			<p>
				The panel shows how many people were reached and how many are left for the day, and an agent reads its own room with <code>list_mailboxes</code>.
				A send past a limit is refused, and the agent is told which one and when there is room again. A send you approve is checked too: if there is no room, it fails and
				the agent can write it again later. Only mail agents send through Mailvalet counts, not mail you send yourself.
			</p>
			<p>
				An agent can only send a draft it wrote itself with <code>draft_mail</code>. At send time the draft is read back from your mail server and the rules are
				checked against what it says then, so editing a draft after the fact does not get past them.
			</p>
		</>
	);
}
