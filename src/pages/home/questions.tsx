import { ACTIVITY_DAYS } from "../../mcp/activity.ts";
import { Icon } from "../ui/bits.tsx";

/** `inboxes`: whether this copy makes agent inboxes (src/pages/home/inboxes.tsx). */
export function Questions({ calls, inboxes }: { calls: number; inboxes: boolean }) {
	const all = [
		{
			q: "Can I use Mailvalet without self-hosting?",
			a: "Yes. Sign in and connect your mailbox here in a minute, or click Deploy to Cloudflare if you prefer to run your own copy on Cloudflare's free plan.",
		},
		{
			q: "Which agents can I connect?",
			a: "Use an agent that supports remote MCP over HTTP. Sign in through the agent, or create a key in Mailvalet if your agent supports bearer tokens. The examples above illustrate tasks you can try in a compatible client.",
		},
		{
			q: "Will my email provider work?",
			a: "Mailvalet works with JMAP or IMAP and SMTP over TLS using an app password, and with Microsoft or Google sign-in where enabled on the deployment. Where a server's own checks cannot be trusted, such as Microsoft 365, Mailvalet checks a sender's DKIM and DMARC itself. The table above shows the common providers.",
		},
		{
			inboxes: true,
			q: "Can an agent have an address of its own?",
			a: "Yes. Prove a domain you own with one DNS record and make agent inboxes on it. Their mail lands in a folder of a mailbox you connected, and their agents see only that mail.",
		},
		{
			q: "Can an agent send without asking?",
			a: "Only if you choose Send. With Ask first, you review every message before it goes out. An agent can only send drafts it created.",
		},
		{
			q: "Does Mailvalet keep my emails?",
			a: `Mailvalet reads directly from your server and stores no email content. It encrypts your app password and keeps an activity record with identifiers and counts for ${ACTIVITY_DAYS} days. Your agent may retain what you share.`,
		},
		{
			q: "What if an email tries to trick my agent?",
			a: "A message can still mislead an agent. Mailvalet checks permissions on each call. Start with limited access and use Ask first for sending.",
		},
		{
			q: "How do I turn off access?",
			a: "Remove access for one agent or pause all agents from your panel. Mailvalet will block the next call. You can also end an agent's webhooks and sign out other browsers there.",
		},
		{
			q: "How much does it cost?",
			a: `Self-hosting is free under AGPL-3.0 on Cloudflare's free plan (one Worker and one D1 database). Hosted accounts include up to ${calls.toLocaleString("en-US")} calls a day by default, subject to a shared limit.`,
		},
	];
	const questions = all.filter((one) => inboxes || !("inboxes" in one));
	return (
		<section class="questions reveal" aria-labelledby="faq">
			<h2 id="faq" class="heading-3">Before you connect</h2>
			<div class="faq">
				{questions.map(({ q, a }, index) => (
					<details open={index === 0}>
						<summary>{q}<Icon class="icon-[ph--plus] size-5" /></summary>
						<p>{a}</p>
					</details>
				))}
			</div>
		</section>
	);
}
