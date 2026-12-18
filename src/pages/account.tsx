// The signed OAuth query carries an agent's authorization request across the browser sign-in forms.
import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { Hono } from "hono";
import * as z from "zod";
import { mayTry } from "../guards/attempts.ts";
import { authFor, CODE_MINUTES, maySignIn, providersOn } from "../auth/auth.ts";
import { type Env, nowSeconds } from "../core/env.ts";
import { ALL_CODES_AN_HOUR, everyone, perIp } from "../guards/limits.ts";
import { PROVIDERS, type Provider } from "../auth/providers.ts";
import { formOf, fromOurPages, redirectWith, safeNext, userOf } from "../auth/session.ts";
import { Card, Notice, Page } from "./ui/layout.tsx";

/** Codes one address may ask for in an hour: a stranger cannot flood an inbox through us. */
const CODES_AN_HOUR = 5;

const EMAIL = z.email().max(254);
const CODE = /^\d{6}$/;
const OAUTH_QUERY_MAX = 8000;

const NOT_INVITED = "Mailvalet is invite-only for now, and this address is not on the list.";
const BAD_EMAIL = "That does not look like an email address.";
const SLOW_DOWN = "Too many codes for this address. Wait an hour and try again.";
const BUSY = "Mailvalet has sent many codes this hour. Try again later, or sign in with an account below.";
const WRONG_CODE = "That code is not right, or it is too old. Check the newest mail, or start again.";
const PROVIDER_FAILED = "That sign-in did not finish. Try again, or use your email address.";
const AGAIN = "Sign in once more, then do that again: it takes a fresh sign-in.";
const NOT_LINKED = "This address already has a Mailvalet account. Sign in with a code to it, then connect this account under Settings in your panel.";

const NAMES: Record<Provider, { label: string; icon: string }> = {
	google: { label: "Google", icon: "icon-[ph--google-logo]" },
	github: { label: "GitHub", icon: "icon-[ph--github-logo]" },
};

/** What a page carries through a sign-in: where to go after, and an agent's signed request when there is one. */
type Carry = { next: string; oauthQuery: string };

/** The request when its signature holds. One that ran out while the person signed in is dropped: they still sign in, and the agent asks again. */
const signedOf = async (env: Env, query: string): Promise<string> =>
	new URLSearchParams(query).has("sig") && query.length <= OAUTH_QUERY_MAX && (await verifyOAuthQueryParams(query, env.AUTH_SECRET)) ? query : "";

const carryOf = async (env: Env, url: URL): Promise<Carry> => ({ next: safeNext(url.searchParams.get("next") ?? undefined, env.PUBLIC_URL), oauthQuery: await signedOf(env, url.search.slice(1)) });

const carryOfForm = async (env: Env, form: FormData): Promise<Carry> => ({ next: safeNext(String(form.get("next") ?? ""), env.PUBLIC_URL), oauthQuery: await signedOf(env, String(form.get("oauth_query") ?? "")) });

/** Request a JSON response so the OAuth redirect can carry the session cookies. */
const asJson = (headers: Headers): Headers => {
	const copy = new Headers(headers);
	copy.set("accept", "application/json");
	copy.delete("sec-fetch-mode");
	return copy;
};

const CarryFields = (props: { carry: Carry }) => (
	<>
		<input type="hidden" name="next" value={props.carry.next} />
		{props.carry.oauthQuery ? <input type="hidden" name="oauth_query" value={props.carry.oauthQuery} /> : null}
	</>
);

function ProviderButtons(props: { carry: Carry; providers: Provider[] }) {
	if (props.providers.length === 0) return null;
	return (
		<div class="flex flex-col gap-2">
			{props.providers.map((provider) => (
				<form method="post" action="/sign-in/social">
					<CarryFields carry={props.carry} />
					<input type="hidden" name="provider" value={provider} />
					<button type="submit" class="btn btn-outline w-full">
						<span class={`${NAMES[provider].icon} size-4`} aria-hidden="true" />
						Continue with {NAMES[provider].label}
					</button>
				</form>
			))}
			<p class="divider">or with a code by email</p>
		</div>
	);
}

function AddressStep(props: { carry: Carry; providers: Provider[]; said?: string }) {
	return (
		<Page title="Sign in" path="/sign-in" frame="bare" noindex>
			<Card heading="Sign in to Mailvalet" body="Use an account you have, or type your email address and we mail you a code. There is no password to keep.">
				{props.said ? <Notice bad>{props.said}</Notice> : null}
				<ProviderButtons carry={props.carry} providers={props.providers} />
				<form method="post" action="/sign-in" class="flex flex-col gap-3">
					<CarryFields carry={props.carry} />
					<label class="flex flex-col gap-1.5">
						<span class="label">Email</span>
						<input class="field" type="email" name="email" autocomplete="email" autofocus required />
					</label>
					<button type="submit" class="btn btn-primary">Send me a code</button>
				</form>
				<p class="hint">
					By signing in you agree to the <a class="link" href="/terms">terms</a> and the <a class="link" href="/privacy">privacy policy</a>.
				</p>
			</Card>
		</Page>
	);
}

