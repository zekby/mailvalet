import { expect, test } from "bun:test";
import { confirmActionLinkOf, formatOtpToken, isSecurityMail, otpTokenOf } from "./codes.ts";

test("OTP-Token structured header is formatted, parsed and verified safely", () => {
	const formatted = formatOtpToken("482913", "https://app.example");
	expect(otpTokenOf(formatted)).toEqual({ code: "482913", origin: "https://app.example" });
	expect(otpTokenOf('"771-902"; origin="https://login.example"; token=:AQID:')).toEqual({ code: "771-902", origin: "https://login.example" });
	expect(otpTokenOf('"771902"; origin="http://insecure.example/path"')).toEqual({ code: "771902" });
	expect(otpTokenOf('"12"')).toBeNull();
	expect(otpTokenOf("not-a-string")).toBeNull();
	expect(isSecurityMail("Welcome", "Glad you joined", formatted)).toBe(true);
});

test("ConfirmAction JSON-LD is parsed via HTML parser with strict URL, size and block limits", () => {
	const html = `<html><body><script type="application/ld+json">${JSON.stringify({
		"@context": "https://schema.org",
		"@type": "EmailMessage",
		potentialAction: {
			"@type": "ConfirmAction",
			handler: { "@type": "HttpActionHandler", url: "https://app.example/confirm?t=ok" },
		},
	})}</script></body></html>`;
	expect(confirmActionLinkOf(html)).toBe("https://app.example/confirm?t=ok");

	const spaced = `<script type="application/ld+json; charset=utf-8">{"@type":"OneTimeAction","url":"https://app.example/one"}</script >`;
	expect(confirmActionLinkOf(spaced)).toBe("https://app.example/one");

	const commented = `<!-- <script type="application/ld+json">{"@type":"ConfirmAction","url":"https://evil.example/commented"}</script> -->`;
	expect(confirmActionLinkOf(commented)).toBeNull();

	const template = `<script type="application/ld+json">${JSON.stringify({
		"@graph": [{ "@type": "OneTimeAction", target: { urlTemplate: "https://app.example/{token}" } }],
	})}</script>`;
	expect(confirmActionLinkOf(template)).toBeNull();
	expect(confirmActionLinkOf('<script type="application/ld+json">{"@type":"ConfirmAction","url":"http://bad.example/x"}</script>')).toBeNull();

	const oversized = `<script type="application/ld+json">${JSON.stringify({ "@type": "ConfirmAction", pad: "x".repeat(66_000), url: "https://app.example/big" })}</script>`;
	expect(confirmActionLinkOf(oversized)).toBeNull();

	const eightDummy = '<script type="application/ld+json">{}</script>'.repeat(8);
	expect(confirmActionLinkOf(`${eightDummy}<script type="application/ld+json">{"@type":"ConfirmAction","url":"https://app.example/ninth"}</script>`)).toBeNull();
});
