// A D1 stand-in over node:sqlite for tests: the same SQL runs as in production (SQLite on both sides).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { batch, Statement } from "../server/sqlite-statement.ts";

const MIGRATIONS = join(import.meta.dirname, "../../migrations");
let schema: Uint8Array | null = null;

function snapshot(): Uint8Array {
	if (schema) return schema;
	const template = new DatabaseSync(":memory:");
	template.exec("PRAGMA foreign_keys = ON");
	// The files Wrangler applies (`migrations/*.sql`), in its order.
	for (const file of readdirSync(MIGRATIONS).filter((name) => name.endsWith(".sql")).sort()) template.exec(readFileSync(join(MIGRATIONS, file), "utf8"));
	schema = new Uint8Array(template.serialize());
	template.close();
	return schema;
}

export type Shim = D1Database & { sqlite: DatabaseSync; calls: number };

export function createD1(): Shim {
	const sqlite = new DatabaseSync(":memory:");
	sqlite.deserialize(snapshot());
	// D1 enforces foreign keys; deserialize resets connection pragmas, so enable again.
	sqlite.exec("PRAGMA foreign_keys = ON");
	const shim = {
		sqlite,
		calls: 0,
		prepare(sql: string) {
			return new Statement(sqlite, sql, () => {
				shim.calls += 1;
			});
		},
		// better-auth recognizes a D1 binding by this method.
		async exec(sql: string) {
			sqlite.exec(sql);
			return { count: 1, duration: 0 };
		},
		async batch(statements: Statement[]) {
			shim.calls += 1;
			return batch(sqlite, statements);
		},
	};
	return shim as unknown as Shim;
}

/** A better-auth user row, the parent of every table of ours. */
export function addUser(db: Shim, id: string): void {
	db.sqlite
		.prepare(`INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, 0, 0)`)
		.run(id, id, `${id}@example.com`);
}
