// Bundles scripts/compat/probe.ts as a Worker with Wrangler (deploy --dry-run, this repo's compatibility date and flags), runs it
// in workerd through Miniflare and under Bun against the same stand-in hosts, and fails unless both give the expected answers.
// Run: bun scripts/compat/check.ts
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Miniflare, Response as WorkerdResponse } from "miniflare";
import { fixture, NOW, SENT_ID, SIGNER, standIn } from "./fixture.ts";
import { type Findings, type ProbeInput, probe } from "./probe.ts";

const ROOT = join(import.meta.dir, "../..");
const LIBRARIES = ["mailauth", "resend", "standardwebhooks", "papaparse", "miniflare", "wrangler"];

/** What every run must find; each miss is one line. */
function misses(found: Findings): string[] {
	const out: string[] = [];
	const { signed, tampered } = found.mailauth;
	if (signed?.dkim[0]?.result !== "pass" || !signed.dkim[0].aligned || signed.dkim[0].domain !== SIGNER) out.push("mailauth: signed mail did not pass DKIM aligned");
	if (signed?.dmarc !== "pass") out.push("mailauth: signed mail did not pass DMARC");
	if (!tampered || tampered.dkim[0]?.result === "pass" || tampered.dmarc !== "fail") out.push("mailauth: tampered mail was not refused");
	if (found.mailauth.oversized !== null) out.push("mailauth: an oversized mail was checked");
	if (found.mailauth.overBudget !== "ELIMIT") out.push("mailauth: the lookup budget did not hold");
	if (found.mailauth.noSuchName !== "ENOTFOUND") out.push("mailauth: NXDOMAIN did not read as ENOTFOUND");
	if (found.resend.id !== SENT_ID || found.resend.error !== null) out.push(`resend: ${found.resend.error ?? "no id"}`);
	if (!found.webhooks.verified || !found.webhooks.forgedRefused) out.push("standardwebhooks: sign and verify failed");
	if (!found.papaparse.csv.includes(`"'=HYPERLINK`) || found.papaparse.rows.length !== 3) out.push("papaparse: formula not escaped or rows lost");
	return out;
}

function configOf(text: string): { date: string; flags: string[] } {
	const date = /"compatibility_date"\s*:\s*"([^"]+)"/.exec(text)?.[1];
	const flags = /"compatibility_flags"\s*:\s*(\[[^\]]*\])/.exec(text)?.[1];
	if (!date || !flags) throw new Error("wrangler.jsonc: no compatibility_date or compatibility_flags");
	return { date, flags: JSON.parse(flags) as string[] };
}

async function versionOf(name: string): Promise<string> {
	return ((await Bun.file(join(ROOT, "node_modules", name, "package.json")).json()) as { version: string }).version;
}

