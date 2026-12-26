import type { Env } from "../core/env.ts";
import { ACTIVITY_DAYS } from "../mcp/activity.ts";
import { Gallery } from "./home/gallery.tsx";
import { Inboxes, offersInboxes } from "./home/inboxes.tsx";
import { Providers } from "./home/providers.tsx";
import { Questions } from "./home/questions.tsx";
import { Shield } from "./home/shield.tsx";
import { Code, DeployButton, Icon, Invitation, StartButton } from "./ui/bits.tsx";
import { Page } from "./ui/layout.tsx";
import { dailyCalls } from "../guards/quota.ts";
import { SOURCE_URL } from "./ui/site.ts";

const intro = (inboxes: boolean) => `An open-source MCP server for your own mailbox${inboxes ? " and agent inboxes" : ""}.`;

function Hero({ inboxes }: { inboxes: boolean }) {
	return (
		<section class="hero text-center" aria-labelledby="intro">
			<img class="postal-art pigeon" src="/postal.webp" alt="" width="440" height="440" />
			<img class="postal-art mailbox" src="/postal.webp" alt="" width="414" height="414" />
			<svg class="flight" viewBox="0 0 68 48" fill="none" aria-hidden="true">
				<path d="M-4 42Q36 35 62 9" stroke="currentColor" stroke-width="2" stroke-dasharray="5 7" stroke-linecap="round" />
			</svg>
			<h1 id="intro" class="heading-1 ink">Email for AI agents.<br />You set the rules.</h1>
			<p class="hero-copy">
				{intro(inboxes)}{" "}
				<br class="max-lg:hidden" />Choose what each agent can read, draft, and send, or self-host on Cloudflare.
			</p>
			<div class="hero-actions">
				<StartButton />
				<DeployButton secondary />
			</div>
			<div class="proof">
				<a href={SOURCE_URL}><Icon class="icon-[ph--code] size-4.5" />AGPL-3.0 open source</a>
				<a href="#self-host"><Icon class="icon-[ph--hard-drives] size-4.5" />Self-host on Cloudflare</a>
				<a href="/security"><Icon class="icon-[ph--shield-check] size-4.5" />No mail stored</a>
			</div>
		</section>
	);
}

function Permissions() {
	const benefits = [
		{ icon: "icon-[ph--folder-simple]", title: "Keep work separate", body: "Limit an agent to a project folder, a sender, or the last seven days." },
		{ icon: "icon-[ph--paper-plane-tilt]", title: "Get the last word", body: "Review each draft before it goes out, or allow replies to specific recipients." },
		{ icon: "icon-[ph--clock]", title: "End access on time", body: `Set an expiry, pause all agents, or check and export the last ${ACTIVITY_DAYS} days of activity.` },
	];
	return (
		<section class="wrap permissions" aria-labelledby="control">
			<h2 id="control" class="tagline heading-2 text-center">
				<span data-words>Give one agent a login code.</span>{" "}
				<span data-words class="text-primary">Let another draft a reply.</span>
			</h2>
			<ul class="columns-three reveal">
				{benefits.map((benefit) => (
					<li>
						<Icon class={`${benefit.icon} mb-4 size-9 text-primary`} />
						<h3 class="heading-6">{benefit.title}</h3>
						<p>{benefit.body}</p>
					</li>
				))}
			</ul>
		</section>
	);
}

function SelfHost() {
	const points = [
		{ icon: "icon-[ph--cloud-arrow-up]", title: "One-click setup", body: "Copies the repository to your GitHub or GitLab, creates the D1 database, runs migrations, and deploys." },
		{ icon: "icon-[ph--lock-key]", title: "Your keys stay yours", body: "Mailbox passwords are sealed with a TOKEN_KEY only you hold. Sign-in stays closed until you set SIGN_IN_ALLOW." },
		{ icon: "icon-[ph--git-branch]", title: "Full control", body: "Start on workers.dev or bind your own domain. Push updates from your own repository whenever you want." },
	];
	return (
		<section class="wrap self-host reveal" aria-labelledby="self-host">
			<div class="self-host-card">
				<div class="flex flex-wrap items-center justify-between gap-4">
					<h2 id="self-host" class="heading-3">Host your own in one click</h2>
					<a class="inline-link title-4" href="/docs#self-host">Self-hosting guide <Icon class="icon-[ph--arrow-up-right] size-4" /></a>
				</div>
				<p class="body-3 self-host-lead">
					Mailvalet is built to run on your own Cloudflare account, on the free plan. One Worker, one D1 database, and nothing in the source points back to any hosted service.
				</p>
				<ul class="columns-three self-host-points">
					{points.map((point) => (
						<li>
							<Icon class={`${point.icon} mb-4 size-9 text-primary`} />
							<h3 class="heading-6">{point.title}</h3>
							<p>{point.body}</p>
						</li>
					))}
				</ul>
				<div class="self-host-actions">
					<DeployButton />
					<a class="inline-link title-4" href={SOURCE_URL}>View source <Icon class="icon-[ph--arrow-up-right] size-4" /></a>
				</div>
			</div>
		</section>
	);
}

function Steps({ address }: { address: string }) {
	return (
		<section class="setup" aria-labelledby="start">
			<div class="wrap reveal">
				<div class="flex flex-wrap items-center justify-between gap-4">
					<h2 id="start" class="heading-3">Connect in three steps</h2>
					<a class="inline-link title-4" href="/docs#clients">Setup guide <Icon class="icon-[ph--arrow-up-right] size-4" /></a>
				</div>
				<ol class="columns-three">
					<li>
						<h3 class="heading-6">Connect your mailbox</h3>
						<p>Sign in and connect your mailbox with a supported provider sign-in or an app password.</p>
					</li>
					<li>
						<h3 class="heading-6">Add the MCP server</h3>
						<p>Copy this address into your agent’s settings.</p>
						<Code label="MCP address">{address}</Code>
					</li>
					<li>
						<h3 class="heading-6">Choose what to share</h3>
						<p>Pick <a class="link" href="/docs#levels">an access level</a> and set limits for each mailbox. You can change them at any time.</p>
					</li>
				</ol>
			</div>
		</section>
	);
}

/** The start page's structured data: what Mailvalet is, at this copy's address. */
export const softwareData = (env: Pick<Env, "PUBLIC_URL" | "INBOX_PROVISIONING" | "INBOX_DOMAINS">) => ({
	"@context": "https://schema.org",
	"@type": "SoftwareApplication",
	name: "Mailvalet",
	description: `${intro(offersInboxes(env))} Give AI agents scoped access with optional send approvals. You can self-host on Cloudflare.`,
	url: env.PUBLIC_URL,
	applicationCategory: "DeveloperApplication",
	operatingSystem: "Web",
	isAccessibleForFree: true,
	offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
});

export function Home({ env }: { env: Env }) {
	const data = softwareData(env);
	const inboxes = offersInboxes(env);
	return (
		<Page title="Mailvalet | Email for AI agents on your terms" description={data.description} path="/" data={data}>
			<Hero inboxes={inboxes} />
			<Gallery />
			<Permissions />
			<Shield />
			<Providers />
			<Inboxes env={env} />
			<SelfHost />
			<Steps address={`${env.PUBLIC_URL}/mcp`} />
			<div class="wrap">
				<Questions calls={dailyCalls(env)} inboxes={inboxes} />
				<Invitation />
			</div>
		</Page>
	);
}
