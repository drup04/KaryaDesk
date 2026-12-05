import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { initialState } from './seed-data.ts';

export const COLLECTIONS = Object.keys(initialState);
const backendDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function createDatabase(filename = process.env.DATABASE_PATH
  ? path.resolve(process.env.DATABASE_PATH)
  : path.join(backendDirectory, 'data', 'karyadesk.sqlite')) {
  if (filename !== ':memory:') {
    fs.mkdirSync(path.dirname(filename), { recursive: true });
  }

  const db = new Database(filename);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.exec(`
    CREATE TABLE IF NOT EXISTS records (
      collection TEXT NOT NULL,
      id TEXT NOT NULL,
      position INTEGER NOT NULL,
      payload TEXT NOT NULL CHECK (json_valid(payload)),
      PRIMARY KEY (collection, id)
    );
    CREATE INDEX IF NOT EXISTS records_by_collection_position
      ON records(collection, position);
    CREATE TABLE IF NOT EXISTS metadata (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'finance', 'sales', 'viewer')),
      active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
      must_change_password INTEGER NOT NULL DEFAULT 0 CHECK (must_change_password IN (0, 1)),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessions_by_user ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS sessions_by_expiry ON sessions(expires_at);
  `);

  const count = db.prepare('SELECT COUNT(*) AS count FROM records').get().count;
  if (count === 0) {
    replaceWorkspace(db, initialState);
  }

  return db;
}

export function getCollection(db, collection) {
  return db.prepare(
    'SELECT payload FROM records WHERE collection = ? ORDER BY position ASC',
  ).all(collection).map((row) => JSON.parse(row.payload));
}

export function getRecord(db, collection, id) {
  const row = db.prepare(
    'SELECT payload FROM records WHERE collection = ? AND id = ?',
  ).get(collection, id);
  return row ? JSON.parse(row.payload) : undefined;
}

export function insertRecord(db, collection, record) {
  const position = db.prepare(
    'SELECT COALESCE(MAX(position), -1) + 1 AS position FROM records WHERE collection = ?',
  ).get(collection).position;
  db.prepare(
    'INSERT INTO records (collection, id, position, payload) VALUES (?, ?, ?, ?)',
  ).run(collection, record.id, position, JSON.stringify(record));
}

export function updateRecord(db, collection, record) {
  const result = db.prepare(
    'UPDATE records SET payload = ? WHERE collection = ? AND id = ?',
  ).run(JSON.stringify(record), collection, record.id);
  return result.changes > 0;
}

export function replaceWorkspace(db, state) {
  const replace = db.transaction(() => {
    db.prepare('DELETE FROM records').run();
    const insert = db.prepare(
      'INSERT INTO records (collection, id, position, payload) VALUES (?, ?, ?, ?)',
    );

    for (const [collection, records] of Object.entries(state)) {
      records.forEach((record, position) => {
        insert.run(collection, record.id, position, JSON.stringify(record));
      });
    }

    db.prepare(`
      INSERT INTO metadata (key, value) VALUES ('updatedAt', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(new Date().toISOString());
    const revision = getRevision(db) + 1;
    db.prepare(`
      INSERT INTO metadata (key, value) VALUES ('revision', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(String(revision));
  });
  replace();
}

export function getRevision(db) {
  const row = db.prepare("SELECT value FROM metadata WHERE key = 'revision'").get();
  return row ? Number(row.value) : 0;
}

export function incrementRevision(db) {
  const revision = getRevision(db) + 1;
  db.prepare(`
    INSERT INTO metadata (key, value) VALUES ('revision', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(String(revision));
  return revision;
}

export function getWorkspace(db) {
  return Object.fromEntries(COLLECTIONS.map((collection) => [
    collection,
    getCollection(db, collection),
  ]));
}

export function appendAuditEvent(db, event) {
  insertRecord(db, 'auditEvents', event);
}

export function getUserCount(db) {
  return db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
}

export function getUserByEmail(db, email) {
  return db.prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE').get(email);
}

export function getUserById(db, id) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

export function listUsers(db) {
  return db.prepare(`
    SELECT id, email, display_name AS displayName, role, active,
      must_change_password AS mustChangePassword, created_at AS createdAt
    FROM users ORDER BY display_name COLLATE NOCASE
  `).all().map((user) => ({
    ...user,
    active: Boolean(user.active),
    mustChangePassword: Boolean(user.mustChangePassword),
  }));
}

export function insertUser(db, user) {
  db.prepare(`
    INSERT INTO users (id, email, display_name, password_hash, role, active,
      must_change_password, created_at, updated_at)
    VALUES (@id, @email, @displayName, @passwordHash, @role, @active,
      @mustChangePassword, @createdAt, @updatedAt)
  `).run({
    ...user,
    email: user.email.toLowerCase(),
    active: user.active ? 1 : 0,
    mustChangePassword: user.mustChangePassword ? 1 : 0,
  });
}

export function updateUser(db, id, updates) {
  const allowedFields = {
    displayName: 'display_name',
    passwordHash: 'password_hash',
    role: 'role',
    active: 'active',
    mustChangePassword: 'must_change_password',
  };
  const entries = Object.entries(updates).filter(([field]) => allowedFields[field]);
  if (!entries.length) return false;
  const setClause = entries.map(([field]) => `${allowedFields[field]} = @${field}`).join(', ');
  const values = Object.fromEntries(entries);
  if ('active' in values) values.active = values.active ? 1 : 0;
  if ('mustChangePassword' in values) values.mustChangePassword = values.mustChangePassword ? 1 : 0;
  values.updatedAt = new Date().toISOString();
  const result = db.prepare(`
    UPDATE users SET ${setClause}, updated_at = @updatedAt WHERE id = @id
  `).run({ ...values, id });
  return result.changes > 0;
}

export function createSession(db, session) {
  db.prepare(`
    INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at)
    VALUES (@tokenHash, @userId, @createdAt, @expiresAt, @lastSeenAt)
  `).run(session);
}

export function getSession(db, tokenHash) {
  return db.prepare(`
    SELECT sessions.user_id AS userId, sessions.expires_at AS expiresAt,
      users.id, users.email, users.display_name AS displayName,
      users.role, users.active, users.must_change_password AS mustChangePassword
    FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ?
  `).get(tokenHash);
}

export function deleteSession(db, tokenHash) {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

export function deleteUserSessions(db, userId, exceptTokenHash) {
  if (exceptTokenHash) {
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(userId, exceptTokenHash);
  } else {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  }
}

export function deleteExpiredSessions(db) {
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString());
}

export function getActiveOwnerCount(db) {
  return db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'owner' AND active = 1").get().count;
}
