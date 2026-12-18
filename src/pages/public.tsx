// The public pages: the start page, docs, security, privacy, terms, llms.txt, robots.txt and the sitemap. They are the same for everyone, so
// scripts/pages.ts draws them once at build time into public/, and Cloudflare serves those files from the edge.
import { Hono } from "hono";
import { contextStorage } from "hono/context-storage";
import { DAY_SECONDS, type Env } from "../core/env.ts";
import { Docs } from "./docs.tsx";
import { Home } from "./home.tsx";
import { Privacy } from "./legal.tsx";
import { Terms } from "./terms.tsx";
import { llmsText } from "./llms.ts";
import { Security } from "./security.tsx";

/** Each page's address and the file in public/ it is written to; the assets binding serves `docs.html` at `/docs`. */
export const PUBLIC_PAGES = [
	{ path: "/", file: "index.html" },
	{ path: "/docs", file: "docs.html" },
	{ path: "/security", file: "security.html" },
	{ path: "/privacy", file: "privacy.html" },
	{ path: "/terms", file: "terms.html" },
	{ path: "/llms.txt", file: "llms.txt" },
	{ path: "/.well-known/security.txt", file: ".well-known/security.txt" },
	{ path: "/robots.txt", file: "robots.txt" },
	{ path: "/sitemap.xml", file: "sitemap.xml" },
] as const;

/** The pages for people, as the sitemap lists them. */
export const HTML_PAGES = PUBLIC_PAGES.filter((page) => page.file.endsWith(".html")).map((page) => page.path);

/** Pages behind sign-in, one-time links and the APIs: nothing there is for a search index. */
export const PRIVATE_PATHS = ["/panel", "/sign-in", "/consent", "/connect", "/file/", "/api/"] as const;

const TEXT = { "content-type": "text/plain; charset=utf-8" };

export const robotsText = (env: Pick<Env, "PUBLIC_URL">): string =>
	["User-agent: *", ...PRIVATE_PATHS.map((path) => `Disallow: ${path}`), "Allow: /", "", `Sitemap: ${env.PUBLIC_URL}/sitemap.xml`, ""].join("\n");

export const sitemapXml = (env: Pick<Env, "PUBLIC_URL">): string =>
	[
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
		...HTML_PAGES.map((path) => `\t<url><loc>${env.PUBLIC_URL}${path}</loc></url>`),
		"</urlset>",
		"",
	].join("\n");

const SECURITY_DAYS = 365;

function securityText(env: Env): string {
	const expires = new Date(Date.now() + SECURITY_DAYS * DAY_SECONDS * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
	return [
		`Contact: mailto:${env.CONTACT_EMAIL}`,
		`Expires: ${expires}`,
		"Preferred-Languages: en",
		`Canonical: ${env.PUBLIC_URL}/.well-known/security.txt`,
		`Policy: ${env.PUBLIC_URL}/security`,
		"",
	].join("\n");
}

export const publicPages = new Hono<{ Bindings: Env }>();
publicPages.use("*", contextStorage());
publicPages.get("/", (c) => c.html(<Home env={c.env} />));
publicPages.get("/docs", (c) => c.html(<Docs env={c.env} />));
publicPages.get("/security", (c) => c.html(<Security env={c.env} />));
publicPages.get("/privacy", (c) => c.html(<Privacy env={c.env} />));
publicPages.get("/terms", (c) => c.html(<Terms env={c.env} />));
publicPages.get("/llms.txt", (c) => c.text(llmsText(c.env), 200, TEXT));
publicPages.get("/.well-known/security.txt", (c) => c.text(securityText(c.env), 200, TEXT));
publicPages.get("/robots.txt", (c) => c.text(robotsText(c.env), 200, TEXT));
publicPages.get("/sitemap.xml", (c) => c.body(sitemapXml(c.env), 200, { "content-type": "application/xml; charset=utf-8" }));
