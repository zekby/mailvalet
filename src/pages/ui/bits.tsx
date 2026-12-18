// Small parts the public pages share.
import type { Child } from "hono/jsx";
import { DEPLOY_URL } from "./site.ts";

/** A Phosphor icon by name, drawn in the text color (`@iconify/tailwind` in ui/app.css builds only the names used in src/). */
export function Icon(props: { class: string }) {
	return <span class={`icon ${props.class}`} aria-hidden="true" />;
}

/** A command or a config file, with a copy button that public/site.js shows. */
export function Code(props: { children: string; label?: string }) {
	return (
		<div class="code">
			<pre aria-label={props.label}>
				<code>{props.children}</code>
			</pre>
			<button type="button" class="copy" aria-label="Copy" data-copy hidden>
				<Icon class="icon-[ph--copy] size-4" />
			</button>
		</div>
	);
}

/** One-click deployment to a person's own Cloudflare account. Plain link so CSP loads nothing from another site. */
export function DeployButton(props: { secondary?: boolean } = {}) {
	return (
		<a href={DEPLOY_URL} class={`btn ${props.secondary ? "btn-outline" : "btn-primary"} connect button-md`}>
			<Icon class="icon-[ph--cloud-arrow-up] size-5" />
			Deploy to Cloudflare
		</a>
	);
}

/** Opens the panel on this deployment. The pages are static files, so the panel itself sends a signed-out person to sign in. */
export function StartButton(props: { secondary?: boolean } = {}) {
	return (
		<a href="/panel" class={`btn ${props.secondary ? "btn-outline" : "btn-primary"} connect button-md`}>
			Connect your mailbox
			<Icon class="icon-[ph--arrow-right] size-5" />
		</a>
	);
}

/** Closing call to action shared across the landing, docs and security pages. */
export function Invitation() {
	return (
		<section class="invitation reveal text-center" aria-labelledby="invite">
			<img class="postal-art pigeon" src="/postal.webp" alt="" width="250" height="250" loading="lazy" />
			<img class="postmark" src="/postmark.svg" alt="" width="220" height="164" loading="lazy" />
			<h2 id="invite" class="heading-3">Connect your mailbox in a minute.</h2>
			<p class="body-3 mt-3">Start free here, or deploy your own copy to Cloudflare in one click.</p>
			<div class="hero-actions">
				<StartButton />
				<DeployButton secondary />
			</div>
		</section>
	);
}

/** A written page (docs, security, legal): a postal banner over prose and an optional table of contents. */
export function Article(props: { eyebrow: string; icon?: string; heading: string; lead?: Child; children: Child; aside?: Child; cta?: boolean }) {
	return (
		<div class="wrap">
			<header class="page-banner">
				<img class="postmark" src="/postmark.svg" alt="" width="220" height="164" />
				<div class="page-banner-copy">
					<p class="seal-pill">
						{props.icon ? <Icon class={`${props.icon} size-3.5`} /> : null}
						<span>{props.eyebrow}</span>
					</p>
					<h1 class="heading-2 ink">{props.heading}</h1>
					{props.lead ? <p class="lead">{props.lead}</p> : null}
				</div>
			</header>
			<div class="article-body">
				{props.aside ? (
					<div class="grid gap-12 lg:grid-cols-[13.5rem_minmax(0,1fr)]">
						<details class="toc-mobile lg:hidden">
							<summary>
								<span>On this page</span>
								<Icon class="icon-[ph--caret-down] size-4" />
							</summary>
							<nav aria-label="On this page">{props.aside}</nav>
						</details>
						<aside class="max-lg:hidden">
							<nav aria-label="On this page" class="toc sticky top-24 flex flex-col" data-toc>
								<p class="toc-title">On this page</p>
								{props.aside}
							</nav>
						</aside>
						<article class="prose min-w-0">{props.children}</article>
					</div>
				) : (
					<article class="prose">{props.children}</article>
				)}
			</div>
			{props.cta ? (
				<div class="article-cta">
					<Invitation />
				</div>
			) : null}
		</div>
	);
}
