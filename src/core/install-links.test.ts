import { expect, test } from "bun:test";
import { cursorInstallUrl, vscodeInstallUrl } from "./install-links.ts";

test("Cursor and VS Code install links encode the MCP endpoint accurately", () => {
	const mcp = "https://mail.example/mcp";
	const cursor = new URL(cursorInstallUrl(mcp));
	expect(cursor.origin + cursor.pathname).toBe("https://cursor.com/install-mcp");
	expect(cursor.searchParams.get("name")).toBe("mailvalet");
	expect(JSON.parse(atob(cursor.searchParams.get("config") ?? ""))).toEqual({ url: mcp });

	const vscode = new URL(vscodeInstallUrl(mcp));
	expect(vscode.origin + vscode.pathname).toBe("https://vscode.dev/redirect");
	const inner = vscode.searchParams.get("url") ?? "";
	expect(inner.startsWith("vscode:mcp/install?")).toBe(true);
	const payload = decodeURIComponent(inner.slice("vscode:mcp/install?".length));
	expect(JSON.parse(payload)).toEqual({ name: "mailvalet", type: "http", url: mcp });
});
