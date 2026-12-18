// Agent inboxes (src/gate/README.md), shown only on a copy with a shared domain (INBOX_DOMAINS), where anyone who signs in can make
// one. The domains stay off the page.
import type { Env } from "../../core/env.ts";
import { sharedDomains } from "../../domains/names.ts";
import { Icon } from "../ui/bits.tsx";

const POINTS = [
	{ icon: "icon-[ph--at]", title: "An address of its own", body: "Give an agent an address like billing-bot@agents.example.com, apart from yours." },
	{ icon: "icon-[ph--tray]", title: "Lands in your mailbox", body: "Its mail is written into a folder of a mailbox you connected. Mailvalet keeps no copy." },
	{ icon: "icon-[ph--seal-check]", title: "Only what came to it", body: "Its agents read only mail the gate let in for that address, and write only as it." },
];

export const offersInboxes = (env: Pick<Env, "INBOX_DOMAINS">): boolean => sharedDomains(env).length > 0;

export function Inboxes({ env }: { env: Pick<Env, "INBOX_DOMAINS"> }) {
	if (!offersInboxes(env)) return null;
	return (
		<section class="wrap inboxes reveal" aria-labelledby="inboxes">
			<h2 id="inboxes" class="heading-3">Agent inboxes</h2>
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
