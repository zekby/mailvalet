// Syncs a self-hosted copy with upstream zekby/mailvalet safely.
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const UPSTREAM_URL = "https://github.com/zekby/mailvalet.git";
const UPSTREAM_RE = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)zekby\/mailvalet(?:\.git)?\/?$/i;

function git(args: string[], allowFail = false): { ok: boolean; out: string } {
	const result = Bun.spawnSync(["git", ...args], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
	const out = new TextDecoder().decode(result.stdout).trim();
	const err = new TextDecoder().decode(result.stderr).trim();
	if (result.exitCode !== 0 && !allowFail) throw new Error(err || `git ${args.join(" ")} failed`);
	return { ok: result.exitCode === 0, out: out || err };
}

function runInherited(args: string[]): void {
	const result = Bun.spawnSync(["git", ...args], { cwd: ROOT, stdout: "inherit", stderr: "inherit", stdin: "inherit" });
	if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed`);
}

const force = process.argv.includes("--force");
// Tracked files only: a copy keeps files of its own beside the source (`.env`, `.dev.vars`), and a merge leaves them alone.
if (git(["status", "--porcelain", "--untracked-files=no"]).out !== "") {
	console.error("Tracked files have uncommitted changes. Commit or stash them before upgrading.");
	process.exit(1);
}

const existing = git(["remote", "get-url", "upstream"], true);
if (!existing.ok) {
	console.log(`Adding upstream remote: ${UPSTREAM_URL}`);
	git(["remote", "add", "upstream", UPSTREAM_URL]);
} else if (!UPSTREAM_RE.test(existing.out)) {
	if (!force) {
		console.error(`Remote 'upstream' points to ${existing.out}, expected ${UPSTREAM_URL}. Re-run with --force to replace it.`);
		process.exit(1);
	}
	git(["remote", "set-url", "upstream", UPSTREAM_URL]);
}

console.log("Fetching upstream main...");
runInherited(["fetch", "upstream", "main"]);

const incoming = git(["log", "--oneline", "HEAD..upstream/main"]).out;
if (!incoming) {
	console.log("Already up to date with upstream/main.");
	process.exit(0);
}

console.log("\nIncoming commits:\n" + incoming + "\n");
runInherited(["merge", "upstream/main"]);

console.log("\nUpgrade merged. Next step:");
console.log("- Cloudflare Workers Builds: run `git push origin HEAD`");
console.log("- Manual Cloudflare deploy:  run `bun run deploy`");
console.log("- Docker / VPS:              run `docker compose up -d --build`");
