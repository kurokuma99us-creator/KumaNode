/**
 * @file SQLite schema v1 for KumaNode: members, tokens, projects, unlimited-depth nodes, proposals, progress logs,
 * sessions, demos, audit logs, rules and key-value settings.
 */
import type { DatabaseSync } from 'node:sqlite';

/** Current SQLite PRAGMA user_version. */
export const CURRENT_SCHEMA_VERSION = 6;

/** DDL statements applied to a fresh KumaNode SQLite database. */
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS members (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  created_at TEXT NOT NULL,
  disabled_at TEXT
);

CREATE TABLE IF NOT EXISTS access_tokens (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  label TEXT NOT NULL,
  hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  origin TEXT NOT NULL DEFAULT 'issued'
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'general',
  local_path TEXT NOT NULL DEFAULT '',
  remote_url TEXT NOT NULL DEFAULT '',
  integration_branch TEXT NOT NULL DEFAULT 'main',
  commit_url_template TEXT NOT NULL DEFAULT '',
  demo_port INTEGER NOT NULL,
  next_node_seq INTEGER NOT NULL DEFAULT 1,
  lifecycle TEXT NOT NULL DEFAULT 'active',
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS nodes (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  parent_id TEXT REFERENCES nodes(id) ON DELETE CASCADE,
  short_code TEXT NOT NULL,
  title TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'task',
  labels_json TEXT NOT NULL DEFAULT '[]',
  executor TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'todo',
  details TEXT NOT NULL DEFAULT '',
  references_json TEXT NOT NULL DEFAULT '[]',
  dependencies_json TEXT NOT NULL DEFAULT '[]',
  images_json TEXT NOT NULL DEFAULT '[]',
  attachments_json TEXT NOT NULL DEFAULT '[]',
  git_refs_json TEXT NOT NULL DEFAULT '[]',
  position INTEGER NOT NULL DEFAULT 0,
  lifecycle TEXT NOT NULL DEFAULT 'active',
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(project_id, short_code)
);

CREATE INDEX IF NOT EXISTS idx_nodes_project_parent ON nodes(project_id, parent_id, position);

CREATE TABLE IF NOT EXISTS proposals (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  node_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  versions_json TEXT NOT NULL DEFAULT '[]',
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_proposals_project_node ON proposals(project_id, node_id);

CREATE TABLE IF NOT EXISTS progress_logs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  node_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  commit_sha TEXT,
  author TEXT,
  by_agent INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  resolved_by TEXT,
  superseded_at TEXT,
  superseded_by TEXT,
  supersede_reason TEXT
);

CREATE INDEX IF NOT EXISTS idx_progress_project_node ON progress_logs(project_id, node_id, created_at);

CREATE TABLE IF NOT EXISTS node_sessions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  node_id TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL,
  client TEXT NOT NULL,
  session_ref TEXT,
  resume_hint TEXT,
  cwd TEXT NOT NULL,
  branch TEXT,
  started_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_node_member_cwd ON node_sessions(node_id, member_id, cwd);

CREATE TABLE IF NOT EXISTS demo_publishes (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  node_id TEXT REFERENCES nodes(id) ON DELETE SET NULL,
  label TEXT,
  commit_sha TEXT NOT NULL DEFAULT '',
  branch TEXT NOT NULL DEFAULT '',
  dirty INTEGER NOT NULL DEFAULT 0,
  entry TEXT NOT NULL DEFAULT 'index.html',
  file_count INTEGER NOT NULL DEFAULT 0,
  bytes INTEGER NOT NULL DEFAULT 0,
  member_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_demo_project_created ON demo_publishes(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  member_id TEXT NOT NULL,
  via TEXT NOT NULL,
  author TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  project_id TEXT,
  summary TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_project_at ON audit_logs(project_id, at DESC);

CREATE TABLE IF NOT EXISTS rule_files (
  scope TEXT NOT NULL,
  path TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (scope, path)
);

CREATE TABLE IF NOT EXISTS rule_sets (
  scope TEXT PRIMARY KEY,
  agents_content TEXT NOT NULL DEFAULT '',
  skill_content TEXT NOT NULL DEFAULT '',
  revision INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

/** Applies schema DDL and stamps `PRAGMA user_version`. */
export function applySchema(db: DatabaseSync): void {
  db.exec(SCHEMA_SQL);
  db.exec(`PRAGMA user_version = ${CURRENT_SCHEMA_VERSION}`);
}

/** Performs clean in-place upgrades from earlier KumaNode schema versions without losing user data. */
export function migrateSchema(db: DatabaseSync, fromVersion: number): void {
  if (fromVersion < 2) {
    const projectCols = db.prepare('PRAGMA table_info(projects)').all() as { name?: string }[];
    if (!projectCols.some(col => col.name === 'kind')) {
      db.exec("ALTER TABLE projects ADD COLUMN kind TEXT NOT NULL DEFAULT 'general'");
    }
    db.exec(`
      CREATE TABLE IF NOT EXISTS rule_files (
        scope TEXT NOT NULL,
        path TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL,
        PRIMARY KEY (scope, path)
      );
    `);

    // Migrate any legacy per-project custom rule_sets content into multi-file `rule_files`
    const hasLegacyTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'rule_sets'").get();
    if (hasLegacyTable) {
      const legacyRows = db
        .prepare("SELECT scope, agents_content, skill_content, updated_at FROM rule_sets WHERE scope != 'common'")
        .all() as { scope?: string; agents_content?: string; skill_content?: string; updated_at?: string }[];
      const insertFile = db.prepare(
        `INSERT OR IGNORE INTO rule_files (scope, path, content, updated_at) VALUES (?, ?, ?, ?)`,
      );
      for (const row of legacyRows) {
        const projectId = String(row.scope ?? '').trim();
        if (!projectId) continue;
        const agents = String(row.agents_content ?? '').trim();
        const skill = String(row.skill_content ?? '').trim();
        const updatedAt = String(row.updated_at ?? new Date().toISOString());
        if (agents || skill) {
          const sections = ['# 專案專屬規範'];
          if (agents) sections.push(agents);
          if (skill) sections.push('## 原自訂技能補充', skill);
          insertFile.run(`project:${projectId}`, 'rules/project/README.md', `${sections.join('\n\n')}\n`, updatedAt);
          db.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)`).run(
            `rules:seeded:project:${projectId}`,
            '1',
          );
        }
      }
    }
    db.exec('PRAGMA user_version = 2');
  }
  if (fromVersion < 3) {
    const tokenCols = db.prepare('PRAGMA table_info(access_tokens)').all() as { name?: string }[];
    if (tokenCols.some(col => col.name === 'revoked_at')) {
      db.exec("DELETE FROM access_tokens WHERE revoked_at IS NOT NULL AND revoked_at != ''");
      db.exec('ALTER TABLE access_tokens DROP COLUMN revoked_at');
    }
    db.exec('PRAGMA user_version = 3');
  }
  if (fromVersion < 4) {
    const nodeCols = tableColumns(db, 'nodes');
    if (nodeCols) {
      if (!nodeCols.has('kind')) db.exec("ALTER TABLE nodes ADD COLUMN kind TEXT NOT NULL DEFAULT 'task'");
      if (!nodeCols.has('labels_json')) db.exec("ALTER TABLE nodes ADD COLUMN labels_json TEXT NOT NULL DEFAULT '[]'");
      if (!nodeCols.has('executor')) db.exec("ALTER TABLE nodes ADD COLUMN executor TEXT NOT NULL DEFAULT ''");
      // Root nodes become `project`; any node that already has children becomes a `group`.
      db.exec("UPDATE nodes SET kind = 'project' WHERE parent_id IS NULL");
      db.exec(
        "UPDATE nodes SET kind = 'group' WHERE parent_id IS NOT NULL AND id IN (SELECT DISTINCT parent_id FROM nodes WHERE parent_id IS NOT NULL)",
      );
    }
    const progressCols = tableColumns(db, 'progress_logs');
    if (progressCols) {
      if (!progressCols.has('superseded_at')) db.exec('ALTER TABLE progress_logs ADD COLUMN superseded_at TEXT');
      if (!progressCols.has('superseded_by')) db.exec('ALTER TABLE progress_logs ADD COLUMN superseded_by TEXT');
      if (!progressCols.has('supersede_reason')) db.exec('ALTER TABLE progress_logs ADD COLUMN supersede_reason TEXT');
    }
    db.exec('PRAGMA user_version = 4');
  }
  if (fromVersion < 5) {
    const tokenCols = tableColumns(db, 'access_tokens');
    if (tokenCols && !tokenCols.has('origin')) {
      db.exec("ALTER TABLE access_tokens ADD COLUMN origin TEXT NOT NULL DEFAULT 'issued'");
      // Before v5 the loopback bootstrap was the only issuer of owner browser tokens labelled 本機瀏覽器.
      db.exec(
        "UPDATE access_tokens SET origin = 'loopback' WHERE kind = 'browser' AND label = '本機瀏覽器' AND member_id IN (SELECT id FROM members WHERE role = 'owner')",
      );
    }
    db.exec('PRAGMA user_version = 5');
  }
  if (fromVersion < 6) {
    // Proposal discussion comments were removed; drop the stored ones from every version.
    if (tableColumns(db, 'proposals')) {
      const rows = db.prepare('SELECT id, versions_json FROM proposals').all() as {
        id?: string;
        versions_json?: string;
      }[];
      const update = db.prepare('UPDATE proposals SET versions_json = ? WHERE id = ?');
      for (const row of rows) {
        const next = stripProposalComments(String(row.versions_json ?? ''));
        if (next !== null) update.run(next, String(row.id));
      }
    }
    db.exec('PRAGMA user_version = 6');
  }
}

/** Versions JSON without the legacy `comments` arrays, or `null` when nothing needs to change. */
function stripProposalComments(raw: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  let changed = false;
  const versions = parsed.map((version: unknown) => {
    if (!version || typeof version !== 'object' || !('comments' in version)) return version;
    changed = true;
    const { comments: _comments, ...rest } = version as Record<string, unknown>;
    return rest;
  });
  return changed ? JSON.stringify(versions) : null;
}

/** Column names of an existing table, or `null` when the table does not exist. */
function tableColumns(db: DatabaseSync, table: string): Set<string> | null {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name?: string }[];
  return cols.length > 0 ? new Set(cols.map(col => String(col.name))) : null;
}
