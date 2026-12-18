// File-backed SQLite adapter implementing Cloudflare D1Database for standalone Docker/VPS deployments.
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { batch, Statement } from "./sqlite-statement.ts";

const DEFAULT_MIGRATIONS = join(import.meta.dirname, "../../migrations");

export type SqliteD1 = D1Database & { close(): void };

function applyMigrations(sqlite: DatabaseSync, migrationsDir: string): void {
	sqlite.exec(`
		CREATE TABLE IF NOT EXISTS d1_migrations (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT UNIQUE,
			applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
		)
	`);
	const applied = new Set(
		(sqlite.prepare("SELECT name FROM d1_migrations").all() as { name: string }[]).map((row) => row.name),
	);
	const files = readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort();
	const insert = sqlite.prepare("INSERT INTO d1_migrations (name) VALUES (?)");
	for (const file of files) {
		if (applied.has(file)) continue;
		const sql = readFileSync(join(migrationsDir, file), "utf8");
		sqlite.exec("BEGIN");
		try {
			sqlite.exec(sql);
			insert.run(file);
			sqlite.exec("COMMIT");
		} catch (error) {
			sqlite.exec("ROLLBACK");
			throw error;
		}
	}
}

/** Opens the SQLite file (creating parent directories and applying migrations) and returns a D1-compatible handle. */
export function openSqliteD1(filePath: string, migrationsDir = DEFAULT_MIGRATIONS): SqliteD1 {
	if (filePath !== ":memory:" && !filePath.startsWith("file:")) {
		mkdirSync(dirname(filePath), { recursive: true });
	}
	const sqlite = new DatabaseSync(filePath);
	sqlite.exec("PRAGMA journal_mode = WAL");
	sqlite.exec("PRAGMA busy_timeout = 5000");
	sqlite.exec("PRAGMA foreign_keys = ON");
	sqlite.exec("PRAGMA synchronous = NORMAL");
	applyMigrations(sqlite, migrationsDir);

	const db = {
		prepare(sql: string) {
			return new Statement(sqlite, sql);
		},
		async exec(sql: string) {
			sqlite.exec(sql);
			return { count: 1, duration: 0 };
		},
		async batch(statements: Statement[]) {
			return batch(sqlite, statements);
		},
		close() {
			sqlite.close();
		},
	};
	return db as unknown as SqliteD1;
}
