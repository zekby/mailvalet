// src/core/metrics.ts: only fixed names are counted, nothing happens without the binding, and the counted places count.
import { expect, test } from "bun:test";
import { Hono } from "hono";
import { rig } from "../testing/mcp.ts";
import type { Env } from "./env.ts";
import { CLIENT_FAMILIES, clientFamily, count, countRegistration, pointOf } from "./metrics.ts";

/** A dataset that keeps what it is given. */
function recorder(): AnalyticsEngineDataset & { points: AnalyticsEngineDataPoint[] } {
	const points: AnalyticsEngineDataPoint[] = [];
	return { points, writeDataPoint: (point) => void points.push(point ?? {}) };
}

test("clientFamily puts a registration's name in a known family or other, never the name itself", () => {
	expect(clientFamily("Claude Code")).toBe("claude-code");
	expect(clientFamily("claude-code (cli)")).toBe("claude-code");
	expect(clientFamily("Claude")).toBe("claude");
	expect(clientFamily("ChatGPT Connector")).toBe("chatgpt");
	expect(clientFamily("Visual Studio Code")).toBe("vscode");
	expect(clientFamily("Cursor")).toBe("cursor");
	expect(clientFamily("MCP Inspector")).toBe("inspector");
	expect(clientFamily("Dana's private tool for me@example.com")).toBe("other");
	expect(clientFamily(undefined)).toBe("other");
	expect(clientFamily(42)).toBe("other");
	const families = new Set<string>([...CLIENT_FAMILIES.map(([family]) => family), "other"]);
	for (const name of ["x".repeat(5000), "<script>", "cursor\u0000", ""]) expect(families.has(clientFamily(name))).toBe(true);
});

test("a data point holds the event and its fixed fields only", () => {
	expect(pointOf({ event: "tool_called", tool: "read_mail", outcome: "done" })).toEqual({ indexes: ["tool_called"], blobs: ["tool_called", "read_mail", "done"], doubles: [1] });
	expect(pointOf({ event: "account_created", via: "github" })).toEqual({ indexes: ["account_created"], blobs: ["account_created", "github", ""], doubles: [1] });
	expect(pointOf({ event: "grant_set", level: "ask", agent: "key" }).blobs).toEqual(["grant_set", "ask", "key"]);
});

test("count does nothing without the binding and never throws", () => {
	expect(() => count({}, { event: "client_registered", family: "other" })).not.toThrow();
	const broken = { writeDataPoint: () => { throw new Error("down"); } };
	expect(() => count({ METRICS: broken }, { event: "client_registered", family: "other" })).not.toThrow();
	const metrics = recorder();
	count({ METRICS: metrics }, { event: "mailbox_connected", protocol: "imap", auth: "microsoft" });
	expect(metrics.points).toEqual([{ indexes: ["mailbox_connected"], blobs: ["mailbox_connected", "imap", "microsoft"], doubles: [1] }]);
});

test("a registration is counted by family once it went through, and only then", async () => {
	const metrics = recorder();
	const app = new Hono<{ Bindings: Env }>();
	app.post("/register", countRegistration, async (c) => {
		const body = (await c.req.json()) as { ok?: boolean };
		return c.json({}, body.ok ? 201 : 400);
	});
	const post = (body: Record<string, unknown>, env: Partial<Env>) => app.request("/register", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }, env);
	expect((await post({ ok: true, client_name: "Cursor" }, { METRICS: metrics })).status).toBe(201);
	expect((await post({ ok: false, client_name: "Cursor" }, { METRICS: metrics })).status).toBe(400);
	expect((await post({ ok: true, client_name: "Someone's own app" }, { METRICS: metrics })).status).toBe(201);
	expect((await post({ ok: true, client_name: "Cursor" }, {})).status).toBe(201);
	expect(metrics.points.map((point) => point.blobs?.[1])).toEqual(["cursor", "other"]);
});

test("a new mailbox and each tool call are counted, with no id, address or mail", async () => {
	const metrics = recorder();
	const one = await rig("read", {}, { METRICS: metrics });
	await one.call("list_mailboxes");
	await one.call("search_mail", { mailbox: "nope" });
	const seen = metrics.points.map((point) => point.blobs);
	expect(seen).toEqual([
		["mailbox_connected", "jmap", "password"],
		["tool_called", "list_mailboxes", "done"],
		["tool_called", "search_mail", "refused"],
	]);
	expect(JSON.stringify(metrics.points)).not.toContain(one.mailbox);
	expect(JSON.stringify(metrics.points)).not.toContain("@");
});
