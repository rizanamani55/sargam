import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { dbAll, dataDir, isPostgres, tableExists } from '../db.mjs';

const TABLES = [
  'departments',
  'festival_settings',
  'admin_accounts',
  'import_batches',
  'events',
  'students',
  'individual_registrations',
  'teams',
  'team_members',
  'results',
  'result_history',
  'announcements',
  'announcement_reads',
  'audit',
  'registration_audit',
];

function serializeRow(row) {
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    if (Buffer.isBuffer(v) || v instanceof Uint8Array) {
      out[k] = { __bytes_b64: Buffer.from(v).toString('base64') };
    } else {
      out[k] = v;
    }
  }
  return out;
}

export async function runBackup(outPathArg = '') {
  const backupDir = resolve(dataDir, 'backups');
  mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outPath = outPathArg ? resolve(outPathArg) : resolve(backupDir, `sargam-backup-${stamp}.json`);

  const tables = {};
  const counts = {};
  for (const tbl of TABLES) {
    if (!(await tableExists(tbl))) {
      tables[tbl] = [];
      counts[tbl] = 0;
      continue;
    }
    const rows = await dbAll(`SELECT * FROM ${tbl}`);
    tables[tbl] = rows.map(serializeRow);
    counts[tbl] = rows.length;
  }

  const payload = {
    format: 'sargam-db-backup-v1',
    createdAt: new Date().toISOString(),
    engine: isPostgres ? 'postgres' : 'sqlite',
    counts,
    tables,
  };
  const jsonText = JSON.stringify(payload);
  const sha256 = createHash('sha256').update(jsonText).digest('hex');
  const signedBundle = JSON.stringify({ ...payload, sha256 }, null, 2);

  writeFileSync(outPath, signedBundle, 'utf8');
  return { outPath, engine: payload.engine, counts, sha256 };
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('backup-db.mjs')) {
  const res = await runBackup(process.argv[2] || '');
  console.log(`BACKUP_CREATED engine=${res.engine} file=${res.outPath} sha256=${res.sha256.slice(0, 12)}...`);
  console.log('COUNTS', JSON.stringify(res.counts));
  process.exit(0);
}
