import { expect, test } from "bun:test";
import { namesOf } from "../core/env-keys.ts";
import { cursorInstallUrl, vscodeInstallUrl } from "../core/install-links.ts";
import { LEVELS } from "../grants/rules.ts";
import { TOOLS } from "../tools/registry.ts";
import { EXAMPLES } from "./home/examples.ts";
import { publicPages } from "./public.tsx";
import { DEPLOY_URL, LEVEL_TEXT } from "./ui/site.ts";

const env = { PUBLIC_URL: "https://mail.example", DAILY_CALLS: "1234", CONTACT_EMAIL: "help@mail.example" };

test("the landing page uses this host for setup and links to the panel and self-hosting", async () => {
	const response = await publicPages.request("/", {}, env);
	expect(response.status).toBe(200);
	const html = await response.text();
	expect(html).toContain(`<code>${env.PUBLIC_URL}/mcp</code>`);
	expect(html).toContain("1,234 calls");
	expect(html).toContain(`href="${DEPLOY_URL}"`);
	expect(html).toContain('href="/docs#self-host"');
	expect(html).toContain('href="/panel"');
	expect(html).toContain('href="/sign-in"');
});

test("docs and llms.txt expose install links, browser keygen, and MCP endpoint", async () => {
	const docs = await publicPages.request("/docs", {}, env);
	expect(docs.status).toBe(200);
	const docsHtml = await docs.text();
	const mcp = `${env.PUBLIC_URL}/mcp`;
	const htmlAttr = (value: string): string => value.replaceAll("&", "&amp;");
	expect(docsHtml).toContain(`href="${htmlAttr(cursorInstallUrl(mcp))}"`);
	expect(docsHtml).toContain(`href="${htmlAttr(vscodeInstallUrl(mcp))}"`);
	expect(docsHtml).toContain("data-keygen");
	// The agent prompt names a page that can be read: this copy's /llms.txt.
	expect(docsHtml).toContain(`Read ${env.PUBLIC_URL}/llms.txt`);

	const llms = await publicPages.request("/llms.txt", {}, { ...env, OPERATOR: "Example Operator LLC" });
	expect(llms.status).toBe(200);
	expect(llms.headers.get("content-type")).toContain("text/plain");
	const text = await llms.text();
	expect(text).toContain(mcp);
	expect(text).toContain(DEPLOY_URL);
	// Only /privacy and /terms name the operator.
	expect(text).not.toContain("Example Operator LLC");
	for (const tool of TOOLS) expect(text).toContain(`- \`${tool.name}\` (`);
	for (const level of LEVELS) expect(text).toContain(`- \`${level}\` (${LEVEL_TEXT[level].label}): ${LEVEL_TEXT[level].says}`);
	// Every setting a copy is told, and where agent inboxes and settings are explained.
	for (const name of [...namesOf("var"), ...namesOf("secret")]) expect(text).toContain(`- \`${name}\` (`);
	expect(text).toContain(`${env.PUBLIC_URL}/docs#inboxes`);
	expect(text).toContain(`${env.PUBLIC_URL}/docs#settings`);

	const sec = await publicPages.request("/.well-known/security.txt", {}, { ...env, OPERATOR: "Example Operator LLC" });
	expect(sec.status).toBe(200);
	expect(sec.headers.get("content-type")).toContain("text/plain");
	const secText = await sec.text();
	expect(secText).toContain(`Contact: mailto:${env.CONTACT_EMAIL}`);
	expect(secText).toContain(`Canonical: ${env.PUBLIC_URL}/.well-known/security.txt`);
	expect(secText).toContain(`Policy: ${env.PUBLIC_URL}/security`);
	expect(secText).toMatch(/^Expires: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/m);
	expect(secText).not.toContain("Example Operator LLC");
});

test("each stamp supplies a distinct local example and a real permission level", async () => {
	const response = await publicPages.request("/", {}, env);
	const prompts = new Set<string>();
	const levels = new Set<string>();
	const selected: string[] = [];
	let count = 0;
	const page = new HTMLRewriter().on("#stamps button", {
		element(stamp) {
			const example = EXAMPLES[count++];
			expect(stamp.getAttribute("type")).toBe("button");
			expect(stamp.getAttribute("aria-controls")).toBe("example");
			expect(stamp.getAttribute("data-access")).toBe(LEVEL_TEXT[example.level].label);
			expect(stamp.getAttribute("data-level")).toBe(example.level);
			for (const field of ["prompt", "reply", "subject", "body", "status"] as const) {
				expect(stamp.getAttribute(`data-${field}`)).toBe(example[field]);
			}
			prompts.add(example.prompt);
			levels.add(example.level);
			if (stamp.getAttribute("aria-pressed") === "true") selected.push(example.name);
		},
	});
	const html = await page.transform(response).text();
	expect(count).toBe(EXAMPLES.length);
	expect(prompts.size).toBe(count);
	expect(levels).toEqual(new Set(LEVELS));
	expect(selected).toEqual([EXAMPLES[0].name]);
	expect(html).toContain(`data-field="prompt">${EXAMPLES[0].prompt}</p>`);
});

test("all public pages share the postal frame, brand icon and footer", async () => {
	for (const path of ["/", "/docs", "/security", "/privacy", "/terms"] as const) {
		const response = await publicPages.request(path, {}, { ...env, CONTACT_EMAIL: "help@mail.example" });
		expect(response.status).toBe(200);
		const html = await response.text();
		expect(html).toContain('name="theme-color" content="#fffef9" media="(prefers-color-scheme: light)"');
		expect(html).toContain('class="masthead');
		expect(html).toContain('src="/icon.svg"');
		expect(html).toContain("site-footer");
		if (path !== "/") {
			expect(html).toContain('class="page-banner"');
			expect(html).toContain('src="/postmark.svg"');
		}
		if (path === "/docs" || path === "/security") {
			expect(html).toContain("article-cta");
			expect(html).toContain("Deploy to Cloudflare");
		}
	}
});
