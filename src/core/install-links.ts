// One-click client install links for an HTTP MCP endpoint (Cursor and VS Code).
import { base64 } from "@better-auth/utils/base64";

/** One-click Cursor MCP install link via cursor.com HTTPS wrapper (works on web pages and GitHub READMEs). */
export function cursorInstallUrl(mcpUrl: string): string {
	const config = base64.encode(JSON.stringify({ url: mcpUrl }));
	return `https://cursor.com/install-mcp?name=mailvalet&config=${encodeURIComponent(config)}`;
}

/** One-click VS Code MCP install link via vscode.dev HTTPS redirect wrapper. */
export function vscodeInstallUrl(mcpUrl: string): string {
	const deep = `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: "mailvalet", type: "http", url: mcpUrl }))}`;
	return `https://vscode.dev/redirect?url=${encodeURIComponent(deep)}`;
}
