import initSqlJs, { Database as SqlJsDatabase } from 'sql.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { app } from 'electron';
import { getDbPath } from './paths.js';
import { initFtsSchema } from './ftsIndex.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

type Row = Record<string, unknown>;

class Statement {
  constructor(
    private db: SqlJsDatabase,
    private sql: string,
    private persist: () => void,
  ) {}

  get(...params: unknown[]): Row | undefined {
    const stmt = this.db.prepare(this.sql);
    try {
      if (params.length) stmt.bind(params as never);
      if (stmt.step()) return stmt.getAsObject() as Row;
      return undefined;
    } finally {
      stmt.free();
    }
  }

  all(...params: unknown[]): Row[] {
    const stmt = this.db.prepare(this.sql);
    const rows: Row[] = [];
    try {
      if (params.length) stmt.bind(params as never);
      while (stmt.step()) rows.push(stmt.getAsObject() as Row);
      return rows;
    } finally {
      stmt.free();
    }
  }

  run(...params: unknown[]) {
    this.db.run(this.sql, params as (string | number | null)[]);
    this.persist();
  }
}

export class DbWrapper {
  constructor(
    private db: SqlJsDatabase,
    private persist: () => void,
  ) {}

  exec(sql: string) {
    this.db.exec(sql);
    this.persist();
  }

  prepare(sql: string) {
    return new Statement(this.db, sql, this.persist);
  }

  batch<T>(fn: () => T): T {
    persistBatchDepth += 1;
    try {
      return fn();
    } finally {
      persistBatchDepth -= 1;
      if (persistBatchDepth === 0) this.persist();
    }
  }

  pragma(_p: string) {
    /* sql.js 忽略 pragma */
  }
}

let db: DbWrapper | null = null;
let rawDb: SqlJsDatabase | null = null;
let initPromise: Promise<void> | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let persistWriting = false;
let persistQueued = false;
let persistVersion = 0;
let persistBatchDepth = 0;

function getWasmPath(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'sql-wasm.wasm');
  }
  return path.join(__dirname, '../../node_modules/sql.js/dist/sql-wasm.wasm');
}

function writeDbFileSync() {
  if (!rawDb) return;
  fs.writeFileSync(getDbPath(), Buffer.from(rawDb.export()));
}

function persistDb() {
  if (persistBatchDepth > 0) return;
  persistVersion += 1;
  persistQueued = true;
  if (persistTimer || persistWriting) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void persistDbAsync();
  }, 300);
}

async function persistDbAsync() {
  if (!rawDb || !persistQueued) return;
  const writeVersion = persistVersion;
  persistQueued = false;
  persistWriting = true;
  try {
    const snapshot = Buffer.from(rawDb.export());
    const dbPath = getDbPath();
    const tmpPath = `${dbPath}.${process.pid}.tmp`;
    await fs.promises.writeFile(tmpPath, snapshot);
    if (writeVersion === persistVersion) {
      await fs.promises.rename(tmpPath, dbPath);
    } else {
      await fs.promises.rm(tmpPath, { force: true });
      persistQueued = true;
    }
  } catch (err) {
    console.error('[database] async persist failed', err);
    persistQueued = true;
  } finally {
    persistWriting = false;
    if (persistQueued && !persistTimer) {
      persistTimer = setTimeout(() => {
        persistTimer = null;
        void persistDbAsync();
      }, 300);
    }
  }
}

export function flushDbSync() {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  persistVersion += 1;
  persistQueued = false;
  writeDbFileSync();
}

async function bootstrapDb(): Promise<void> {
  if (db) return;
  const wasmPath = getWasmPath();
  if (!fs.existsSync(wasmPath)) {
    throw new Error(`找不到 sql.js WASM：${wasmPath}`);
  }
  const SQL = await initSqlJs({ locateFile: () => wasmPath });
  const dbPath = getDbPath();
  rawDb = fs.existsSync(dbPath) ? new SQL.Database(fs.readFileSync(dbPath)) : new SQL.Database();
  db = new DbWrapper(rawDb, persistDb);
  initSchema(db);
  persistDb();
}

export function ensureDbInit(): Promise<void> {
  initPromise ??= bootstrapDb();
  return initPromise;
}

export async function initDb(): Promise<void> {
  return ensureDbInit();
}

export function getDb(): DbWrapper {
  if (!db) throw new Error('Database not initialized');
  return db;
}

