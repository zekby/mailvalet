import { expect, spyOn, test } from "bun:test";
import { failureOf, logFailure, scrub, sentryOptions } from "./logs.ts";

test("a log line names the failure, never its message", () => {
	const said = spyOn(console, "error").mockImplementation(() => {});
	try {
		logFailure("tool_failed", Object.assign(new TypeError("Dear Ada, the code is 123456"), { status: 502 }), { tool: "read_mail" });
		const line = String(said.mock.calls.at(-1)?.[0]);
		expect(JSON.parse(line)).toEqual({ failure: "tool_failed", tool: "read_mail", error: "TypeError", status: 502 });
		expect(line).not.toContain("Ada");
		expect(failureOf("text")).toEqual({ error: "unknown" });
	} finally {
		said.mockRestore();
	}
});

test("a Sentry report keeps where the code failed and drops the request, the person and every word of the error", () => {
	const report = scrub({
		type: undefined,
		message: "Dear Ada",
		transaction: "GET /file/secret-token",
		request: { url: "https://mail.example.com/file/secret-token", headers: { cookie: "session=1" } },
		user: { email: "ada@example.com", ip_address: "203.0.113.7" },
		extra: { body: "Dear Ada" },
		breadcrumbs: [{ message: "Dear Ada" }],
		tags: { failure: "tool_failed", tool: "read_mail", route: "/file/:token", status: "502", path: "/file/secret-token" },
		contexts: { runtime: { name: "cloudflare" }, culture: { timezone: "Europe/Istanbul" } },
		exception: {
			values: [{ type: "TypeError", value: "Dear Ada, the code is 123456", stacktrace: { frames: [{ filename: "src/tools/read.ts", function: "read", vars: { mail: "Dear Ada" } }] } }],
		},
	});
	expect(report).toEqual({
		type: undefined,
		tags: { failure: "tool_failed", tool: "read_mail", route: "/file/:token", status: "502" },
		contexts: { runtime: { name: "cloudflare" } },
		exception: { values: [{ type: "TypeError", value: "tool_failed", stacktrace: { frames: [{ filename: "src/tools/read.ts", function: "read" }] } }] },
		sdk: { settings: { infer_ip: "never" } },
	});
	expect(JSON.stringify(report)).not.toMatch(/Ada|secret-token|203\.0|session=|Istanbul/);
});

test("a report the code did not name says only that it was unhandled", () => {
	const report = scrub({ type: undefined, exception: { values: [{ type: "Error", value: "ada@example.com is not allowed" }] } });
	expect(report.exception?.values?.[0]?.value).toBe("unhandled");
});

test("Sentry is off without a DSN, and never touches the requests we make or the log", () => {
	const options = sentryOptions({});
	expect(options.enabled).toBe(false);
	expect(sentryOptions({ SENTRY_DSN: "https://key@sentry.example/1" }).enabled).toBe(true);
	const integrations = typeof options.integrations === "function" ? options.integrations([{ name: "Fetch" }, { name: "Console" }, { name: "Dedupe" }]) : [];
	expect(integrations.map((integration) => integration.name)).toEqual(["Dedupe"]);
	expect(options.tracePropagationTargets).toEqual([]);
});
