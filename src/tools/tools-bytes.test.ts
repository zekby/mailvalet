// Every session pays for tools/list before its first call, so its size has a ceiling.
import { expect, test } from "bun:test";
import { TOOLS_LIST_BUDGET, toolsListBytes } from "../../scripts/tools-bytes.ts";

test("tools/list stays within its byte budget", () => {
	expect(toolsListBytes().total).toBeLessThanOrEqual(TOOLS_LIST_BUDGET);
});
