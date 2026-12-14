import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { networkInterfaces } from 'node:os';
import { randomBytes, randomInt, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import * as XLSX from '@e965/xlsx';

const root = resolve(fileURLToPath(new URL('.', import.meta.url)));
const dataDir = resolve(process.env.SARGAM_DATA_DIR || process.env.DATA_DIR || resolve(root, '.data'));
await mkdir(dataDir, { recursive: true });
const db = new DatabaseSync(resolve(dataDir, 'festival.sqlite'));

db.exec(`
  PRAGMA busy_timeout = 5000;
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
`);

const transaction = (fn) => {
  db.exec('BEGIN IMMEDIATE');
  try {
    const value = fn();
    db.exec('COMMIT');
    return value;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
};

function tableColumns(tableName) {
  return db.prepare(`PRAGMA table_info(${tableName})`).all().map((c) => c.name);
}

function tableExists(tableName) {
  return Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(tableName)
  );
}

function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS departments (
      code TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      points REAL NOT NULL DEFAULT 0,
      individual_points REAL NOT NULL DEFAULT 0,
      group_points REAL NOT NULL DEFAULT 0,
      first_place INTEGER NOT NULL DEFAULT 0,
      second_place INTEGER NOT NULL DEFAULT 0,
      third_place INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS festival_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS admin_accounts (
      username TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      salt BLOB NOT NULL,
      password_hash BLOB NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS import_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filename TEXT NOT NULL,
      file_type TEXT NOT NULL,
      total_rows INTEGER NOT NULL DEFAULT 0,
      successful_count INTEGER NOT NULL DEFAULT 0,
      duplicate_count INTEGER NOT NULL DEFAULT 0,
      invalid_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      error_summary TEXT,
      imported_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      event_type TEXT NOT NULL DEFAULT 'Individual',
      competition_mode TEXT NOT NULL DEFAULT 'On-Stage',
      min_team_size INTEGER NOT NULL DEFAULT 1,
      max_team_size INTEGER NOT NULL DEFAULT 1,
      eligible_departments TEXT NOT NULL DEFAULT 'ALL',
      allow_cancel INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'Open',
      deadline TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id TEXT UNIQUE REFERENCES events(id),
      event TEXT NOT NULL,
      event_type TEXT NOT NULL DEFAULT 'Individual' CHECK (event_type IN ('Individual', 'Group')),
      status TEXT NOT NULL DEFAULT 'Published' CHECK (status IN ('Draft', 'Published')),
      placements TEXT NOT NULL DEFAULT '[]',
      winners TEXT NOT NULL DEFAULT '[]',
      department_allocations TEXT NOT NULL DEFAULT '[]',
      updated_by TEXT NOT NULL DEFAULT 'admin',
      published_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      published_at TEXT
    );
    CREATE TABLE IF NOT EXISTS result_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      result_id INTEGER NOT NULL REFERENCES results(id) ON DELETE CASCADE,
      event_id TEXT NOT NULL,
      event_name TEXT NOT NULL,
      action TEXT NOT NULL,
      admin_actor TEXT NOT NULL,
      status TEXT NOT NULL,
      snapshot TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS announcements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'general' CHECK (priority IN ('general', 'important', 'urgent')),
      status TEXT NOT NULL DEFAULT 'Published' CHECK (status IN ('Draft', 'Published')),
      attachment_url TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT 'Festival Administrator',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT '',
      published_at TEXT
    );
    CREATE TABLE IF NOT EXISTS audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action TEXT NOT NULL,
      entity TEXT NOT NULL,
      at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS registration_audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      registration_id TEXT NOT NULL,
      registration_kind TEXT NOT NULL CHECK (registration_kind IN ('individual', 'team')),
      event_id TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      action TEXT NOT NULL,
      details TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  // Migrate or create students table with internal id PK and unique 4-digit chess_number (1000-9999)
  if (!tableExists('students')) {
    db.exec(`
      CREATE TABLE students (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        chess_number INTEGER NOT NULL UNIQUE CHECK (chess_number BETWEEN 1000 AND 9999),
        admission TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        dob_salt BLOB NOT NULL,
        dob_hash BLOB NOT NULL,
        department TEXT NOT NULL,
        semester TEXT NOT NULL,
        contact TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'suspended')),
        verified INTEGER NOT NULL DEFAULT 1,
        import_batch_id INTEGER REFERENCES import_batches(id),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  } else {
    const cols = tableColumns('students');
    if (!cols.includes('id') || !cols.includes('chess_number')) {
      transaction(() => {
        db.exec(`
          CREATE TABLE students_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            chess_number INTEGER NOT NULL UNIQUE CHECK (chess_number BETWEEN 1000 AND 9999),
            admission TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            dob_salt BLOB NOT NULL,
            dob_hash BLOB NOT NULL,
            department TEXT NOT NULL,
            semester TEXT NOT NULL,
            contact TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'suspended')),
            verified INTEGER NOT NULL DEFAULT 1,
            import_batch_id INTEGER REFERENCES import_batches(id),
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
        `);
        const oldRows = db.prepare('SELECT * FROM students').all();
        const now = new Date().toISOString();
        const insert = db.prepare(`
          INSERT INTO students_new (
            chess_number, admission, name, dob_salt, dob_hash, department, semester,
            contact, status, verified, import_batch_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, ?, NULL, ?, ?)
        `);
        let nextChess = 1000;
        for (const row of oldRows) {
          if (nextChess > 9999) throw Error('Chess Number capacity exceeded during migration.');
          insert.run(
            nextChess++,
            row.admission,
            row.name,
            row.dob_salt,
            row.dob_hash,
            row.department,
            row.semester,
            row.verified ? 'active' : 'inactive',
            row.verified ? 1 : 0,
            now,
            now
          );
        }
        db.exec('DROP TABLE students; ALTER TABLE students_new RENAME TO students;');
      });
    }
  }

  // Ensure relational columns exist on events if upgrading an older database
  const eventCols = tableColumns('events');
  const addEventCols = [
    ['event_type', "TEXT NOT NULL DEFAULT 'Individual'"],
    ['competition_mode', "TEXT NOT NULL DEFAULT 'On-Stage'"],
    ['min_team_size', 'INTEGER NOT NULL DEFAULT 1'],
    ['max_team_size', 'INTEGER NOT NULL DEFAULT 1'],
    ['eligible_departments', "TEXT NOT NULL DEFAULT 'ALL'"],
    ['allow_cancel', 'INTEGER NOT NULL DEFAULT 1'],
    ['status', "TEXT NOT NULL DEFAULT 'Open'"],
    ['deadline', "TEXT NOT NULL DEFAULT ''"],
  ];
  for (const [col, def] of addEventCols) {
    if (!eventCols.includes(col)) {
      db.exec(`ALTER TABLE events ADD COLUMN ${col} ${def}`);
    }
  }

  // Create relational registration tables
  db.exec(`
    CREATE TABLE IF NOT EXISTS individual_registrations (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id),
      student_id INTEGER NOT NULL REFERENCES students(id),
      chess_number INTEGER NOT NULL CHECK (chess_number BETWEEN 1000 AND 9999),
      status TEXT NOT NULL DEFAULT 'Confirmed' CHECK (status IN ('Confirmed', 'Cancelled')),
      registered_at TEXT NOT NULL,
      cancelled_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_ind_reg_active
      ON individual_registrations(event_id, student_id) WHERE status = 'Confirmed';

    CREATE TABLE IF NOT EXISTS teams (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id),
      team_name TEXT NOT NULL,
      leader_student_id INTEGER NOT NULL REFERENCES students(id),
      leader_chess_number INTEGER NOT NULL CHECK (leader_chess_number BETWEEN 1000 AND 9999),
      status TEXT NOT NULL DEFAULT 'Confirmed' CHECK (status IN ('Confirmed', 'Cancelled')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      cancelled_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_team_name_active
      ON teams(event_id, lower(team_name)) WHERE status = 'Confirmed';

    CREATE TABLE IF NOT EXISTS team_members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      event_id TEXT NOT NULL REFERENCES events(id),
      student_id INTEGER NOT NULL REFERENCES students(id),
      chess_number INTEGER NOT NULL CHECK (chess_number BETWEEN 1000 AND 9999),
      role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('leader', 'member')),
      status TEXT NOT NULL DEFAULT 'Confirmed' CHECK (status IN ('Confirmed', 'Cancelled')),
      added_at TEXT NOT NULL,
      UNIQUE(team_id, student_id)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_team_member_event_active
      ON team_members(event_id, student_id) WHERE status = 'Confirmed';
  `);

  // Safe transactional migration from 3-digit (100-999) to 4-digit (1000-9999) Chess Numbers
  const studentsDdl = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='students'").get()?.sql || '';
  const indDdl = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='individual_registrations'").get()?.sql || '';
  const teamsDdl = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='teams'").get()?.sql || '';
  const membersDdl = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='team_members'").get()?.sql || '';
  const hasInvalidRange = Boolean(
    db.prepare('SELECT 1 FROM students WHERE chess_number < 1000 OR chess_number > 9999 LIMIT 1').get()
  );
  if (
    hasInvalidRange ||
    studentsDdl.includes('100 AND 999') ||
    indDdl.includes('100 AND 999') ||
    teamsDdl.includes('100 AND 999') ||
    membersDdl.includes('100 AND 999')
  ) {
    db.exec('PRAGMA foreign_keys = OFF;');
    try {
      transaction(() => {
        const existingStudents = db.prepare('SELECT * FROM students ORDER BY id ASC').all();
        const used4 = new Set();
        const studentMap = new Map();
        for (const st of existingStudents) {
          if (
            Number.isInteger(st.chess_number) &&
            st.chess_number >= 1000 &&
            st.chess_number <= 9999 &&
            !used4.has(st.chess_number)
          ) {
            used4.add(st.chess_number);
            studentMap.set(st.id, { oldChess: st.chess_number, newChess: st.chess_number });
          }
        }
        const pool = [];
        for (let n = 1000; n <= 9999; n++) {
          if (!used4.has(n)) pool.push(n);
        }
        for (let i = pool.length - 1; i > 0; i--) {
          const j = randomInt(0, i + 1);
          [pool[i], pool[j]] = [pool[j], pool[i]];
        }
        let migratedCount = 0;
        for (const st of existingStudents) {
          if (!studentMap.has(st.id)) {
            if (pool.length === 0) throw Error('4-digit Chess Number capacity exceeded during migration.');
            const newChess = pool.pop();
            used4.add(newChess);
            studentMap.set(st.id, { oldChess: st.chess_number, newChess });
            migratedCount++;
          }
        }

        db.exec(`
          CREATE TABLE students_v4 (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            chess_number INTEGER NOT NULL UNIQUE CHECK (chess_number BETWEEN 1000 AND 9999),
            admission TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL,
            dob_salt BLOB NOT NULL,
            dob_hash BLOB NOT NULL,
            department TEXT NOT NULL,
            semester TEXT NOT NULL,
            contact TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'suspended')),
            verified INTEGER NOT NULL DEFAULT 1,
            import_batch_id INTEGER REFERENCES import_batches(id),
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
        `);
        const now = new Date().toISOString();
        const insSt = db.prepare(`
          INSERT INTO students_v4 (
            id, chess_number, admission, name, dob_salt, dob_hash, department, semester,
            contact, status, verified, import_batch_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const st of existingStudents) {
          const mapped = studentMap.get(st.id);
          insSt.run(
            st.id,
            mapped.newChess,
            st.admission,
            st.name,
            st.dob_salt,
            st.dob_hash,
            st.department,
            st.semester,
            st.contact || '',
            st.status || 'active',
            st.verified ? 1 : 0,
            st.import_batch_id ?? null,
            st.created_at || now,
            now
          );
        }
        db.exec('DROP TABLE students; ALTER TABLE students_v4 RENAME TO students;');

        const oldInd = db.prepare('SELECT * FROM individual_registrations').all();
        db.exec(`
          CREATE TABLE individual_registrations_v4 (
            id TEXT PRIMARY KEY,
            event_id TEXT NOT NULL REFERENCES events(id),
            student_id INTEGER NOT NULL REFERENCES students(id),
            chess_number INTEGER NOT NULL CHECK (chess_number BETWEEN 1000 AND 9999),
            status TEXT NOT NULL DEFAULT 'Confirmed' CHECK (status IN ('Confirmed', 'Cancelled')),
            registered_at TEXT NOT NULL,
            cancelled_at TEXT
          );
        `);
        const insInd = db.prepare(`
          INSERT INTO individual_registrations_v4(id, event_id, student_id, chess_number, status, registered_at, cancelled_at)
          VALUES(?, ?, ?, ?, ?, ?, ?)
        `);
        for (const r of oldInd) {
          const newChess = studentMap.get(r.student_id)?.newChess ?? r.chess_number;
          insInd.run(r.id, r.event_id, r.student_id, newChess, r.status, r.registered_at, r.cancelled_at ?? null);
        }
        db.exec('DROP TABLE individual_registrations; ALTER TABLE individual_registrations_v4 RENAME TO individual_registrations;');
        db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_ind_reg_active ON individual_registrations(event_id, student_id) WHERE status = 'Confirmed';");

        const oldTeams = db.prepare('SELECT * FROM teams').all();
        db.exec(`
          CREATE TABLE teams_v4 (
            id TEXT PRIMARY KEY,
            event_id TEXT NOT NULL REFERENCES events(id),
            team_name TEXT NOT NULL,
            leader_student_id INTEGER NOT NULL REFERENCES students(id),
            leader_chess_number INTEGER NOT NULL CHECK (leader_chess_number BETWEEN 1000 AND 9999),
            status TEXT NOT NULL DEFAULT 'Confirmed' CHECK (status IN ('Confirmed', 'Cancelled')),
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            cancelled_at TEXT
          );
        `);
        const insTeam = db.prepare(`
          INSERT INTO teams_v4(id, event_id, team_name, leader_student_id, leader_chess_number, status, created_at, updated_at, cancelled_at)
          VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const t of oldTeams) {
          const newChess = studentMap.get(t.leader_student_id)?.newChess ?? t.leader_chess_number;
          insTeam.run(t.id, t.event_id, t.team_name, t.leader_student_id, newChess, t.status, t.created_at, t.updated_at, t.cancelled_at ?? null);
        }
        db.exec('DROP TABLE teams; ALTER TABLE teams_v4 RENAME TO teams;');
        db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_team_name_active ON teams(event_id, lower(team_name)) WHERE status = 'Confirmed';");

        const oldMembers = db.prepare('SELECT * FROM team_members').all();
        db.exec(`
          CREATE TABLE team_members_v4 (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
            event_id TEXT NOT NULL REFERENCES events(id),
            student_id INTEGER NOT NULL REFERENCES students(id),
            chess_number INTEGER NOT NULL CHECK (chess_number BETWEEN 1000 AND 9999),
            role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('leader', 'member')),
            status TEXT NOT NULL DEFAULT 'Confirmed' CHECK (status IN ('Confirmed', 'Cancelled')),
            added_at TEXT NOT NULL,
            UNIQUE(team_id, student_id)
          );
        `);
        const insMem = db.prepare(`
          INSERT INTO team_members_v4(id, team_id, event_id, student_id, chess_number, role, status, added_at)
          VALUES(?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const m of oldMembers) {
          const newChess = studentMap.get(m.student_id)?.newChess ?? m.chess_number;
          insMem.run(m.id, m.team_id, m.event_id, m.student_id, newChess, m.role, m.status, m.added_at);
        }
        db.exec('DROP TABLE team_members; ALTER TABLE team_members_v4 RENAME TO team_members;');
        db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_team_member_event_active ON team_members(event_id, student_id) WHERE status = 'Confirmed';");

        const fkViolations = db.prepare('PRAGMA foreign_key_check').all();
        if (fkViolations.length) throw Error('Foreign key check failed after 4-digit Chess migration.');

        db.prepare('INSERT INTO audit(action, entity, at) VALUES(?, ?, ?)').run(
          'chess_4digit_migration',
          `${migratedCount} students migrated to 4-digit Chess Numbers (1000–9999); ${oldInd.length} ind regs & ${oldTeams.length} teams updated`,
          now
        );
      });
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  // Ensure results table has relational columns (event_id, status, placements, etc.)
  const resultsCols = tableColumns('results');
  if (!resultsCols.includes('event_id') || !resultsCols.includes('placements')) {
    transaction(() => {
      const oldResults = db.prepare('SELECT * FROM results').all();
      const now = new Date().toISOString();
      db.exec(`
        CREATE TABLE results_v2 (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          event_id TEXT UNIQUE REFERENCES events(id),
          event TEXT NOT NULL,
          event_type TEXT NOT NULL DEFAULT 'Individual' CHECK (event_type IN ('Individual', 'Group')),
          status TEXT NOT NULL DEFAULT 'Published' CHECK (status IN ('Draft', 'Published')),
          placements TEXT NOT NULL DEFAULT '[]',
          winners TEXT NOT NULL DEFAULT '[]',
          department_allocations TEXT NOT NULL DEFAULT '[]',
          updated_by TEXT NOT NULL DEFAULT 'admin',
          published_by TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          published_at TEXT
        );
      `);
      const ins = db.prepare(`
        INSERT INTO results_v2 (id, event_id, event, event_type, status, placements, winners, department_allocations, updated_by, published_by, created_at, updated_at, published_at)
        VALUES (?, ?, ?, ?, 'Published', '[]', ?, '[]', 'admin', 'admin', ?, ?, ?)
      `);
      for (const r of oldResults) {
        const evRow = db.prepare("SELECT id, event_type FROM events WHERE json_extract(data, '$.name') = ?").get(r.event);
        ins.run(r.id, evRow?.id ?? null, r.event, evRow?.event_type || 'Individual', r.winners, r.published_at || now, r.published_at || now, r.published_at || now);
      }
      db.exec('DROP TABLE results; ALTER TABLE results_v2 RENAME TO results;');
    });
  }

  // Upgrade departments table with individual_points & group_points
  const deptCols = tableColumns('departments');
  if (!deptCols.includes('individual_points')) {
    db.exec('ALTER TABLE departments ADD COLUMN individual_points REAL NOT NULL DEFAULT 0');
  }
  if (!deptCols.includes('group_points')) {
    db.exec('ALTER TABLE departments ADD COLUMN group_points REAL NOT NULL DEFAULT 0');
  }

  // Upgrade announcements table with priority, status, attachment_url, created_by, updated_at, published_at
  const annCols = tableColumns('announcements');
  const addAnnCols = [
    ['priority', "TEXT NOT NULL DEFAULT 'general'"],
    ['status', "TEXT NOT NULL DEFAULT 'Published'"],
    ['attachment_url', "TEXT NOT NULL DEFAULT ''"],
    ['created_by', "TEXT NOT NULL DEFAULT 'Festival Administrator'"],
    ['updated_at', "TEXT NOT NULL DEFAULT ''"],
    ['published_at', 'TEXT'],
  ];
  for (const [col, def] of addAnnCols) {
    if (!annCols.includes(col)) {
      db.exec(`ALTER TABLE announcements ADD COLUMN ${col} ${def}`);
    }
  }
  db.exec(`
    UPDATE announcements SET updated_at = created_at WHERE length(trim(updated_at)) = 0;
    UPDATE announcements SET published_at = created_at WHERE status = 'Published' AND published_at IS NULL;
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS announcement_reads (
      student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      announcement_id INTEGER NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
      read_at TEXT NOT NULL,
      dismissed_at TEXT,
      PRIMARY KEY (student_id, announcement_id)
    );
    CREATE INDEX IF NOT EXISTS idx_results_status ON results(status);
    CREATE INDEX IF NOT EXISTS idx_announcements_status_pub ON announcements(status, published_at DESC);
    CREATE INDEX IF NOT EXISTS idx_reg_ind_event_status ON individual_registrations(event_id, status);
    CREATE INDEX IF NOT EXISTS idx_teams_event_status ON teams(event_id, status);
  `);

  // Upgrade teams table with team department_code (backfilled from leader's department; preserves historical rows)
  const teamCols = tableColumns('teams');
  if (!teamCols.includes('department_code')) {
    db.exec("ALTER TABLE teams ADD COLUMN department_code TEXT NOT NULL DEFAULT ''");
  }
  db.exec(`
    UPDATE teams
    SET department_code = COALESCE(
      (SELECT upper(trim(s.department)) FROM students s WHERE s.id = teams.leader_student_id),
      ''
    )
    WHERE length(trim(department_code)) = 0;
  `);

  db.prepare(
    "INSERT OR IGNORE INTO festival_settings(key, value, updated_at) VALUES('group_scoring_policy', ?, ?)"
  ).run('split_equally', new Date().toISOString());
}

