// The pages for a wrong address and for a failure of ours: say what happened and give a way back.
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { routePath } from "hono/route";
import type { Env } from "../core/env.ts";
import { Card, Page } from "./ui/layout.tsx";
import { logFailure } from "../core/logs.ts";

type Ctx = Context<{ Bindings: Env }>;

/** A browser loading a page asks for HTML; the panel's own reads and agents read JSON. */
const wantsPage = (c: Ctx): boolean => (c.req.header("accept") ?? "").includes("text/html");

const Back = () => <a href="/" class="btn btn-primary w-fit">Go to the start page</a>;

export const notFound = (c: Ctx) =>
	wantsPage(c)
		? c.html(<Page title="Page not found" frame="bare" noindex><Card heading="This page does not exist" body="The address may be mistyped, or the page was moved."><Back /></Card></Page>, 404)
		: c.json({ error: "not_found" }, 404);

export const failed = (error: Error, c: Ctx) => {
	// A refusal the code chose (a form posted from another site, a body that is no form) is its own answer, not a failure of ours.
	if (error instanceof HTTPException) return error.getResponse();
	// The route as the code wrote it ("/file/:token"), never the address asked for: a file link's address is its token.
	logFailure("http_unhandled", error, { route: routePath(c) });
	if (!wantsPage(c)) return c.json({ error: "internal" }, 500);
	return c.html(
		<Page title="Something went wrong" frame="bare" noindex>
			<Card heading="Something went wrong on our side" body={`Try again in a minute. If it keeps happening, write to ${c.env.CONTACT_EMAIL}.`}><Back /></Card>
		</Page>,
		500,
	);
};
