// Writes better-auth's tables for our plugins into migrations/0000_init.sql, between its two marks, so D1 and tests share one schema.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { getMigrations } from "better-auth/db/migration";
import { authOptions } from "../src/auth/auth.ts";
import type { Env } from "../src/core/env.ts";

const FILE = join(import.meta.dirname, "../migrations/0000_init.sql");
const BEGIN = "-- better-auth: begin\n";
const END = "\n-- better-auth: end\n";

const env = { PUBLIC_URL: "https://mailvalet.example", AUTH_SECRET: "x".repeat(32) } as Env;
const { compileMigrations } = await getMigrations({ ...authOptions(env, null), database: new DatabaseSync(":memory:") });

const sql = readFileSync(FILE, "utf8");
const from = sql.indexOf(BEGIN);
const to = sql.indexOf(END);
if (from < 0 || to < from) throw new Error("migrations/0000_init.sql has lost its better-auth marks");
writeFileSync(FILE, `${sql.slice(0, from + BEGIN.length)}${(await compileMigrations()).trim()}${sql.slice(to)}`);
