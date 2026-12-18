// Which provider hosts a domain's mail, so the connect dialog can say how to make an app password there, or why none works.
// Asked by the Worker, so the person's browser sends the domain nowhere else. Nothing is kept or logged.
import { exchangers, HTTPS_PORT, IMAPS_PORT, mailHost, service } from "./discover.ts";
import { type MailProvider, providerOfHost } from "./providers.ts";

/** The provider of a domain: by its own name, else by the hosts its MX, `_jmap` and `_imaps` records name, most preferred first. */
export async function providerOfDomain(domain: string): Promise<MailProvider | null> {
	const name = mailHost(domain);
	if (!name) return null;
	const own = providerOfHost(name);
	if (own) return own;
	const [mx, jmap, imap] = await Promise.all([exchangers(name), service(`_jmap._tcp.${name}`, HTTPS_PORT), service(`_imaps._tcp.${name}`, IMAPS_PORT)]);
	for (const host of [...mx, ...jmap, ...imap]) {
		const found = providerOfHost(host);
		if (found) return found;
	}
	return null;
}