initDatabase();

const TEAM_DEPT_MISMATCH_MSG =
  'Department mismatch! All members of a group must belong to the same department as the team leader.';

const normalizeDeptCode = (val) => String(val || '').trim().toUpperCase();

function validateSameDepartmentTeam(leader, teammateRecords = []) {
  const leaderDept = normalizeDeptCode(leader?.department);
  if (!leaderDept) {
    throw Error('Team leader does not have a valid department assigned in the student roster.');
  }
  for (const st of teammateRecords) {
    const memberDept = normalizeDeptCode(st?.department);
    if (!memberDept || memberDept !== leaderDept) {
      throw Error(TEAM_DEPT_MISMATCH_MSG);
    }
  }
  return leaderDept;
}

function formatIsoCalendarShort(isoDay) {
  const m = String(isoDay || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const valid = validCalendarDate(m[1], m[2], m[3]);
  if (!valid) return '';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${m[3]} ${months[Number(m[2]) - 1]}`;
}

function normalizeEventObject(raw, existing = null) {
  const type = raw.type === 'Group' ? 'Group' : 'Individual';
  const mode = raw.mode === 'Off-Stage' ? 'Off-Stage' : 'On-Stage';
  let minTeamSize = 1;
  let maxTeamSize = 1;
  if (type === 'Group') {
    minTeamSize = Number(raw.minTeamSize ?? existing?.minTeamSize ?? 2);
    maxTeamSize = Number(raw.maxTeamSize ?? existing?.maxTeamSize ?? 8);
    if (!Number.isInteger(minTeamSize) || minTeamSize < 2) minTeamSize = 2;
    if (!Number.isInteger(maxTeamSize) || maxTeamSize < minTeamSize) {
      maxTeamSize = Math.max(minTeamSize, 8);
    }
  }
  const eligibleRaw = String(raw.eligible ?? raw.eligibleDepartments ?? existing?.eligible ?? 'All departments').trim();
  const eligible =
    !eligibleRaw || /^all\s+departments?$/i.test(eligibleRaw) || eligibleRaw.toUpperCase() === 'ALL'
      ? 'All departments'
      : eligibleRaw;
  const allowCancel = raw.allowCancel === false || raw.allowCancel === 0 || raw.allowCancel === 'false' ? false : true;
  const rules = Array.isArray(raw.rules)
    ? raw.rules.map((x) => String(x || '').trim()).filter(Boolean)
    : typeof raw.rules === 'string'
      ? raw.rules
          .split(/\r?\n/)
          .map((x) => x.trim())
          .filter(Boolean)
      : existing?.rules?.length
        ? existing.rules
        : [];
  const day = String(raw.day ?? existing?.day ?? '').trim();
  const dateDisplay = formatIsoCalendarShort(day) || String(raw.date ?? existing?.date ?? 'TBD').trim() || 'TBD';
  const eventObj = {
    id: String(raw.id || existing?.id || randomUUID()),
    name: String(raw.name || existing?.name || '').trim(),
    type,
    mode,
    date: dateDisplay,
    day,
    venue: String(raw.venue ?? existing?.venue ?? 'Venue to be confirmed').trim() || 'Venue to be confirmed',
    deadline: String(raw.deadline ?? existing?.deadline ?? '').trim(),
    status: ['Draft', 'Open', 'Closed', 'Completed'].includes(raw.status)
      ? raw.status
      : existing?.status || 'Draft',
    icon: String(raw.icon || existing?.icon || (type === 'Group' ? '◉' : '✳')),
    desc: String(raw.desc ?? existing?.desc ?? '').trim(),
    eligible,
    allowCancel,
    rules,
  };
  if (type === 'Group') {
    eventObj.minTeamSize = minTeamSize;
    eventObj.maxTeamSize = maxTeamSize;
  }
  return eventObj;
}

function saveEventRow(ev) {
  const norm = normalizeEventObject(ev);
  const eligibleCol =
    !norm.eligible || /^all\s+departments?$/i.test(norm.eligible) || norm.eligible.toUpperCase() === 'ALL'
      ? 'ALL'
      : norm.eligible
          .split(/[,;|]+/)
          .map((x) => x.trim().toUpperCase())
          .filter(Boolean)
          .join(',');
  db.prepare(`
    INSERT INTO events (id, data, event_type, competition_mode, min_team_size, max_team_size, eligible_departments, allow_cancel, status, deadline)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      data = excluded.data,
      event_type = excluded.event_type,
      competition_mode = excluded.competition_mode,
      min_team_size = excluded.min_team_size,
      max_team_size = excluded.max_team_size,
      eligible_departments = excluded.eligible_departments,
      allow_cancel = excluded.allow_cancel,
      status = excluded.status,
      deadline = excluded.deadline
  `).run(
    norm.id,
    JSON.stringify(norm),
    norm.type,
    norm.mode,
    norm.type === 'Group' ? norm.minTeamSize : 1,
    norm.type === 'Group' ? norm.maxTeamSize : 1,
    eligibleCol || 'ALL',
    norm.allowCancel ? 1 : 0,
    norm.status,
    norm.deadline
  );
  return norm;
}

// Sync existing event JSON rows into relational columns
for (const row of db.prepare('SELECT id, data FROM events').all()) {
  try {
    saveEventRow(JSON.parse(row.data));
  } catch {}
}

const seed = JSON.parse(await readFile(resolve(root, 'seed.json'), 'utf8'));
if (db.prepare('SELECT count(*) n FROM events').get().n === 0 && Array.isArray(seed.events)) {
  for (const event of seed.events) saveEventRow(event);
}
const catalogSyncKey = 'catalog_sync_2026_12_15_v1';
if (!db.prepare('SELECT 1 FROM festival_settings WHERE key = ?').get(catalogSyncKey) && Array.isArray(seed.events) && seed.events.length > 0) {
  transaction(() => {
    if (tableExists('result_history')) db.exec('DELETE FROM result_history;');
    if (tableExists('results')) db.exec('DELETE FROM results;');
    if (tableExists('team_members')) db.exec('DELETE FROM team_members;');
    if (tableExists('teams')) db.exec('DELETE FROM teams;');
    if (tableExists('individual_registrations')) db.exec('DELETE FROM individual_registrations;');
    if (tableExists('registrations')) db.exec('DELETE FROM registrations;');
    if (tableExists('registration_audit')) db.exec('DELETE FROM registration_audit;');
    db.exec('DELETE FROM events;');
    for (const event of seed.events) saveEventRow(event);
    db.prepare(
      'INSERT OR REPLACE INTO festival_settings(key, value, updated_at) VALUES(?, ?, ?)'
    ).run(catalogSyncKey, JSON.stringify({ count: seed.events.length }), new Date().toISOString());
  });
}
if (db.prepare('SELECT count(*) n FROM departments').get().n === 0 && Array.isArray(seed.depts)) {
  const put = db.prepare(
    'INSERT INTO departments(code, name, points, first_place, second_place, third_place) VALUES(?, ?, ?, ?, ?, ?)'
  );
  for (const d of seed.depts) put.run(d.code, d.name, d.points, d.first, d.second, d.third);
}
if (db.prepare('SELECT count(*) n FROM results').get().n === 0 && Array.isArray(seed.results)) {
  const put = db.prepare('INSERT INTO results(event, winners, published_at) VALUES(?, ?, ?)');
  for (const r of seed.results) put.run(r.event, JSON.stringify(r.winners), new Date().toISOString());
}
if (db.prepare('SELECT count(*) n FROM announcements').get().n === 0) {
  const now = new Date().toISOString();
  const put = db.prepare(
    "INSERT INTO announcements(title, content, priority, status, attachment_url, created_by, created_at, updated_at, published_at) VALUES(?, ?, ?, 'Published', '', 'Festival Administrator', ?, ?, ?)"
  );
  put.run(
    'Registration is open',
    'Explore festival events and find a competition that feels like yours.',
    'general',
    now,
    now,
    now
  );
  put.run(
    'Welcome to the festival',
    'Five days, many forms of expression. We cannot wait to see what the campus creates together.',
    'important',
    now,
    now,
    now
  );
}

const liveClients = new Set();
let liveVersion = 1;

function broadcastLiveUpdate(type, payload = {}) {
  liveVersion++;
  const msg = `event: live_update\ndata: ${JSON.stringify({
    type,
    version: liveVersion,
    at: new Date().toISOString(),
    ...payload,
  })}\n\n`;
  for (const res of liveClients) {
    try {
      res.write(msg);
    } catch {
      liveClients.delete(res);
    }
  }
}

const sessions = new Map();
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.json': 'application/json; charset=utf-8',
};

const json = (res, status, value, headers = {}) => {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...headers,
  });
  res.end(JSON.stringify(value));
};

async function body(req, limit = 12_000_000) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw Object.assign(Error('Request is too large.'), { status: 413 });
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

async function jsonBody(req) {
  try {
    return JSON.parse((await body(req, 2_000_000)).toString('utf8') || '{}');
  } catch (e) {
    if (e.status) throw e;
    throw Object.assign(Error('Invalid request body.'), { status: 400 });
  }
}

function validCalendarDate(y, m, d) {
  const year = Number(y);
  const month = Number(m);
  const day = Number(d);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return '';
  if (year < 1950 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return '';
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return '';
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function normalizeDob(value) {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'number' && Number.isFinite(value) && value > 1000 && value < 80000) {
    const dt = new Date(Date.UTC(1899, 11, 30) + Math.round(value) * 86400000);
    return validCalendarDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  }
  const s = String(value).trim();
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const num = Number(s);
    if (num > 1000 && num < 80000) {
      const dt = new Date(Date.UTC(1899, 11, 30) + Math.round(num) * 86400000);
      return validCalendarDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
    }
  }
  let m;
  if ((m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/))) {
    return validCalendarDate(m[3], m[2], m[1]);
  }
  if ((m = s.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[T\s].*)?$/))) {
    return validCalendarDate(m[1], m[2], m[3]);
  }
  return '';
}

function parseChessNumber(value) {
  const s = String(value ?? '').trim();
  if (!/^[1-9][0-9]{3}$/.test(s)) return null;
  const n = Number(s);
  return Number.isInteger(n) && n >= 1000 && n <= 9999 ? n : null;
}

function isDeadlinePassed(deadline) {
  const s = String(deadline || '').trim();
  if (!s || s.toUpperCase() === 'TBD') return false;
  let m;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) {
    const end = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59, 999).getTime();
    return Number.isFinite(end) && end < Date.now();
  }
  const parsed = Date.parse(s);
  if (!Number.isFinite(parsed)) return false;
  const dt = new Date(parsed);
  dt.setHours(23, 59, 59, 999);
  return dt.getTime() < Date.now();
}

function cookieSession(req) {
  const token = (req.headers.cookie || '')
    .split(';')
    .map((x) => x.trim())
    .find((x) => x.startsWith('sct_session='))
    ?.slice(12);
  return token ? sessions.get(token) : null;
}

function setSession(res, session) {
  const token = randomBytes(32).toString('hex');
  sessions.set(token, session);
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader(
    'set-cookie',
    `sct_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=28800${secure}`
  );
}

function requireRole(req, role) {
  const s = cookieSession(req);
  if (!s || s.role !== role) {
    throw Object.assign(Error('Please sign in to continue.'), { status: 401 });
  }
  if (role === 'student') {
    const st = db
      .prepare('SELECT id, chess_number, admission, name, department, semester, contact, status, verified FROM students WHERE id = ?')
      .get(s.studentId);
    if (!st || st.status !== 'active' || !st.verified) {
      throw Object.assign(Error('Your student account is inactive or unavailable.'), { status: 403 });
    }
    s.profile = {
      id: st.id,
      chessNumber: st.chess_number,
      admission: st.admission,
      name: st.name,
      department: st.department,
      semester: st.semester,
      contact: st.contact || '',
      status: st.status,
    };
  }
  return s;
}

function syncRosterDepartments() {
  for (const row of db
    .prepare('SELECT DISTINCT department FROM students WHERE length(trim(department)) > 0')
    .all()) {
    const code = row.department.trim().toUpperCase();
    db.prepare('INSERT OR IGNORE INTO departments(code, name) VALUES(?, ?)').run(code, code);
  }
}

function audit(action, entity) {
  db.prepare('INSERT INTO audit(action, entity, at) VALUES(?, ?, ?)').run(
    action,
    entity,
    new Date().toISOString()
  );
}

function regAudit(registrationId, kind, eventId, actorRole, actorId, action, details) {
  db.prepare(
    `INSERT INTO registration_audit(registration_id, registration_kind, event_id, actor_role, actor_id, action, details, created_at)
     VALUES(?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    registrationId,
    kind,
    eventId,
    actorRole,
    String(actorId),
    action,
    typeof details === 'string' ? details : JSON.stringify(details),
    new Date().toISOString()
  );
}

function getGroupScoringPolicy() {
  const row = db.prepare("SELECT value FROM festival_settings WHERE key = 'group_scoring_policy'").get();
  const val = row?.value;
  return ['split_equally', 'each_represented_department', 'team_leader_department'].includes(val)
    ? val
    : 'split_equally';
}

function roundPoints(val) {
  return Math.round((Number(val) || 0) * 100) / 100;
}

function computeAllocationsForPlacements(eventType, placements, policy) {
  const deptMap = new Map();
  const add = (deptCode, pos, pts) => {
    const code = String(deptCode || '').trim().toUpperCase();
    if (!code) return;
    const cur = deptMap.get(code) || {
      department: code,
      points: 0,
      individualPoints: 0,
      groupPoints: 0,
      first: 0,
      second: 0,
      third: 0,
    };
    cur.points = roundPoints(cur.points + pts);
    if (eventType === 'Individual') cur.individualPoints = roundPoints(cur.individualPoints + pts);
    else cur.groupPoints = roundPoints(cur.groupPoints + pts);
    if (pos === 1) cur.first += 1;
    else if (pos === 2) cur.second += 1;
    else if (pos === 3) cur.third += 1;
    deptMap.set(code, cur);
  };

  for (const p of placements || []) {
    const pts = Number(p.points || 0);
    const pos = Number(p.position || 1);
    if (eventType === 'Individual') {
      add(p.department || p.scoringDepartment, pos, pts);
    } else {
      const depts =
        Array.isArray(p.departments) && p.departments.length
          ? [...new Set(p.departments.map((d) => String(d).trim().toUpperCase()).filter(Boolean))]
          : [String(p.scoringDepartment || '').trim().toUpperCase()].filter(Boolean);
      if (!depts.length) continue;

      if (depts.length === 1) {
        add(p.teamDepartment || p.scoringDepartment || depts[0], pos, pts);
      } else if (policy === 'team_leader_department') {
        add(p.scoringDepartment || depts[0], pos, pts);
      } else if (policy === 'each_represented_department') {
        for (const d of depts) add(d, pos, pts);
      } else {
        // Historical mixed-department team: preserve split_equally attribution
        const share = roundPoints(pts / depts.length);
        for (const d of depts) add(d, pos, share);
      }
    }
  }
  return [...deptMap.values()];
}

function computeRankMapFromScores(scoreMap, allCodes) {
  const arr = allCodes
    .map((code) => {
      const s = scoreMap.get(code) || { ind: 0, grp: 0, tot: 0 };
      return { code, ind: roundPoints(s.ind), grp: roundPoints(s.grp), tot: roundPoints(s.tot) };
    })
    .sort((a, b) => b.tot - a.tot || b.ind - a.ind || b.grp - a.grp || a.code.localeCompare(b.code));
  let rank = 0;
  let lastTot = null;
  const ranks = new Map();
  arr.forEach((d, idx) => {
    if (idx === 0 || d.tot !== lastTot) rank = idx + 1;
    lastTot = d.tot;
    ranks.set(d.code, rank);
  });
  return ranks;
}

function getLeaderboardData() {
  const policy = getGroupScoringPolicy();
  const published = db
    .prepare(
      "SELECT id, event_id, event, event_type, placements, published_at, created_at FROM results WHERE status = 'Published' ORDER BY COALESCE(published_at, created_at) DESC, id DESC"
    )
    .all();

  const deptRows = db
    .prepare(
      `SELECT d.code, d.name, d.points, d.individual_points individualPoints, d.group_points groupPoints,
              d.first_place first, d.second_place second, d.third_place third,
              (SELECT count(*) FROM students s WHERE upper(s.department) = upper(d.code)) students
       FROM departments d`
    )
    .all();

  const allDeptCodes = deptRows.map((d) => String(d.code).trim().toUpperCase());
  const contributionsByDept = new Map();
  const recentTsByDept = new Map();

  for (const row of published) {
    const placements = JSON.parse(row.placements || '[]');
    const pubAt = row.published_at || row.created_at || null;
    for (const p of placements) {
      const pts = Number(p.points || 0);
      if (row.event_type === 'Individual') {
        const d = String(p.department || p.scoringDepartment || '').trim().toUpperCase();
        if (!d) continue;
        if (pubAt && !recentTsByDept.has(d)) recentTsByDept.set(d, pubAt);
        const list = contributionsByDept.get(d) || [];
        list.push({
          eventId: row.event_id,
          eventName: row.event,
          eventType: 'Individual',
          position: p.position,
          label: p.label,
          winnerLabel: `${p.studentName} (#${p.chessNumber})`,
          points: pts,
          publishedAt: pubAt,
        });
        contributionsByDept.set(d, list);
      } else {
        const depts =
          Array.isArray(p.departments) && p.departments.length
            ? [...new Set(p.departments.map((x) => String(x).trim().toUpperCase()).filter(Boolean))]
            : [String(p.scoringDepartment || '').trim().toUpperCase()].filter(Boolean);
        let targets = [];
        if (depts.length === 1) {
          targets = [[p.teamDepartment || p.scoringDepartment || depts[0], pts]];
        } else if (policy === 'team_leader_department') {
          targets = [[p.scoringDepartment || depts[0], pts]];
        } else if (policy === 'each_represented_department') {
          targets = depts.map((d) => [d, pts]);
        } else {
          const share = roundPoints(pts / Math.max(1, depts.length));
          targets = depts.map((d) => [d, share]);
        }
        for (const [d, awarded] of targets) {
          if (!d) continue;
          if (pubAt && !recentTsByDept.has(d)) recentTsByDept.set(d, pubAt);
          const list = contributionsByDept.get(d) || [];
          list.push({
            eventId: row.event_id,
            eventName: row.event,
            eventType: 'Group',
            position: p.position,
            label: p.label,
            winnerLabel: `${p.teamName}${depts.length > 1 ? ` (${depts.join('/')})` : ''}`,
            points: awarded,
            publishedAt: pubAt,
          });
          contributionsByDept.set(d, list);
        }
      }
    }
  }

  // Chronological replay of published results for genuine festival rank movement & timeline
  const publishedAsc = [...published].reverse();
  const cumulativeScores = new Map();
  const prevScores = new Map();
  const rankTimelineByDept = new Map();
  let previousRankMap = null;
  let lastRankMap = null;

  for (let i = 0; i < publishedAsc.length; i++) {
    const row = publishedAsc[i];
    const placements = JSON.parse(row.placements || '[]');
    const allocs = computeAllocationsForPlacements(row.event_type, placements, policy);
    const isLast = i === publishedAsc.length - 1;
    if (isLast && i > 0) {
      previousRankMap = computeRankMapFromScores(cumulativeScores, allDeptCodes);
    }
    if (isLast) {
      for (const [c, v] of cumulativeScores.entries()) prevScores.set(c, v.tot);
    }
    for (const a of allocs) {
      const code = String(a.department || '').trim().toUpperCase();
      if (!code) continue;
      const cur = cumulativeScores.get(code) || { ind: 0, grp: 0, tot: 0 };
      cur.ind = roundPoints(cur.ind + Number(a.individualPoints || 0));
      cur.grp = roundPoints(cur.grp + Number(a.groupPoints || 0));
      cur.tot = roundPoints(cur.ind + cur.grp);
      cumulativeScores.set(code, cur);
    }
    lastRankMap = computeRankMapFromScores(cumulativeScores, allDeptCodes);
    const pubAt = row.published_at || row.created_at || null;
    for (const code of allDeptCodes) {
      const hist = rankTimelineByDept.get(code) || [];
      hist.push({
        eventId: row.event_id,
        eventName: row.event,
        rank: lastRankMap.get(code),
        totalPoints: cumulativeScores.get(code)?.tot || 0,
        publishedAt: pubAt,
      });
      rankTimelineByDept.set(code, hist);
    }
  }

  const sorted = deptRows
    .map((d) => {
      const code = String(d.code).toUpperCase();
      const ind = roundPoints(d.individualPoints);
      const grp = roundPoints(d.groupPoints);
      const tot = roundPoints(ind + grp);
      const contribs = contributionsByDept.get(code) || [];
      return {
        code: d.code,
        name: d.name,
        individualPoints: ind,
        groupPoints: grp,
        totalPoints: tot,
        points: tot,
        first: d.first,
        second: d.second,
        third: d.third,
        placementsCount: contribs.length,
        recentScoringAt: recentTsByDept.get(code) || null,
        students: d.students,
        contributions: contribs,
        rankHistory: rankTimelineByDept.get(code) || [],
      };
    })
    .sort(
      (a, b) =>
        b.totalPoints - a.totalPoints ||
        b.individualPoints - a.individualPoints ||
        b.groupPoints - a.groupPoints ||
        a.code.localeCompare(b.code)
    );

  let rank = 0;
  let lastTotal = null;
  return sorted.map((d, idx) => {
    if (idx === 0 || d.totalPoints !== lastTotal) rank = idx + 1;
    lastTotal = d.totalPoints;
    const code = String(d.code).toUpperCase();
    const prevTot = prevScores.get(code) || 0;
    const prevRank = previousRankMap ? previousRankMap.get(code) : null;
    let rankDelta = 0;
    let rankMovement = 'none';
    if (publishedAsc.length === 1 && d.totalPoints > 0) {
      rankMovement = 'new';
    } else if (prevRank !== null) {
      if (prevTot === 0 && d.totalPoints > 0) {
        rankMovement = 'new';
        rankDelta = prevRank - rank;
      } else {
        rankDelta = prevRank - rank;
        rankMovement = rankDelta > 0 ? 'up' : rankDelta < 0 ? 'down' : 'same';
      }
    } else if (publishedAsc.length > 0) {
      rankMovement = 'same';
    }
    return {
      ...d,
      rank,
      previousRank: prevRank,
      rankDelta,
      rankMovement,
    };
  });
}

function getLivePayload(session = null) {
  const departments = getLeaderboardData();
  const events = db.prepare('SELECT data FROM events').all().map((x) => normalizeEventObject(JSON.parse(x.data)));
  const results = db
    .prepare(
      "SELECT id, event_id eventId, event, event_type eventType, placements, winners, department_allocations departmentAllocations, published_at publishedAt FROM results WHERE status = 'Published' ORDER BY published_at DESC, id DESC"
    )
    .all()
    .map((x) => ({
      id: x.id,
      eventId: x.eventId,
      event: x.event,
      eventType: x.eventType,
      placements: JSON.parse(x.placements || '[]').map((p) =>
        p.registrationKind === 'individual'
          ? {
              position: p.position,
              label: p.label,
              points: p.points,
              registrationKind: 'individual',
              chessNumber: p.chessNumber,
              studentName: p.studentName,
              department: p.department,
            }
          : {
              position: p.position,
              label: p.label,
              points: p.points,
              registrationKind: 'team',
              teamName: p.teamName,
              leaderChessNumber: p.leaderChessNumber,
              leaderName: p.leaderName,
              departments: p.departments,
              members: (p.members || []).map((m) => ({
                chessNumber: m.chessNumber,
                name: m.name,
                department: m.department,
                role: m.role,
              })),
            }
      ),
      winners: JSON.parse(x.winners || '[]'),
      departmentAllocations: JSON.parse(x.departmentAllocations || '[]'),
      publishedAt: x.publishedAt,
    }));

  const announcements = db
    .prepare(
      `SELECT id, title, content, priority, attachment_url attachmentUrl, created_by createdBy, created_at createdAt, published_at publishedAt
       FROM announcements
       WHERE status = 'Published'
       ORDER BY COALESCE(published_at, created_at) DESC, id DESC`
    )
    .all();

  let readAnnouncementIds = [];
  let dismissedAnnouncementIds = [];
  if (session?.role === 'student' && session.studentId) {
    const reads = db
      .prepare('SELECT announcement_id, read_at, dismissed_at FROM announcement_reads WHERE student_id = ?')
      .all(session.studentId);
    readAnnouncementIds = reads.filter((r) => r.read_at).map((r) => r.announcement_id);
    dismissedAnnouncementIds = reads.filter((r) => r.dismissed_at).map((r) => r.announcement_id);
  }

  const recentActivity = results.slice(0, 20).map((r) => ({
    eventId: r.eventId,
    eventName: r.event,
    eventType: r.eventType,
    publishedAt: r.publishedAt,
    placementsCount: r.placements.length,
    departmentAllocations: r.departmentAllocations,
    topWinners: r.placements
      .filter((p) => Number(p.position) === 1)
      .map((p) => (p.registrationKind === 'team' ? p.teamName : `${p.studentName} (#${p.chessNumber})`)),
  }));

  return {
    version: liveVersion,
    updatedAt: new Date().toISOString(),
    groupScoringPolicy: getGroupScoringPolicy(),
    departments,
    results,
    recentActivity,
    announcements,
    readAnnouncementIds,
    dismissedAnnouncementIds,
    stats: {
      totalEvents: events.length,
      publishedResults: results.length,
      publishedAnnouncements: announcements.length,
      leadingDepartment: departments[0]?.totalPoints > 0 ? departments[0] : null,
    },
  };
}

function state() {
  return {
    events: db.prepare('SELECT data FROM events').all().map((x) => normalizeEventObject(JSON.parse(x.data))),
    depts: getLeaderboardData(),
    results: db
      .prepare("SELECT id, event_id eventId, event, event_type eventType, placements, winners, department_allocations departmentAllocations, published_at publishedAt FROM results WHERE status = 'Published' ORDER BY published_at DESC, id DESC")
      .all()
      .map((x) => ({
        id: x.id,
        eventId: x.eventId,
        event: x.event,
        eventType: x.eventType,
        placements: JSON.parse(x.placements || '[]'),
        winners: JSON.parse(x.winners || '[]'),
        departmentAllocations: JSON.parse(x.departmentAllocations || '[]'),
        publishedAt: x.publishedAt,
      })),
    announcements: db
      .prepare(
        "SELECT id, title, content, priority, attachment_url attachmentUrl, created_at, published_at publishedAt FROM announcements WHERE status = 'Published' ORDER BY COALESCE(published_at, created_at) DESC, id DESC"
      )
      .all(),
    groupScoringPolicy: getGroupScoringPolicy(),
    updatedAt: new Date().toISOString(),
  };
}

function buildAvailableChessPool() {
  const used = new Set(db.prepare('SELECT chess_number FROM students').all().map((r) => r.chess_number));
  const pool = [];
  for (let n = 1000; n <= 9999; n++) {
    if (!used.has(n)) pool.push(n);
  }
  for (let i = pool.length - 1; i > 0; i--) {
    const j = randomInt(0, i + 1);
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool;
}

function parseSpreadsheetBuffer(buffer, filename, contentType) {
  const lower = String(filename || '').toLowerCase();
  const isCsv = lower.endsWith('.csv') || (contentType || '').includes('text/csv');
  if (isCsv) {
    const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
    const wb = XLSX.read(text, { type: 'string', raw: true });
    const first = wb.SheetNames[0];
    if (!first) return [];
    return XLSX.utils.sheet_to_json(wb.Sheets[first], { header: 1, raw: true, defval: '' });
  }
  try {
    const wb = XLSX.read(buffer, { type: 'buffer', raw: true });
    const first = wb.SheetNames[0];
    if (!first) throw Error('No worksheet was found in the Excel file.');
    return XLSX.utils.sheet_to_json(wb.Sheets[first], { header: 1, raw: true, defval: '' });
  } catch (err) {
    throw Error(`Could not read spreadsheet file (${err.message || 'unsupported format'}). Upload a valid .xlsx, .xls, or .csv file.`);
  }
}

function importRosterRows(rows, { filename = 'roster.xlsx', fileType = 'xlsx', importedBy = 'admin' } = {}) {
  const nonEmptyRows = rows.filter((r) => Array.isArray(r) && r.some((cell) => String(cell ?? '').trim() !== ''));
  if (nonEmptyRows.length < 2) {
    throw Error('The roster needs a header row and at least one student row.');
  }

  const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const headers = nonEmptyRows[0].map(norm);
  const findCol = (names) => headers.findIndex((h) => names.includes(h));

  const ix = {
    name: findCol(['name', 'studentname', 'fullname']),
    admission: findCol(['admissionnumber', 'admissionno', 'admissionid', 'rollnumber', 'admno', 'admission']),
    dob: findCol(['dateofbirth', 'dob', 'birthdate']),
    department: findCol(['department', 'dept', 'departmentname', 'branch']),
    semester: findCol(['semester', 'sem']),
    contact: findCol(['contact', 'contactdetails', 'phone', 'phonenumber', 'mobile', 'mobilenumber', 'email']),
  };

  if (ix.name < 0 || ix.admission < 0 || ix.dob < 0 || ix.department < 0 || ix.semester < 0) {
    throw Error('Roster columns must include name, admission number, date of birth, department and semester.');
  }

  const dataRows = nonEmptyRows.slice(1);
  const summary = transaction(() => {
    const now = new Date().toISOString();
    const batchRes = db
      .prepare(
        `INSERT INTO import_batches(filename, file_type, total_rows, imported_by, created_at)
         VALUES(?, ?, ?, ?, ?)`
      )
      .run(filename, fileType, dataRows.length, importedBy, now);
    const batchId = Number(batchRes.lastInsertRowid);

    const existingAdmissions = new Set(
      db.prepare('SELECT admission FROM students').all().map((r) => String(r.admission).toUpperCase())
    );
    const seenInFile = new Set();
    const pool = buildAvailableChessPool();

    const insertStudent = db.prepare(`
      INSERT INTO students (
        chess_number, admission, name, dob_salt, dob_hash, department, semester,
        contact, status, verified, import_batch_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', 1, ?, ?, ?)
    `);

    let successful = 0;
    let duplicates = 0;
    let invalid = 0;
    let failed = 0;
    let capacityExhausted = false;
    const assigned = [];
    const errors = [];

    for (let i = 0; i < dataRows.length; i++) {
      const rowNum = i + 2;
      const row = dataRows[i];
      const name = String(row[ix.name] ?? '').trim();
      const admission = String(row[ix.admission] ?? '').trim().toUpperCase();
      const dob = normalizeDob(row[ix.dob]);
      const department = String(row[ix.department] ?? '').trim().toUpperCase();
      const semester = String(row[ix.semester] ?? '').trim();
      const contact = ix.contact >= 0 ? String(row[ix.contact] ?? '').trim() : '';

      if (!name || !admission || !dob || !department || !semester) {
        invalid++;
        const missing = [];
        if (!name) missing.push('name');
        if (!admission) missing.push('admission');
        if (!dob) missing.push('dob');
        if (!department) missing.push('department');
        if (!semester) missing.push('semester');
        errors.push(`Row ${rowNum}${admission ? ` (${admission})` : ''}: Invalid — missing/invalid ${missing.join(', ')}.`);
        continue;
      }

      if (existingAdmissions.has(admission) || seenInFile.has(admission)) {
        duplicates++;
        errors.push(`Row ${rowNum} (${admission}): Duplicate — existing student retained original Chess Number.`);
        continue;
      }
      seenInFile.add(admission);

      if (pool.length === 0) {
        capacityExhausted = true;
        failed++;
        errors.push(`Row ${rowNum} (${admission}): Failed — Chess Number capacity (1000–9999, max 9000 students) is exhausted.`);
        continue;
      }

      const chessNumber = pool.pop();
      const salt = randomBytes(16);
      const hash = scryptSync(dob, salt, 64);
      try {
        const res = insertStudent.run(
          chessNumber,
          admission,
          name,
          salt,
          hash,
          department,
          semester,
          contact,
          batchId,
          now,
          now
        );
        successful++;
        existingAdmissions.add(admission);
        assigned.push({
          id: Number(res.lastInsertRowid),
          chessNumber,
          admission,
          name,
          department,
          semester,
        });
      } catch (err) {
        failed++;
        errors.push(`Row ${rowNum} (${admission}): Failed — ${err.message}`);
      }
    }

    syncRosterDepartments();
    db.prepare(`
      UPDATE import_batches
      SET successful_count = ?, duplicate_count = ?, invalid_count = ?, failed_count = ?, error_summary = ?
      WHERE id = ?
    `).run(successful, duplicates, invalid, failed, JSON.stringify(errors.slice(0, 100)), batchId);

    audit(
      'roster_import',
      `Batch #${batchId}: ${successful} imported, ${duplicates} duplicates, ${invalid} invalid, ${failed} failed`
    );

    return {
      batchId,
      filename,
      totalRows: dataRows.length,
      imported: successful,
      successful,
      duplicates,
      invalid,
      failed,
      skipped: duplicates + invalid + failed,
      capacityExhausted,
      remainingCapacity: pool.length,
      assigned,
      errors,
    };
  });

  return summary;
}

function checkDepartmentEligibility(eventObj, students) {
  const raw = String(eventObj.eligible || '').trim();
  if (!raw || raw.toLowerCase() === 'all departments' || raw.toUpperCase() === 'ALL') return;
  const allowed = new Set(
    raw
      .split(/[,;|]+/)
      .map((x) => x.trim().toUpperCase())
      .filter(Boolean)
  );
  if (!allowed.size) return;
  for (const st of students) {
    if (!allowed.has(String(st.department || '').trim().toUpperCase())) {
      throw Error(
        `Student ${st.name} (Chess #${st.chess_number}, ${st.department}) is not eligible. Allowed: ${[...allowed].join(', ')}.`
      );
    }
  }
}

const MAX_INDIVIDUAL_ONSTAGE = 3;
const MAX_GROUP_EVENTS = 2;
const IND_ONSTAGE_LIMIT_MSG =
  'Participation limit reached! Each student can register for a maximum of 3 individual on-stage events.';
const GROUP_LIMIT_MSG =
  'Group participation limit reached! Each student can participate in a maximum of 2 group events.';

function getStudentParticipationCounts(studentId, excludeTeamId = null) {
  const indOnStage = db
    .prepare(
      `SELECT count(*) n
       FROM individual_registrations r
       JOIN events e ON e.id = r.event_id
       WHERE r.student_id = ? AND r.status = 'Confirmed' AND e.competition_mode = 'On-Stage'`
    )
    .get(studentId).n;
  const indOffStage = db
    .prepare(
      `SELECT count(*) n
       FROM individual_registrations r
       JOIN events e ON e.id = r.event_id
       WHERE r.student_id = ? AND r.status = 'Confirmed' AND e.competition_mode = 'Off-Stage'`
    )
    .get(studentId).n;
  const grp = db
    .prepare(
      `SELECT count(DISTINCT t.event_id) n
       FROM team_members tm
       JOIN teams t ON t.id = tm.team_id
       WHERE tm.student_id = ? AND tm.status = 'Confirmed' AND t.status = 'Confirmed'
         AND (? IS NULL OR t.id != ?)`
    )
    .get(studentId, excludeTeamId, excludeTeamId).n;
  return {
    indOnStage,
    indOffStage,
    grp,
    ind: indOnStage,
    total: indOnStage + grp,
  };
}

function checkParticipationLimitsForStudents(students, eventObj, excludeTeamId = null, leaderStudentId = null) {
  if (eventObj.type === 'Individual') {
    if (eventObj.mode !== 'On-Stage') return; // Individual Off-Stage has no numerical cap
    for (const st of students) {
      const counts = getStudentParticipationCounts(st.id, excludeTeamId);
      if (counts.indOnStage + 1 > MAX_INDIVIDUAL_ONSTAGE) {
        throw Error(IND_ONSTAGE_LIMIT_MSG);
      }
    }
    return;
  }

  // Group events count independently of On-Stage or Off-Stage format (max 2 per student, leader OR member)
  for (const st of students) {
    const counts = getStudentParticipationCounts(st.id, excludeTeamId);
    if (counts.grp + 1 > MAX_GROUP_EVENTS) {
      if (leaderStudentId && st.id !== leaderStudentId) {
        throw Error(`${GROUP_LIMIT_MSG} (${st.name} #${st.chess_number} has reached ${MAX_GROUP_EVENTS}/${MAX_GROUP_EVENTS}.)`);
      }
      throw Error(GROUP_LIMIT_MSG);
    }
  }
}

function getEventOrThrow(eventId) {
  const row = db.prepare('SELECT data FROM events WHERE id = ?').get(String(eventId || ''));
  if (!row) throw Object.assign(Error('Event not found.'), { status: 404 });
  return normalizeEventObject(JSON.parse(row.data));
}

function assertEventOpen(ev) {
  if (ev.status !== 'Open') throw Error('Registration is closed for this event.');
  if (isDeadlinePassed(ev.deadline)) throw Error('Registration deadline has passed.');
}

function getStudentRegistrationsPayload(studentId) {
  const publishedRows = db
    .prepare("SELECT event_id, event, placements FROM results WHERE status = 'Published'")
    .all();
  const placementByRegId = new Map();
  const publishedEvents = new Set();
  for (const row of publishedRows) {
    publishedEvents.add(row.event_id || row.event);
    for (const p of JSON.parse(row.placements || '[]')) {
      if (p.registrationId) {
        placementByRegId.set(p.registrationId, `${p.label} Place · ${p.points} pts`);
      }
    }
  }

  const indRows = db
    .prepare(
      `SELECT r.id, r.event_id, r.student_id, r.chess_number, r.status, r.registered_at, r.cancelled_at,
              e.data eventData
       FROM individual_registrations r
       JOIN events e ON e.id = r.event_id
       WHERE r.student_id = ?
       ORDER BY r.registered_at DESC`
    )
    .all(studentId);

  const indItems = indRows.map((r) => {
    const ev = normalizeEventObject(JSON.parse(r.eventData));
    return {
      id: r.id,
      kind: 'individual',
      eventId: r.event_id,
      event: ev.name,
      type: 'Individual',
      mode: ev.mode,
      date: ev.date,
      venue: ev.venue,
      eventStatus: ev.status,
      allowCancel: ev.allowCancel && ev.status === 'Open' && !isDeadlinePassed(ev.deadline),
      chessNumber: r.chess_number,
      team: null,
      isLeader: true,
      members: [],
      status: r.status,
      registeredAt: r.registered_at,
      cancelledAt: r.cancelled_at,
      result: placementByRegId.get(r.id) || (publishedEvents.has(r.event_id) ? 'Participated (Published)' : 'Pending'),
    };
  });

  const teamRows = db
    .prepare(
      `SELECT DISTINCT t.id, t.event_id, t.team_name, t.leader_student_id, t.leader_chess_number,
              t.department_code, t.status, t.created_at, t.updated_at, t.cancelled_at, e.data eventData
       FROM teams t
       JOIN team_members tm ON tm.team_id = t.id
       JOIN events e ON e.id = t.event_id
       WHERE tm.student_id = ?
       ORDER BY t.created_at DESC`
    )
    .all(studentId);

  const memberStmt = db.prepare(
    `SELECT tm.student_id, tm.chess_number, tm.role, tm.status, s.name, s.department, s.semester, s.admission
     FROM team_members tm
     JOIN students s ON s.id = tm.student_id
     WHERE tm.team_id = ?
     ORDER BY CASE WHEN tm.role = 'leader' THEN 0 ELSE 1 END, tm.id`
  );

  const teamItems = teamRows.map((t) => {
    const ev = normalizeEventObject(JSON.parse(t.eventData));
    const members = memberStmt.all(t.id).map((m) => ({
      studentId: m.student_id,
      chessNumber: m.chess_number,
      role: m.role,
      name: m.name,
      department: m.department,
      semester: m.semester,
      admission: m.admission,
    }));
    const leaderRow = members.find((m) => m.role === 'leader') || members[0];
    const leaderDept = normalizeDeptCode(t.department_code || leaderRow?.department);
    const departments = [...new Set(members.map((m) => normalizeDeptCode(m.department)).filter(Boolean))];
    const hasDepartmentMismatch = Boolean(leaderDept && departments.some((d) => d !== leaderDept));
    const isLeader = t.leader_student_id === studentId;
    const canModify = t.status === 'Confirmed' && isLeader && ev.status === 'Open' && !isDeadlinePassed(ev.deadline);
    return {
      id: t.id,
      kind: 'team',
      eventId: t.event_id,
      event: ev.name,
      type: 'Group',
      mode: ev.mode,
      date: ev.date,
      venue: ev.venue,
      eventStatus: ev.status,
      minTeamSize: ev.minTeamSize,
      maxTeamSize: ev.maxTeamSize,
      allowCancel: canModify && ev.allowCancel,
      canEditMembers: canModify,
      team: t.team_name,
      teamDepartment: leaderDept,
      departments,
      hasDepartmentMismatch,
      isLeader,
      leaderStudentId: t.leader_student_id,
      leaderChessNumber: t.leader_chess_number,
      members,
      status: t.status,
      registeredAt: t.created_at,
      updatedAt: t.updated_at,
      cancelledAt: t.cancelled_at,
      result: placementByRegId.get(t.id) || (publishedEvents.has(t.event_id) ? 'Participated (Published)' : 'Pending'),
    };
  });

  return [...indItems, ...teamItems].sort((a, b) =>
    String(b.registeredAt || '').localeCompare(String(a.registeredAt || ''))
  );
}

function getAdminRegistrationsSummaryAndOptions() {
  const confirmedInd = db
    .prepare("SELECT count(*) n FROM individual_registrations WHERE status = 'Confirmed'")
    .get().n;
  const totalInd = db.prepare('SELECT count(*) n FROM individual_registrations').get().n;
  const confirmedTeams = db.prepare("SELECT count(*) n FROM teams WHERE status = 'Confirmed'").get().n;
  const totalTeams = db.prepare('SELECT count(*) n FROM teams').get().n;

  const uniqueStudents = db
    .prepare(
      `SELECT count(*) n FROM (
         SELECT student_id FROM individual_registrations WHERE status = 'Confirmed'
         UNION
         SELECT tm.student_id
         FROM team_members tm
         JOIN teams t ON t.id = tm.team_id
         WHERE tm.status = 'Confirmed' AND t.status = 'Confirmed'
       )`
    )
    .get().n;

  const allEvents = db.prepare('SELECT id, data FROM events').all().map((r) => normalizeEventObject(JSON.parse(r.data)));
  const indCounts = new Map(
    db
      .prepare("SELECT event_id, count(*) n FROM individual_registrations WHERE status = 'Confirmed' GROUP BY event_id")
      .all()
      .map((r) => [r.event_id, r.n])
  );
  const teamCounts = new Map(
    db
      .prepare("SELECT event_id, count(*) n FROM teams WHERE status = 'Confirmed' GROUP BY event_id")
      .all()
      .map((r) => [r.event_id, r.n])
  );
  const teamMemberCounts = new Map(
    db
      .prepare(
        `SELECT t.event_id, count(*) n
         FROM team_members tm
         JOIN teams t ON t.id = tm.team_id
         WHERE tm.status = 'Confirmed' AND t.status = 'Confirmed'
         GROUP BY t.event_id`
      )
      .all()
      .map((r) => [r.event_id, r.n])
  );

  const eventCounts = allEvents.map((ev) => {
    const individualCount = indCounts.get(ev.id) || 0;
    const groupTeamsCount = teamCounts.get(ev.id) || 0;
    const totalParticipants = ev.type === 'Individual' ? individualCount : teamMemberCounts.get(ev.id) || 0;
    return {
      id: ev.id,
      name: ev.name,
      type: ev.type,
      mode: ev.mode,
      status: ev.status,
      individualCount,
      groupTeamsCount,
      totalParticipants,
    };
  });

  const departments = [
    ...new Set([
      ...db.prepare('SELECT code FROM departments ORDER BY code').all().map((d) => String(d.code).toUpperCase()),
      ...db
        .prepare('SELECT DISTINCT upper(department) dept FROM students WHERE length(trim(department)) > 0')
        .all()
        .map((s) => s.dept),
    ]),
  ].sort();

  const semesters = db
    .prepare('SELECT DISTINCT semester FROM students WHERE length(trim(semester)) > 0 ORDER BY semester')
    .all()
    .map((s) => s.semester);

  const mixedDepartmentTeamsCount = db
    .prepare(
      `SELECT count(*) n FROM (
         SELECT t.id
         FROM teams t
         JOIN students l ON l.id = t.leader_student_id
         JOIN team_members tm ON tm.team_id = t.id AND tm.status = 'Confirmed'
         JOIN students m ON m.id = tm.student_id
         WHERE upper(trim(m.department)) != upper(trim(l.department))
         GROUP BY t.id
       )`
    )
    .get().n;

  return {
    summary: {
      totalIndividual: confirmedInd,
      allIndividualRows: totalInd,
      totalGroupRegistrations: confirmedTeams,
      allGroupRows: totalTeams,
      totalRegisteredStudents: uniqueStudents,
      totalRegisteredTeams: confirmedTeams,
      mixedDepartmentTeamsCount,
    },
    eventCounts,
    filterOptions: {
      events: allEvents.map((e) => ({ id: e.id, name: e.name, type: e.type })),
      departments,
      semesters,
    },
  };
}

function getMultiGroupParticipationMap() {
  const rows = db
    .prepare(
      `SELECT tm.student_id studentId,
              count(DISTINCT tm.event_id) groupCount,
              group_concat(DISTINCT json_extract(e.data, '$.name')) eventNames
       FROM team_members tm
       JOIN teams t ON t.id = tm.team_id
       JOIN events e ON e.id = t.event_id
       WHERE tm.status = 'Confirmed' AND t.status = 'Confirmed'
       GROUP BY tm.student_id`
    )
    .all();
  const map = new Map();
  for (const r of rows) {
    map.set(r.studentId, {
      count: r.groupCount,
      events: r.eventNames ? r.eventNames.split(',') : [],
    });
  }
  return map;
}

function queryFilteredIndividualRegistrations({ eventId = '', department = '', semester = '', status = '', q = '' } = {}) {
  const where = ['1 = 1'];
  const params = [];
  if (eventId) {
    where.push('r.event_id = ?');
    params.push(String(eventId));
  }
  if (department) {
    where.push('upper(s.department) = ?');
    params.push(String(department).trim().toUpperCase());
  }
  if (semester) {
    where.push('lower(s.semester) = ?');
    params.push(String(semester).trim().toLowerCase());
  }
  if (status) {
    where.push('r.status = ?');
    params.push(String(status));
  }
  if (q && String(q).trim()) {
    const like = `%${String(q).trim().toLowerCase()}%`;
    where.push(
      `(CAST(r.chess_number AS TEXT) LIKE ? OR lower(s.name) LIKE ? OR lower(s.admission) LIKE ? OR lower(s.department) LIKE ? OR lower(json_extract(e.data, '$.name')) LIKE ? OR lower(r.id) LIKE ?)`
    );
    params.push(like, like, like, like, like, like);
  }

  return db
    .prepare(
      `SELECT r.id, r.event_id eventId, r.student_id studentId, r.chess_number chessNumber,
              r.status, r.registered_at registeredAt, r.cancelled_at cancelledAt,
              s.name studentName, s.admission, upper(s.department) department, s.semester,
              e.data eventData
       FROM individual_registrations r
       JOIN students s ON s.id = r.student_id
       JOIN events e ON e.id = r.event_id
       WHERE ${where.join(' AND ')}
       ORDER BY r.registered_at DESC`
    )
    .all(...params)
    .map((r) => {
      const ev = normalizeEventObject(JSON.parse(r.eventData));
      return {
        id: r.id,
        eventId: r.eventId,
        eventName: ev.name,
        mode: ev.mode,
        studentId: r.studentId,
        chessNumber: r.chessNumber,
        studentName: r.studentName,
        admission: r.admission,
        department: r.department,
        semester: r.semester,
        status: r.status,
        registeredAt: r.registeredAt,
        cancelledAt: r.cancelledAt,
      };
    });
}

function queryFilteredGroupRegistrations({
  eventId = '',
  department = '',
  semester = '',
  status = '',
  q = '',
  multiGroupOnly = false,
} = {}) {
  const where = ['1 = 1'];
  const params = [];
  if (eventId) {
    where.push('t.event_id = ?');
    params.push(String(eventId));
  }
  if (status) {
    where.push('t.status = ?');
    params.push(String(status));
  }
  if (department) {
    const dept = String(department).trim().toUpperCase();
    where.push(
      `(upper(l.department) = ? OR EXISTS (SELECT 1 FROM team_members tm2 JOIN students s2 ON s2.id = tm2.student_id WHERE tm2.team_id = t.id AND upper(s2.department) = ?))`
    );
    params.push(dept, dept);
  }
  if (semester) {
    const sem = String(semester).trim().toLowerCase();
    where.push(
      `(lower(l.semester) = ? OR EXISTS (SELECT 1 FROM team_members tm2 JOIN students s2 ON s2.id = tm2.student_id WHERE tm2.team_id = t.id AND lower(s2.semester) = ?))`
    );
    params.push(sem, sem);
  }
  if (q && String(q).trim()) {
    const like = `%${String(q).trim().toLowerCase()}%`;
    where.push(
      `(lower(t.id) LIKE ? OR lower(t.team_name) LIKE ? OR lower(json_extract(e.data, '$.name')) LIKE ? OR CAST(t.leader_chess_number AS TEXT) LIKE ? OR lower(l.name) LIKE ? OR EXISTS (SELECT 1 FROM team_members tm3 JOIN students s3 ON s3.id = tm3.student_id WHERE tm3.team_id = t.id AND (CAST(tm3.chess_number AS TEXT) LIKE ? OR lower(s3.name) LIKE ? OR lower(s3.admission) LIKE ? OR lower(s3.department) LIKE ?)))`
    );
    params.push(like, like, like, like, like, like, like, like, like);
  }

  const multiMap = getMultiGroupParticipationMap();
  const memberStmt = db.prepare(
    `SELECT tm.student_id studentId, tm.chess_number chessNumber, tm.role, tm.status,
            s.name, s.admission, upper(s.department) department, s.semester
     FROM team_members tm
     JOIN students s ON s.id = tm.student_id
     WHERE tm.team_id = ?
     ORDER BY CASE WHEN tm.role = 'leader' THEN 0 ELSE 1 END, tm.id`
  );

  const teams = db
    .prepare(
      `SELECT t.id, t.event_id eventId, t.team_name teamName, t.leader_student_id leaderStudentId,
              t.leader_chess_number leaderChessNumber, t.department_code departmentCode, t.status, t.created_at registeredAt,
              t.updated_at updatedAt, t.cancelled_at cancelledAt,
              l.name leaderName, l.admission leaderAdmission, upper(trim(l.department)) leaderDepartment,
              e.data eventData
       FROM teams t
       JOIN students l ON l.id = t.leader_student_id
       JOIN events e ON e.id = t.event_id
       WHERE ${where.join(' AND ')}
       ORDER BY t.created_at DESC`
    )
    .all(...params)
    .map((t) => {
      const ev = normalizeEventObject(JSON.parse(t.eventData));
      const members = memberStmt.all(t.id).map((m) => {
        const mg = multiMap.get(m.studentId) || { count: 0, events: [] };
        return {
          ...m,
          groupEventCount: mg.count,
          groupEvents: mg.events,
          isMultiGroup: mg.count > 1,
        };
      });
      const teamDepartment = normalizeDeptCode(t.departmentCode || t.leaderDepartment);
      const departments = [...new Set(members.map((m) => normalizeDeptCode(m.department)).filter(Boolean))];
      const mismatchedMembers = members.filter((m) => normalizeDeptCode(m.department) !== normalizeDeptCode(t.leaderDepartment));
      const hasDepartmentMismatch = mismatchedMembers.length > 0 || departments.length > 1;
      const multiGroupMemberCount = members.filter((m) => m.isMultiGroup).length;
      return {
        id: t.id,
        eventId: t.eventId,
        eventName: ev.name,
        mode: ev.mode,
        teamName: t.teamName,
        teamDepartment,
        minTeamSize: ev.minTeamSize,
        maxTeamSize: ev.maxTeamSize,
        eligible: ev.eligible,
        leaderStudentId: t.leaderStudentId,
        leaderChessNumber: t.leaderChessNumber,
        leaderName: t.leaderName,
        leaderAdmission: t.leaderAdmission,
        leaderDepartment: t.leaderDepartment,
        departments,
        mismatchedMembers: mismatchedMembers.map((m) => ({
          chessNumber: m.chessNumber,
          name: m.name,
          department: m.department,
        })),
        hasDepartmentMismatch,
        members,
        teamSize: members.length,
        multiGroupMemberCount,
        status: t.status,
        registeredAt: t.registeredAt,
        updatedAt: t.updatedAt,
        cancelledAt: t.cancelledAt,
      };
    });

  return multiGroupOnly ? teams.filter((t) => t.multiGroupMemberCount > 0) : teams;
}

function paginateRows(rows, page = 1, pageSize = 25) {
  const size = Math.min(100, Math.max(1, Number(pageSize) || 25));
  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / size));
  const curPage = Math.min(totalPages, Math.max(1, Number(page) || 1));
  const start = (curPage - 1) * size;
  return {
    items: rows.slice(start, start + size),
    total,
    page: curPage,
    pageSize: size,
    totalPages,
  };
}

