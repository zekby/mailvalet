// Builds the relay Worker from its one source, deploy/cloudflare-email-relay/src/index.ts, into src/domains/relay-script.gen.ts: the
// module "Set up with Cloudflare" uploads to a person's own account (src/domains/cloudflare-setup.ts), with the relay's
// compatibility date. Built, not committed (bun run build:relay). Written only when it changed, so a watch over src/ settles.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const RELAY = join(ROOT, "deploy", "cloudflare-email-relay");
const OUT = join(ROOT, "src", "domains", "relay-script.gen.ts");

const built = await Bun.build({ entrypoints: [join(RELAY, "src", "index.ts")], target: "browser", format: "esm", minify: true });
const module = built.outputs[0];
if (!built.success || !module) throw new AggregateError(built.logs, "The relay Worker did not build.");
const config = Bun.JSONC.parse(readFileSync(join(RELAY, "wrangler.jsonc"), "utf8")) as { compatibility_date?: string };
if (!config.compatibility_date) throw new Error("deploy/cloudflare-email-relay/wrangler.jsonc has no compatibility_date.");

const text = [
	"// Built by scripts/relay.ts from deploy/cloudflare-email-relay/. Not committed.",
	`export const RELAY_SCRIPT = ${JSON.stringify(await module.text())};`,
	`export const RELAY_DATE = ${JSON.stringify(config.compatibility_date)};`,
	"",
].join("\n");
if (!existsSync(OUT) || readFileSync(OUT, "utf8") !== text) writeFileSync(OUT, text);
