// Microsoft Entra's refusals of a mailbox sign-in, told to the person as what to do: an admin's consent, or an account the app does
// not take. Only the code is read from the provider's words; none of them is kept, logged or carried on.
import { afterEach, expect, spyOn, test } from "bun:test";
import { json, signIn, world as appWorld } from "../../testing/app.ts";
import { addUser, createD1 } from "../../testing/d1.ts";
import { NOW, testEnv, USER } from "../../testing/mcp.ts";
import { type FakeProvider, fakeProvider, MAIL_CLIENTS, ME } from "../../testing/oauth.ts";
import { finishSignIn, refusalOf, startSignIn } from "./flow.ts";

const ADMIN = "AADSTS65001: The user or administrator has not consented to use the application with ID 'ms-id' named 'Mailvalet'.";
const OTHER_TENANT = `AADSTS50020: User account '${ME}' from identity provider 'live.com' does not exist in tenant 'Contoso' and cannot access the application.`;

let provider: FakeProvider | null = null;
afterEach(() => provider?.restore());

test("Entra's AADSTS codes and consent errors name what the person's organization must do", () => {
	expect(refusalOf("access_denied", ADMIN)).toBe("admin_consent");
	expect(refusalOf("access_denied", "AADSTS90094: The grant requires admin permission.")).toBe("admin_consent");
	expect(refusalOf("access_denied", "AADSTS900941: Administrator consent is required. App is considered risky.")).toBe("admin_consent");
	expect(refusalOf("consent_required", undefined)).toBe("admin_consent");
	expect(refusalOf("admin_consent_required", "")).toBe("admin_consent");
	expect(refusalOf("access_denied", OTHER_TENANT)).toBe("wrong_tenant");
	expect(refusalOf("invalid_request", "AADSTS50105: Your administrator has configured the application to block users unless they are specifically granted access.")).toBe("wrong_tenant");
	// A person who said no, a code that only starts like a known one, and a code past the start are a plain refusal.
	expect(refusalOf("access_denied", "AADSTS65004: User declined to consent to access the app.")).toBe("denied");
	expect(refusalOf("access_denied", "AADSTS9009411: Something else.")).toBe("denied");
	expect(refusalOf("access_denied", `${"x".repeat(300)} AADSTS65001`)).toBe("denied");
	expect(refusalOf("access_denied", undefined)).toBe("denied");
});

test("a refusal is told only after the start is checked, and asks the provider nothing", async () => {
	const db = createD1();
	addUser(db, USER);
	const env = testEnv(db, MAIL_CLIENTS);
	provider = fakeProvider();
	const start = await startSignIn(env, "microsoft", { userId: USER, address: ME, mailboxId: null }, NOW);
	const state = new URL(start?.url ?? "https://none.example").searchParams.get("state") ?? "";
	const back = (description: string, error = "access_denied", at = state) => finishSignIn(env, "microsoft", USER, { state: at, error, description }, start?.cookie, NOW);
	expect(await back(ADMIN)).toEqual({ error: "admin_consent" });
	expect(await back(OTHER_TENANT)).toEqual({ error: "wrong_tenant" });
	expect(await back("", "consent_required")).toEqual({ error: "admin_consent" });
	expect(await back(ADMIN, "access_denied", "forged")).toEqual({ error: "expired" });
	expect(provider.calls).toHaveLength(0);
});

test("the callback carries only the refusal's code to the panel, and keeps and logs none of the provider's words", async () => {
	const w = appWorld(MAIL_CLIENTS);
	const cookie = await signIn(w, "zoe@example.com");
	const started = await w.ask("/api/panel/mailboxes/sign-in/microsoft", json(cookie, "POST", { address: ME }));
	const state = new URL(((await started.json()) as { url: string }).url).searchParams.get("state") ?? "";
	const connect = started.headers.getSetCookie().find((one) => one.startsWith("mv_connect="))?.split(";")[0] ?? "";
	const logged = spyOn(console, "error").mockImplementation(() => {});
	try {
		const query = new URLSearchParams({ error: "access_denied", error_description: OTHER_TENANT, state });
		const back = await w.ask(`/connect/microsoft/callback?${query}`, { headers: { cookie: `${cookie}; ${connect}` } });
		expect(back.headers.get("location")).toBe("/panel/mailboxes?connect=wrong_tenant");
		expect(JSON.stringify(logged.mock.calls)).not.toContain("AADSTS");
	} finally {
		logged.mockRestore();
	}
	const tables = ["activity", "mailbox", "attempt"].map((table) => w.db.sqlite.prepare(`SELECT * FROM ${table}`).all());
	expect(JSON.stringify(tables)).not.toMatch(/AADSTS|Contoso/);
});
