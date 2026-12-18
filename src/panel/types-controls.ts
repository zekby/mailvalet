// The names of what /api/panel answers and takes for the panel's controls: an agent's webhooks, the browsers signed in, the
// activity export, a mailbox's live check, a waiting send's draft edit and the person's notices. Types only: the panel app imports
// this file through types.ts, so nothing here may run code. Every time is in seconds.
import type * as z from "zod";
import type { HookView } from "../events/hooks.ts";
import type { MailSwitches } from "../notifications/settings.ts";
import type { ExportFormat } from "./queries/export.ts";
import type { EXPORT_QUERY } from "./routes/activity.ts";
import type { DRAFT_EDIT } from "./routes/asks.ts";
import type { NOTIFICATIONS } from "./routes/notifications.ts";

export type { ExportFormat, HookView, MailSwitches };

/** GET /agents/:clientId/webhooks: its live webhooks, each told by host only. DELETE /agents/:clientId/webhooks/:id ends one with the posts that wait. */
export type AgentHooks = { rows: HookView[] };

/** One browser signed in to the account. `current`: the one asking. */
export type SessionView = { id: string; createdAt: number; updatedAt: number; expiresAt: number; current: boolean };
/** GET /sessions. DELETE /sessions/:id and POST /sessions/revoke-others take a recent sign-in. */
export type Sessions = { rows: SessionView[] };

/** GET /activity/export: the filter of GET /activity and `format`, answered as a file. */
export type ExportQuery = z.input<typeof EXPORT_QUERY>;

/** POST /mailboxes/:id/test: how many folders and sending addresses the mail server gave just now. */
export type MailboxTest = { folders: number; addresses: number };

/** PATCH /asks/:id/draft: the new subject and text, with the `revision` they were written from; the answer is the next one. */
export type DraftEditBody = z.input<typeof DRAFT_EDIT>;
export type DraftEdited = { revision: number };

/** GET /notifications. `byMail`: whether this copy sends mail at all. `webhook`: the host it posts to, and when it was set. */
export type Notifications = { mail: MailSwitches; byMail: boolean; webhook: { host: string; since: number } | null };
/** PUT /notifications: `secret` is the webhook's new signing secret, told this once; null when no webhook was set. */
export type NotificationsBody = z.input<typeof NOTIFICATIONS>;
export type NotificationsSet = { view: Notifications; secret: string | null };
/** POST /notifications/test: the status the webhook answered. */
export type NotifyTest = { status: number };
