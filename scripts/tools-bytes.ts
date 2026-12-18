// UTF-8 bytes of what `tools/list` tells an agent of every tool: its name, description, and input and answer JSON schemas.
// Titles and hints are not counted. `bun scripts/tools-bytes.ts` prints the count by tool.
import * as z from "zod";
import { TOOLS } from "../src/tools/registry.ts";

/** src/tools/README.md "Rules for a change" 2. A ceiling with room for a param or two, not the measured value. */
export const TOOLS_LIST_BUDGET = 13_000;

export function toolsListBytes(): { total: number; byTool: Record<string, number> } {
	const byTool: Record<string, number> = {};
	for (const tool of TOOLS) {
		const schemas = JSON.stringify(z.toJSONSchema(tool.input, { io: "input" })) + JSON.stringify(z.toJSONSchema(tool.output));
		byTool[tool.name] = Buffer.byteLength(tool.name + tool.description + schemas, "utf8");
	}
	return { total: Object.values(byTool).reduce((a, b) => a + b, 0), byTool };
}

if (import.meta.main) {
	const { total, byTool } = toolsListBytes();
	console.log(JSON.stringify({ total, budget: TOOLS_LIST_BUDGET, by_tool: Object.entries(byTool).sort((a, b) => b[1] - a[1]) }, null, 1));
}