function getAdminRegistrationsPayload(query = {}) {
  const meta = getAdminRegistrationsSummaryAndOptions();
  const indAll = queryFilteredIndividualRegistrations(query);
  const grpAll = queryFilteredGroupRegistrations({
    ...query,
    multiGroupOnly: query.multiGroupOnly === '1' || query.multiGroupOnly === 'true',
  });
  const regHistory = db
    .prepare(
      `SELECT registration_id registrationId, registration_kind kind, event_id eventId,
              actor_role actorRole, actor_id actorId, action, details, created_at createdAt
       FROM registration_audit
       ORDER BY id DESC LIMIT 200`
    )
    .all();

  return {
    ...meta,
    individual: paginateRows(indAll, query.indPage || query.page, query.pageSize),
    groups: paginateRows(grpAll, query.grpPage || query.page, query.pageSize),
    regHistory,
  };
}

function appendSheetWithTextChess(wb, sheetName, rows, emptyMsg, textHeaders = []) {
  const data = rows.length ? rows : [{ Info: emptyMsg }];
  const ws = XLSX.utils.json_to_sheet(data);
  if (rows.length && textHeaders.length && ws['!ref']) {
    const keys = Object.keys(rows[0]);
    const textColIndices = new Set(
      textHeaders.map((h) => keys.indexOf(h)).filter((idx) => idx >= 0)
    );
    const range = XLSX.utils.decode_range(ws['!ref']);
    for (let r = range.s.r + 1; r <= range.e.r; r++) {
      for (const c of textColIndices) {
        const addr = XLSX.utils.encode_cell({ r, c });
        const cell = ws[addr];
        if (cell && cell.v !== undefined && cell.v !== null && cell.v !== '') {
          cell.t = 's';
          cell.v = String(cell.v);
          cell.z = '@';
        }
      }
    }
  }
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
}

