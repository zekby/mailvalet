import { expect, test } from "bun:test";
import { providerOfHost } from "./providers.ts";

test("a provider's own address domains are known by name", () => {
	expect(providerOfHost("gmail.com")).toBe("google");
	expect(providerOfHost("Yahoo.co.uk")).toBe("yahoo");
	expect(providerOfHost("hotmail.com.br")).toBe("microsoft");
	expect(providerOfHost("live.de")).toBe("microsoft");
	expect(providerOfHost("me.com")).toBe("apple");
	expect(providerOfHost("fastmail.fm")).toBe("fastmail");
	expect(providerOfHost("pm.me")).toBe("proton");
});

test("a provider's servers are known by the end of their host", () => {
	expect(providerOfHost("aspmx.l.google.com.")).toBe("google");
	expect(providerOfHost("imap.gmail.com:993")).toBe("google");
	expect(providerOfHost("example-com.mail.protection.outlook.com")).toBe("microsoft");
	expect(providerOfHost("outlook.office365.com")).toBe("microsoft");
	expect(providerOfHost("in1-smtp.messagingengine.com")).toBe("fastmail");
	expect(providerOfHost("mx01.mail.icloud.com")).toBe("apple");
	expect(providerOfHost("mta5.am0.yahoodns.net")).toBe("yahoo");
	expect(providerOfHost("mail.protonmail.ch")).toBe("proton");
});

test("a person's own domain that only looks like a provider's is no provider", () => {
	expect(providerOfHost("mygmail.com")).toBeNull();
	expect(providerOfHost("gmail.com.example.org")).toBeNull();
	expect(providerOfHost("alive.de")).toBeNull();
	expect(providerOfHost("outlook.example.com")).toBeNull();
	expect(providerOfHost("mail.example.com")).toBeNull();
});
