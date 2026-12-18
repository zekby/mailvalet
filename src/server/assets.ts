// Static asset fetcher for standalone server mode, applying the same security and cache headers as public/_headers.
import { existsSync, statSync } from "node:fs";
import { extname, relative, resolve } from "node:path";
import { Hono } from "hono";
import { secured } from "../core/secure-headers.ts";

export type RenderedPage = { body: string; contentType: string };
export type AssetFetcher = {
	has(pathname: string): boolean;
	fetch(input: string | URL | Request): Promise<Response>;
};

const CACHE_IMMUTABLE = "public, max-age=31536000, immutable";
const CACHE_WEEK = "public, max-age=604800";

function safeDecode(pathname: string): string | null {
	try {
		const decoded = decodeURIComponent(pathname);
		return decoded.includes("\0") ? null : decoded;
	} catch {
		return null;
	}
}

function cacheHeaderFor(pathname: string): string | null {
	if (pathname.startsWith("/_panel/assets/")) return CACHE_IMMUTABLE;
	if (pathname.startsWith("/fonts/")) return CACHE_WEEK;
	return null;
}

function candidateKeys(decoded: string): string[] {
	if (decoded === "/") return ["index.html"];
	const trimmed = decoded.replace(/^\/+/, "");
	if (!trimmed) return ["index.html"];
	if (trimmed.endsWith("/")) return [`${trimmed}index.html`];
	return extname(trimmed) ? [trimmed] : [trimmed, `${trimmed}.html`, `${trimmed}/index.html`];
}

function isProtectedKey(key: string): boolean {
	return key === "_headers" || key === "_panel" || key === "_panel/index.html";
}

/** Resolves rendered pages and static files under `publicDir` while blocking traversal and direct access to `/_panel/` shell HTML. */
export function createAssetFetcher(publicDir: string, rendered = new Map<string, RenderedPage>()): AssetFetcher {
	const root = resolve(publicDir);

	const resolveFile = (pathname: string, forPublic: boolean): { key: string; diskPath: string } | { key: string; page: RenderedPage } | null => {
		const decoded = safeDecode(pathname);
		if (!decoded) return null;
		for (const key of candidateKeys(decoded)) {
			const abs = resolve(root, key);
			const rel = relative(root, abs).replaceAll("\\", "/");
			if (!rel || rel.startsWith("..") || rel.includes("\0")) continue;
			if (forPublic && isProtectedKey(rel)) continue;
			const page = rendered.get(rel);
			if (page) return { key: rel, page };
			if (existsSync(abs) && statSync(abs).isFile()) return { key: rel, diskPath: abs };
		}
		return null;
	};

	const app = new Hono();
	app.use(secured);
	app.all("*", (c) => {
		// Hono decodes its path once already; the raw one is decoded here once, and checked.
		const { pathname } = new URL(c.req.url);
		const hit = resolveFile(pathname, false);
		if (!hit) return c.text("Not Found", 404);
		const cache = cacheHeaderFor(pathname);
		if (cache) c.header("cache-control", cache);
		if ("page" in hit) return c.body(hit.page.body, 200, { "content-type": hit.page.contentType });
		const file = Bun.file(hit.diskPath);
		return c.body(file.stream(), 200, { "content-type": file.type });
	});

	return {
		has: (pathname) => resolveFile(pathname, true) !== null,
		fetch: async (input) => app.fetch(new Request(input)),
	};
}