function CodeStep(props: { carry: Carry; email: string; said?: string }) {
	const again = props.carry.oauthQuery ? `/sign-in?${props.carry.oauthQuery}` : `/sign-in?next=${encodeURIComponent(props.carry.next)}`;
	return (
		<Page title="Enter your code" path="/sign-in" frame="bare" noindex>
			<Card heading="Check your mail" body={`We sent a 6-digit code to ${props.email}. It works for ${CODE_MINUTES} minutes.`}>
				{props.said ? <Notice bad>{props.said}</Notice> : null}
				<form method="post" action="/sign-in/code" class="flex flex-col gap-3">
					<CarryFields carry={props.carry} />
					<input type="hidden" name="email" value={props.email} />
					<label class="flex flex-col gap-1.5">
						<span class="label">Code</span>
						<input class="field font-mono tracking-[0.3em]" type="text" name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength={6} autocomplete="one-time-code" autofocus required />
					</label>
					<button type="submit" class="btn btn-primary">Sign in</button>
				</form>
				<a class="link text-sm" href={again}>Use another address</a>
			</Card>
		</Page>
	);
}

export const account = new Hono<{ Bindings: Env }>();
const signInLimit = perIp((env) => env.SIGN_IN_LIMIT);

account.get("/sign-in", async (c) => {
	const carry = await carryOf(c.env, new URL(c.req.url));
	// `again`: the panel asks for a fresh sign-in (src/auth/session.ts `recent`), so the one there is does not skip the page.
	const again = c.req.query("again") !== undefined;
	if (!carry.oauthQuery && !again && (await userOf(c.env, c.req.raw.headers))) return c.redirect(carry.next);
	const error = c.req.query("error");
	const said = error === "account_not_linked" ? NOT_LINKED : error ? PROVIDER_FAILED : again ? AGAIN : undefined;
	return c.html(<AddressStep carry={carry} providers={providersOn(c.env)} said={said} />);
});

account.post("/sign-in/social", fromOurPages, signInLimit, async (c) => {
	const form = await formOf(c);
	const carry = await carryOfForm(c.env, form);
	const provider = PROVIDERS.find((one) => one === form.get("provider") && providersOn(c.env).includes(one));
	if (!provider) return c.redirect("/sign-in?error=provider");
	try {
		const started = await (await authFor(c.env)).api.signInSocial({
			body: { provider, callbackURL: carry.next, errorCallbackURL: "/sign-in", ...(carry.oauthQuery ? { oauth_query: carry.oauthQuery } : {}) },
			returnHeaders: true,
		});
		if (started.response.url) return redirectWith(started.response.url, started.headers);
	} catch {
		// Falls through to the page, which says sign-in did not finish.
	}
	return c.redirect("/sign-in?error=start");
});

account.post("/sign-in", fromOurPages, signInLimit, async (c) => {
	const form = await formOf(c);
	const carry = await carryOfForm(c.env, form);
	const providers = providersOn(c.env);
	const parsed = EMAIL.safeParse(String(form.get("email") ?? "").trim().toLowerCase());
	if (!parsed.success) return c.html(<AddressStep carry={carry} providers={providers} said={BAD_EMAIL} />, 400);
	const email = parsed.data;
	if (!maySignIn(c.env, email)) return c.html(<AddressStep carry={carry} providers={providers} said={NOT_INVITED} />, 403);
	const now = nowSeconds();
	if (!(await mayTry(c.env.DB, `code:${email}`, CODES_AN_HOUR, now))) return c.html(<AddressStep carry={carry} providers={providers} said={SLOW_DOWN} />, 429);
	if (!(await mayTry(c.env.DB, everyone("code"), ALL_CODES_AN_HOUR, now))) return c.html(<AddressStep carry={carry} providers={providers} said={BUSY} />, 503);
	await (await authFor(c.env)).api.sendVerificationOTP({ body: { email, type: "sign-in" } });
	return c.html(<CodeStep carry={carry} email={email} />);
});

account.post("/sign-in/code", fromOurPages, signInLimit, async (c) => {
	const form = await formOf(c);
	const carry = await carryOfForm(c.env, form);
	const parsed = EMAIL.safeParse(String(form.get("email") ?? "").trim().toLowerCase());
	if (!parsed.success || !maySignIn(c.env, parsed.data)) return c.redirect("/sign-in");
	const email = parsed.data;
	const code = String(form.get("code") ?? "").replace(/\s/g, "");
	if (!CODE.test(code)) return c.html(<CodeStep carry={carry} email={email} said={WRONG_CODE} />, 400);
	try {
		const signed = await (await authFor(c.env)).api.signInEmailOTP({
			body: { email, otp: code, ...(carry.oauthQuery ? { oauth_query: carry.oauthQuery } : {}) },
			headers: asJson(c.req.raw.headers),
			returnHeaders: true,
		});
		const authorized = (signed.response as { url?: unknown }).url;
		return redirectWith(typeof authorized === "string" ? authorized : carry.next, signed.headers);
	} catch {
		return c.html(<CodeStep carry={carry} email={email} said={WRONG_CODE} />, 400);
	}
});

account.post("/sign-out", fromOurPages, async (c) => {
	const ended = await (await authFor(c.env)).api.signOut({ headers: c.req.raw.headers, returnHeaders: true });
	return redirectWith("/", ended.headers);
});
