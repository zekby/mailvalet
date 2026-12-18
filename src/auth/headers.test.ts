import { expect, test } from "bun:test";
import { betterAuth } from "better-auth";
import type { Mail } from "../mail/send.ts";
import { createD1 } from "../testing/d1.ts";
import { testEnv } from "../testing/mcp.ts";
import { formatOtpToken } from "../text/codes.ts";
import { authOptions } from "./auth.ts";

test("outgoing sign-in code emails carry Auto-Submitted and OTP-Token headers", async () => {
	const env = testEnv(createD1());
	const mailed: Mail[] = [];
	const auth = betterAuth(authOptions(env, async (mail) => { mailed.push(mail); }));
	await auth.api.sendVerificationOTP({ body: { email: "zoe@example.com", type: "sign-in" } });
	expect(mailed).toHaveLength(1);
	const code = /^(\d{6}) /.exec(mailed[0]?.subject ?? "")?.[1] ?? "";
	expect(code).toMatch(/^\d{6}$/);
	expect(mailed[0]?.headers).toEqual({
		"Auto-Submitted": "auto-generated",
		"OTP-Token": formatOtpToken(code, "https://mailvalet.test"),
	});
});
