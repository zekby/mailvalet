// Sending through the person's own Resend account, with the key set for the domain (src/domains/sending.ts). The key goes only to
// Resend's API (src/domains/resend.ts). A key Resend turns down stops the domain's sending (src/domains/operations.ts).
import { Buffer } from "node:buffer";
import * as z from "zod";
import { type Env, nowSeconds } from "../../core/env.ts";
import { sendingRefused } from "../../domains/operations.ts";
import { answerOf, clientOf, ProviderError } from "../../domains/resend.ts";
import { MailServerError } from "../../mail/server.ts";
import type { Transport } from "./message.ts";
import { carrierRefused } from "./smtp.ts";

const SENT = z.object({ id: z.string().min(1).max(200) });
const TOO_MANY = 429;

export function resendTransport(env: Pick<Env, "DB">, domainId: string, key: string, sealed: string): Transport {
	return {
		send: async (message) => {
			const said = await clientOf(key).emails.send({
				from: message.from,
				to: message.to,
				...(message.cc.length > 0 ? { cc: message.cc } : {}),
				...(message.bcc.length > 0 ? { bcc: message.bcc } : {}),
				subject: message.subject,
				text: message.text ?? "",
				...(message.html ? { html: message.html } : {}),
				headers: message.headers,
				attachments: message.files.map((file) => ({ filename: file.filename, contentType: file.type, content: Buffer.from(file.content.buffer, file.content.byteOffset, file.content.byteLength) })),
			});
			if (said.error?.statusCode === TOO_MANY) throw new MailServerError("method", "Resend sends no more mail of this domain now. Try again later.", "carrierBusy");
			try {
				answerOf(said, SENT);
			} catch (error) {
				if (!(error instanceof ProviderError) || error.code === "provider_down") throw new MailServerError("unreachable", "Resend did not say whether the mail left.");
				if (error.code === "provider_said") throw new MailServerError("method", "Resend did not send the mail.", "carrier", error.message);
				await sendingRefused(env.DB, domainId, "resend", sealed, nowSeconds());
				throw carrierRefused("Resend did not take the domain's key.");
			}
			return [];
		},
	};
}
