// A synchronous, better-sqlite3-shaped façade over PostgreSQL.
//
// The game server calls the store from synchronous code everywhere (a 64 Hz
// tick, Express handlers, transactions). Rather than turn hundreds of call
// sites async, the `pg` client runs in a worker and this façade blocks the main
// thread on a SharedArrayBuffer until the worker answers. That is the same
// blocking model better-sqlite3 already had; only the latency source changes.

import { Worker } from 'node:worker_threads';
import { bindParams, translateDdl, translateSql, withInsertReturning } from './sql-compat';

type QueryResult = { rows: Record<string, unknown>[]; rowCount: number };
type RunResult = { changes: number; lastInsertRowid: number };

const RESPONSE_BYTES = 32 * 1024 * 1024;
const QUERY_TIMEOUT_MS = 30_000;

function decodeRows(rows: Record<string, unknown>[]): unknown[] {
  return rows;
}

function reviver(_key: string, value: unknown): unknown {
  if (
    value &&
    typeof value === 'object' &&
    '__buffer' in (value as Record<string, unknown>) &&
    typeof (value as { __buffer?: unknown }).__buffer === 'string'
  ) {
    return Buffer.from((value as { __buffer: string }).__buffer, 'base64');
  }
  return value;
}

export type PgDatabase = {
  prepare(sql: string): {
    all(...args: unknown[]): unknown[];
    get(...args: unknown[]): unknown;
    run(...args: unknown[]): RunResult;
  };
  exec(sql: string): void;
  transaction<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R;
  pragma(sql: string): unknown[];
  close(): void;
};

