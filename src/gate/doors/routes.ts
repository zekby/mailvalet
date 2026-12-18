// /api/inbound: the gate's HTTP doors (README.md, Doors). No session and no agent: each door proves its caller itself, a relay by
// its domain's secret, Resend by its webhook signature, this copy's MTA by GATE_HOOK_KEY, and delivers only to its own domains.
import { Hono } from "hono";
import { type Env, nowSeconds } from "../../core/env.ts";
import { mtaDoor } from "./mta.ts";
import { relayDoor } from "./relay.ts";
import { resendDoor } from "./resend.ts";

export const inboundRoutes = new Hono<{ Bindings: Env }>()
	.post("/relay/:domainId", (c) => relayDoor(c.env, c.req.param("domainId"), c.req.raw, nowSeconds()))
	.post("/resend/:domainId", (c) => resendDoor(c.env, c.req.param("domainId"), c.req.raw, nowSeconds()))
	.post("/mta", (c) => mtaDoor(c.env, c.req.raw, nowSeconds()));
