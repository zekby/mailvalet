// A stand-in for the providers' token and revoke addresses (src/mailboxes/oauth/places.ts), put in place of fetch for one test.

export type TokenCall = { url: string; form: URLSearchParams };
/** What the token address answers next: a status and a JSON body. */
export type TokenReply = { status: number; body: Record<string, unknown> };

export type FakeProvider = {
	calls: TokenCall[];
	/** Answers, in order; the last one repeats. */
	replies: TokenReply[];
	/** The status the revoke address answers. */
	revokeStatus: number;
	restore: () => void;
};

export const tokens = (access: string, refresh?: string, scope?: string): TokenReply => ({
	status: 200,
	body: { access_token: access, token_type: "Bearer", expires_in: 3600, ...(refresh ? { refresh_token: refresh } : {}), ...(scope ? { scope } : {}) },
});
export const refusedWith = (error: string): TokenReply => ({ status: 400, body: { error, error_description: "AADSTS: user me@example.com" } });

export function fakeProvider(replies: TokenReply[] = []): FakeProvider {
	const real = globalThis.fetch;
	const fake: FakeProvider = { calls: [], replies, revokeStatus: 200, restore: () => (globalThis.fetch = real) };
	globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
		const url = input instanceof Request ? input.url : String(input);
		fake.calls.push({ url, form: new URLSearchParams(String(init.body ?? "")) });
		if (url.endsWith("/revoke")) return new Response(null, { status: fake.revokeStatus });
		const reply = fake.replies.length > 1 ? (fake.replies.shift() as TokenReply) : fake.replies[0];
		return Response.json(reply?.body ?? {}, { status: reply?.status ?? 500 });
	}) as typeof fetch;
	return fake;
}
