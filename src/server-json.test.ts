// server.json: what the MCP Registry reads of this server.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

test("server.json names the server and its endpoint as the MCP Registry takes them", () => {
	const manifest = JSON.parse(readFileSync(join(import.meta.dirname, "../server.json"), "utf8")) as {
		name: string;
		description: string;
		remotes: { type: string; url: string }[];
	};
	expect(manifest.name).toBe("io.github.zekby/mailvalet");
	expect(manifest.description.length).toBeLessThanOrEqual(100);
	expect(manifest.remotes[0]?.type).toBe("streamable-http");
});
