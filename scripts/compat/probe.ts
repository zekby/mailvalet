// What the later phases need from mailauth, resend, standardwebhooks and papaparse, run the same way under Bun and as a Worker
// (scripts/compat/check.ts bundles this file with Wrangler and runs it in workerd), so the two answers can be compared.
import { parse, unparse } from "papaparse";
import { Resend } from "resend";
import { Webhook } from "standardwebhooks";
import { checkMail, RAW_BYTES_MAX, resolverOf, type Verdict } from "../../src/mail/dkim.ts";

export type ProbeInput = { signed: string; tampered: string; now: string };
export type Findings = {
	mailauth: { signed: Verdict | null; tampered: Verdict | null; oversized: Verdict | null; overBudget: string; noSuchName: string };
	resend: { id: string | null; error: string | null };
	webhooks: { verified: boolean; forgedRefused: boolean };
	papaparse: { csv: string; rows: string[][] };
};

/** A fixed test secret: the probe signs and checks its own message, nothing leaves it. */
const WEBHOOK_SECRET = `whsec_${btoa("mailvalet compatibility probe!!!")}`;
const ROWS = [
	{ id: "1", note: '=HYPERLINK("https://example.org")' },
	{ id: "2", note: "plain, with a comma" },
];

async function codeOf(work: Promise<unknown>): Promise<string> {
	return work.then(
		() => "answered",
		(error: unknown) => String((error as { code?: unknown }).code ?? "no code"),
	);
}

async function mailauth(input: ProbeInput): Promise<Findings["mailauth"]> {
	const now = new Date(input.now);
	const budget = resolverOf(1);
	await budget("selector._domainkey.shop.example.com", "TXT").catch(() => null);
	return {
		signed: await checkMail(input.signed, now),
		tampered: await checkMail(input.tampered, now),
		oversized: await checkMail("x".repeat(RAW_BYTES_MAX + 1), now),
		overBudget: await codeOf(budget("_dmarc.shop.example.com", "TXT")),
		noSuchName: await codeOf(resolverOf(1)("nothing.example.net", "TXT")),
	};
}

async function resend(): Promise<Findings["resend"]> {
	const client = new Resend("re_compat_probe");
	const sent = await client.emails.send({ from: "Shop <orders@shop.example.com>", to: ["someone@example.org"], subject: "Probe", text: "Probe" });
	return { id: sent.data?.id ?? null, error: sent.error?.message ?? null };
}

function webhooks(): Findings["webhooks"] {
	const hook = new Webhook(WEBHOOK_SECRET);
	const payload = JSON.stringify({ type: "email.received", id: "probe" });
	const headers = { "webhook-id": "msg_probe", "webhook-timestamp": String(Math.floor(Date.now() / 1000)) };
	const signed = { ...headers, "webhook-signature": hook.sign(headers["webhook-id"], new Date(Number(headers["webhook-timestamp"]) * 1000), payload) };
	const verified = (hook.verify(payload, signed) as { id?: unknown }).id === "probe";
	let forgedRefused = false;
	try {
		hook.verify(payload.replace("probe", "forged"), signed);
	} catch {
		forgedRefused = true;
	}
	return { verified, forgedRefused };
}

function papaparse(): Findings["papaparse"] {
	const csv = unparse(ROWS, { escapeFormulae: true });
	return { csv, rows: parse<string[]>(csv, { skipEmptyLines: true }).data };
}

export async function probe(input: ProbeInput): Promise<Findings> {
	return { mailauth: await mailauth(input), resend: await resend(), webhooks: webhooks(), papaparse: papaparse() };
}

export default {
	async fetch(request: Request): Promise<Response> {
		return Response.json(await probe((await request.json()) as ProbeInput));
	},
};
