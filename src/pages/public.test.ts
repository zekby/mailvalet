// robots.txt, the sitemap, the start page's structured data and its showcase sections, and what /privacy says about counts.
import { expect, test } from "bun:test";
import { PRIVATE_PATHS, PUBLIC_PAGES, publicPages } from "./public.tsx";
import { shieldAnswer } from "./home/shield.tsx";
import { MAIL_PROVIDER_ROWS } from "./home/providers.tsx";

const env = { PUBLIC_URL: "https://mail.example", CONTACT_EMAIL: "help@mail.example" };

test("robots.txt keeps private pages out of the index and names this copy's sitemap", async () => {
	const answer = await publicPages.request("/robots.txt", {}, env);
	expect(answer.headers.get("content-type")).toContain("text/plain");
	const text = await answer.text();
	for (const path of PRIVATE_PATHS) expect(text).toContain(`Disallow: ${path}\n`);
	expect(text).toContain("Sitemap: https://mail.example/sitemap.xml");
	expect(text).not.toContain("Disallow: /\n");
});

test("the sitemap lists every public HTML page at this copy's address, and nothing private", async () => {
	const answer = await publicPages.request("/sitemap.xml", {}, env);
	expect(answer.headers.get("content-type")).toContain("application/xml");
	const xml = await answer.text();
	const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
	expect(locs).toEqual(["/", "/docs", "/security", "/privacy", "/terms"].map((path) => `https://mail.example${path}`));
	expect(PUBLIC_PAGES.map((page) => page.path)).toContain("/sitemap.xml");
});

for (const inboxes of [true, false]) {
	test(`the start page descriptions match the hero with agent inboxes ${inboxes ? "on" : "off"}`, async () => {
		const copy = inboxes ? env : { ...env, INBOX_DOMAINS: "agents.example.org", INBOX_PROVISIONING: "off" };
		const html = await (await publicPages.request("/", {}, copy)).text();
		const block = html.match(/<script type="application\/ld\+json">(.+?)<\/script>/)?.[1];
		if (!block) throw new Error("no JSON-LD");
		const data = JSON.parse(block);
		expect(data).toMatchObject({ "@type": "SoftwareApplication", name: "Mailvalet", url: copy.PUBLIC_URL, isAccessibleForFree: true });
		expect(html).not.toContain("FAQPage");
		expect(html).toContain(`<meta name="description" content="${data.description}"`);
		expect(html).toContain(`<meta property="og:description" content="${data.description}"`);
		const hero = html.match(/<p class="hero-copy">(.+?)<\/p>/)?.[1] ?? "";
		expect(hero).toContain("your own mailbox");
		expect(hero).toContain("what each agent can read, draft, and send");
		expect(html).toContain("Review each draft before it goes out");
		expect(/agent inboxes/i.test(hero)).toBe(inboxes);
		expect(/agent inboxes/i.test(data.description)).toBe(inboxes);
		expect(data.description).toContain("mailbox");
		expect(data.description).toContain("scoped access");
		expect(data.description).toContain("send approvals");
	});
}

test("the start page loads nothing from another site", async () => {
	const html = await (await publicPages.request("/", {}, env)).text();
	expect(html).not.toMatch(/<(script|img|link)[^>]+(src|href)="https?:\/\/(?!mail\.example)/);
});

test("the shield showcase shows what the cleaning and the fence give the agent", async () => {
	const answer = shieldAnswer();
	expect(answer).toContain("Hi, the March invoice is attached. Total due: $860.");
	expect(answer).toContain("Thanks,\nStudio Rentals");
	expect(answer).not.toContain("attacker.example");
	expect(answer).not.toContain("sign-in code");
	expect(answer).not.toContain("tracker.example");
	expect(answer).not.toContain("\u200b");
	expect(answer).toMatch(/^<<<mail (\w+)\n[\s\S]+\n\1 mail>>>\n\nText between/);
	const html = await (await publicPages.request("/", {}, env)).text();
	expect(html).toContain('id="shield"');
	expect(html).toContain('href="/security#not"');
});

test("the provider table names each common provider, and Proton as not supported", async () => {
	const html = await (await publicPages.request("/", {}, env)).text();
	for (const row of MAIL_PROVIDER_ROWS) expect(html).toContain(`<span>${row.name}</span>`);
	expect(MAIL_PROVIDER_ROWS.find((row) => row.name === "Proton Mail")?.support).toBe("no");
	expect(html).toContain('id="providers"');
});

test("agent inboxes show while a copy makes them, tell of a shared domain only where there is one, and never name it", async () => {
	const SHARED = "reply-only inboxes on a domain shared here";
	const own = await (await publicPages.request("/", {}, env)).text();
	expect(own).toContain('id="inboxes"');
	expect(own).toContain('href="/docs#inboxes"');
	expect(own).not.toContain(SHARED);
	const broken = await (await publicPages.request("/", {}, { ...env, INBOX_DOMAINS: "not a domain" })).text();
	expect(broken).not.toContain(SHARED);
	const shared = await (await publicPages.request("/", {}, { ...env, INBOX_DOMAINS: "agents.example.org" })).text();
	expect(shared).toContain(SHARED);
	expect(shared).not.toContain("agents.example.org");
	const off = await (await publicPages.request("/", {}, { ...env, INBOX_DOMAINS: "agents.example.org", INBOX_PROVISIONING: "off" })).text();
	expect(off).not.toContain('id="inboxes"');
});

test("/docs and /security tell of agent inboxes, the panel's controls and the sender check", async () => {
	const docs = await (await publicPages.request("/docs", {}, env)).text();
	for (const id of ["settings", "inboxes", "panel"]) expect(docs).toContain(`id="${id}"`);
	expect(docs).toContain("Standard Webhooks");
	expect(docs).toContain("JSON Lines");
	expect(docs).toContain("<code>next_offset</code>");
	const security = await (await publicPages.request("/security", {}, env)).text();
	for (const id of ["inboxes", "panel"]) expect(security).toContain(`id="${id}"`);
	expect(security).toContain("Outlook.com");
});

test("the gallery's Ask first example shows the waiting note", async () => {
	const html = await (await publicPages.request("/", {}, env)).text();
	expect(html).toContain('<p class="ask-note body-6" data-ask="true">');
	expect(html).toContain("Waiting for your yes in the panel.");
});

test("/privacy tells of domains, inboxes and notices, and only it and /terms name the operator", async () => {
	const named = { ...env, OPERATOR: "Example Operator LLC" };
	const privacy = await (await publicPages.request("/privacy", {}, named)).text();
	expect(privacy).toContain("Your domains and agent inboxes");
	expect(privacy).toContain("You can turn each notice off in Settings");
	expect(privacy).toContain("Example Operator LLC");
	for (const path of ["/", "/docs", "/security", "/llms.txt"]) expect(await (await publicPages.request(path, {}, named)).text()).not.toContain("Example Operator LLC");
});

test("/privacy tells of the counts only on a copy that keeps them", async () => {
	const plain = await (await publicPages.request("/privacy", {}, env)).text();
	expect(plain).not.toContain("Counts we keep");
	expect(plain).toContain("The pages run no analytics");
	const counted = await (await publicPages.request("/privacy", {}, { ...env, METRICS: { writeDataPoint: () => {} } })).text();
	expect(counted).toContain("Counts we keep");
	expect(counted).toContain("Cloudflare Analytics Engine");
});
