// What every page says about the service: where its source lives, and the words for each access level.
import type { Env } from "../../core/env.ts";
import { LEVEL_NAMES } from "../../grants/level-names.ts";
import { allows, LEVELS, type Level, type Need } from "../../grants/rules.ts";

export const SOURCE_URL = "https://github.com/zekby/mailvalet";
export const DEPLOY_URL = `https://deploy.workers.cloudflare.com/?url=${SOURCE_URL}`;

/** Who runs this copy, as /privacy and /terms name them. */
export const operatorOf = (env: Pick<Env, "OPERATOR">): string => env.OPERATOR || "the operator of this copy";

/** The names and one-line meaning of each level, as the person sees them on the consent page and in the docs. */
export const LEVEL_TEXT: Record<Level, { label: string; says: string }> = {
	codes: { label: LEVEL_NAMES.codes, says: "Only sign-in codes and confirm links." },
	read: { label: LEVEL_NAMES.read, says: "Search and read mail." },
	draft: { label: LEVEL_NAMES.draft, says: "Read, write drafts, sort mail. Nothing is sent." },
	ask: { label: LEVEL_NAMES.ask, says: "Also send, after your yes to each mail." },
	full: { label: LEVEL_NAMES.full, says: "Also send without asking." },
};

/** The levels that open a kind of call with no rules set. */
export const levelsFor = (need: Need): Level[] => LEVELS.filter((level) => allows(level, {}, need));