/** What Wrangler wrote for upload: the main module's name, every module, and the warnings it gave. */
type Bundle = { main: string; modules: Record<string, { type: ModuleType; contents: Uint8Array<ArrayBuffer> }>; warnings: string[] };
type ModuleType = "esm" | "wasm" | "sourcemap";
const MODULE_TYPES: Record<string, ModuleType> = { js: "esm", mjs: "esm", wasm: "wasm", map: "sourcemap" };
/** Terminal colors, which Wrangler writes whatever FORCE_COLOR says. */
const ANSI = /\x1b\[[0-9;]*m/g;

/** Wrangler's own bundle of the probe, as `wrangler deploy` would upload it. */
async function bundle(dir: string, date: string, flags: string[]): Promise<Bundle> {
	const config = join(dir, "wrangler.json");
	const out = join(dir, "out");
	await Bun.write(config, JSON.stringify({ name: "mailvalet-compat", main: join(import.meta.dir, "probe.ts"), compatibility_date: date, compatibility_flags: flags }));
	const run = Bun.spawn(["bun", "--bun", "wrangler", "deploy", "--dry-run", "--config", config, "--outdir", out], { cwd: ROOT, stdout: "pipe", stderr: "pipe", env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
	const said = (await new Response(run.stdout).text()) + (await new Response(run.stderr).text());
	if ((await run.exited) !== 0) throw new Error(`wrangler deploy --dry-run failed:\n${said}`);
	const modules: Bundle["modules"] = {};
	// Wrangler writes a README.md beside the modules it would upload.
	for (const name of (await readdir(out, { recursive: true })).filter((one) => one !== "README.md")) {
		const type = MODULE_TYPES[name.slice(name.lastIndexOf(".") + 1)];
		if (!type) throw new Error(`wrangler wrote ${name}, a module this check does not load`);
		modules[name] = { type, contents: new Uint8Array(await Bun.file(join(out, name)).arrayBuffer()) };
	}
	if (!modules["probe.js"]) throw new Error(`wrangler wrote no probe.js:\n${said}`);
	const plain = said.replace(ANSI, "");
	return { main: "probe.js", modules, warnings: plain.split("\n").filter((line) => line.includes("WARNING")) };
}

async function inWorkerd(built: Bundle, date: string, flags: string[], input: ProbeInput, answer: (request: Request) => Promise<Response>): Promise<Findings> {
	const worker = new Miniflare({
		enableDevRegistry: false,
		workers: [
			{
				config: { name: "mailvalet-compat", compatibilityDate: date, compatibilityFlags: flags, manifest: { mainModule: built.main, modules: built.modules } },
				dev: {
					outboundService: {
						type: "fetcher",
						handler: async (request) => {
							const body = request.method === "GET" || request.method === "HEAD" ? null : await request.arrayBuffer();
							const answered = await answer(new Request(request.url, { method: request.method, body }));
							const type = answered.headers.get("content-type") ?? "application/octet-stream";
							return new WorkerdResponse(await answered.arrayBuffer(), { status: answered.status, headers: { "content-type": type } });
						},
					},
				},
			},
		],
	});
	try {
		// dispatchFetch() routes through an undici dispatcher that Bun's fetch does not take, so the probe is asked at its address.
		const response = await fetch(await worker.ready, { method: "POST", body: JSON.stringify(input) });
		if (!response.ok) throw new Error(`the Worker answered ${response.status}: ${await response.text()}`);
		return (await response.json()) as Findings;
	} finally {
		await worker.dispose();
	}
}

async function inBun(input: ProbeInput, answer: (request: Request) => Promise<Response>): Promise<Findings> {
	const real = globalThis.fetch;
	globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => answer(new Request(input, init))) as typeof fetch;
	try {
		return await probe(input);
	} finally {
		globalThis.fetch = real;
	}
}

/** Both runtimes give the same answers, lookup counts included. */
const same = (a: Findings, b: Findings): boolean => Bun.deepEquals(a, b, true);

async function main(): Promise<number> {
	const { date, flags } = configOf(await Bun.file(join(ROOT, "wrangler.jsonc")).text());
	const mail = await fixture();
	const input: ProbeInput = { signed: mail.signed, tampered: mail.tampered, now: NOW.toISOString() };
	const answer = standIn(mail.records);
	const dir = await mkdtemp(join(tmpdir(), "mailvalet-compat-"));
	try {
		const bun = await inBun(input, answer);
		const built = await bundle(dir, date, flags);
		const bytes = built.modules[built.main]?.contents ?? new Uint8Array();
		const workerd = await inWorkerd(built, date, flags, input, answer);
		const failures = [...misses(bun).map((line) => `bun ${line}`), ...misses(workerd).map((line) => `workerd ${line}`)];
		if (!same(bun, workerd)) failures.push("workerd and Bun answered differently");
		const versions = await Promise.all(LIBRARIES.map(async (name) => `${name} ${await versionOf(name)}`));
		console.log(`Versions: ${versions.join(", ")}`);
		console.log(`Compatibility: ${date}, ${flags.join(" ")}`);
		console.log(`Bundle: ${bytes.byteLength} bytes, ${Bun.gzipSync(bytes).byteLength} gzipped`);
		console.log(`Wrangler warnings: ${built.warnings.length === 0 ? "none" : `\n${built.warnings.join("\n")}`}`);
		console.log(`DKIM and DMARC lookups for the signed mail: ${workerd.mailauth.signed?.lookups ?? "none"}`);
		console.log(`workerd answer:\n${JSON.stringify(workerd, null, 2)}`);
		console.log(failures.length === 0 ? "All libraries ran the same in workerd and Bun." : `Failures:\n${failures.join("\n")}`);
		return failures.length === 0 ? 0 : 1;
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

process.exit(await main());
