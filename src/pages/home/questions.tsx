import { ACTIVITY_DAYS } from "../../mcp/activity.ts";
import { Icon } from "../ui/bits.tsx";

export function Questions({ calls }: { calls: number }) {
	const questions = [
		{
			q: "Should I self-host Mailvalet?",
			a: "Yes. Mailvalet is built to run in your own Cloudflare account so your secrets and app passwords stay with you. Click Deploy to Cloudflare above to clone the repo, create your D1 database, and deploy on Cloudflare's free plan.",
		},
		{
			q: "Which agents can I connect?",
			a: "Use an agent that supports remote MCP over HTTP. Sign in through the agent, or create a key in Mailvalet if your agent supports bearer tokens. The examples above illustrate tasks you can try in a compatible client.",
		},
		{
			q: "Will my email provider work?",
			a: "Your provider needs to accept an app password and support JMAP or both IMAP and SMTP over TLS. Create a separate app password that you can revoke.",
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
			a: "Remove access for one agent or pause all agents from your panel. Mailvalet will block the next call.",
		},
		{
			q: "How much does it cost?",
			a: `Mailvalet is AGPL-3.0 open source and free to self-host on Cloudflare's free plan (one Worker and one D1 database). Any hosted copy allows ${calls.toLocaleString("en-US")} calls a day per person by default, subject to a shared limit.`,
		},
	];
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
