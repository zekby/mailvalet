// /docs section on rules: what an agent may read and what it may send.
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
			</ul>
			<p>
				An agent can only send a draft it wrote itself with <code>draft_mail</code>. At send time the draft is read back from your mail server and the rules are
				checked against what it says then, so editing a draft after the fact does not get past them.
			</p>
		</>
	);
}