function initSchema(database: DbWrapper) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS task_levels (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      sort_order INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS important_notes (
      id TEXT PRIMARY KEY,
      occurred_at TEXT NOT NULL,
      location TEXT,
      event TEXT NOT NULL,
      remark TEXT,
      memo TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS task_records (
      id TEXT PRIMARY KEY,
      occurred_at TEXT NOT NULL,
      description TEXT NOT NULL,
      level_id TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      due_date TEXT,
      result TEXT,
      remark TEXT,
      memo TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS todos (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      occurred_at TEXT,
      due_date TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      remark TEXT,
      memo TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS meetings (
      id TEXT PRIMARY KEY,
      occurred_at TEXT NOT NULL,
      title TEXT NOT NULL,
      participants TEXT,
      summary TEXT,
      memo TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      start_date TEXT,
      location TEXT,
      owner_name TEXT,
      general_contractor TEXT,
      design_party TEXT,
      supervision_party TEXT,
      construction_party TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS project_modules (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      name TEXT NOT NULL,
      module_type TEXT NOT NULL DEFAULT 'ledger',
      sort_order INTEGER DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS module_columns (
      id TEXT PRIMARY KEY,
      module_id TEXT NOT NULL,
      name TEXT NOT NULL,
      col_key TEXT NOT NULL,
      col_type TEXT NOT NULL DEFAULT 'text',
      sort_order INTEGER DEFAULT 0,
      FOREIGN KEY (module_id) REFERENCES project_modules(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS module_rows (
      id TEXT PRIMARY KEY,
      module_id TEXT NOT NULL,
      data_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (module_id) REFERENCES project_modules(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS project_notes (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      title TEXT NOT NULL,
      content_html TEXT,
      note_type TEXT NOT NULL DEFAULT 'note',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS problem_categories (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE
    );

    CREATE TABLE IF NOT EXISTS problem_library (
      id TEXT PRIMARY KEY,
      occurred_at TEXT,
      project_name TEXT,
      problem_type TEXT,
      category_id TEXT,
      description TEXT,
      measures TEXT,
      remark TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS knowledge_folders (
      id TEXT PRIMARY KEY,
      parent_id TEXT,
      name TEXT NOT NULL,
      is_encrypted INTEGER DEFAULT 0,
      recovery_hint TEXT,
      encryption_salt TEXT,
      password_hash TEXT,
      recovery_hash TEXT,
      encrypted_key TEXT,
      recovery_key TEXT,
      sort_order INTEGER DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS knowledge_items (
      id TEXT PRIMARY KEY,
      folder_id TEXT,
      title TEXT NOT NULL,
      item_type TEXT NOT NULL,
      content_html TEXT,
      file_path TEXT,
      file_ext TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS quiz_categories (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      parent_id TEXT
    );

    CREATE TABLE IF NOT EXISTS quiz_questions (
      id TEXT PRIMARY KEY,
      category_id TEXT,
      q_type TEXT NOT NULL,
      stem TEXT NOT NULL,
      options_json TEXT,
      answer TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_task_status ON task_records(status);
    CREATE INDEX IF NOT EXISTS idx_todo_status ON todos(status);
    CREATE INDEX IF NOT EXISTS idx_important_time ON important_notes(occurred_at DESC);
    CREATE INDEX IF NOT EXISTS idx_module_rows ON module_rows(module_id);
  `);

  for (const sql of [
    'ALTER TABLE projects ADD COLUMN start_date TEXT',
    'ALTER TABLE projects ADD COLUMN location TEXT',
    'ALTER TABLE projects ADD COLUMN owner_name TEXT',
    'ALTER TABLE projects ADD COLUMN general_contractor TEXT',
    'ALTER TABLE projects ADD COLUMN design_party TEXT',
    'ALTER TABLE projects ADD COLUMN supervision_party TEXT',
    'ALTER TABLE projects ADD COLUMN construction_party TEXT',
    'ALTER TABLE todos ADD COLUMN occurred_at TEXT',
    'ALTER TABLE knowledge_folders ADD COLUMN encryption_salt TEXT',
    'ALTER TABLE knowledge_folders ADD COLUMN password_hash TEXT',
    'ALTER TABLE knowledge_folders ADD COLUMN recovery_hash TEXT',
    'ALTER TABLE knowledge_folders ADD COLUMN encrypted_key TEXT',
    'ALTER TABLE knowledge_folders ADD COLUMN recovery_key TEXT',
    'ALTER TABLE module_rows ADD COLUMN sort_order INTEGER DEFAULT 0',
    'ALTER TABLE important_notes ADD COLUMN memo TEXT',
    'ALTER TABLE task_records ADD COLUMN memo TEXT',
    'ALTER TABLE todos ADD COLUMN memo TEXT',
    'ALTER TABLE meetings ADD COLUMN memo TEXT',
  ]) {
    try {
      database.exec(sql);
    } catch {
      /* column already exists */
    }
  }

  initFtsSchema(database);

  const levelCount = database.prepare('SELECT COUNT(*) as c FROM task_levels').get() as { c: number };
  if (levelCount.c === 0) {
    const insert = database.prepare('INSERT INTO task_levels (id, name, sort_order) VALUES (?, ?, ?)');
    insert.run('level-high', '高', 0);
    insert.run('level-mid', '中', 1);
    insert.run('level-low', '低', 2);
  }
}

export function colKeyFromName(name: string): string {
  return name.replace(/\s+/g, '_').replace(/[()（）]/g, '');
}

export function getDefaultExperimentColumns() {
  const cols = [
    '单位工程名称', '使用部位', '材料名称', '实验类别', '牌号/材质', '规格直径(mm)',
    '代表数量/浇筑量', '生产厂家', '质保书编号', '批号/龄期', '取样数量',
    '浇筑/委托日期', '实验日期', '委托单编号', '试验报告编号', '报审编号', '备注',
  ];
  return cols.map((name, i) => ({
    name,
    col_key: colKeyFromName(name),
    col_type: name.includes('日期') ? 'date' : 'text',
    sort_order: i,
  }));
}

export {
  getDefaultProblemLedgerColumns,
  shouldMigrateProblemLedgerColumns,
  problemLedgerStatsCategory,
  PROBLEM_LEDGER_COLUMNS,
} from './problemLedgerColumns.js';

export function nowIso() {
  return new Date().toISOString();
}
