// What the gate's HTTP doors (README.md, Doors) answer, read by the relay Worker and the tests: 200 taken, 422 turned away for good
// (`reject`, the gate's own words), 503 a later try (`retry`). Any other status is a later try too: the sender's server keeps the mail.
import type { Received } from "../receive.ts";

export const TAKEN = 200;
export const TURNED_AWAY = 422;
export const LATER = 503;

export const said = (status: number, word: string): Response => Response.json({ said: word }, { status });

/** The answer for some deliveries of one mail: a later try when any waits, taken when any landed, else turned away. */
export function answerOf(received: readonly Received[]): Response {
	const later = received.find((one): one is { retry: string } => "retry" in one);
	if (later) return Response.json({ retry: later.retry }, { status: LATER });
	const taken = received.filter((one) => "mail" in one).length;
	const away = received.find((one): one is { reject: string } => "reject" in one);
	if (taken === 0 && away) return Response.json({ reject: away.reject }, { status: TURNED_AWAY });
	return Response.json({ taken, turnedAway: received.length - taken }, { status: TAKEN });
}
