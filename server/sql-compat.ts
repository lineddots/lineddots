// SQLite → PostgreSQL translation for the handful of dialect features the
// store uses. The store's SQL was written for better-sqlite3, and keeping it
// that way is deliberate: one synchronous API, two backends, no ORM.
//
// This is not a general SQLite emulator. It covers exactly what the server
// uses: `?`/`@name` parameters, INSERT OR IGNORE/REPLACE, scalar MIN/MAX,
// JSON1 helpers, `PRAGMA table_info`, SQLite's permissive typing in DDL, and
// result aliases that PostgreSQL would otherwise lowercase.

export type ParamValue =
  | string
  | number
  | boolean
  | bigint
  | null
  | undefined
  | Buffer
  | Date;

type NamedParams = Record<string, ParamValue>;

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*/;

function isPlainParams(value: unknown): value is NamedParams {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    !Buffer.isBuffer(value) &&
    !(value instanceof Date)
  );
}

function quoteEnd(sql: string, start: number): number {
  const q = sql[start];
  let i = start + 1;
  while (i < sql.length) {
    if (sql[i] === q) {
      if (sql[i + 1] === q) {
        i += 2;
        continue;
      }
      return i;
    }
    i++;
  }
  return sql.length;
}

/**
 * Replace SQLite placeholders with PostgreSQL positional parameters.
 *
 * Positional calls bind `?` left-to-right; named calls (`stmt.run({ id })`)
 * bind `@id` / `:id` / `$id` by name, reusing one slot when the name repeats.
 * Quoted strings and comments are copied untouched, so `'?'` is not a
 * parameter.
 */
export function bindParams(
  sql: string,
  args: unknown[],
): { text: string; values: ParamValue[] } {
  const named = args.length === 1 && isPlainParams(args[0]) ? args[0] : null;
  const positional = named ? [] : args;
  const values: ParamValue[] = [];
  const slots = new Map<string, number>();
  let pos = 0;
  let out = '';
  let i = 0;

  const takePositional = (): string => {
    if (pos >= positional.length) {
      throw new Error(
        `SQL parameter ${pos + 1} was not provided (query has more placeholders than values)`,
      );
    }
    values.push(normalizeParam(positional[pos++] as ParamValue));
    return `$${values.length}`;
  };

  const takeNamed = (key: string): string => {
    if (!named) {
      throw new Error(`Named SQL parameter @${key} requires an object argument`);
    }
    const existing = slots.get(key);
    if (existing) return `$${existing}`;
    if (!(key in named)) {
      throw new Error(`Missing SQL parameter @${key}`);
    }
    values.push(normalizeParam(named[key]));
    const slot = values.length;
    slots.set(key, slot);
    return `$${slot}`;
  };

  while (i < sql.length) {
    const c = sql[i];
    if (c === "'" || c === '"') {
      const end = quoteEnd(sql, i);
      out += sql.slice(i, end + 1);
      i = end + 1;
      continue;
    }
    if (c === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i);
      const stop = end === -1 ? sql.length : end;
      out += sql.slice(i, stop);
      i = stop;
      continue;
    }
    if (c === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      const stop = end === -1 ? sql.length : end + 2;
      out += sql.slice(i, stop);
      i = stop;
      continue;
    }
    if (c === '?') {
      out += takePositional();
      i++;
      continue;
    }
    if (
      (c === '@' || c === ':' || c === '$') &&
      !(c === ':' && sql[i - 1] === ':') &&
      IDENT.test(sql.slice(i + 1))
    ) {
      const m = IDENT.exec(sql.slice(i + 1));
      if (m) {
        out += takeNamed(m[0]);
        i += 1 + m[0].length;
        continue;
      }
    }
    out += c;
    i++;
  }

  if (!named && pos < positional.length) {
    throw new Error(
      `SQL received ${positional.length} values but only ${pos} placeholders`,
    );
  }
  return { text: out, values };
}

function normalizeParam(v: ParamValue): ParamValue {
  if (v === undefined) return null;
  // SQLite stores booleans as 0/1 and the schema does the same.
  if (typeof v === 'boolean') return v ? 1 : 0;
  return v;
}

// ── Function-call parsing ───────────────────────────────────────────────────

