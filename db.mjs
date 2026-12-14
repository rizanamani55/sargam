import { AsyncLocalStorage } from 'node:async_hooks';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { attachDatabasePool } from '@vercel/functions';

const root = dirname(fileURLToPath(import.meta.url));

function loadLocalEnvFile() {
  if (process.env.VERCEL || process.env.DATABASE_URL || process.env.POSTGRES_URL) return;
  const envPath = resolve(root, '.env.local');
  if (!existsSync(envPath)) return;
  try {
    const content = readFileSync(envPath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      if (!key || process.env[key] !== undefined) continue;
      let val = line.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      process.env[key] = val;
    }
  } catch {}
}

loadLocalEnvFile();

const connectionString = String(process.env.DATABASE_URL || process.env.POSTGRES_URL || '').trim();
export const isPostgres = Boolean(connectionString);

// Ensure Postgres BIGINT (COUNT) and NUMERIC (ROUND) map cleanly to JS numbers
pg.types.setTypeParser(20, (v) => (v === null ? null : Number(v)));
pg.types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));

const txStorage = new AsyncLocalStorage();

let pool = null;
let sqliteDb = null;

export const dataDir = resolve(process.env.SARGAM_DATA_DIR || process.env.DATA_DIR || resolve(root, '.data'));

if (isPostgres) {
  pool = new pg.Pool({
    connectionString,
    max: process.env.VERCEL ? 10 : 15,
    idleTimeoutMillis: 25000,
    connectionTimeoutMillis: 10000,
  });
  attachDatabasePool(pool);
}

async function getSqliteDb() {
  if (sqliteDb) return sqliteDb;
  mkdirSync(dataDir, { recursive: true });
  const { DatabaseSync } = await import('node:sqlite');
  sqliteDb = new DatabaseSync(resolve(dataDir, 'festival.sqlite'));
  return sqliteDb;
}

export function toPgSql(sql) {
  let out = '';
  let paramIdx = 0;
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inLineComment) {
      out += ch;
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      out += ch;
      if (ch === '*' && next === '/') {
        out += '/';
        i++;
        inBlockComment = false;
      }
      continue;
    }
    if (inSingle) {
      out += ch;
      if (ch === "'") {
        if (next === "'") {
          out += "'";
          i++;
        } else {
          inSingle = false;
        }
      }
      continue;
    }
    if (inDouble) {
      out += ch;
      if (ch === '"') {
        if (next === '"') {
          out += '"';
          i++;
        } else {
          inDouble = false;
        }
      }
      continue;
    }

    if (ch === '-' && next === '-') {
      inLineComment = true;
      out += '--';
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      out += '/*';
      i++;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      out += ch;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      out += ch;
      continue;
    }
    if (ch === '?') {
      paramIdx++;
      out += `$${paramIdx}`;
      continue;
    }
    out += ch;
  }
  return out;
}

export async function dbAll(sql, params = []) {
  if (isPostgres) {
    const store = txStorage.getStore();
    const target = store?.client || pool;
    const res = await target.query(toPgSql(sql), params);
    return res.rows;
  }
  const sdb = await getSqliteDb();
  return sdb.prepare(sql).all(...params);
}

export async function dbGet(sql, params = []) {
  if (isPostgres) {
    const rows = await dbAll(sql, params);
    return rows[0];
  }
  const sdb = await getSqliteDb();
  return sdb.prepare(sql).get(...params);
}

export async function dbRun(sql, params = []) {
  if (isPostgres) {
    const store = txStorage.getStore();
    const target = store?.client || pool;
    const res = await target.query(toPgSql(sql), params);
    return { changes: res.rowCount ?? 0, rows: res.rows };
  }
  const sdb = await getSqliteDb();
  return sdb.prepare(sql).run(...params);
}

export async function dbExec(sql) {
  if (isPostgres) {
    const store = txStorage.getStore();
    const target = store?.client || pool;
    await target.query(sql);
    return;
  }
  const sdb = await getSqliteDb();
  sdb.exec(sql);
}

export async function withTransaction(fn) {
  const existing = txStorage.getStore();
  if (isPostgres) {
    if (existing?.client) {
      const nextDepth = (existing.depth || 0) + 1;
      const sp = `sp_${nextDepth}`;
      await existing.client.query(`SAVEPOINT ${sp}`);
      try {
        const result = await txStorage.run({ client: existing.client, depth: nextDepth }, fn);
        await existing.client.query(`RELEASE SAVEPOINT ${sp}`);
        return result;
      } catch (err) {
        try {
          await existing.client.query(`ROLLBACK TO SAVEPOINT ${sp}`);
        } catch {}
        throw err;
      }
    }
    const client = await pool.connect();
    await client.query('BEGIN');
    try {
      const result = await txStorage.run({ client, depth: 0 }, fn);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {}
      throw err;
    } finally {
      client.release();
    }
  }

  const sdb = await getSqliteDb();
  if (existing?.sqlite) {
    const nextDepth = (existing.depth || 0) + 1;
    const sp = `sp_${nextDepth}`;
    sdb.exec(`SAVEPOINT ${sp}`);
    try {
      const result = await txStorage.run({ sqlite: true, depth: nextDepth }, fn);
      sdb.exec(`RELEASE SAVEPOINT ${sp}`);
      return result;
    } catch (err) {
      try {
        sdb.exec(`ROLLBACK TO SAVEPOINT ${sp}`);
      } catch {}
      throw err;
    }
  }

  sdb.exec('BEGIN IMMEDIATE');
  try {
    const result = await txStorage.run({ sqlite: true, depth: 0 }, fn);
    sdb.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      sdb.exec('ROLLBACK');
    } catch {}
    throw err;
  }
}

export async function advisoryLock(key) {
  if (!isPostgres) return;
  const store = txStorage.getStore();
  if (!store?.client) return;
  await store.client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [String(key)]);
}

export async function tableExists(tableName) {
  if (isPostgres) {
    const row = await dbGet(
      `SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ?`,
      [tableName]
    );
    return Boolean(row);
  }
  const row = await dbGet(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`, [tableName]);
  return Boolean(row);
}

export async function tableColumns(tableName) {
  if (isPostgres) {
    const rows = await dbAll(
      `SELECT column_name AS name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ? ORDER BY ordinal_position`,
      [tableName]
    );
    return rows.map((r) => r.name);
  }
  const sdb = await getSqliteDb();
  return sdb.prepare(`PRAGMA table_info(${tableName})`).all().map((c) => c.name);
}

export function sqlJsonName(colExpr = 'data') {
  return isPostgres ? `((${colExpr}::jsonb)->>'name')` : `json_extract(${colExpr}, '$.name')`;
}

export function sqlGroupConcatDistinct(expr) {
  return isPostgres ? `string_agg(DISTINCT (${expr}), ',')` : `group_concat(DISTINCT ${expr})`;
}
