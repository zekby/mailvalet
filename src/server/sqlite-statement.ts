// A D1 prepared statement and batch over node:sqlite: what the standalone server (sqlite-d1.ts) and the tests (src/testing/d1.ts)
// both run, so a query behaves the same in both.
import type { DatabaseSync, SQLInputValue } from "node:sqlite";

const GIVES_ROWS = /^\s*(SELECT|WITH|PRAGMA|EXPLAIN)\b|\bRETURNING\b/i;

export class Statement {
	readonly db: DatabaseSync;
	readonly sql: string;
	readonly params: SQLInputValue[];
	/** Called for each statement run on its own: the tests count the queries of a call with it. */
	readonly ran: () => void;

	constructor(db: DatabaseSync, sql: string, ran: () => void = () => undefined, params: SQLInputValue[] = []) {
		this.db = db;
		this.sql = sql;
		this.ran = ran;
		this.params = params;
	}

	/** Values as D1 takes them: a boolean as 0 or 1. `undefined` is refused by node:sqlite, as D1 refuses it. */
	bind(...params: unknown[]): Statement {
		const bound = params.map((value) => (typeof value === "boolean" ? Number(value) : (value as SQLInputValue)));
		return new Statement(this.db, this.sql, this.ran, bound);
	}

	exec() {
		const prepared = this.db.prepare(this.sql);
		if (GIVES_ROWS.test(this.sql)) return { results: prepared.all(...this.params), success: true, meta: {} };
		const { changes } = prepared.run(...this.params);
		return { results: [], success: true, meta: { changes: Number(changes) } };
	}

	async all() {
		this.ran();
		return this.exec();
	}

	async first(column?: string) {
		this.ran();
		const row = (this.exec().results[0] ?? null) as Record<string, unknown> | null;
		return column && row ? row[column] : row;
	}

	async run() {
		this.ran();
		return this.exec();
	}
}

/** D1's batch: every statement in one transaction, all of them or none. */
export function batch(db: DatabaseSync, statements: Statement[]) {
	db.exec("BEGIN");
	try {
		const results = statements.map((statement) => statement.exec());
		db.exec("COMMIT");
		return results;
	} catch (error) {
		db.exec("ROLLBACK");
		throw error;
	}
}