export function createPgDatabase(connectionString: string): PgDatabase {
  const sab = new SharedArrayBuffer(16 + RESPONSE_BYTES);
  const state = new Int32Array(sab, 0, 4);
  const data = new Uint8Array(sab, 16);
  const worker = new Worker(new URL('./pg-worker.mjs', import.meta.url), {
    workerData: { buffer: sab, connectionString },
  });
  // A worker that dies must not hold the process open; the blocked main thread
  // is stopped by the query timeout below.
  worker.unref();
  worker.on('error', (err) => console.error('[pg] worker error', err));

  let seq = 0;
  let closed = false;
  let depth = 0;

  const decode = (raw: string, isError: boolean, sql: string): QueryResult => {
    const parsed = JSON.parse(raw, reviver) as QueryResult & { error?: string };
    if (isError) {
      throw new Error(`${parsed.error ?? 'Postgres query failed'} [sql: ${sql.slice(0, 300)}]`);
    }
    return parsed;
  };

  function call(sql: string, values: unknown[], mode: 'query' | 'exec'): QueryResult {
    if (closed) throw new Error('Postgres connection is closed');
    const id = ++seq;
    Atomics.store(state, 0, 0);
    Atomics.store(state, 1, 0);
    Atomics.store(state, 2, 0);
    worker.postMessage({ seq: id, sql, values, mode });

    const deadline = Date.now() + QUERY_TIMEOUT_MS;
    while (Atomics.load(state, 0) !== id) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        closed = true;
        void worker.terminate();
        throw new Error(
          `Postgres query timed out after ${QUERY_TIMEOUT_MS}ms: ${sql.slice(0, 120)}`,
        );
      }
      Atomics.wait(state, 0, 0, Math.min(remaining, 1000));
    }

    const length = Atomics.load(state, 1);
    const isError = Atomics.load(state, 2) === 1;
    const raw = new TextDecoder().decode(data.subarray(0, length));
    return decode(raw, isError, sql);
  }

  function run(sql: string, args: unknown[]): RunResult {
    const { text, values } = bindParams(sql, args);
    const result = call(text, values, 'query');
    const row = result.rows[0] as { id?: unknown } | undefined;
    return {
      changes: result.rowCount,
      lastInsertRowid: Number(row?.id ?? 0),
    };
  }

  function tableInfo(table: string): unknown[] {
    const result = call(
      `SELECT column_name AS name, data_type AS type
         FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = $1
        ORDER BY ordinal_position`,
      [table],
      'query',
    );
    return result.rows;
  }

  function execRaw(sql: string): void {
    call(sql, [], 'exec');
  }

  const db: PgDatabase = {
    prepare(rawSql: string) {
      const pragma = /^\s*PRAGMA\s+table_info\s*\(\s*([A-Za-z0-9_]+)\s*\)\s*;?\s*$/i.exec(
        rawSql,
      );
      if (pragma) {
        const table = pragma[1];
        return {
          all: () => tableInfo(table),
          get: () => tableInfo(table)[0],
          run: () => ({ changes: 0, lastInsertRowid: 0 }),
        };
      }

      if (/^\s*VACUUM\s+INTO\b/i.test(rawSql)) {
        // PostgreSQL backups are managed by the platform; the pre-economy-v3
        // snapshot this call made only ever mattered for the SQLite file.
        return {
          all: () => [],
          get: () => undefined,
          run: () => {
            console.warn('[db] skipping VACUUM INTO backup (Postgres backend)');
            return { changes: 0, lastInsertRowid: 0 };
          },
        };
      }

      const sql = withInsertReturning(translateSql(rawSql));
      return {
        all(...args: unknown[]) {
          const { text, values } = bindParams(sql, args);
          return decodeRows(call(text, values, 'query').rows);
        },
        get(...args: unknown[]) {
          const { text, values } = bindParams(sql, args);
          return decodeRows(call(text, values, 'query').rows)[0];
        },
        run(...args: unknown[]) {
          return run(sql, args);
        },
      };
    },

    exec(rawSql: string) {
      execRaw(translateDdl(rawSql));
    },

    transaction<A extends unknown[], R>(fn: (...args: A) => R) {
      return (...args: A): R => {
        const nested = depth > 0;
        const savepoint = `lined_sp_${depth}`;
        execRaw(nested ? `SAVEPOINT ${savepoint}` : 'BEGIN');
        depth++;
        try {
          const result = fn(...args);
          depth--;
          execRaw(nested ? `RELEASE SAVEPOINT ${savepoint}` : 'COMMIT');
          return result;
        } catch (err) {
          depth = Math.max(0, depth - 1);
          try {
            if (nested) {
              execRaw(`ROLLBACK TO SAVEPOINT ${savepoint}`);
              execRaw(`RELEASE SAVEPOINT ${savepoint}`);
            } else {
              execRaw('ROLLBACK');
            }
          } catch (rollbackErr) {
            console.error('[db] rollback failed', rollbackErr);
          }
          throw err;
        }
      };
    },

    pragma(sql: string) {
      const m = /^\s*table_info\s*\(\s*([A-Za-z0-9_]+)\s*\)\s*$/i.exec(sql);
      return m ? tableInfo(m[1]) : [];
    },

    close() {
      if (closed) return;
      closed = true;
      void worker.terminate();
    },
  };

  return db;
}

// A write-only bridge on its own worker + Postgres connection for periodic
// housekeeping (the live-room directory publish). Queries are posted and NOT
// awaited, so a slow database round trip can no longer freeze the event loop
// (the 64 Hz game tick and every HTTP page wait behind a sync bridge call).
export type DetachedPgDatabase = {
  prepare(sql: string): { run(...args: unknown[]): void };
  close(): void;
};

export function createDetachedPgDatabase(connectionString: string): DetachedPgDatabase {
  // Small reply buffer: write-only statements return no rows.
  const sab = new SharedArrayBuffer(16 + 64 * 1024);
  const worker = new Worker(new URL('./pg-worker.mjs', import.meta.url), {
    workerData: { buffer: sab, connectionString },
  });
  worker.unref();
  worker.on('error', (err) => console.error('[pg-bg] worker error', err));
  let seq = 0;
  let closed = false;
  const post = (rawSql: string, args: unknown[]) => {
    if (closed) return;
    const sql = withInsertReturning(translateSql(rawSql));
    const { text, values } = bindParams(sql, args);
    seq += 1;
    worker.postMessage({ seq, sql: text, values, mode: 'query' });
  };
  return {
    prepare(rawSql: string) {
      return {
        run(...args: unknown[]) {
          post(rawSql, args);
        },
      };
    },
    close() {
      if (closed) return;
      closed = true;
      void worker.terminate();
    },
  };
}
