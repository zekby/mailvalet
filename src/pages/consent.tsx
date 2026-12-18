// /consent: during an agent's MCP sign-in the person picks, for each of their mailboxes, what this agent may do there.
// Rules that narrow a grant (folders, senders, days, who it may write to) are set in the panel afterwards.
import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { Hono } from "hono";
import { authFor } from "../auth/auth.ts";
import { DAY_SECONDS, type Env, nowSeconds } from "../core/env.ts";
import { answerConsent, type Consent } from "../grants/consent.ts";
import { LEVELS, type Level } from "../grants/rules.ts";
import { type Grant, type GrantedMailbox, grantedMailboxes } from "../grants/store.ts";
import { type Mailbox, mailboxesOf } from "../mailboxes/store.ts";
import { formOf, isRecent, type SignedIn, signedIn } from "../auth/session.ts";
import { Card, Notice, Page } from "./ui/layout.tsx";
import { LEVEL_TEXT } from "./ui/site.ts";

const CHOICES: { value: Level | "none"; label: string; says: string }[] = [{ value: "none", label: "No access", says: "" }, ...LEVELS.map((level) => ({ value: level, ...LEVEL_TEXT[level] }))];

/** How long a new grant lasts, in days; `keep` leaves a mailbox's end time as it is. */
const ENDS = [
	{ value: "keep", label: "Until I take it back" },
	{ value: "1", label: "1 day" },
	{ value: "7", label: "7 days" },
	{ value: "30", label: "30 days" },
] as const;

async function clientName(db: D1Database, clientId: string): Promise<string> {
	return (await db.prepare(`SELECT name FROM oauthClient WHERE "clientId" = ?1`).bind(clientId).first<string>("name")) ?? "An agent";
}

function Broken() {
	return (
		<Page title="This link is not complete" frame="bare" noindex>
			<Card heading="This link is not complete" body="Start again from your AI app: connect Mailvalet there and it opens this page for you." />
		</Page>
	);
}

function MailboxRow({ box, level }: { box: Mailbox; level: string }) {
	return (
		<fieldset class="flex flex-col gap-2 border-t py-4 first:border-t-0">
			<legend class="sr-only">{box.address}</legend>
			<span class="text-sm font-medium">{box.address}</span>
			<div class="levels">
				{CHOICES.map((choice) => (
					<label title={choice.says}>
						<input type="radio" name={`level:${box.id}`} value={choice.value} checked={choice.value === level} />
						{choice.label}
					</label>
				))}
			</div>
		</fieldset>
	);
}

const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];

/**
 * Where the answer goes. The agent picks its own name, so this host, which the signed query fixes to one the agent
 * registered, is what tells a real agent from one that only borrows a known name.
 */
function returnsTo(redirectUri: string | null): string {
	const host = URL.parse(redirectUri ?? "")?.hostname ?? "";
	if (!host) return "an unknown place";
	return LOOPBACK.includes(host) ? "a program on this computer" : host;
}

function ConsentView(props: { agent: string; returnsTo: string; email: string; query: string; mailboxes: Mailbox[]; before: Map<string, GrantedMailbox> }) {
	return (
		<Page title="Agent access" frame="bare" noindex>
			<Card wide heading={`${props.agent} asks for your mail`} body={`Signed in as ${props.email}. Pick what this agent may do in each mailbox. You can change it any time in your panel.`}>
				<Notice>
					<span>
						Your answer goes to <strong class="text-foreground">{props.returnsTo}</strong>. Allow only if you started this from an app you trust there. The name above is the
						agent's own choice.
					</span>
				</Notice>
				{props.mailboxes.length === 0 ? (
					<Notice>
						<span>
							You have no mailbox yet. <a class="link" href="/panel/mailboxes" target="_blank" rel="noopener">Connect one in your panel</a>, then load this page again.
						</span>
					</Notice>
				) : null}
				<form method="post" action="/consent" class="flex flex-col gap-4">
					<input type="hidden" name="oauth_query" value={props.query} />
					<div>{props.mailboxes.map((box) => <MailboxRow box={box} level={props.before.get(box.id)?.level ?? "none"} />)}</div>
					<ul class="hint flex flex-col gap-1">
						{CHOICES.filter((choice) => choice.says).map((choice) => (
							<li><strong class="text-foreground">{choice.label}:</strong> {choice.says}</li>
						))}
					</ul>
					<label class="flex flex-col gap-1.5">
						<span class="label">How long</span>
						<select name="ends" class="field">
							{ENDS.map((end) => <option value={end.value}>{end.label}</option>)}
						</select>
					</label>
					<p class="hint">In the panel you can narrow a mailbox to folders, senders or the last days, and limit who the agent may write to.</p>
					<div class="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
						<button type="submit" name="accept" value="no" class="btn btn-outline">Cancel</button>
						<button type="submit" name="accept" value="yes" class="btn btn-primary" disabled={props.mailboxes.length === 0}>Allow</button>
					</div>
				</form>
			</Card>
		</Page>
	);
}

export const consent = new Hono<{ Bindings: Env; Variables: { user: SignedIn } }>();
consent.use("*", signedIn);

consent.get("/", async (c) => {
	const query = new URL(c.req.url).search.slice(1);
	if (!(await verifyOAuthQueryParams(query, c.env.AUTH_SECRET))) return c.html(<Broken />, 400);
	const params = new URLSearchParams(query);
	const clientId = params.get("client_id") ?? "";
	const user = c.get("user");
	const [agent, mailboxes, granted] = await Promise.all([clientName(c.env.DB, clientId), mailboxesOf(c.env.DB, user.id), grantedMailboxes(c.env, user.id, clientId, nowSeconds())]);
	return c.html(<ConsentView agent={agent} returnsTo={returnsTo(params.get("redirect_uri"))} email={user.email} query={query} mailboxes={mailboxes} before={new Map(granted.map((box) => [box.id, box]))} />);
});

const isLevel = (value: unknown): value is Level => LEVELS.includes(value as Level);

consent.post("/", async (c) => {
	const form = await formOf(c);
	const query = String(form.get("oauth_query") ?? "");
	if (!(await verifyOAuthQueryParams(query, c.env.AUTH_SECRET))) return c.html(<Broken />, 400);
	const clientId = new URLSearchParams(query).get("client_id") ?? "";
	const user = c.get("user");
	const now = nowSeconds();
	let grants: Grant[] | null = null;
	if (form.get("accept") === "yes") {
		const days = Number(form.get("ends"));
		const before = new Map((await grantedMailboxes(c.env, user.id, clientId, now)).map((box) => [box.id, box]));
		grants = [];
		for (const box of await mailboxesOf(c.env.DB, user.id)) {
			const level = form.get(`level:${box.id}`);
			if (!isLevel(level)) continue;
			// Sending without asking takes a fresh sign-in: the agent's request goes through /sign-in once more and comes back here.
			if (level === "full" && !isRecent(user, now)) return c.redirect(`/sign-in?${query}`);
			// The rules the person set in the panel stay: they only narrow what the level opens.
			const had = before.get(box.id);
			grants.push({ mailboxId: box.id, level, rules: had?.rules ?? {}, expiresAt: Number.isInteger(days) && days > 0 ? now + days * DAY_SECONDS : (had?.expiresAt ?? null) });
		}
	}
	const auth = await authFor(c.env);
	const answer: Consent = (accept) => auth.api.oauth2Consent({ body: { accept, oauth_query: query }, headers: c.req.raw.headers });
	return c.redirect(await answerConsent(c.env, user.id, clientId, grants, answer, now));
});