function getExportSelection(filters = {}) {
  const scope = ['individual', 'groups', 'all'].includes(filters.scope) ? filters.scope : 'all';
  const filterArgs = {
    eventId: filters.eventId || '',
    department: filters.department || '',
    semester: filters.semester || '',
    status: filters.status || '',
    q: filters.q || '',
  };
  const individual = scope === 'groups' ? [] : queryFilteredIndividualRegistrations(filterArgs);
  const groups = scope === 'individual' ? [] : queryFilteredGroupRegistrations(filterArgs);
  const memberRowsCount = groups.reduce((sum, g) => sum + (g.members?.length || 0), 0);

  const meta = getAdminRegistrationsSummaryAndOptions();
  const eventSummary = meta.eventCounts.filter((ev) => !filterArgs.eventId || ev.id === filterArgs.eventId);

  const totalRecords =
    scope === 'individual'
      ? individual.length
      : scope === 'groups'
        ? groups.length
        : individual.length + groups.length;

  return {
    scope,
    individual,
    groups,
    eventSummary,
    counts: {
      individualCount: individual.length,
      groupTeamsCount: groups.length,
      teamMembersCount: memberRowsCount,
      eventSummaryCount: eventSummary.length,
      totalRecords,
    },
  };
}

function buildRegistrationsExcelBuffer(filters = {}) {
  const { scope, individual, groups, eventSummary } = getExportSelection(filters);
  const wb = XLSX.utils.book_new();

  if (scope === 'all' || scope === 'individual') {
    const indRows = individual.map((r) => ({
      'Registration ID': r.id,
      'Event ID': r.eventId,
      'Event Name': r.eventName,
      Mode: r.mode,
      'Chess Number': String(r.chessNumber),
      'Student Name': r.studentName,
      'Admission Number': r.admission,
      Department: r.department,
      Semester: r.semester,
      'Registration Date': r.registeredAt,
      'Registration Status': r.status,
    }));
    appendSheetWithTextChess(
      wb,
      'Individual Registrations',
      indRows,
      'No individual registrations match the selected filters.',
      ['Chess Number']
    );
  }

  if (scope === 'all' || scope === 'groups') {
    const teamRows = groups.map((g) => ({
      'Team ID': g.id,
      'Event ID': g.eventId,
      'Event Name': g.eventName,
      Mode: g.mode,
      'Team Name': g.teamName,
      'Team Department': g.teamDepartment || g.leaderDepartment,
      'Leader Chess Number': String(g.leaderChessNumber),
      'Leader Name': g.leaderName,
      'Leader Department': g.leaderDepartment,
      'Team Size': g.teamSize,
      'Participating Departments': g.departments.join(', '),
      'Department Compliance': g.hasDepartmentMismatch ? 'Mixed-Department Review Required' : 'Single Department Valid',
      'Team Members': g.members.map((m) => `${m.chessNumber} - ${m.name} (${m.department})`).join('; '),
      'Registration Date': g.registeredAt,
      'Registration Status': g.status,
    }));
    appendSheetWithTextChess(
      wb,
      'Group Registrations',
      teamRows,
      'No group registrations match the selected filters.',
      ['Leader Chess Number']
    );

    const memberRows = [];
    for (const g of groups) {
      for (const m of g.members) {
        memberRows.push({
          'Team ID': g.id,
          'Team Name': g.teamName,
          'Event ID': g.eventId,
          'Event Name': g.eventName,
          Role: m.role,
          'Chess Number': String(m.chessNumber),
          'Student Name': m.name,
          'Admission Number': m.admission,
          Department: m.department,
          Semester: m.semester,
          'Multi-Group Events': m.groupEvents?.length > 1 ? m.groupEvents.join(', ') : 'Single',
          'Registration Status': g.status,
        });
      }
    }
    appendSheetWithTextChess(
      wb,
      'Team Members',
      memberRows,
      'No team members match the selected filters.',
      ['Chess Number']
    );
  }

  if (scope === 'all') {
    const summaryRows = eventSummary.map((ev) => ({
      'Event ID': ev.id,
      'Event Name': ev.name,
      'Event Type': ev.type,
      Mode: ev.mode,
      'Individual Registrations': ev.individualCount,
      'Group Teams': ev.groupTeamsCount,
      'Total Registered Participants': ev.totalParticipants,
      'Event Status': ev.status,
    }));
    appendSheetWithTextChess(
      wb,
      'Event Summary',
      summaryRows,
      'No events available.',
      []
    );
  }

  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

function getEligibleParticipantsForEvent(eventId) {
  const ev = getEventOrThrow(eventId);
  if (ev.type === 'Individual') {
    const participants = db
      .prepare(
        `SELECT r.id registrationId, r.student_id studentId, r.chess_number chessNumber, r.registered_at registeredAt,
                s.name, s.admission, s.department, s.semester
         FROM individual_registrations r
         JOIN students s ON s.id = r.student_id
         WHERE r.event_id = ? AND r.status = 'Confirmed' AND s.status = 'active' AND s.verified = 1
         ORDER BY s.chess_number ASC`
      )
      .all(ev.id);
    return {
      event: ev,
      eventType: 'Individual',
      participants,
      teams: [],
    };
  }

  const memberStmt = db.prepare(
    `SELECT tm.student_id studentId, tm.chess_number chessNumber, tm.role,
            s.name, s.admission, s.department, s.semester, s.status, s.verified
     FROM team_members tm
     JOIN students s ON s.id = tm.student_id
     WHERE tm.team_id = ? AND tm.status = 'Confirmed'
     ORDER BY CASE WHEN tm.role = 'leader' THEN 0 ELSE 1 END, tm.id`
  );

  const teamRows = db
    .prepare(
      `SELECT t.id teamId, t.team_name teamName, t.leader_student_id leaderStudentId,
              t.leader_chess_number leaderChessNumber, t.department_code departmentCode, t.created_at registeredAt,
              l.name leaderName, upper(trim(l.department)) leaderDepartment, l.status leaderStatus, l.verified leaderVerified
       FROM teams t
       JOIN students l ON l.id = t.leader_student_id
       WHERE t.event_id = ? AND t.status = 'Confirmed'
       ORDER BY t.created_at ASC`
    )
    .all(ev.id);

  const teams = [];
  for (const t of teamRows) {
    if (t.leaderStatus !== 'active' || !t.leaderVerified) continue;
    const members = memberStmt.all(t.teamId);
    if (!members.length || members.some((m) => m.status !== 'active' || !m.verified)) continue;
    const departments = [...new Set(members.map((m) => normalizeDeptCode(m.department)).filter(Boolean))];
    const teamDepartment = normalizeDeptCode(t.departmentCode || t.leaderDepartment);
    const hasDepartmentMismatch = departments.length > 1 || departments.some((d) => d !== t.leaderDepartment);
    teams.push({
      registrationId: t.teamId,
      teamId: t.teamId,
      teamName: t.teamName,
      teamDepartment,
      leaderStudentId: t.leaderStudentId,
      leaderChessNumber: t.leaderChessNumber,
      leaderName: t.leaderName,
      leaderDepartment: t.leaderDepartment,
      scoringDepartment: teamDepartment,
      departments,
      hasDepartmentMismatch,
      members: members.map((m) => ({
        studentId: m.studentId,
        chessNumber: m.chessNumber,
        role: m.role,
        name: m.name,
        admission: m.admission,
        department: m.department,
        semester: m.semester,
      })),
      registeredAt: t.registeredAt,
    });
  }

  return {
    event: ev,
    eventType: 'Group',
    participants: teams,
    teams,
  };
}

function recalculateDepartmentStandings() {
  const policy = getGroupScoringPolicy();
  db.prepare(
    'UPDATE departments SET points = 0, individual_points = 0, group_points = 0, first_place = 0, second_place = 0, third_place = 0'
  ).run();
  const published = db.prepare("SELECT id, event_type, placements FROM results WHERE status = 'Published'").all();
  for (const row of published) {
    const placements = JSON.parse(row.placements || '[]');
    const allocs = computeAllocationsForPlacements(row.event_type, placements, policy);
    db.prepare('UPDATE results SET department_allocations = ? WHERE id = ?').run(JSON.stringify(allocs), row.id);
    for (const a of allocs) {
      const dept = String(a.department || '').trim().toUpperCase();
      if (!dept) continue;
      db.prepare('INSERT OR IGNORE INTO departments(code, name) VALUES(?, ?)').run(dept, dept);
      db.prepare(
        `UPDATE departments
         SET points = round(points + ?, 2),
             individual_points = round(individual_points + ?, 2),
             group_points = round(group_points + ?, 2),
             first_place = first_place + ?,
             second_place = second_place + ?,
             third_place = third_place + ?
         WHERE code = ?`
      ).run(
        Number(a.points || 0),
        Number(a.individualPoints || 0),
        Number(a.groupPoints || 0),
        Number(a.first || 0),
        Number(a.second || 0),
        Number(a.third || 0),
        dept
      );
    }
  }
}

function getAdminResultsPayload() {
  const results = db
    .prepare(
      `SELECT id, event_id eventId, event, event_type eventType, status, placements, winners,
              department_allocations departmentAllocations, updated_by updatedBy, published_by publishedBy,
              created_at createdAt, updated_at updatedAt, published_at publishedAt
       FROM results
       ORDER BY updated_at DESC, id DESC`
    )
    .all()
    .map((r) => ({
      ...r,
      placements: JSON.parse(r.placements || '[]'),
      winners: JSON.parse(r.winners || '[]'),
      departmentAllocations: JSON.parse(r.department_allocations || '[]'),
    }));

  const history = db
    .prepare(
      `SELECT id, result_id resultId, event_id eventId, event_name eventName, action,
              admin_actor adminActor, status, snapshot, reason, created_at createdAt
       FROM result_history
       ORDER BY id DESC LIMIT 100`
    )
    .all()
    .map((h) => ({ ...h, snapshot: JSON.parse(h.snapshot || '{}') }));

  return { results, history };
}

function saveOrPublishEventResult({
  eventId,
  eventName,
  placements,
  action = 'publish',
  reason = '',
  adminActor = 'Festival Administrator',
  isUpdate = false,
}) {
  const ev = eventId
    ? getEventOrThrow(eventId)
    : (() => {
        const row = db
          .prepare("SELECT id FROM events WHERE json_extract(data, '$.name') = ?")
          .get(String(eventName || '').trim());
        if (!row) throw Object.assign(Error('Selected event not found.'), { status: 404 });
        return getEventOrThrow(row.id);
      })();

  if (!Array.isArray(placements) || placements.length === 0) {
    throw Error('Select at least First Place before saving or publishing results.');
  }

  const savedResult = transaction(() => {
    const existing = db.prepare('SELECT * FROM results WHERE event_id = ?').get(ev.id);
    if (!isUpdate && existing) {
      throw Object.assign(
        Error(`Results already exist for "${ev.name}". Use Edit / Correct to modify them.`),
        { status: 409 }
      );
    }
    if (isUpdate && !existing) {
      throw Object.assign(Error(`No saved results found for "${ev.name}".`), { status: 404 });
    }
    if (existing?.status === 'Published' && action === 'publish' && !String(reason || '').trim()) {
      throw Error('Enter a correction reason before updating published results.');
    }

    const { participants } = getEligibleParticipantsForEvent(ev.id);
    if (!participants.length) {
      throw Error(`No eligible confirmed registrations found for "${ev.name}".`);
    }
    const eligibleMap = new Map(participants.map((p) => [p.registrationId, p]));

    const sorted = placements
      .map((p) => ({
        position: Number(p.position),
        registrationId: String(p.registrationId || '').trim(),
      }))
      .sort((a, b) => a.position - b.position);

    const seenReg = new Set();
    const posSet = new Set();
    for (const item of sorted) {
      if (![1, 2, 3].includes(item.position)) {
        throw Error('Placement position must be 1 (First), 2 (Second), or 3 (Third).');
      }
      if (!item.registrationId) {
        throw Error('Each assigned placement must select a valid registered participant or team.');
      }
      if (seenReg.has(item.registrationId)) {
        throw Error('The same student or team cannot occupy multiple positions or appear twice in the same event.');
      }
      if (!eligibleMap.has(item.registrationId)) {
        throw Error('Only confirmed eligible registrations for this event can receive results.');
      }
      seenReg.add(item.registrationId);
      posSet.add(item.position);
    }

    // Require sequential positions starting at 1 (no 2nd without 1st, no 3rd without 2nd)
    if (!posSet.has(1)) {
      throw Error('Assign at least one First Place winner.');
    }
    if (posSet.has(3) && !posSet.has(2)) {
      throw Error('Assign Second Place before assigning Third Place.');
    }
    if (participants.length >= 3 && sorted.length < participants.length && posSet.size < 3) {
      throw Error('Assign winners for First, Second, and Third place while eligible participants remain.');
    }

    const scale = ev.type === 'Group' ? [10, 6, 2] : [5, 3, 1];
    const labels = ['1st', '2nd', '3rd'];
    const policy = getGroupScoringPolicy();

    const enrichedPlacements = [];
    const winners = [];

    for (const item of sorted) {
      const pts = scale[item.position - 1];
      const label = labels[item.position - 1];
      const rec = eligibleMap.get(item.registrationId);

      if (ev.type === 'Individual') {
        enrichedPlacements.push({
          position: item.position,
          label,
          points: pts,
          registrationId: rec.registrationId,
          registrationKind: 'individual',
          studentId: rec.studentId,
          chessNumber: rec.chessNumber,
          studentName: rec.name,
          admission: rec.admission,
          department: rec.department,
          scoringDepartment: rec.department,
        });
        winners.push([label, `${rec.name} (#${rec.chessNumber})`, rec.department, pts]);
      } else {
        enrichedPlacements.push({
          position: item.position,
          label,
          points: pts,
          registrationId: rec.registrationId,
          registrationKind: 'team',
          teamId: rec.teamId,
          teamName: rec.teamName,
          leaderStudentId: rec.leaderStudentId,
          leaderChessNumber: rec.leaderChessNumber,
          leaderName: rec.leaderName,
          scoringDepartment: rec.scoringDepartment,
          teamDepartment: rec.teamDepartment || rec.scoringDepartment,
          hasDepartmentMismatch: Boolean(rec.hasDepartmentMismatch),
          departments: rec.departments,
          members: rec.members,
        });
        winners.push([label, rec.teamName, rec.departments.join('/'), pts]);
      }
    }

    const departmentAllocations = computeAllocationsForPlacements(ev.type, enrichedPlacements, policy);
    const targetStatus = action === 'publish' ? 'Published' : 'Draft';
    const now = new Date().toISOString();
    const publishedAt = targetStatus === 'Published' ? now : existing?.published_at || null;
    const publishedBy = targetStatus === 'Published' ? adminActor : existing?.published_by || null;

    let resultId;
    if (!existing) {
      const ins = db
        .prepare(
          `INSERT INTO results (
             event_id, event, event_type, status, placements, winners, department_allocations,
             updated_by, published_by, created_at, updated_at, published_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          ev.id,
          ev.name,
          ev.type,
          targetStatus,
          JSON.stringify(enrichedPlacements),
          JSON.stringify(winners),
          JSON.stringify(departmentAllocations),
          adminActor,
          publishedBy,
          now,
          now,
          publishedAt
        );
      resultId = Number(ins.lastInsertRowid);
    } else {
      db.prepare(
        `UPDATE results
         SET event = ?, event_type = ?, status = ?, placements = ?, winners = ?, department_allocations = ?,
             updated_by = ?, published_by = ?, updated_at = ?, published_at = ?
         WHERE id = ?`
      ).run(
        ev.name,
        ev.type,
        targetStatus,
        JSON.stringify(enrichedPlacements),
        JSON.stringify(winners),
        JSON.stringify(departmentAllocations),
        adminActor,
        publishedBy,
        now,
        publishedAt,
        existing.id
      );
      resultId = existing.id;
    }

    if (targetStatus === 'Published') {
      ev.status = 'Completed';
      saveEventRow(ev);
    }

    recalculateDepartmentStandings();

    const historyAction = !existing
      ? targetStatus === 'Published'
        ? 'published'
        : 'draft_saved'
      : existing.status === 'Published'
        ? targetStatus === 'Published'
          ? 'corrected_and_published'
          : 'reverted_to_draft'
        : targetStatus === 'Published'
          ? 'published'
          : 'updated_draft';

    db.prepare(
      `INSERT INTO result_history(result_id, event_id, event_name, action, admin_actor, status, snapshot, reason, created_at)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      resultId,
      ev.id,
      ev.name,
      historyAction,
      adminActor,
      targetStatus,
      JSON.stringify({ placements: enrichedPlacements, departmentAllocations }),
      String(reason || '').trim(),
      now
    );

    audit(`results_${historyAction}`, `${ev.name} by ${adminActor}`);

    return {
      id: resultId,
      eventId: ev.id,
      event: ev.name,
      eventType: ev.type,
      status: targetStatus,
      placements: enrichedPlacements,
      winners,
      departmentAllocations,
      updatedBy: adminActor,
      publishedBy,
      updatedAt: now,
      publishedAt,
    };
  });

  if (savedResult.status === 'Published' || action === 'publish' || isUpdate) {
    broadcastLiveUpdate('results_updated', {
      eventId: savedResult.eventId,
      eventName: savedResult.event,
      status: savedResult.status,
    });
  }
  return savedResult;
}

function sendFile(res, reqPath, method) {
  const requested =
    reqPath === '/' || reqPath === '/live' || reqPath === '/live/'
      ? 'index.html'
      : decodeURIComponent(reqPath.slice(1));
  if (
    ![
      'index.html',
      'styles.css',
      'app.js',
      'seed.json',
      'main arts fest logo.png',
      'union logo.png',
      'college logo.png',
      'kalolstav logo.png',
      'heritage-art.jpg',
    ].includes(requested)
  ) {
    res.writeHead(404);
    return res.end('Not found');
  }
  const target = resolve(root, requested);
  if (!target.startsWith(root + sep)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  return readFile(target)
    .then((buf) => {
      res.writeHead(200, {
        'content-type': mime[extname(target)] || 'application/json; charset=utf-8',
        'cache-control': 'no-cache',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'strict-origin-when-cross-origin',
      });
      res.end(method === 'HEAD' ? undefined : buf);
    })
    .catch(() => {
      res.writeHead(404);
      res.end('Not found');
    });
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const path = url.pathname;
    let match;

    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && req.headers.origin) {
      let originHost = null;
      try {
        originHost = new URL(req.headers.origin).host;
      } catch {}
      if (originHost !== req.headers.host) {
        return json(res, 403, { error: 'Request origin could not be verified.' });
      }
    }

    if (req.method === 'GET' && path === '/api/health') {
      const rosterCount = db.prepare('SELECT count(*) n FROM students').get().n;
      return json(res, 200, {
        ready: true,
        storage: 'sqlite',
        rosterCount,
        remainingChessNumbers: Math.max(0, 9000 - rosterCount),
      });
    }

    if (req.method === 'GET' && path === '/api/state') {
      syncRosterDepartments();
      return json(res, 200, state());
    }

    if (req.method === 'GET' && path === '/api/health') {
      return json(res, 200, { ok: true });
    }

    if (req.method === 'GET' && path === '/api/live') {
      syncRosterDepartments();
      return json(res, 200, getLivePayload(cookieSession(req)));
    }

    if (req.method === 'GET' && path === '/api/live/stream') {
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      });
      res.write(
        `event: connected\ndata: ${JSON.stringify({ version: liveVersion, at: new Date().toISOString() })}\n\n`
      );
      liveClients.add(res);
      const heartbeat = setInterval(() => {
        try {
          res.write(`: heartbeat ${Date.now()}\n\n`);
        } catch {
          clearInterval(heartbeat);
          liveClients.delete(res);
        }
      }, 20000);
      req.on('close', () => {
        clearInterval(heartbeat);
        liveClients.delete(res);
      });
      return;
    }

    if ((match = path.match(/^\/api\/announcements\/(\d+)\/state$/)) && req.method === 'POST') {
      const announcementId = Number(match[1]);
      const input = await jsonBody(req);
      const s = cookieSession(req);
      if (s?.role === 'student' && s.studentId) {
        const ann = db.prepare("SELECT id FROM announcements WHERE id = ? AND status = 'Published'").get(announcementId);
        if (!ann) return json(res, 404, { error: 'Announcement not found.' });
        const now = new Date().toISOString();
        const existingRead = db
          .prepare('SELECT * FROM announcement_reads WHERE student_id = ? AND announcement_id = ?')
          .get(s.studentId, announcementId);
        const readAt = existingRead?.read_at || now;
        const dismissedAt = input.dismissed ? existingRead?.dismissed_at || now : existingRead?.dismissed_at || null;
        db.prepare(
          `INSERT INTO announcement_reads(student_id, announcement_id, read_at, dismissed_at)
           VALUES(?, ?, ?, ?)
           ON CONFLICT(student_id, announcement_id) DO UPDATE SET
             read_at = COALESCE(announcement_reads.read_at, excluded.read_at),
             dismissed_at = COALESCE(excluded.dismissed_at, announcement_reads.dismissed_at)`
        ).run(s.studentId, announcementId, readAt, dismissedAt);
      }
      return json(res, 200, { ok: true });
    }

    if (req.method === 'GET' && path === '/api/session') {
      const s = cookieSession(req);
      if (!s) return json(res, 200, { role: 'guest' });
      if (s.role === 'student') {
        try {
          requireRole(req, 'student');
        } catch {
          return json(res, 200, { role: 'guest' });
        }
      }
      return json(res, 200, { role: s.role, profile: s.profile, master: s.master === true });
    }

    if (req.method === 'POST' && path === '/api/auth/student') {
      const input = await jsonBody(req);
      const admission = String(input.admission || '').trim().toUpperCase();
      const dob = normalizeDob(input.dob);
      const student = db.prepare('SELECT * FROM students WHERE admission = ?').get(admission);
      if (!student || !dob) {
        return json(res, 401, { error: 'Admission number or date of birth could not be verified.' });
      }
      const hash = scryptSync(dob, student.dob_salt, 64);
      if (!timingSafeEqual(hash, student.dob_hash)) {
        return json(res, 401, { error: 'Admission number or date of birth could not be verified.' });
      }
      if (!student.verified || student.status !== 'active') {
        return json(res, 403, { error: `This student account is ${student.status || 'inactive'}. Contact an administrator.` });
      }
      const profile = {
        id: student.id,
        chessNumber: student.chess_number,
        name: student.name,
        admission: student.admission,
        department: student.department,
        semester: student.semester,
        contact: student.contact || '',
        status: student.status,
      };
      setSession(res, { role: 'student', studentId: student.id, admission, profile });
      return json(res, 200, { profile }, { 'set-cookie': res.getHeader('set-cookie') });
    }

    if (req.method === 'POST' && path === '/api/auth/admin') {
      const input = await jsonBody(req);
      const candidate = String(input.password || '');
      const username = String(input.username || '').trim().toLowerCase();
      const expected = process.env.SARGAM_ADMIN_PASSWORD;
      let profile = null;
      let master = false;
      if (expected && candidate) {
        const a = Buffer.from(candidate);
        const b = Buffer.from(expected);
        if (a.length === b.length && timingSafeEqual(a, b)) {
          profile = { name: 'Festival Administrator' };
          master = true;
        }
      }
      if (!profile && username && candidate) {
        const account = db.prepare('SELECT * FROM admin_accounts WHERE username = ?').get(username);
        if (account) {
          const hash = scryptSync(candidate, account.salt, 64);
          if (timingSafeEqual(hash, account.password_hash)) {
            profile = { name: account.name, username };
          }
        }
      }
      if (!profile) {
        if (!expected && !db.prepare('SELECT count(*) n FROM admin_accounts').get().n) {
          return json(res, 503, { error: 'Set SARGAM_ADMIN_PASSWORD before starting the server.' });
        }
        return json(res, 401, { error: 'Administrator username or password is incorrect.' });
      }
      setSession(res, { role: 'admin', profile, master });
      return json(res, 200, { role: 'admin', profile }, { 'set-cookie': res.getHeader('set-cookie') });
    }

    if (req.method === 'POST' && path === '/api/auth/logout') {
      const token = (req.headers.cookie || '')
        .split(';')
        .map((x) => x.trim())
        .find((x) => x.startsWith('sct_session='))
        ?.slice(12);
      if (token) sessions.delete(token);
      res.setHeader('set-cookie', 'sct_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
      return json(res, 200, { ok: true });
    }

    // Student Chess Number Lookup
    if (req.method === 'GET' && path === '/api/student/lookup') {
      const s = cookieSession(req);
      if (!s || (s.role !== 'student' && s.role !== 'admin')) {
        return json(res, 401, { error: 'Please sign in to look up a Chess Number.' });
      }
      if (s.role === 'student') requireRole(req, 'student');
      const chessNumber = parseChessNumber(url.searchParams.get('chessNumber'));
      if (chessNumber === null) {
        return json(res, 400, {
          error: 'Chess Number must be a 4-digit number between 1000 and 9999 (never starting with 0).',
        });
      }
      const student = db
        .prepare(
          'SELECT id, chess_number chessNumber, name, upper(trim(department)) department, semester, status, verified FROM students WHERE chess_number = ?'
        )
        .get(chessNumber);
      if (!student) {
        return json(res, 404, { error: `No student found with Chess Number ${chessNumber}.` });
      }
      if (student.status !== 'active' || !student.verified) {
        return json(res, 400, {
          error: `Student ${student.name} (Chess #${chessNumber}) has an inactive account (${student.status}).`,
        });
      }
      let leaderDepartment = null;
      const leaderChessParam = parseChessNumber(url.searchParams.get('leaderChessNumber'));
      if (s.role === 'student' && s.studentId) {
        const lRow = db.prepare('SELECT upper(trim(department)) dept FROM students WHERE id = ?').get(s.studentId);
        leaderDepartment = lRow?.dept || normalizeDeptCode(s.profile?.department);
      } else if (leaderChessParam !== null) {
        const lRow = db
          .prepare('SELECT upper(trim(department)) dept FROM students WHERE chess_number = ?')
          .get(leaderChessParam);
        leaderDepartment = lRow?.dept || null;
      }
      const counts = getStudentParticipationCounts(student.id);
      const sameDepartment = leaderDepartment ? normalizeDeptCode(student.department) === leaderDepartment : true;
      return json(res, 200, {
        student: {
          id: student.id,
          chessNumber: student.chessNumber,
          name: student.name,
          department: student.department,
          semester: student.semester,
          status: student.status,
          groupCount: counts.grp,
          maxGroupEvents: MAX_GROUP_EVENTS,
          groupLimitReached: counts.grp >= MAX_GROUP_EVENTS,
        },
        leaderDepartment,
        sameDepartment,
        mismatchMessage: sameDepartment ? '' : TEAM_DEPT_MISMATCH_MSG,
        groupLimitMessage: counts.grp >= MAX_GROUP_EVENTS ? `${GROUP_LIMIT_MSG} (${student.name} #${student.chessNumber})` : '',
      });
    }

    if (req.method === 'GET' && path === '/api/student/registrations') {
      const s = requireRole(req, 'student');
      return json(res, 200, getStudentRegistrationsPayload(s.studentId));
    }

    // Individual registration (supports both new and legacy path)
    if (
      req.method === 'POST' &&
      (path === '/api/student/registrations/individual' || path === '/api/student/register')
    ) {
      const s = requireRole(req, 'student');
      const input = await jsonBody(req);
      const ev = getEventOrThrow(input.eventId);
      if (ev.type !== 'Individual') {
        throw Error('Group events require team registration using teammate Chess Numbers.');
      }
      assertEventOpen(ev);

      const created = transaction(() => {
        const student = db.prepare('SELECT * FROM students WHERE id = ?').get(s.studentId);
        if (!student || student.status !== 'active' || !student.verified) {
          throw Error('Your student account is not active.');
        }
        checkDepartmentEligibility(ev, [student]);
        const existing = db
          .prepare(
            "SELECT id FROM individual_registrations WHERE event_id = ? AND student_id = ? AND status = 'Confirmed'"
          )
          .get(ev.id, student.id);
        if (existing) throw Error('You are already registered for this event.');

        checkParticipationLimitsForStudents([student], ev);

        const regId = `SCT-${new Date().getFullYear()}-${randomBytes(3).toString('hex').toUpperCase()}`;
        const now = new Date().toISOString();
        db.prepare(
          `INSERT INTO individual_registrations(id, event_id, student_id, chess_number, status, registered_at)
           VALUES(?, ?, ?, ?, 'Confirmed', ?)`
        ).run(regId, ev.id, student.id, student.chess_number, now);

        regAudit(regId, 'individual', ev.id, 'student', student.id, 'created', {
          chessNumber: student.chess_number,
          eventName: ev.name,
        });
        audit('individual_registration', `${regId} (Chess #${student.chess_number} -> ${ev.name})`);
        return {
          id: regId,
          eventId: ev.id,
          event: ev.name,
          type: 'Individual',
          chessNumber: student.chess_number,
          date: ev.date,
          status: 'Confirmed',
        };
      });

      return json(res, 201, created);
    }

    // Cancel Individual Registration
    if ((match = path.match(/^\/api\/student\/registrations\/individual\/([^/]+)\/cancel$/)) && req.method === 'POST') {
      const s = requireRole(req, 'student');
      const regId = decodeURIComponent(match[1]);
      const result = transaction(() => {
        const reg = db.prepare('SELECT * FROM individual_registrations WHERE id = ?').get(regId);
        if (!reg) throw Object.assign(Error('Registration not found.'), { status: 404 });
        if (reg.student_id !== s.studentId) {
          throw Object.assign(Error('You can only cancel your own registration.'), { status: 403 });
        }
        if (reg.status !== 'Confirmed') throw Error('This registration is already cancelled.');
        const ev = getEventOrThrow(reg.event_id);
        if (!ev.allowCancel) throw Error('Cancellation is not permitted by this event’s rules.');
        assertEventOpen(ev);

        const now = new Date().toISOString();
        db.prepare("UPDATE individual_registrations SET status = 'Cancelled', cancelled_at = ? WHERE id = ?").run(
          now,
          regId
        );
        regAudit(regId, 'individual', ev.id, 'student', s.studentId, 'cancelled', {
          chessNumber: reg.chess_number,
          eventName: ev.name,
        });
        audit('registration_cancelled', `${regId} (Chess #${reg.chess_number})`);
        return { ok: true, id: regId, status: 'Cancelled' };
      });
      return json(res, 200, result);
    }

    // Shared helper: validate leader + all teammate Chess Numbers, same-department restriction, size, conflicts, and limits
    function resolveAndValidateTeamRoster({
      ev,
      leader,
      rawMemberChessNumbers,
      excludeTeamId = null,
      clientSuppliedDept = undefined,
      allowLimitOverride = false,
    }) {
      const leaderDept = normalizeDeptCode(leader.department);
      if (!leaderDept) {
        throw Error('Team leader does not have a valid department assigned in the student roster.');
      }
      if (
        clientSuppliedDept !== undefined &&
        String(clientSuppliedDept || '').trim() !== '' &&
        normalizeDeptCode(clientSuppliedDept) !== leaderDept
      ) {
        throw Error(
          `Team department cannot be overridden manually (${normalizeDeptCode(clientSuppliedDept)}). Team department is locked to leader's department (${leaderDept}).`
        );
      }

      const rawMembers = Array.isArray(rawMemberChessNumbers) ? rawMemberChessNumbers : [];
      const parsedTeammates = [];
      const seenChess = new Set([leader.chess_number]);
      for (const raw of rawMembers) {
        const cn = parseChessNumber(raw);
        if (cn === null) {
          throw Error(`Invalid Chess Number "${raw}". Enter a 4-digit number from 1000 to 9999.`);
        }
        if (cn === leader.chess_number) {
          throw Error(
            excludeTeamId
              ? 'The team leader is already included automatically.'
              : 'You are automatically included as the team leader — do not add your own Chess Number as a teammate.'
          );
        }
        if (seenChess.has(cn)) {
          throw Error(`Duplicate teammate Chess Number ${cn} is not allowed.`);
        }
        seenChess.add(cn);
        parsedTeammates.push(cn);
      }

      const teammateRecords = parsedTeammates.map((cn) => {
        const st = db.prepare('SELECT * FROM students WHERE chess_number = ?').get(cn);
        if (!st) throw Error(`No student found with Chess Number ${cn}.`);
        if (st.status !== 'active' || !st.verified) {
          throw Error(`Student ${st.name} (Chess #${cn}) has an inactive account (${st.status}).`);
        }
        return st;
      });

      // Strict same-department enforcement (checks every member's DB department vs leader's DB department)
      const teamDepartment = validateSameDepartmentTeam(leader, teammateRecords);

      const allMembers = [leader, ...teammateRecords];
      if (allMembers.length < ev.minTeamSize || allMembers.length > ev.maxTeamSize) {
        throw Error(
          `Team size must be between ${ev.minTeamSize} and ${ev.maxTeamSize} members (currently ${allMembers.length}).`
        );
      }

      checkDepartmentEligibility(ev, allMembers);

      for (const st of allMembers) {
        const conflict = db
          .prepare(
            `SELECT t.team_name FROM team_members tm
             JOIN teams t ON t.id = tm.team_id
             WHERE tm.event_id = ? AND tm.student_id = ? AND tm.status = 'Confirmed' AND t.status = 'Confirmed'
               AND (? IS NULL OR t.id != ?)`
          )
          .get(ev.id, st.id, excludeTeamId, excludeTeamId);
        if (conflict) {
          throw Error(
            `${st.name} (Chess #${st.chess_number}) is already assigned to team "${conflict.team_name}" for this event.`
          );
        }
      }

      if (!allowLimitOverride) {
        checkParticipationLimitsForStudents(allMembers, ev, excludeTeamId, leader.id);
      }
      return { teamDepartment, teammateRecords, allMembers };
    }

    // Create Group Team Registration (using Chess Numbers)
    if (req.method === 'POST' && path === '/api/student/teams') {
      const s = requireRole(req, 'student');
      const input = await jsonBody(req);
      const ev = getEventOrThrow(input.eventId);
      if (ev.type !== 'Group') throw Error('This is not a group event.');
      assertEventOpen(ev);

      const teamName = String(input.teamName || '').trim();
      if (!teamName || teamName.length > 80) {
        throw Error('Enter a valid team name (1–80 characters).');
      }

      const created = transaction(() => {
        const leader = db.prepare('SELECT * FROM students WHERE id = ?').get(s.studentId);
        if (!leader || leader.status !== 'active' || !leader.verified) {
          throw Error('Your student account is not active.');
        }

        const dupTeamName = db
          .prepare(
            "SELECT 1 FROM teams WHERE event_id = ? AND lower(team_name) = lower(?) AND status = 'Confirmed'"
          )
          .get(ev.id, teamName);
        if (dupTeamName) throw Error('A team with this name is already registered for this event.');

        const { teamDepartment, teammateRecords, allMembers } = resolveAndValidateTeamRoster({
          ev,
          leader,
          rawMemberChessNumbers: input.memberChessNumbers,
          excludeTeamId: null,
          clientSuppliedDept: input.teamDepartment ?? input.department,
        });

        const teamId = `TEAM-${new Date().getFullYear()}-${randomBytes(3).toString('hex').toUpperCase()}`;
        const now = new Date().toISOString();

        db.prepare(
          `INSERT INTO teams(id, event_id, team_name, leader_student_id, leader_chess_number, department_code, status, created_at, updated_at)
           VALUES(?, ?, ?, ?, ?, ?, 'Confirmed', ?, ?)`
        ).run(teamId, ev.id, teamName, leader.id, leader.chess_number, teamDepartment, now, now);

        const insertMember = db.prepare(
          `INSERT INTO team_members(team_id, event_id, student_id, chess_number, role, status, added_at)
           VALUES(?, ?, ?, ?, ?, 'Confirmed', ?)`
        );
        insertMember.run(teamId, ev.id, leader.id, leader.chess_number, 'leader', now);
        for (const st of teammateRecords) {
          insertMember.run(teamId, ev.id, st.id, st.chess_number, 'member', now);
        }

        regAudit(teamId, 'team', ev.id, 'student', leader.id, 'team_created', {
          teamName,
          teamDepartment,
          leaderChessNumber: leader.chess_number,
          memberChessNumbers: allMembers.map((m) => m.chess_number),
        });
        audit('team_registration', `${teamId} "${teamName}" [${teamDepartment}] (${allMembers.map((m) => '#' + m.chess_number).join(', ')})`);

        return {
          id: teamId,
          eventId: ev.id,
          event: ev.name,
          type: 'Group',
          team: teamName,
          teamDepartment,
          leaderChessNumber: leader.chess_number,
          members: allMembers.map((m, idx) => ({
            studentId: m.id,
            chessNumber: m.chess_number,
            name: m.name,
            department: m.department,
            role: idx === 0 ? 'leader' : 'member',
          })),
          date: ev.date,
          status: 'Confirmed',
        };
      });

      return json(res, 201, created);
    }

    // Leader edits team membership
    if ((match = path.match(/^\/api\/student\/teams\/([^/]+)\/members$/)) && req.method === 'PUT') {
      const s = requireRole(req, 'student');
      const teamId = decodeURIComponent(match[1]);
      const input = await jsonBody(req);

      const updated = transaction(() => {
        const team = db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId);
        if (!team) throw Object.assign(Error('Team registration not found.'), { status: 404 });
        if (team.leader_student_id !== s.studentId) {
          throw Object.assign(Error('Only the team leader can edit team membership.'), { status: 403 });
        }
        if (team.status !== 'Confirmed') {
          throw Error('Cannot edit a cancelled team.');
        }

        const ev = getEventOrThrow(team.event_id);
        assertEventOpen(ev);

        const nextTeamName = input.teamName !== undefined ? String(input.teamName || '').trim() : team.team_name;
        if (!nextTeamName || nextTeamName.length > 80) {
          throw Error('Enter a valid team name (1–80 characters).');
        }
        const nameCollision = db
          .prepare(
            "SELECT 1 FROM teams WHERE event_id = ? AND lower(team_name) = lower(?) AND status = 'Confirmed' AND id != ?"
          )
          .get(ev.id, nextTeamName, teamId);
        if (nameCollision) throw Error('Another team is already using that name for this event.');

        const leader = db.prepare('SELECT * FROM students WHERE id = ?').get(team.leader_student_id);
        if (!leader || leader.status !== 'active' || !leader.verified) {
          throw Error('Team leader account is not active.');
        }

        const overrideRequested = input.overrideLimits === true;
        const overrideReason = String(input.overrideReason || '').trim();
        if (overrideRequested && !overrideReason) {
          throw Error('Provide an explicit audit reason when overriding participation limits.');
        }

        const { teamDepartment, teammateRecords, allMembers } = resolveAndValidateTeamRoster({
          ev,
          leader,
          rawMemberChessNumbers: input.memberChessNumbers,
          excludeTeamId: teamId,
          clientSuppliedDept: input.teamDepartment ?? input.department,
          allowLimitOverride: overrideRequested,
        });
        if (overrideRequested) {
          audit('admin_limit_override', `${teamId} "${nextTeamName}" by ${adminSession.profile?.username || 'admin'}: ${overrideReason}`);
        }

        const prevMembers = db
          .prepare('SELECT chess_number FROM team_members WHERE team_id = ?')
          .all(teamId)
          .map((m) => m.chess_number);

        const now = new Date().toISOString();
        db.prepare('UPDATE teams SET team_name = ?, department_code = ?, updated_at = ? WHERE id = ?').run(
          nextTeamName,
          teamDepartment,
          now,
          teamId
        );
        db.prepare('DELETE FROM team_members WHERE team_id = ?').run(teamId);

        const insertMember = db.prepare(
          `INSERT INTO team_members(team_id, event_id, student_id, chess_number, role, status, added_at)
           VALUES(?, ?, ?, ?, ?, 'Confirmed', ?)`
        );
        insertMember.run(teamId, ev.id, leader.id, leader.chess_number, 'leader', now);
        for (const st of teammateRecords) {
          insertMember.run(teamId, ev.id, st.id, st.chess_number, 'member', now);
        }

        regAudit(teamId, 'team', ev.id, 'student', leader.id, 'team_members_updated', {
          teamName: nextTeamName,
          teamDepartment,
          previousChessNumbers: prevMembers,
          updatedChessNumbers: allMembers.map((m) => m.chess_number),
        });
        audit('team_updated', `${teamId} "${nextTeamName}" [${teamDepartment}] (${allMembers.map((m) => '#' + m.chess_number).join(', ')})`);

        return {
          id: teamId,
          team: nextTeamName,
          teamDepartment,
          members: allMembers.map((m, idx) => ({
            studentId: m.id,
            chessNumber: m.chess_number,
            name: m.name,
            department: m.department,
            role: idx === 0 ? 'leader' : 'member',
          })),
        };
      });

      return json(res, 200, updated);
    }

    // Leader adds single member to existing team (enforces same-department transactionally)
    if ((match = path.match(/^\/api\/student\/teams\/([^/]+)\/members$/)) && req.method === 'POST') {
      const s = requireRole(req, 'student');
      const teamId = decodeURIComponent(match[1]);
      const input = await jsonBody(req);
      const updated = transaction(() => {
        const team = db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId);
        if (!team) throw Object.assign(Error('Team registration not found.'), { status: 404 });
        if (team.leader_student_id !== s.studentId) {
          throw Object.assign(Error('Only the team leader can add team members.'), { status: 403 });
        }
        if (team.status !== 'Confirmed') throw Error('Cannot modify a cancelled team.');
        const ev = getEventOrThrow(team.event_id);
        assertEventOpen(ev);
        const leader = db.prepare('SELECT * FROM students WHERE id = ?').get(team.leader_student_id);
        const existingTeammates = db
          .prepare("SELECT chess_number FROM team_members WHERE team_id = ? AND role = 'member' AND status = 'Confirmed'")
          .all(teamId)
          .map((m) => m.chess_number);
        const { teamDepartment, teammateRecords, allMembers } = resolveAndValidateTeamRoster({
          ev,
          leader,
          rawMemberChessNumbers: [...existingTeammates, input.chessNumber],
          excludeTeamId: teamId,
        });
        const added = teammateRecords[teammateRecords.length - 1];
        const now = new Date().toISOString();
        db.prepare('UPDATE teams SET department_code = ?, updated_at = ? WHERE id = ?').run(teamDepartment, now, teamId);
        db.prepare(
          `INSERT INTO team_members(team_id, event_id, student_id, chess_number, role, status, added_at)
           VALUES(?, ?, ?, ?, 'member', 'Confirmed', ?)`
        ).run(teamId, ev.id, added.id, added.chess_number, now);
        regAudit(teamId, 'team', ev.id, 'student', leader.id, 'team_member_added', {
          addedChessNumber: added.chess_number,
          teamDepartment,
        });
        return {
          id: teamId,
          teamDepartment,
          members: allMembers.map((m, idx) => ({
            studentId: m.id,
            chessNumber: m.chess_number,
            name: m.name,
            department: m.department,
            role: idx === 0 ? 'leader' : 'member',
          })),
        };
      });
      return json(res, 200, updated);
    }

    // Admin reviews / updates team members cleanly with same-department validation
    if ((match = path.match(/^\/api\/admin\/teams\/([^/]+)\/members$/)) && req.method === 'PUT') {
      const adminSession = requireRole(req, 'admin');
      const teamId = decodeURIComponent(match[1]);
      const input = await jsonBody(req);
      const updated = transaction(() => {
        const team = db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId);
        if (!team) throw Object.assign(Error('Team registration not found.'), { status: 404 });
        if (team.status !== 'Confirmed') throw Error('Cannot edit a cancelled team.');
        const ev = getEventOrThrow(team.event_id);
        const nextTeamName = input.teamName !== undefined ? String(input.teamName || '').trim() : team.team_name;
        if (!nextTeamName || nextTeamName.length > 80) throw Error('Enter a valid team name (1–80 characters).');
        const nameCollision = db
          .prepare("SELECT 1 FROM teams WHERE event_id = ? AND lower(team_name) = lower(?) AND status = 'Confirmed' AND id != ?")
          .get(ev.id, nextTeamName, teamId);
        if (nameCollision) throw Error('Another team is already using that name for this event.');

        const leader = db.prepare('SELECT * FROM students WHERE id = ?').get(team.leader_student_id);
        if (!leader || leader.status !== 'active' || !leader.verified) {
          throw Error('Team leader account is not active.');
        }

        const overrideRequested = input.overrideLimits === true;
        const overrideReason = String(input.overrideReason || '').trim();
        if (overrideRequested && !overrideReason) {
          throw Error('Provide an explicit audit reason when overriding participation limits.');
        }

        const { teamDepartment, teammateRecords, allMembers } = resolveAndValidateTeamRoster({
          ev,
          leader,
          rawMemberChessNumbers: input.memberChessNumbers,
          excludeTeamId: teamId,
          clientSuppliedDept: input.teamDepartment ?? input.department,
          allowLimitOverride: overrideRequested,
        });
        if (overrideRequested) {
          audit('admin_limit_override', `${teamId} "${nextTeamName}" by ${adminSession.profile?.username || 'admin'}: ${overrideReason}`);
        }

        const now = new Date().toISOString();
        db.prepare('UPDATE teams SET team_name = ?, department_code = ?, updated_at = ? WHERE id = ?').run(
          nextTeamName,
          teamDepartment,
          now,
          teamId
        );
        db.prepare('DELETE FROM team_members WHERE team_id = ?').run(teamId);
        const insertMember = db.prepare(
          `INSERT INTO team_members(team_id, event_id, student_id, chess_number, role, status, added_at)
           VALUES(?, ?, ?, ?, ?, 'Confirmed', ?)`
        );
        insertMember.run(teamId, ev.id, leader.id, leader.chess_number, 'leader', now);
        for (const st of teammateRecords) {
          insertMember.run(teamId, ev.id, st.id, st.chess_number, 'member', now);
        }

        regAudit(teamId, 'team', ev.id, 'admin', adminSession.profile?.username || 'admin', 'admin_team_updated', {
          teamName: nextTeamName,
          teamDepartment,
          memberChessNumbers: allMembers.map((m) => m.chess_number),
        });
        audit('admin_team_updated', `${teamId} "${nextTeamName}" [${teamDepartment}]`);

        // Keep any existing results synced if this team was a placement winner
        const existingResult = db.prepare('SELECT * FROM results WHERE event_id = ?').get(ev.id);
        if (existingResult) {
          const placements = JSON.parse(existingResult.placements || '[]');
          let changed = false;
          for (const p of placements) {
            if (p.registrationId === teamId) {
              changed = true;
              p.teamName = nextTeamName;
              p.teamDepartment = teamDepartment;
              p.scoringDepartment = teamDepartment;
              p.hasDepartmentMismatch = false;
              p.departments = [teamDepartment];
              p.members = allMembers.map((m, idx) => ({
                studentId: m.id,
                chessNumber: m.chess_number,
                role: idx === 0 ? 'leader' : 'member',
                name: m.name,
                admission: m.admission,
                department: m.department,
                semester: m.semester,
              }));
            }
          }
          if (changed) {
            const allocs = computeAllocationsForPlacements('Group', placements, getGroupScoringPolicy());
            const winners = placements.map((p) => [p.label, p.teamName, (p.departments || [teamDepartment]).join('/'), p.points]);
            db.prepare('UPDATE results SET placements = ?, winners = ?, department_allocations = ?, updated_at = ? WHERE id = ?').run(
              JSON.stringify(placements),
              JSON.stringify(winners),
              JSON.stringify(allocs),
              now,
              existingResult.id
            );
            recalculateDepartmentStandings();
          }
        }

        return {
          id: teamId,
          team: nextTeamName,
          teamDepartment,
          members: allMembers.map((m, idx) => ({
            studentId: m.id,
            chessNumber: m.chess_number,
            name: m.name,
            department: m.department,
            role: idx === 0 ? 'leader' : 'member',
          })),
        };
      });
      broadcastLiveUpdate('results_updated', { teamId });
      return json(res, 200, updated);
    }

    // Leader cancels team registration
    if ((match = path.match(/^\/api\/student\/teams\/([^/]+)\/cancel$/)) && req.method === 'POST') {
      const s = requireRole(req, 'student');
      const teamId = decodeURIComponent(match[1]);
      const result = transaction(() => {
        const team = db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId);
        if (!team) throw Object.assign(Error('Team registration not found.'), { status: 404 });
        if (team.leader_student_id !== s.studentId) {
          throw Object.assign(Error('Only the team leader can cancel this team registration.'), { status: 403 });
        }
        if (team.status !== 'Confirmed') throw Error('This team registration is already cancelled.');

        const ev = getEventOrThrow(team.event_id);
        if (!ev.allowCancel) throw Error('Cancellation is not permitted by this event’s rules.');
        assertEventOpen(ev);

        const now = new Date().toISOString();
        db.prepare("UPDATE teams SET status = 'Cancelled', updated_at = ?, cancelled_at = ? WHERE id = ?").run(
          now,
          now,
          teamId
        );
        db.prepare("UPDATE team_members SET status = 'Cancelled' WHERE team_id = ?").run(teamId);
        regAudit(teamId, 'team', ev.id, 'student', s.studentId, 'team_cancelled', {
          teamName: team.team_name,
        });
        audit('team_cancelled', `${teamId} "${team.team_name}"`);
        return { ok: true, id: teamId, status: 'Cancelled' };
      });
      return json(res, 200, result);
    }

    // Admin Routes
    if (req.method === 'GET' && path === '/api/admin/registrations') {
      requireRole(req, 'admin');
      return json(res, 200, getAdminRegistrationsPayload(Object.fromEntries(url.searchParams.entries())));
    }

    if (req.method === 'GET' && path === '/api/admin/export/preview') {
      requireRole(req, 'admin');
      const filters = Object.fromEntries(url.searchParams.entries());
      return json(res, 200, getExportSelection(filters).counts);
    }

    if (req.method === 'GET' && path === '/api/admin/export/registrations.xlsx') {
      requireRole(req, 'admin');
      const filters = Object.fromEntries(url.searchParams.entries());
      const scope = ['individual', 'groups', 'all'].includes(filters.scope) ? filters.scope : 'all';
      const buf = buildRegistrationsExcelBuffer(filters);
      const suffix = [
        scope,
        filters.eventId ? `event-${filters.eventId.slice(0, 12)}` : '',
        filters.department ? filters.department.toUpperCase() : '',
      ]
        .filter(Boolean)
        .join('-');
      res.writeHead(200, {
        'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'content-disposition': `attachment; filename="sargam-registrations-${suffix}.xlsx"`,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
      return res.end(buf);
    }

    if (req.method === 'GET' && (path === '/api/admin/roster' || path === '/api/admin/students')) {
      requireRole(req, 'admin');
      const students = db
        .prepare(
          `SELECT id, chess_number chessNumber, admission, name, department, semester, contact,
                  status, verified, import_batch_id importBatchId, created_at createdAt, updated_at updatedAt
           FROM students ORDER BY chess_number ASC`
        )
        .all();

      const eventsById = new Map(
        db
          .prepare('SELECT id, data FROM events')
          .all()
          .map((row) => [row.id, normalizeEventObject(JSON.parse(row.data))])
      );

      const participationByStudent = new Map();
      const ensurePart = (sid) => {
        if (!participationByStudent.has(sid)) {
          participationByStudent.set(sid, {
            indOnStage: 0,
            indOffStage: 0,
            groupCount: 0,
            events: [],
          });
        }
        return participationByStudent.get(sid);
      };

      const indRows = db
        .prepare(
          `SELECT id registrationId, student_id studentId, event_id eventId
           FROM individual_registrations WHERE status = 'Confirmed'`
        )
        .all();
      for (const r of indRows) {
        const ev = eventsById.get(r.eventId);
        if (!ev) continue;
        const p = ensurePart(r.studentId);
        if (ev.mode === 'On-Stage') p.indOnStage += 1;
        else p.indOffStage += 1;
        p.events.push({
          registrationId: r.registrationId,
          eventId: ev.id,
          eventName: ev.name,
          type: 'Individual',
          mode: ev.mode,
          role: 'participant',
        });
      }

      const grpRows = db
        .prepare(
          `SELECT tm.student_id studentId, tm.role, t.id teamId, t.team_name teamName, t.event_id eventId
           FROM team_members tm
           JOIN teams t ON t.id = tm.team_id
           WHERE tm.status = 'Confirmed' AND t.status = 'Confirmed'`
        )
        .all();
      for (const g of grpRows) {
        const ev = eventsById.get(g.eventId);
        if (!ev) continue;
        const p = ensurePart(g.studentId);
        p.groupCount += 1;
        p.events.push({
          registrationId: g.teamId,
          eventId: ev.id,
          eventName: ev.name,
          type: 'Group',
          mode: ev.mode,
          role: g.role,
          teamName: g.teamName,
        });
      }

      return json(
        res,
        200,
        students.map((st) => {
          const p = participationByStudent.get(st.id) || {
            indOnStage: 0,
            indOffStage: 0,
            groupCount: 0,
            events: [],
          };
          return {
            ...st,
            indOnStageCount: p.indOnStage,
            indOffStageCount: p.indOffStage,
            groupCount: p.groupCount,
            limitsReached: {
              indOnStage: p.indOnStage >= MAX_INDIVIDUAL_ONSTAGE,
              group: p.groupCount >= MAX_GROUP_EVENTS,
            },
            registeredEvents: p.events,
          };
        })
      );
    }

    if (req.method === 'POST' && path === '/api/admin/students') {
      requireRole(req, 'admin');
      const input = await jsonBody(req);
      const name = String(input.name || '').trim();
      const admission = String(input.admission || '').trim().toUpperCase();
      const dob = normalizeDob(input.dob);
      const department = String(input.department || '').trim().toUpperCase();
      const semester = String(input.semester || '').trim();
      const contact = String(input.contact || '').trim();
      if (!name || !admission || !dob || !department || !semester) {
        throw Error('Name, admission number, valid date of birth, department and semester are required.');
      }
      const created = transaction(() => {
        if (db.prepare('SELECT 1 FROM students WHERE admission = ?').get(admission)) {
          throw Object.assign(Error(`Student with admission number ${admission} already exists.`), { status: 409 });
        }
        const pool = buildAvailableChessPool();
        if (pool.length === 0) {
          throw Object.assign(Error('Chess Number capacity exhausted (all 9000 numbers 1000–9999 are assigned).'), {
            status: 409,
          });
        }
        const chessNumber = pool.pop();
        const now = new Date().toISOString();
        const salt = randomBytes(16);
        const hash = scryptSync(dob, salt, 64);
        const resInsert = db
          .prepare(
            `INSERT INTO students(chess_number, admission, name, dob_salt, dob_hash, department, semester, contact, status, verified, created_at, updated_at)
             VALUES(?, ?, ?, ?, ?, ?, ?, ?, 'active', 1, ?, ?)`
          )
          .run(chessNumber, admission, name, salt, hash, department, semester, contact, now, now);
        syncRosterDepartments();
        audit('student_created', `${admission} -> Chess #${chessNumber}`);
        return {
          id: Number(resInsert.lastInsertRowid),
          chessNumber,
          admission,
          name,
          department,
          semester,
          contact,
          status: 'active',
        };
      });
      return json(res, 201, created);
    }

    if ((match = path.match(/^\/api\/admin\/students\/(\d+)$/)) && req.method === 'PATCH') {
      requireRole(req, 'admin');
      const studentId = Number(match[1]);
      const input = await jsonBody(req);
      const updated = transaction(() => {
        const student = db.prepare('SELECT * FROM students WHERE id = ?').get(studentId);
        if (!student) throw Object.assign(Error('Student not found.'), { status: 404 });
        const name = input.name !== undefined ? String(input.name).trim() : student.name;
        const department = input.department !== undefined ? String(input.department).trim().toUpperCase() : student.department;
        const semester = input.semester !== undefined ? String(input.semester).trim() : student.semester;
        const contact = input.contact !== undefined ? String(input.contact).trim() : student.contact;
        const status =
          input.status && ['active', 'inactive', 'suspended'].includes(input.status) ? input.status : student.status;
        if (!name || !department || !semester) throw Error('Name, department and semester cannot be empty.');
        const now = new Date().toISOString();
        db.prepare(
          `UPDATE students SET name = ?, department = ?, semester = ?, contact = ?, status = ?, updated_at = ? WHERE id = ?`
        ).run(name, department, semester, contact, status, now, studentId);
        syncRosterDepartments();
        audit('student_updated', `${student.admission} (Chess #${student.chess_number}) -> ${status}`);
        return {
          id: student.id,
          chessNumber: student.chess_number,
          admission: student.admission,
          name,
          department,
          semester,
          contact,
          status,
        };
      });
      return json(res, 200, updated);
    }

    if (req.method === 'GET' && path === '/api/admin/import-batches') {
      requireRole(req, 'admin');
      return json(
        res,
        200,
        db
          .prepare(
            `SELECT id, filename, file_type fileType, total_rows totalRows, successful_count successful,
                    duplicate_count duplicates, invalid_count invalid, failed_count failed,
                    error_summary errorSummary, imported_by importedBy, created_at createdAt
             FROM import_batches ORDER BY id DESC LIMIT 50`
          )
          .all()
          .map((b) => ({
            ...b,
            errors: b.errorSummary ? JSON.parse(b.errorSummary) : [],
          }))
      );
    }

    if (req.method === 'GET' && path === '/api/admin/audit') {
      requireRole(req, 'admin');
      return json(res, 200, db.prepare('SELECT action, entity, at FROM audit ORDER BY id DESC LIMIT 200').all());
    }

    if (req.method === 'GET' && path === '/api/admin/admins') {
      requireRole(req, 'admin');
      return json(
        res,
        200,
        db.prepare('SELECT username, name, created_at createdAt FROM admin_accounts ORDER BY name').all()
      );
    }

    if (req.method === 'POST' && path === '/api/admin/admins') {
      const session = requireRole(req, 'admin');
      if (!session.master) {
        throw Object.assign(Error('Only the server administrator can add administrator accounts.'), { status: 403 });
      }
      const input = await jsonBody(req);
      const username = String(input.username || '').trim().toLowerCase();
      const name = String(input.name || '').trim();
      const password = String(input.password || '');
      if (!/^[a-z0-9._-]{3,40}$/.test(username) || !name || password.length < 12) {
        throw Error('Use a name, a username, and a password with at least 12 characters.');
      }
      const salt = randomBytes(16);
      const passwordHash = scryptSync(password, salt, 64);
      db.prepare('INSERT INTO admin_accounts(username, name, salt, password_hash, created_at) VALUES(?, ?, ?, ?, ?)').run(
        username,
        name,
        salt,
        passwordHash,
        new Date().toISOString()
      );
      audit('admin_account_created', username);
      return json(res, 201, { username, name });
    }

    if (req.method === 'POST' && path === '/api/admin/roster/import') {
      const session = requireRole(req, 'admin');
      const raw = await body(req, 12_000_000);
      const filename = decodeURIComponent(String(req.headers['x-file-name'] || 'roster.xlsx'));
      const contentType = String(req.headers['content-type'] || '');
      const fileType = filename.toLowerCase().endsWith('.xls')
        ? 'xls'
        : filename.toLowerCase().endsWith('.csv') || contentType.includes('text/csv')
          ? 'csv'
          : 'xlsx';
      const rows = parseSpreadsheetBuffer(raw, filename, contentType);
      const result = importRosterRows(rows, {
        filename,
        fileType,
        importedBy: session.profile?.username || session.profile?.name || 'admin',
      });
      if (result.capacityExhausted && result.successful === 0 && result.duplicates === 0 && result.invalid === 0) {
        return json(res, 409, {
          error: 'Chess Number capacity exhausted: all 9000 numbers (1000–9999) are already assigned.',
          ...result,
        });
      }
      return json(res, 200, result);
    }

    if (req.method === 'POST' && path === '/api/admin/roster/csv') {
      const session = requireRole(req, 'admin');
      const input = await jsonBody(req);
      const rows = parseSpreadsheetBuffer(Buffer.from(String(input.csv || ''), 'utf8'), 'roster.csv', 'text/csv');
      return json(
        res,
        200,
        importRosterRows(rows, {
          filename: 'roster.csv',
          fileType: 'csv',
          importedBy: session.profile?.username || session.profile?.name || 'admin',
        })
      );
    }

    if (req.method === 'POST' && path === '/api/admin/events') {
      requireRole(req, 'admin');
      const e = await jsonBody(req);
      const eventName = String(e.name || '').trim();
      if (!eventName) throw Error('Event name is required.');
      if (eventName.length > 140) throw Error('Event name cannot exceed 140 characters.');
      if (e.type !== 'Individual' && e.type !== 'Group') {
        throw Error('Event type must be Individual or Group.');
      }
      if (e.mode && !['On-Stage', 'Off-Stage'].includes(e.mode)) {
        throw Error('Event format must be On-Stage or Off-Stage.');
      }
      if (e.status && !['Draft', 'Open', 'Closed', 'Completed'].includes(e.status)) {
        throw Error('Invalid event registration status.');
      }
      const eventType = e.type;
      const dayRaw = String(e.day || '').trim();
      if (dayRaw) {
        const m = dayRaw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!m || !validCalendarDate(m[1], m[2], m[3])) {
          throw Error('Event date must be a valid calendar date (YYYY-MM-DD).');
        }
      }
      const deadlineRaw = String(e.deadline || '').trim();
      if (deadlineRaw) {
        const m = deadlineRaw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!m || !validCalendarDate(m[1], m[2], m[3])) {
          throw Error('Registration deadline must be a valid calendar date (YYYY-MM-DD).');
        }
      }
      if (dayRaw && deadlineRaw && deadlineRaw > dayRaw) {
        throw Error('Registration deadline cannot be after the event date.');
      }

      const existingRow = e.id ? db.prepare('SELECT data FROM events WHERE id = ?').get(String(e.id)) : null;
      const existing = existingRow ? JSON.parse(existingRow.data) : null;
      if (!existing) {
        const dup = db
          .prepare("SELECT id FROM events WHERE lower(trim(json_extract(data, '$.name'))) = lower(?) AND event_type = ?")
          .get(eventName, eventType);
        if (dup) {
          throw Object.assign(Error(`An ${eventType.toLowerCase()} event named "${eventName}" already exists.`), { status: 409 });
        }
      }
      if (eventType === 'Group') {
        const minSize = Number(e.minTeamSize);
        const maxSize = Number(e.maxTeamSize);
        if (e.minTeamSize === undefined || e.minTeamSize === null || e.minTeamSize === '' || !Number.isInteger(minSize) || minSize < 2) {
          throw Error('Minimum team size (Group) is required and must be an integer of at least 2.');
        }
        if (e.maxTeamSize === undefined || e.maxTeamSize === null || e.maxTeamSize === '' || !Number.isInteger(maxSize) || maxSize < minSize) {
          throw Error('Maximum team size (Group) is required and must be greater than or equal to minimum team size.');
        }
        if (maxSize > 50) {
          throw Error('Maximum team size cannot exceed 50 members.');
        }
      }
      const cleanInput = { ...e, name: eventName, type: eventType, day: dayRaw, deadline: deadlineRaw };
      if (eventType === 'Individual') {
        delete cleanInput.minTeamSize;
        delete cleanInput.maxTeamSize;
      }
      const saved = saveEventRow(normalizeEventObject(cleanInput, existing));
      audit(existing ? 'event_updated' : 'event_created', `${saved.id} (${saved.name})`);
      broadcastLiveUpdate('events_updated', { eventId: saved.id });
      return json(res, existing ? 200 : 201, { ...saved, created: !existing });
    }

    if (req.method === 'POST' && path === '/api/admin/departments') {
      requireRole(req, 'admin');
      const input = await jsonBody(req);
      const code = String(input.code || '').trim().toUpperCase();
      const name = String(input.name || '').trim();
      if (!/^[A-Z0-9]{2,8}$/.test(code) || !name) {
        throw Error('Enter a department name and a short abbreviation (2–8 alphanumeric chars).');
      }
      db.prepare('INSERT INTO departments(code, name) VALUES(?, ?)').run(code, name);
      audit('department_created', code);
      broadcastLiveUpdate('departments_updated', { code });
      return json(res, 201, { code, name, individualPoints: 0, groupPoints: 0, totalPoints: 0, points: 0, first: 0, second: 0, third: 0 });
    }

    if ((match = path.match(/^\/api\/admin\/events\/([^/]+)\/(participants|eligible-participants|individual-participants|teams)$/)) && req.method === 'GET') {
      requireRole(req, 'admin');
      const eventId = decodeURIComponent(match[1]);
      return json(res, 200, getEligibleParticipantsForEvent(eventId));
    }

    if (req.method === 'GET' && path === '/api/admin/results') {
      requireRole(req, 'admin');
      return json(res, 200, getAdminResultsPayload());
    }

    if (req.method === 'POST' && path === '/api/admin/results') {
      const session = requireRole(req, 'admin');
      const input = await jsonBody(req);
      const adminActor = session.profile?.username || session.profile?.name || 'Festival Administrator';
      const saved = saveOrPublishEventResult({
        eventId: input.eventId,
        eventName: input.event,
        placements: input.placements,
        action: input.action === 'draft' ? 'draft' : 'publish',
        reason: input.reason || '',
        adminActor,
        isUpdate: false,
      });
      return json(res, 201, saved);
    }

    if ((match = path.match(/^\/api\/admin\/results\/([^/]+)$/)) && req.method === 'PUT') {
      const session = requireRole(req, 'admin');
      const eventId = decodeURIComponent(match[1]);
      const input = await jsonBody(req);
      const adminActor = session.profile?.username || session.profile?.name || 'Festival Administrator';
      const saved = saveOrPublishEventResult({
        eventId,
        placements: input.placements,
        action: input.action === 'draft' ? 'draft' : 'publish',
        reason: input.reason || '',
        adminActor,
        isUpdate: true,
      });
      return json(res, 200, saved);
    }

    if (req.method === 'GET' && path === '/api/admin/settings') {
      requireRole(req, 'admin');
      return json(res, 200, { groupScoringPolicy: getGroupScoringPolicy() });
    }

    if (req.method === 'PUT' && path === '/api/admin/settings') {
      requireRole(req, 'admin');
      const input = await jsonBody(req);
      const policy = String(input.groupScoringPolicy || '').trim();
      if (!['split_equally', 'each_represented_department', 'team_leader_department'].includes(policy)) {
        throw Error('Invalid group scoring policy.');
      }
      const now = new Date().toISOString();
      transaction(() => {
        db.prepare(
          `INSERT INTO festival_settings(key, value, updated_at) VALUES('group_scoring_policy', ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
        ).run(policy, now);
        recalculateDepartmentStandings();
        audit('settings_updated', `group_scoring_policy=${policy}`);
      });
      broadcastLiveUpdate('departments_updated', { groupScoringPolicy: policy });
      return json(res, 200, { groupScoringPolicy: policy });
    }

    if (req.method === 'GET' && path === '/api/admin/announcements') {
      requireRole(req, 'admin');
      return json(
        res,
        200,
        db
          .prepare(
            `SELECT id, title, content, priority, status, attachment_url attachmentUrl,
                    created_by createdBy, created_at createdAt, updated_at updatedAt, published_at publishedAt
             FROM announcements ORDER BY updated_at DESC, id DESC`
          )
          .all()
      );
    }

    if (req.method === 'POST' && path === '/api/admin/announcements') {
      const session = requireRole(req, 'admin');
      const input = await jsonBody(req);
      const title = String(input.title || '').trim();
      const content = String(input.content || '').trim();
      const priority = ['general', 'important', 'urgent'].includes(input.priority) ? input.priority : 'general';
      const status = input.status === 'Draft' ? 'Draft' : 'Published';
      const attachmentUrl = String(input.attachmentUrl || '').trim();
      if (!title || !content) {
        throw Error('Title and announcement text are required.');
      }
      if (attachmentUrl && !/^https?:\/\/|^data:image\//i.test(attachmentUrl)) {
        throw Error('Attachment URL must start with http://, https://, or be an image data URL.');
      }
      const now = new Date().toISOString();
      const actor = session.profile?.username || session.profile?.name || 'Festival Administrator';
      const ins = db
        .prepare(
          `INSERT INTO announcements(title, content, priority, status, attachment_url, created_by, created_at, updated_at, published_at)
           VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(title, content, priority, status, attachmentUrl, actor, now, now, status === 'Published' ? now : null);
      const id = Number(ins.lastInsertRowid);
      audit(`announcement_${status.toLowerCase()}`, `${title} [${priority}]`);
      if (status === 'Published') {
        broadcastLiveUpdate('announcement_published', { announcementId: id, priority, title });
      }
      return json(res, 201, {
        id,
        title,
        content,
        priority,
        status,
        attachmentUrl,
        createdBy: actor,
        createdAt: now,
        updatedAt: now,
        publishedAt: status === 'Published' ? now : null,
      });
    }

    if ((match = path.match(/^\/api\/admin\/announcements\/(\d+)$/)) && req.method === 'PUT') {
      requireRole(req, 'admin');
      const id = Number(match[1]);
      const existing = db.prepare('SELECT * FROM announcements WHERE id = ?').get(id);
      if (!existing) throw Object.assign(Error('Announcement not found.'), { status: 404 });
      const input = await jsonBody(req);
      const title = input.title !== undefined ? String(input.title || '').trim() : existing.title;
      const content = input.content !== undefined ? String(input.content || '').trim() : existing.content;
      const priority = ['general', 'important', 'urgent'].includes(input.priority) ? input.priority : existing.priority;
      const status = input.status === 'Draft' ? 'Draft' : input.status === 'Published' ? 'Published' : existing.status;
      const attachmentUrl =
        input.attachmentUrl !== undefined ? String(input.attachmentUrl || '').trim() : existing.attachment_url;
      if (!title || !content) throw Error('Title and announcement text are required.');
      if (attachmentUrl && !/^https?:\/\/|^data:image\//i.test(attachmentUrl)) {
        throw Error('Attachment URL must start with http://, https://, or be an image data URL.');
      }
      const now = new Date().toISOString();
      const publishedAt = status === 'Published' ? existing.published_at || now : null;
      db.prepare(
        `UPDATE announcements SET title = ?, content = ?, priority = ?, status = ?, attachment_url = ?, updated_at = ?, published_at = ?
         WHERE id = ?`
      ).run(title, content, priority, status, attachmentUrl, now, publishedAt, id);
      audit(`announcement_updated_${status.toLowerCase()}`, `${title} [${priority}]`);
      broadcastLiveUpdate('announcement_published', { announcementId: id, priority, title, status });
      return json(res, 200, {
        id,
        title,
        content,
        priority,
        status,
        attachmentUrl,
        updatedAt: now,
        publishedAt,
      });
    }

    if ((match = path.match(/^\/api\/admin\/announcements\/(\d+)$/)) && req.method === 'DELETE') {
      requireRole(req, 'admin');
      const id = Number(match[1]);
      const existing = db.prepare('SELECT * FROM announcements WHERE id = ?').get(id);
      if (!existing) throw Object.assign(Error('Announcement not found.'), { status: 404 });
      db.prepare('DELETE FROM announcements WHERE id = ?').run(id);
      audit('announcement_deleted', existing.title);
      broadcastLiveUpdate('announcement_deleted', { announcementId: id });
      return json(res, 200, { ok: true });
    }

    if (path.startsWith('/api/')) return json(res, 404, { error: 'API route not found.' });
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405);
      return res.end('Method not allowed');
    }
    return await sendFile(res, path, req.method);
  } catch (error) {
    return json(res, error.status || 400, { error: error.message || 'Request could not be completed.' });
  }
});

const port = Number(process.env.PORT || 4174);
const host = process.env.HOST || '0.0.0.0';
recalculateDepartmentStandings();
server.listen(port, host, () => {
  console.log(`Sargam is running at http://127.0.0.1:${port}`);
  if (host === '0.0.0.0') {
    const nets = networkInterfaces();
    for (const infos of Object.values(nets)) {
      for (const net of infos || []) {
        if (net.family === 'IPv4' && !net.internal) {
          console.log(`Network access: http://${net.address}:${port}`);
        }
      }
    }
  }
});
