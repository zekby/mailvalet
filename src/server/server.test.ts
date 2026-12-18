import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAssetFetcher } from "./assets.ts";
import { clientIpOf, createServerEnv, health, sweepDue } from "./index.ts";
import { memoryRateLimit } from "./rate-limit.ts";
import { openSqliteD1 } from "./sqlite-d1.ts";

const ROOT = join(import.meta.dirname, "../..");

test("openSqliteD1 applies migrations, persists across reopen, and rolls back failed batches", async () => {
	const dir = mkdtempSync(join(tmpdir(), "mailvalet-sqlite-"));
	const file = join(dir, "nested/db.sqlite");
	try {
		const expectedMigrations = readdirSync(join(ROOT, "migrations")).filter((name) => name.endsWith(".sql")).sort();
		const first = openSqliteD1(file);
		try {
			const fk = await first.prepare("PRAGMA foreign_keys").first<{ foreign_keys: number }>();
			expect(fk?.foreign_keys).toBe(1);
			const mode = await first.prepare("PRAGMA journal_mode").first<{ journal_mode: string }>();
			expect(mode?.journal_mode).toBe("wal");
			const applied = await first.prepare("SELECT name FROM d1_migrations ORDER BY name").all<{ name: string }>();
			expect(applied.results.map((row) => row.name)).toEqual(expectedMigrations);

			await first
				.prepare(`INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, 0, 0)`)
				.bind("u1", "Ada", "ada@example.com")
				.run();

			let failed = false;
			try {
				await first.batch([
					first.prepare(`INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, 0, 0)`).bind("u2", "Bob", "bob@example.com"),
					first.prepare(`INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, 0, 0)`).bind("u1", "Dup", "dup@example.com"),
				]);
			} catch {
				failed = true;
			}
			expect(failed).toBe(true);
			expect(await first.prepare(`SELECT count(*) AS n FROM "user"`).first("n")).toBe(1);

			// Values as D1 takes them: a boolean as a number, and `undefined` refused, never stored as NULL.
			expect(await first.prepare("SELECT ? AS value").bind(true).first("value")).toBe(1);
			await expect(first.prepare("SELECT ? AS value").bind(undefined).first("value")).rejects.toThrow();
		} finally {
			first.close();
		}

		const second = openSqliteD1(file);
		try {
			expect(await second.prepare(`SELECT email FROM "user" WHERE id = ?`).bind("u1").first("email")).toBe("ada@example.com");
		} finally {
			second.close();
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("createAssetFetcher resolves clean URLs, blocks traversal, and protects _panel shell", async () => {
	const dir = mkdtempSync(join(tmpdir(), "mailvalet-assets-"));
	try {
		mkdirSync(join(dir, "_panel/assets"), { recursive: true });
		mkdirSync(join(dir, "fonts"), { recursive: true });
		writeFileSync(join(dir, "_headers"), "/*\n");
		writeFileSync(join(dir, "_panel/index.html"), "<div id=root></div>");
		writeFileSync(join(dir, "_panel/assets/app.js"), "console.log(1)");
		writeFileSync(join(dir, "fonts/geist.woff2"), "fontdata");
		const rendered = new Map([["index.html", { body: "<h1>Home</h1>", contentType: "text/html; charset=utf-8" }]]);
		const assets = createAssetFetcher(dir, rendered);

		expect(assets.has("/")).toBe(true);
		const home = await assets.fetch("http://localhost/");
		expect(home.status).toBe(200);
		expect(await home.text()).toBe("<h1>Home</h1>");
		expect(home.headers.get("content-security-policy")).toContain("img-src 'self' data:");

		expect(assets.has("/_panel/assets/app.js")).toBe(true);
		const bundle = await assets.fetch("http://localhost/_panel/assets/app.js");
		expect(bundle.headers.get("cache-control")).toContain("immutable");
		const font = await assets.fetch("http://localhost/fonts/geist.woff2");
		expect([font.headers.get("content-type"), font.headers.get("cache-control"), font.headers.get("x-content-type-options")]).toEqual(["font/woff2", "public, max-age=604800", "nosniff"]);
		expect(await font.text()).toBe("fontdata");
		expect((await assets.fetch("http://localhost/%252e%252e/package.json")).status).toBe(404);

		expect(assets.has("/_panel/")).toBe(false);
		expect(assets.has("/_panel/index.html")).toBe(false);
		expect(assets.has("/_headers")).toBe(false);
		expect(assets.has("/../package.json")).toBe(false);
		expect(assets.has("/%2e%2e/package.json")).toBe(false);
		expect((await assets.fetch("http://localhost/_panel/")).status).toBe(200);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("memoryRateLimit counts each key in its window", async () => {
	const limiter = memoryRateLimit({ limit: 2, periodSeconds: 60 });
	expect((await limiter.limit({ key: "1.2.3.4" })).success).toBe(true);
	expect((await limiter.limit({ key: "1.2.3.4" })).success).toBe(true);
	expect((await limiter.limit({ key: "1.2.3.4" })).success).toBe(false);
	expect((await limiter.limit({ key: "5.6.7.8" })).success).toBe(true);
});

test("clientIpOf reads only the header it is told to, and of x-forwarded-for the last entry", () => {
	const request = new Request("http://localhost/", { headers: { "cf-connecting-ip": "9.9.9.9", "x-forwarded-for": "6.6.6.6, 8.8.8.8", "x-real-ip": "7.7.7.7" } });
	expect(clientIpOf(request, "10.0.0.1")).toBe("10.0.0.1");
	expect(clientIpOf(request, "10.0.0.1", "x-forwarded-for")).toBe("8.8.8.8");
	expect(clientIpOf(request, "10.0.0.1", "x-real-ip")).toBe("7.7.7.7");
	expect(clientIpOf(request, undefined)).toBe("unknown");

	// A header that is missing or holds no address: the connection counts.
	expect(clientIpOf(new Request("http://localhost/"), "10.0.0.1", "x-real-ip")).toBe("10.0.0.1");
	expect(clientIpOf(new Request("http://localhost/", { headers: { "x-real-ip": "not an address" } }), "10.0.0.1", "x-real-ip")).toBe("10.0.0.1");
});

test("the daily sweep is due at the start and whenever 03:17 UTC has passed since the last one", () => {
	const at = (time: string): number => Date.parse(`2026-12-${time}Z`);
	expect(sweepDue(null, at("17T12:00:00"))).toBe(true);
	expect(sweepDue(at("17T03:16:30"), at("17T03:16:59"))).toBe(false);
	expect(sweepDue(at("17T03:16:30"), at("17T03:17:00"))).toBe(true);
	expect(sweepDue(at("17T03:17:20"), at("17T23:59:00"))).toBe(false);
	expect(sweepDue(at("17T03:17:20"), at("18T03:16:00"))).toBe(false);
	// The minute itself was missed: the next tick after it still sweeps.
	expect(sweepDue(at("17T03:17:20"), at("18T09:00:00"))).toBe(true);
});

test("the inbox domain switches and this copy's MTA reach the environment", () => {
	const raw = { INBOX_DOMAINS: "inbox.example.net", INBOX_PROVISIONING: "off", INBOX_SENDING: "off", INBOX_MX: "mx1.example.net", GATE_HOOK_KEY: "hook-key-0123456789abcdef" };
	expect(createServerEnv(raw, {} as D1Database, {} as Fetcher)).toMatchObject(raw);
	expect(createServerEnv({}, {} as D1Database, {} as Fetcher)).toMatchObject({ INBOX_DOMAINS: undefined, INBOX_MX: undefined, GATE_HOOK_KEY: undefined });
});

test("/healthz says 503 for a copy that is not set up", async () => {
	expect(health(true).status).toBe(200);
	expect(await health(true).text()).toBe("ok");
	expect(health(false).status).toBe(503);
});
