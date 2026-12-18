// Agent inboxes (src/gate/README.md), shown while a copy makes them (INBOX_PROVISIONING not off): on a person's own domain, and on
// a shared one (INBOX_DOMAINS) only where the copy has one. The shared domains stay off the page.
import type { Env } from "../../core/env.ts";
import { provisioningOn, SHARED_INBOXES_MAX, sharedDomains } from "../../domains/names.ts";
import { Icon } from "../ui/bits.tsx";

const POINTS = [
	{ icon: "icon-[ph--at]", title: "An address of its own", body: "Give an agent an address like billing-bot@agents.example.com, apart from yours." },
	{ icon: "icon-[ph--tray]", title: "Lands in your mailbox", body: "Its mail is written into a folder of a mailbox you connected. Mailvalet keeps no copy." },
	{ icon: "icon-[ph--seal-check]", title: "Only what came to it", body: "Its agents read only mail the gate let in for that address, and write only as it." },
];

type InboxEnv = Pick<Env, "INBOX_DOMAINS" | "INBOX_PROVISIONING">;

export const offersInboxes = (env: InboxEnv): boolean => provisioningOn(env);

export function Inboxes({ env }: { env: InboxEnv }) {
	if (!offersInboxes(env)) return null;
	const shared = sharedDomains(env).length > 0;
	return (
		<section class="wrap inboxes reveal" aria-labelledby="inboxes">
			<div class="flex flex-wrap items-center justify-between gap-4">
				<h2 id="inboxes" class="heading-3">Agent inboxes</h2>
				<a class="inline-link title-4" href="/docs#inboxes">How inboxes work <Icon class="icon-[ph--arrow-up-right] size-4" /></a>
			</div>
			<p class="body-3 inboxes-lead">
				Prove your own domain with one DNS record, then bring its mail in for free through your own Cloudflare account, or through your Resend account, and
				send with your SMTP login or Resend key.
				{shared ? ` No domain yet? Make up to ${SHARED_INBOXES_MAX} reply-only inboxes on a domain shared here.` : ""}
			</p>
			<ul class="columns-three">
				{POINTS.map((point) => (
					<li>
						<Icon class={`${point.icon} mb-4 size-9 text-primary`} />
						<h3 class="heading-6">{point.title}</h3>
						<p>{point.body}</p>
					</li>
				))}
			</ul>
		</section>
	);
}
