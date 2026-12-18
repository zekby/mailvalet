// /terms, in plain words.
import type { Env } from "../core/env.ts";
import { dailyCalls } from "../guards/quota.ts";
import { UPDATED } from "./legal.tsx";
import { Article } from "./ui/bits.tsx";
import { Page } from "./ui/layout.tsx";
import { operatorOf, SOURCE_URL } from "./ui/site.ts";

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
