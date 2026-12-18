// One frame for every page the Worker draws: head, top bar, footer.
import { getContext } from "hono/context-storage";
import { raw } from "hono/html";
import type { Child } from "hono/jsx";
import type { Env } from "../../core/env.ts";
import { SOURCE_URL } from "./site.ts";

const DESCRIPTION = "Mailvalet is a free, open-source MCP server that lets AI agents read, draft and send mail from your own mail server, with a separate permission for every agent.";

/** This deployment's address (PUBLIC_URL), from the env of the request being drawn (contextStorage in src/index.ts and scripts/pages.ts). */
const siteUrl = (): string => getContext<{ Bindings: Env }>().env.PUBLIC_URL;

export type PageProps = {
	title: string;
	children: Child;
	/** The path of this page, for the canonical link and to mark it in the top bar. */
	path?: string;
	description?: string;
	/** Pages behind sign-in and one-time links stay out of search. */
	noindex?: boolean;
	/** "bare": a centered page with no links around it (sign-in, agent access, errors). */
	frame?: "site" | "bare";
	/** Structured data for search engines, as a JSON-LD block: data, never run, so the CSP lets it be. */
	data?: Record<string, unknown>;
};

/** JSON in a script element: `<` as its escape, so no text in it can close the element. */
const jsonLd = (data: Record<string, unknown>): string => `<script type="application/ld+json">${JSON.stringify(data).replaceAll("<", "\\u003c")}</script>`;

function Head(props: Pick<PageProps, "title" | "path" | "description" | "noindex" | "data">) {
	const home = props.path === "/";
	const title = home ? props.title : `${props.title} · Mailvalet`;
	const description = props.description ?? DESCRIPTION;
	const site = siteUrl();
	return (
		<head>
			<meta charset="utf-8" />
			<meta name="viewport" content="width=device-width, initial-scale=1" />
			<title>{title}</title>
			<meta name="description" content={description} />
			{props.noindex ? <meta name="robots" content="noindex" /> : null}
			{props.path ? <link rel="canonical" href={`${site}${props.path === "/" ? "" : props.path}`} /> : null}
			<meta property="og:type" content="website" />
			<meta property="og:site_name" content="Mailvalet" />
			<meta property="og:title" content={title} />
			<meta property="og:description" content={description} />
			<meta property="og:image" content={`${site}/og.png`} />
			<meta property="og:image:alt" content="Mailvalet. Email for AI agents. You set the rules." />
			<meta property="og:image:width" content="1200" />
			<meta property="og:image:height" content="630" />
			<meta name="twitter:card" content="summary_large_image" />
			<meta name="theme-color" content="#fffef9" media="(prefers-color-scheme: light)" />
			<meta name="theme-color" content="#181818" media="(prefers-color-scheme: dark)" />
			<link rel="icon" href="/icon.svg" type="image/svg+xml" />
			<link rel="preload" href="/fonts/geist.woff2" as="font" type="font/woff2" crossorigin="" />
			{home ? <link rel="preload" href="/postal.webp" as="image" /> : null}
			<link rel="stylesheet" href="/app.css" />
			<script src="/site.js"></script>
			{home ? <script type="module" src="/examples.js"></script> : null}
			{props.data ? raw(jsonLd(props.data)) : null}
		</head>
	);
}

const LINKS = [
	{ href: "/docs", label: "Docs" },
	{ href: "/security", label: "Security" },
] as const;

function navLinks(home: boolean) {
	const prefix = home ? "" : "/";
	return [
		{ href: `${prefix}#agents`, label: "Agents" },
		{ href: `${prefix}#self-host`, label: "Self-host" },
		{ href: `${prefix}#start`, label: "How it works" },
		...LINKS,
	] as const;
}

function Brand({ home }: { home: boolean }) {
	return (
		<a href="/" class="brand heading-6" aria-label="Mailvalet home" aria-current={home ? "page" : undefined}>
			<img src="/icon.svg" alt="" width="32" height="32" />
			Mailvalet
		</a>
	);
}

/** "Sign in" for everyone: /sign-in sends someone already signed in on to the panel. */
function Bar(props: Pick<PageProps, "path" | "frame">) {
	const home = props.path === "/";
	const bare = props.frame === "bare";
	const links = navLinks(home);
	return (
		<header class="masthead sticky z-40">
			<nav aria-label="Main" class={bare ? "bar bar-bare" : "bar"}>
				<Brand home={home} />
				{bare ? null : (
					<>
						{links.map((link) => (
							<a href={link.href} class="nav-link max-sm:hidden" aria-current={props.path === link.href ? "page" : undefined}>
								{link.label}
							</a>
						))}
						<a href="/sign-in" class="btn btn-primary">
							Sign in
							<span class="icon-[ph--arrow-up-right] size-4" aria-hidden="true" />
						</a>
						<button type="button" class="menu-button btn-ghost sm:hidden" aria-expanded="false" aria-controls="menu" aria-label="Menu" data-menu>
							<span />
							<span />
						</button>
					</>
				)}
			</nav>
			{bare ? null : (
				<div id="menu" class="menu sm:hidden" hidden>
					{[{ href: "/", label: "Home" }, ...links, { href: "/privacy", label: "Privacy" }, { href: "/terms", label: "Terms" }, { href: SOURCE_URL, label: "Source code" }].map((link) => (
						<a href={link.href} aria-current={props.path === link.href ? "page" : undefined}>{link.label}</a>
					))}
				</div>
			)}
		</header>
	);
}

function Footer({ path }: { path?: string }) {
	const home = path === "/";
	const bordered = path === "/privacy" || path === "/terms";
	const links = [
		...LINKS,
		{ href: "/privacy", label: "Privacy" },
		{ href: "/terms", label: "Terms" },
		{ href: SOURCE_URL, label: "Source" },
	];
	return (
		<footer class={bordered ? "wrap site-footer bordered" : "wrap site-footer"}>
			<Brand home={home} />
			<nav aria-label="Footer" class="body-6 flex flex-wrap justify-center gap-x-6 gap-y-2">
				{links.map((link) => (
					<a href={link.href} aria-current={path === link.href ? "page" : undefined}>{link.label}</a>
				))}
			</nav>
		</footer>
	);
}

export function Page(props: PageProps) {
	return (
		<>
			{raw("<!doctype html>")}
			<html lang="en">
				<Head title={props.title} path={props.path} description={props.description} noindex={props.noindex} data={props.data} />
				<body class="flex min-h-dvh flex-col">
					<a href="#main" class="skip btn btn-primary">Skip to content</a>
					<Bar path={props.path} frame={props.frame} />
					<main id="main" class="flex-1">{props.children}</main>
					{props.frame === "bare" ? null : <Footer path={props.path} />}
				</body>
			</html>
		</>
	);
}

/** The one centered card of sign-in, agent access and error pages. */
export function Card(props: { heading: string; body?: Child; children?: Child; wide?: boolean }) {
	return (
		<div class="wrap flex justify-center py-10 sm:py-16">
			<div class={`card flex w-full flex-col gap-5 p-6 sm:p-8 ${props.wide ? "max-w-2xl" : "max-w-md"}`}>
				<div class="flex flex-col gap-2">
					<h1 class="heading-5">{props.heading}</h1>
					{props.body ? <p class="text-sm leading-6 text-muted-foreground">{props.body}</p> : null}
				</div>
				{props.children}
			</div>
		</div>
	);
}

export function Notice(props: { bad?: boolean; children: Child }) {
	return <p class={`notice ${props.bad ? "notice-bad" : ""}`} role={props.bad ? "alert" : "status"}>{props.children}</p>;
}
