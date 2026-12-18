// The name of each access level, the same on the public pages, the consent page, llms.txt and the panel.
import type { Level } from "./rules.ts";

export const LEVEL_NAMES = { codes: "Codes only", read: "Read", draft: "Draft", ask: "Ask first", full: "Auto-send" } as const satisfies Record<Level, string>;
