// Where a mail socket connects. On Workers the runtime looks a host's name up itself and reaches public addresses only, so the
// name is dialed as it is. The standalone server (src/server/egress.ts) puts its own lookup here: it refuses an address that is
// not public and gives back the address it checked.

type Resolve = (host: string) => Promise<string>;

let resolve: Resolve = async (host) => host;

/** Sets how every mail socket finds its address from here on. */
export const dialThrough = (next: Resolve): void => {
	resolve = next;
};

/** What to connect to for a host: the host itself, or the address it was checked at. Throws for a host that may not be reached. */
export const addressOf = (host: string): Promise<string> => resolve(host);
