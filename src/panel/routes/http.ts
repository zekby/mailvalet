// What the files of /api/panel share: the app's shape, its refusals, and how a body and a query are read.
import { sValidator } from "@hono/standard-validator";
import * as z from "zod";
import { isZone, ZONE_MAX } from "../queries/days.ts";
import type { Env } from "../../core/env.ts";
import type { SignedIn } from "../../auth/session.ts";
import type { ApiError } from "../types.ts";

export type PanelEnv = { Bindings: Env; Variables: { user: SignedIn } };

export const refuse = (error: string, said: string): ApiError => ({ error, said });
export const BAD_INPUT = refuse("bad_input", "That does not look right. Check what you typed.");
export const NOT_FOUND = refuse("not_found", "That is no longer here.");

/** The JSON body as `schema` reads it; anything else answers BAD_INPUT. */
export const body = <S extends z.ZodType>(schema: S) => sValidator("json", schema, (result, c) => (result.success ? undefined : c.json(BAD_INPUT, 400)));

/** The query as `schema` reads it. Each field reads what it does not take as its default, so a query is never refused. */
export const query = <S extends z.ZodType>(schema: S) => sValidator("query", schema);

/** `schema` as a query field: a value it does not take, or none, reads as `fallback`. */
export const field = <T extends z.ZodType>(schema: T, fallback: z.output<T>) => schema.optional().catch(undefined).transform((asked): z.output<T> => asked ?? fallback);

/** `?zone=`: the person's IANA time zone, so the days counted are theirs. */
export const ZONE = field(z.string().max(ZONE_MAX).refine(isZone), "UTC");

/** `?page=`, counted from 1. */
export const PAGE = field(z.coerce.number<number>().int().positive(), 1);

/** An id or a word a query names; undefined when it names none. */
export const WORD = z.string().optional().catch(undefined).transform((asked) => asked || undefined);

/** A search as it was typed, no longer than `max`. */
export const search = (max: number) => field(z.string(), "").transform((asked) => asked.trim().slice(0, max));

/** The one of `choices` a query names; undefined for anything else. */
export const oneOf = <const T extends readonly string[]>(choices: T) => z.enum(choices).optional().catch(undefined);
