// Which mail providers connect, and how: what discovery (src/mailboxes/), the panel's app password help (web/src/lib/app-passwords.ts)
// and provider sign-in (docs/mailbox-sign-in.md) do. Static: the page asks no mail server anything.
import { Icon } from "../ui/bits.tsx";

type Support = "yes" | "some" | "no";
type Provider = { name: string; protocol: string; how: string; support: Support };

export const MAIL_PROVIDER_ROWS: readonly Provider[] = [
	{ name: "Fastmail", protocol: "JMAP", how: "App password.", support: "yes" },
	{ name: "Gmail and Google Workspace", protocol: "IMAP and SMTP", how: "App password, with 2-Step Verification on. Google sign-in only where the copy turns it on.", support: "yes" },
	{ name: "iCloud Mail", protocol: "IMAP and SMTP", how: "App-specific password.", support: "yes" },
	{ name: "Yahoo Mail", protocol: "IMAP and SMTP", how: "App password.", support: "yes" },
	{
		name: "Microsoft 365 and Outlook.com",
		protocol: "IMAP and SMTP",
		how: "Microsoft sign-in only, where the copy turns it on; no app password. Sender rules count mail Mailvalet checks itself by DKIM and DMARC.",
		support: "some",
	},
	{ name: "Proton Mail", protocol: "None", how: "Opens only in Proton’s own apps and takes no app password.", support: "no" },
	{ name: "Your own server", protocol: "JMAP, or IMAP and SMTP over TLS", how: "Password or app password. IMAP on 993, SMTP on 465 or 587 with STARTTLS.", support: "yes" },
];

const MARK: Record<Support, { icon: string; label: string }> = {
	yes: { icon: "icon-[ph--check-circle]", label: "Works" },
	some: { icon: "icon-[ph--info]", label: "With limits" },
	no: { icon: "icon-[ph--x-circle]", label: "Not supported" },
};

export function Providers() {
	return (
		<section class="wrap providers reveal" aria-labelledby="providers">
			<div class="flex flex-wrap items-center justify-between gap-4">
				<h2 id="providers" class="heading-3">Works with your mail</h2>
				<a class="inline-link title-4" href="/docs#start">Connecting a mailbox <Icon class="icon-[ph--arrow-up-right] size-4" /></a>
			</div>
			<p class="body-3 providers-lead">Any mail server with JMAP, or IMAP and SMTP over TLS. Mailvalet finds the servers from your address, and you pick the exact ones.</p>
			<div class="providers-table">
				<table>
					<thead>
						<tr><th scope="col">Provider</th><th scope="col">Reached over</th><th scope="col">How it connects</th></tr>
					</thead>
					<tbody>
						{MAIL_PROVIDER_ROWS.map((row) => (
							<tr data-support={row.support}>
								<th scope="row">
									<Icon class={`${MARK[row.support].icon} size-4.5`} />
									<span>{row.name}</span>
									<span class="sr-only">: {MARK[row.support].label}</span>
								</th>
								<td>{row.protocol}</td>
								<td>{row.how}</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</section>
	);
}