function matchingParen(sql: string, open: number): number {
  let depth = 0;
  let i = open;
  while (i < sql.length) {
    const c = sql[i];
    if (c === "'" || c === '"') {
      i = quoteEnd(sql, i) + 1;
      continue;
    }
    if (c === '(') depth++;
    else if (c === ')') {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  throw new Error('Unbalanced parentheses in SQL');
}

function splitArgs(inner: string): string[] {
  const args: string[] = [];
  let start = 0;
  let depth = 0;
  let i = 0;
  while (i < inner.length) {
    const c = inner[i];
    if (c === "'" || c === '"') {
      i = quoteEnd(inner, i) + 1;
      continue;
    }
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ',' && depth === 0) {
      args.push(inner.slice(start, i));
      start = i + 1;
    }
    i++;
  }
  args.push(inner.slice(start));
  return args;
}

/** The single-key path in `'$.key'`, or null for anything more complex. */
function simplePath(arg: string): string | null {
  const m = /^\s*'\$\.([A-Za-z0-9_]+)'\s*$/.exec(arg);
  return m ? m[1] : null;
}

function nestedPath(arg: string): string[] | null {
  const m = /^\s*'\$\.([A-Za-z0-9_.]+)'\s*$/.exec(arg);
  return m ? m[1].split('.') : null;
}

function pgPath(segments: string[]): string {
  return `'{${segments.join(',')}}'`;
}

function rewriteJsonInner(sql: string): string {
  let out = '';
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    if (c === "'" || c === '"') {
      const end = quoteEnd(sql, i);
      out += sql.slice(i, end + 1);
      i = end + 1;
      continue;
    }
    const m = /^(json_extract|json_set|json_remove)\s*\(/i.exec(sql.slice(i));
    if (m && (i === 0 || !/[A-Za-z0-9_]/.test(sql[i - 1]))) {
      const open = i + m[0].length - 1;
      const close = matchingParen(sql, open);
      const args = splitArgs(sql.slice(open + 1, close)).map(rewriteJsonInner);
      const fn = m[1].toLowerCase();
      let replacement = sql.slice(i, close + 1);
      if (fn === 'json_extract' && args.length === 2) {
        const segs = nestedPath(args[1]);
        if (segs) {
          const expr = args[0].trim();
          replacement =
            segs.length === 1
              ? `((${expr})::jsonb ->> '${segs[0]}')`
              : `((${expr})::jsonb #>> ${pgPath(segs)})`;
        }
      } else if (fn === 'json_set' && args.length === 3) {
        const key = simplePath(args[1]);
        if (key) {
          const expr = args[0].trim();
          const value = args[2].trim();
          replacement = `jsonb_set((${expr})::jsonb, '{${key}}', to_jsonb(${value}), true)::text`;
        }
      } else if (fn === 'json_remove' && args.length === 2) {
        const key = simplePath(args[1]);
        if (key) {
          const expr = args[0].trim();
          replacement = `(((${expr})::jsonb #- '{${key}}')::text)`;
        }
      }
      out += replacement;
      i = close + 1;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

// `(expr)::jsonb ->> 'key'` with a simple column/alias expression.
const TEXT_EXTRACT = String.raw`\(\(([A-Za-z_][A-Za-z0-9_.]*)\)::jsonb ->> '([^']+)'\)`;

// JSON booleans (offline/won) are stored as true/false, while SQLite's
// json_extract returned 1/0. NULLIF + CASE keeps both numeric and boolean
// payloads usable in arithmetic and comparisons.
function jsonNumeric(expr: string, key: string): string {
  const text = `((${expr})::jsonb ->> '${key}')`;
  return `(CASE WHEN ${text} = 'true' THEN 1 WHEN ${text} = 'false' THEN 0 ELSE NULLIF(${text}, '')::numeric END)`;
}

function numericExtract(arg: string): string | null {
  const m = new RegExp(`^\\s*${TEXT_EXTRACT}\\s*$`).exec(arg);
  return m ? jsonNumeric(m[1], m[2]) : null;
}

function rewriteCoalesceNumeric(sql: string): string {
  let out = '';
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    if (c === "'" || c === '"') {
      const end = quoteEnd(sql, i);
      out += sql.slice(i, end + 1);
      i = end + 1;
      continue;
    }
    const m = /^coalesce\s*\(/i.exec(sql.slice(i));
    if (m && (i === 0 || !/[A-Za-z0-9_]/.test(sql[i - 1]))) {
      const open = i + m[0].length - 1;
      const close = matchingParen(sql, open);
      const args = splitArgs(sql.slice(open + 1, close)).map(rewriteCoalesceNumeric);
      const bare = args.map(numericExtract);
      const hasBare = bare.some(Boolean);
      const allBare = bare.every(Boolean);
      const otherNumeric = args.some(
        (a, n) => !bare[n] && /^\s*(cast\s*\(|\d)/i.test(a),
      );
      if (hasBare && (allBare || otherNumeric)) {
        for (let n = 0; n < args.length; n++) {
          if (bare[n]) args[n] = bare[n]!;
        }
      }
      out += `COALESCE(${args.join(',')})`;
      i = close + 1;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

function rewriteSumBooleans(sql: string): string {
  let out = '';
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    if (c === "'" || c === '"') {
      const end = quoteEnd(sql, i);
      out += sql.slice(i, end + 1);
      i = end + 1;
      continue;
    }
    const m = /^sum\s*\(/i.exec(sql.slice(i));
    if (m && (i === 0 || !/[A-Za-z0-9_]/.test(sql[i - 1]))) {
      const open = i + m[0].length - 1;
      const close = matchingParen(sql, open);
      const inner = sql.slice(open + 1, close);
      const args = splitArgs(inner);
      if (args.length === 1) {
        const arg = args[0].trim();
        if (!/^case\b/i.test(arg) && hasBooleanComparison(arg)) {
          out += `SUM(CASE WHEN ${rewriteSumBooleans(arg)} THEN 1 ELSE 0 END)`;
          i = close + 1;
          continue;
        }
      }
      out += `SUM(${rewriteSumBooleans(inner)})`;
      i = close + 1;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

function hasBooleanComparison(s: string): boolean {
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === "'" || c === '"') {
      i = quoteEnd(s, i) + 1;
      continue;
    }
    if (c === '=' || (c === '!' && s[i + 1] === '=')) return true;
    i++;
  }
  return false;
}

function rewriteLeastGreatest(sql: string): string {
  let out = '';
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    if (c === "'" || c === '"') {
      const end = quoteEnd(sql, i);
      out += sql.slice(i, end + 1);
      i = end + 1;
      continue;
    }
    const m = /^(min|max)\s*\(/i.exec(sql.slice(i));
    if (m && (i === 0 || !/[A-Za-z0-9_]/.test(sql[i - 1]))) {
      const open = i + m[0].length - 1;
      const close = matchingParen(sql, open);
      const args = splitArgs(sql.slice(open + 1, close)).map(rewriteLeastGreatest);
      if (args.length === 2) {
        // Scalar MIN/MAX are numeric in this store. Explicit casts stop
        // PostgreSQL from resolving both parameters as text inside LEAST().
        const cast = args.map((a) => `(${a.trim()})::bigint`);
        out += `${m[1].toLowerCase() === 'min' ? 'LEAST' : 'GREATEST'}(${cast.join(',')})`;
      } else {
        out += `${m[1]}(${args.join(',')})`;
      }
      i = close + 1;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

/**
 * Rewrite SQLite syntax that has a direct PostgreSQL equivalent. Placeholders
 * are left in place so a prepared statement can be bound on every execution.
 */
export function translateSql(sql: string): string {
  // SQL stores JSON in TEXT columns; PostgreSQL needs jsonb casts only where
  // the JSON functions run.
  let out = rewriteJsonInner(sql);
  out = rewriteSumBooleans(out);
  out = rewriteLeastGreatest(out);
  out = rewriteCoalesceNumeric(out);

  // Aggregates over extracted JSON values need numeric, not text, input.
  out = out.replace(
    new RegExp(String.raw`(sum|avg)\s*\(\s*${TEXT_EXTRACT}\s*\)`, 'gi'),
    (_m, fn: string, expr: string, key: string) =>
      `${fn.toUpperCase()}(${jsonNumeric(expr, key)})`,
  );

  // `MAX(peak, @rating)` / `MIN(goal, progress + ...)` are scalar in SQLite.
  // (Handled above by rewriteLeastGreatest.)

  // SQLite stores JSON numbers as numbers; text extraction needs a numeric cast
  // when compared to a number.
  out = out.replace(
    new RegExp(String.raw`${TEXT_EXTRACT}\s*(=|<>|!=|>=|<=|>|<)\s*(\d+(?:\.\d+)?)`, 'g'),
    (_m, expr: string, key: string, op: string, num: string) =>
      `${jsonNumeric(expr, key)} ${op} ${num}`,
  );

  // INSERT OR IGNORE → ON CONFLICT DO NOTHING.
  if (/\bINSERT\s+OR\s+IGNORE\b/i.test(out)) {
    out = out.replace(/\bINSERT\s+OR\s+IGNORE\b/gi, 'INSERT');
    out = appendBeforeReturning(out, ' ON CONFLICT DO NOTHING');
  }

  // The only INSERT OR REPLACE in the server is the concurrency sample, whose
  // primary key is `ts`.
  if (/\bINSERT\s+OR\s+REPLACE\b/i.test(out)) {
    out = out
      .replace(/\bINSERT\s+OR\s+REPLACE\b/gi, 'INSERT')
      .replace(
        /\)\s*(RETURNING\b[\s\S]*)?$/i,
        (_m, returning: string | undefined) =>
          `) ON CONFLICT (ts) DO UPDATE SET online = EXCLUDED.online, in_match = EXCLUDED.in_match, rooms = EXCLUDED.rooms${returning ?? ''}`,
      );
  }

  // PostgreSQL requires target-table qualification on the right-hand side of
  // ON CONFLICT DO UPDATE when the same name also exists in `excluded`:
  // `total_kills = total_kills + excluded.total_kills` is ambiguous there.
  out = qualifyUpsertTargets(out);

  // SQLite is case-insensitive for LIKE (ASCII); PostgreSQL's ILIKE matches.
  out = out.replace(/\bNOT\s+LIKE\b/gi, 'NOT ILIKE').replace(/\bLIKE\b/gi, 'ILIKE');

  // `rowid` is SQLite's implicit tiebreaker; ctid is PostgreSQL's physical one.
  out = out.replace(/\browid\b/gi, 'ctid');

  // SQLite's TIMESTAMP math uses INTEGER; PostgreSQL BIGINT arithmetic is fine,
  // but explicit CASTs need the wider type.
  out = out.replace(/\bAS\s+INTEGER\b/gi, 'AS BIGINT');
  out = out.replace(/\bAS\s+REAL\b/gi, 'AS DOUBLE PRECISION');

  // PostgreSQL folds unquoted aliases to lowercase; the TypeScript callers use
  // SQLite's original camelCase names (fromId, roomId, createdAt, ...).
  out = out.replace(/\bAS\s+([A-Za-z_][A-Za-z0-9_]*)/g, (m, alias: string) =>
    /[a-z][A-Z]/.test(alias) ? `AS "${alias}"` : m,
  );

  return out.trim();
}

function findTopLevelEquals(s: string): number {
  let depth = 0;
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === "'" || c === '"') {
      i = quoteEnd(s, i) + 1;
      continue;
    }
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === '=' && depth === 0 && s[i - 1] !== '>' && s[i - 1] !== '<' && s[i - 1] !== '!' && s[i - 1] !== '=') {
      return i;
    }
    i++;
  }
  return -1;
}

function qualifyUpsertTargets(sql: string): string {
  const insert = /INSERT\s+INTO\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/i.exec(sql);
  const update = /DO\s+UPDATE\s+SET\s+([\s\S]*?)(?=\bRETURNING\b|$)/i.exec(sql);
  if (!insert || !update) return sql;
  const table = insert[1];
  const columns = new Set(
    insert[2]
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean),
  );

  const qualify = (rhs: string): string => {
    let out = '';
    let i = 0;
    while (i < rhs.length) {
      const c = rhs[i];
      if (c === "'" || c === '"') {
        const end = quoteEnd(rhs, i);
        out += rhs.slice(i, end + 1);
        i = end + 1;
        continue;
      }
      if (/[A-Za-z_]/.test(c)) {
        let end = i + 1;
        while (end < rhs.length && /[A-Za-z0-9_]/.test(rhs[end])) end++;
        let next = end;
        while (next < rhs.length && /\s/.test(rhs[next])) next++;
        const prev = i > 0 ? rhs[i - 1] : '';
        const word = rhs.slice(i, end);
        const isFunction = rhs[next] === '(';
        if (
          columns.has(word) &&
          !isFunction &&
          prev !== '.' &&
          prev !== '@' &&
          prev !== '$' &&
          prev !== ':'
        ) {
          out += `${table}.${word}`;
        } else {
          out += word;
        }
        i = end;
        continue;
      }
      out += c;
      i++;
    }
    return out;
  };

  const assignments = splitArgs(update[1]).map((assignment) => {
    const eq = findTopLevelEquals(assignment);
    if (eq < 0) return assignment;
    return `${assignment.slice(0, eq)}=${qualify(assignment.slice(eq + 1))}`;
  });
  const start = update.index;
  const end = start + update[0].length;
  return `${sql.slice(0, start)}DO UPDATE SET ${assignments.join(',')}${sql.slice(end)}`;
}

function appendBeforeReturning(sql: string, clause: string): string {
  const trimmed = sql.trim().replace(/;+$/, '');
  const m = /\bRETURNING\b/i.exec(trimmed);
  if (m) {
    return `${trimmed.slice(0, m.index).trimEnd()}${clause} ${trimmed.slice(m.index)}`;
  }
  return `${trimmed}${clause}`;
}

/** DDL uses SQLite type names and AUTOINCREMENT. */
export function translateDdl(sql: string): string {
  return sql
    .replace(/INTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT/gi, 'BIGSERIAL PRIMARY KEY')
    .replace(/\bINTEGER\b/gi, 'BIGINT')
    .replace(/\bREAL\b/gi, 'DOUBLE PRECISION')
    .replace(/\bBLOB\b/gi, 'BYTEA');
}

/**
 * INSERTs get `RETURNING *` so the adapter can supply `lastInsertRowid` and an
 * accurate `changes` count, exactly like better-sqlite3.
 */
export function withInsertReturning(sql: string): string {
  if (!/^\s*INSERT\b/i.test(sql)) return sql;
  if (/\bRETURNING\b/i.test(sql)) return sql;
  return `${sql.trim().replace(/;+$/, '')} RETURNING *`;
}
