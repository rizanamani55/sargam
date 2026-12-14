import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { dbAll, dbRun, dataDir, withTransaction } from '../db.mjs';
import { runBackup } from './backup-db.mjs';

function decodeVal(v) {
  if (v && typeof v === 'object' && typeof v.__bytes_b64 === 'string') {
    return Buffer.from(v.__bytes_b64, 'base64');
  }
  return v;
}

const backupDir = resolve(dataDir, 'backups');
let backupPath = process.argv[2] ? resolve(process.argv[2]) : '';

if (!backupPath) {
  let latest = null;
  try {
    const jsonFiles = readdirSync(backupDir)
      .filter((f) => f.startsWith('sargam-backup-') && f.endsWith('.json'))
      .map((f) => ({ name: f, mtime: statSync(resolve(backupDir, f)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    if (jsonFiles.length) latest = resolve(backupDir, jsonFiles[0].name);
  } catch {}
  if (!latest) {
    const created = await runBackup();
    backupPath = created.outPath;
  } else {
    backupPath = latest;
  }
}

const raw = JSON.parse(readFileSync(backupPath, 'utf8'));
assert.equal(raw.format, 'sargam-db-backup-v1', 'Invalid backup format');

const { sha256, ...body } = raw;
const computedHash = createHash('sha256').update(JSON.stringify(body)).digest('hex');
assert.equal(computedHash, sha256, 'Backup SHA-256 checksum mismatch');

const RESTORE_ORDER = [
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

const DELETE_ORDER = [...RESTORE_ORDER].reverse();

class RestoreDrillRollback extends Error {}

try {
  await withTransaction(async () => {
    // Delete & re-insert all backed-up rows cleanly inside a rolled-back transaction drill
    for (const tbl of DELETE_ORDER) {
      await dbRun(`DELETE FROM ${tbl}`);
    }
    for (const tbl of RESTORE_ORDER) {
      const rows = raw.tables[tbl] || [];
      for (const row of rows) {
        const cols = Object.keys(row);
        if (!cols.length) continue;
        const placeholders = cols.map(() => '?').join(', ');
        const vals = cols.map((c) => decodeVal(row[c]));
        await dbRun(`INSERT INTO ${tbl}(${cols.join(', ')}) VALUES(${placeholders})`, vals);
      }
      const restored = await dbAll(`SELECT count(*) AS n FROM ${tbl}`);
      assert.equal(Number(restored[0]?.n || 0), rows.length, `Restored count mismatch for ${tbl}`);
    }
    // Always roll back at the end of verification drill so live data stays untouched
    throw new RestoreDrillRollback('DRILL_COMPLETE');
  });
} catch (err) {
  if (!(err instanceof RestoreDrillRollback)) throw err;
}

console.log(`BACKUP_AND_RESTORE_DRILL_PASSED tables=${RESTORE_ORDER.length} events=${raw.counts.events ?? 0}`);
process.exit(0);
