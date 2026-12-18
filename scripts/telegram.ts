// `bun run telegram`: gives a copy its Telegram bot (src/telegram/README.md). BotFather makes the bot; this checks the token with
// Telegram and stores it: as a Worker secret for Cloudflare, or as a line for .env under Docker. The copy sets its own webhook,
// commands and descriptions when Settings makes the first link. `bun run setup` asks the same, as one optional step.
import { join } from "node:path";
import { cancel, intro, isCancel, log, note, outro, password, select } from "@clack/prompts";
import { Bot } from "grammy/web";

const ROOT = join(import.meta.dirname, "..");
/** A BotFather token: the bot's number, a colon, then its secret. */
const TOKEN_SHAPE = /^\d{5,}:[\w-]{30,}$/;

const BOTFATHER = [
	"1. In Telegram, open @BotFather and send /newbot.",
	"2. Give the bot a name, such as Mailvalet.",
	"3. Give it a username ending in bot, such as my_mailvalet_bot.",
	"4. Copy the token BotFather answers with.",
].join("\n");

export const isBotToken = (token: string): boolean => TOKEN_SHAPE.test(token);

/** The bot's username, or null when Telegram does not take the token. */
async function botName(token: string): Promise<string | null> {
	try {
		return (await new Bot(token).api.getMe()).username ?? null;
	} catch {
		return null;
	}
}

/** The answer, or the run ends at once: a prompt left with Ctrl+C changes nothing. */
function answered<T>(answer: T): Exclude<T, symbol> {
	if (isCancel(answer)) {
		cancel("Nothing was changed.");
		process.exit(0);
	}
	return answer as Exclude<T, symbol>;
}

/** Asks for a bot token and checks it with Telegram; empty when the person leaves it out. */
export async function askBotToken(): Promise<string> {
	note(BOTFATHER, "Make a Telegram bot");
	for (;;) {
		const typed = answered(await password({ message: "TELEGRAM_BOT_TOKEN (Enter with nothing to leave Telegram out)", validate: (value) => (!value || isBotToken(value.trim()) ? undefined : "That is not a BotFather token.") })).trim();
		if (!typed) return "";
		const name = await botName(typed);
		if (name) {
			log.success(`Telegram knows this bot: @${name}.`);
			return typed;
		}
		log.error("Telegram did not take that token. Copy it from BotFather again.");
	}
}

async function main(): Promise<void> {
	intro("Mailvalet: a Telegram bot");
	const token = await askBotToken();
	if (!token) {
		outro("Nothing was changed.");
		return;
	}
	const where = answered(await select({ message: "Where does this copy run?", options: [{ value: "cloudflare", label: "Cloudflare (a Worker secret)" }, { value: "docker", label: "Docker or a VPS (.env)" }] }));
	if (where === "cloudflare") {
		const put = Bun.spawnSync(["bunx", "wrangler", "secret", "put", "TELEGRAM_BOT_TOKEN"], { cwd: ROOT, stdin: new TextEncoder().encode(token), stdout: "inherit", stderr: "inherit" });
		if (put.exitCode !== 0) throw new Error("wrangler did not store the secret. Check `bunx wrangler whoami`, then run this again.");
	} else {
		note(`TELEGRAM_BOT_TOKEN=${token}`, "Add this line to .env, then restart the container");
	}
	outro("Done. In your panel, open Settings and choose Connect under Telegram: the copy sets its webhook then.");
}

if (import.meta.main) {
	await main();
}
