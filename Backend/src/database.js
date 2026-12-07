import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { MongoClient } from 'mongodb';
import { initialState } from './seed-data.ts';

export const COLLECTIONS = Object.keys(initialState);
const backendDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function createDatabase(uri = process.env.MONGODB_URI) {
  if (uri === ':memory:') return createSqliteTestDatabase();
  if (uri?.startsWith('sqlite:')) return createSqliteFileDatabase(uri);
  if (!uri) throw new Error('MONGODB_URI must be configured before starting the API.');
  return connectMongoDatabase(uri).catch((error) => {
    if (process.env.NODE_ENV === 'production') throw error;
    console.warn(`MongoDB unavailable; using the local SQLite fallback: ${error.message}`);
    return createSqliteFileDatabase(
      `sqlite:${process.env.LEGACY_SQLITE_PATH || './data/karyadesk.sqlite'}`,
    );
  });
}

function createSqliteFileDatabase(uri) {
  const configuredPath = uri.slice('sqlite:'.length);
  const resolvedPath = path.isAbsolute(configuredPath)
    ? configuredPath
    : path.resolve(backendDirectory, configuredPath);
  fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });

  const db = new Database(resolvedPath);
  db.kind = 'sqlite-test';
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
      customer_id TEXT,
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
  const userColumns = db.prepare('PRAGMA table_info(users)').all();
  if (!userColumns.some((column) => column.name === 'customer_id')) {
    db.exec('ALTER TABLE users ADD COLUMN customer_id TEXT');
  }

  if (db.prepare('SELECT COUNT(*) AS count FROM records').get().count === 0) {
    sqliteReplaceWorkspace(db, initialState);
  }
  return db;
}

async function connectMongoDatabase(uri) {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 });
  try {
    await client.connect();
    const database = client.db(process.env.MONGODB_DATABASE || undefined);
    const db = {
      kind: 'mongodb',
      client,
      database,
      records: database.collection('records'),
      metadata: database.collection('metadata'),
      users: database.collection('users'),
      sessions: database.collection('sessions'),
      close: () => client.close(),
    };

    await Promise.all([
      db.records.createIndex({ collection: 1, id: 1 }, { unique: true }),
      db.records.createIndex({ collection: 1, position: 1 }),
      db.users.createIndex({ email: 1 }, { unique: true }),
      db.sessions.createIndex({ userId: 1 }),
      db.sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    ]);

    const existingOwner = await db.users.findOne({ role: 'owner' }, { projection: { _id: 1 } });
    if (existingOwner) {
      await db.metadata.updateOne(
        { _id: 'ownerClaim' },
        { $setOnInsert: { value: existingOwner._id } },
        { upsert: true },
      );
    } else if (await db.users.countDocuments() > 0) {
      await db.metadata.updateOne(
        { _id: 'ownerClaim' },
        { $setOnInsert: { value: 'none' } },
        { upsert: true },
      );
    }
    return db;
  } catch (error) {
    await client.close();
    throw error;
  }
}

function createSqliteTestDatabase() {
  const db = new Database(':memory:');
  db.kind = 'sqlite-test';
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.exec(`
    CREATE TABLE records (
      collection TEXT NOT NULL,
      id TEXT NOT NULL,
      position INTEGER NOT NULL,
      payload TEXT NOT NULL CHECK (json_valid(payload)),
      PRIMARY KEY (collection, id)
    );
    CREATE INDEX records_by_collection_position
      ON records(collection, position);
    CREATE TABLE metadata (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'finance', 'sales', 'viewer')),
      customer_id TEXT,
      active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
      must_change_password INTEGER NOT NULL DEFAULT 0 CHECK (must_change_password IN (0, 1)),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    );
    CREATE INDEX sessions_by_user ON sessions(user_id);
    CREATE INDEX sessions_by_expiry ON sessions(expires_at);
  `);
  sqliteReplaceWorkspace(db, initialState);
  return db;
}

export async function checkDatabase(db) {
  if (db.kind === 'mongodb') {
    await db.database.command({ ping: 1 });
    return;
  }
  db.prepare('SELECT 1').get();
}

export async function closeDatabase(db) {
  await db.close();
}

export async function withTransaction(db, callback) {
  if (db.kind === 'mongodb') {
    const session = db.client.startSession();
    try {
      return await session.withTransaction(() => callback(session));
    } finally {
      await session.endSession();
    }
  }

  db.exec('BEGIN');
  try {
    const result = await callback(null);
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export async function getCollection(db, collection, session) {
  if (db.kind === 'mongodb') {
    const options = session ? { session } : {};
    const documents = await db.records.find({ collection }, options)
      .sort({ position: 1, id: 1 }).toArray();
    return documents.map((document) => document.payload);
  }
  return db.prepare(
    'SELECT payload FROM records WHERE collection = ? ORDER BY position ASC',
  ).all(collection).map((row) => JSON.parse(row.payload));
}

export async function getRecord(db, collection, id, session) {
  if (db.kind === 'mongodb') {
    const options = session ? { session } : {};
    const document = await db.records.findOne({ collection, id }, options);
    return document?.payload;
  }
  const row = db.prepare(
    'SELECT payload FROM records WHERE collection = ? AND id = ?',
  ).get(collection, id);
  return row ? JSON.parse(row.payload) : undefined;
}

export async function insertRecord(db, collection, record, session) {
  if (db.kind === 'mongodb') {
    const options = session ? { session } : {};
    const last = await db.records.findOne({ collection }, {
      ...options,
      projection: { position: 1 },
      sort: { position: -1 },
    });
    await db.records.insertOne({
      _id: `${collection}:${record.id}`,
      collection,
      id: record.id,
      position: (last?.position ?? -1) + 1,
      payload: record,
    }, options);
    return;
  }
  const position = db.prepare(
    'SELECT COALESCE(MAX(position), -1) + 1 AS position FROM records WHERE collection = ?',
  ).get(collection).position;
  db.prepare(
    'INSERT INTO records (collection, id, position, payload) VALUES (?, ?, ?, ?)',
  ).run(collection, record.id, position, JSON.stringify(record));
}

export async function updateRecord(db, collection, record, session) {
  if (db.kind === 'mongodb') {
    const options = session ? { session } : {};
    const result = await db.records.updateOne(
      { collection, id: record.id },
      { $set: { payload: record } },
      options,
    );
    return result.matchedCount > 0;
  }
  const result = db.prepare(
    'UPDATE records SET payload = ? WHERE collection = ? AND id = ?',
  ).run(JSON.stringify(record), collection, record.id);
  return result.changes > 0;
}

export async function deleteRecord(db, collection, id, session) {
  if (db.kind === 'mongodb') {
    const result = await db.records.deleteOne(
      { collection, id },
      session ? { session } : {},
    );
    return result.deletedCount > 0;
  }
  const result = db.prepare(
    'DELETE FROM records WHERE collection = ? AND id = ?',
  ).run(collection, id);
  return result.changes > 0;
}

export async function replaceWorkspace(db, state, session) {
  if (db.kind === 'mongodb') {
    const options = session ? { session } : {};
    const timestamp = new Date().toISOString();
    const revision = await getRevision(db, session) + 1;
    await db.records.deleteMany({}, options);
    const documents = Object.entries(state).flatMap(([collection, records]) =>
      records.map((payload, position) => ({
        _id: `${collection}:${payload.id}`,
        collection,
        id: payload.id,
        position,
        payload,
      })),
    );
    if (documents.length) await db.records.insertMany(documents, options);
    await db.metadata.updateOne(
      { _id: 'updatedAt' },
      { $set: { value: timestamp } },
      { upsert: true, ...options },
    );
    await db.metadata.updateOne(
      { _id: 'revision' },
      { $set: { value: revision } },
      { upsert: true, ...options },
    );
    return;
  }
  sqliteReplaceWorkspace(db, state);
}

function sqliteReplaceWorkspace(db, state) {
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
    const row = db.prepare("SELECT value FROM metadata WHERE key = 'revision'").get();
    const revision = (row ? Number(row.value) : 0) + 1;
    db.prepare(`
      INSERT INTO metadata (key, value) VALUES ('revision', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(String(revision));
  });
  replace();
}

export async function getRevision(db, session) {
  if (db.kind === 'mongodb') {
    const options = session ? { session } : {};
    const row = await db.metadata.findOne({ _id: 'revision' }, options);
    return row ? Number(row.value) : 0;
  }
  const row = db.prepare("SELECT value FROM metadata WHERE key = 'revision'").get();
  return row ? Number(row.value) : 0;
}

export async function incrementRevision(db, session) {
  if (db.kind === 'mongodb') {
    const options = session ? { session } : {};
    await db.metadata.updateOne(
      { _id: 'revision' },
      { $inc: { value: 1 } },
      { upsert: true, ...options },
    );
    return getRevision(db, session);
  }
  const revision = await getRevision(db) + 1;
  db.prepare(`
    INSERT INTO metadata (key, value) VALUES ('revision', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(String(revision));
  return revision;
}

export async function getWorkspace(db, session) {
  const entries = await Promise.all(COLLECTIONS.map(async (collection) => [
    collection,
    await getCollection(db, collection, session),
  ]));
  return Object.fromEntries(entries);
}

export async function appendAuditEvent(db, event, session) {
  await insertRecord(db, 'auditEvents', event, session);
}

export async function getUserCount(db, session) {
  if (db.kind === 'mongodb') return db.users.countDocuments({}, session ? { session } : {});
  return db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
}

export async function getUserByEmail(db, email, session) {
  if (db.kind === 'mongodb') {
    const user = await db.users.findOne({ email: email.toLowerCase() }, session ? { session } : {});
    return user ? mongoUser(user) : undefined;
  }
  const user = db.prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE').get(email);
  return user ? sqliteUser(user) : undefined;
}

export async function getUserById(db, id, session) {
  if (db.kind === 'mongodb') {
    const user = await db.users.findOne({ _id: id }, session ? { session } : {});
    return user ? mongoUser(user) : undefined;
  }
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  return user ? sqliteUser(user) : undefined;
}

export async function listUsers(db) {
  if (db.kind === 'mongodb') {
    const users = await db.users.find({}, {
      projection: { passwordHash: 0 },
    }).sort({ displayName: 1 }).toArray();
    return users.map((user) => publicTeamUser(mongoUser(user)));
  }
  return db.prepare(`
    SELECT id, email, display_name AS displayName, role, active,
      customer_id AS customerId,
      must_change_password AS mustChangePassword, created_at AS createdAt
    FROM users ORDER BY display_name COLLATE NOCASE
  `).all().map((user) => publicTeamUser({
    ...user,
    active: Boolean(user.active),
    mustChangePassword: Boolean(user.mustChangePassword),
  }));
}

function publicTeamUser(user) {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    role: user.role,
    customerId: user.customerId,
    active: Boolean(user.active),
    mustChangePassword: Boolean(user.mustChangePassword),
    createdAt: user.createdAt,
  };
}

function mongoUser(user) {
  return {
    id: user._id,
    email: user.email,
    displayName: user.displayName,
    passwordHash: user.passwordHash,
    role: user.role,
    customerId: user.customerId,
    active: Boolean(user.active),
    mustChangePassword: Boolean(user.mustChangePassword),
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

function sqliteUser(user) {
  return {
    id: user.id,
    email: user.email,
    displayName: user.display_name,
    passwordHash: user.password_hash,
    role: user.role,
    customerId: user.customer_id,
    active: Boolean(user.active),
    mustChangePassword: Boolean(user.must_change_password),
    createdAt: user.created_at,
    updatedAt: user.updated_at,
  };
}

export async function insertUser(db, user, session) {
  if (db.kind === 'mongodb') {
    const document = { ...user, _id: user.id, email: user.email.toLowerCase() };
    delete document.id;
    await db.users.insertOne(document, session ? { session } : {});
    return;
  }
  db.prepare(`
    INSERT INTO users (id, email, display_name, password_hash, role, active,
      customer_id, must_change_password, created_at, updated_at)
    VALUES (@id, @email, @displayName, @passwordHash, @role, @active,
      @customerId, @mustChangePassword, @createdAt, @updatedAt)
  `).run({
    ...user,
    email: user.email.toLowerCase(),
    active: user.active ? 1 : 0,
    customerId: user.customerId ?? null,
    mustChangePassword: user.mustChangePassword ? 1 : 0,
  });
}

export async function updateUser(db, id, updates, session) {
  if (db.kind === 'mongodb') {
    const values = { ...updates, updatedAt: new Date().toISOString() };
    const result = await db.users.updateOne(
      { _id: id },
      { $set: values },
      session ? { session } : {},
    );
    return result.matchedCount > 0;
  }
  const allowedFields = {
    displayName: 'display_name',
    passwordHash: 'password_hash',
    role: 'role',
    customerId: 'customer_id',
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

export async function deleteUser(db, id, session) {
  if (db.kind === 'mongodb') {
    const result = await db.users.deleteOne({ _id: id }, session ? { session } : {});
    return result.deletedCount > 0;
  }
  const result = db.prepare('DELETE FROM users WHERE id = ?').run(id);
  return result.changes > 0;
}

export async function createSession(db, session, mongoSession) {
  if (db.kind === 'mongodb') {
    await db.sessions.insertOne({
      _id: session.tokenHash,
      tokenHash: session.tokenHash,
      userId: session.userId,
      createdAt: session.createdAt,
      expiresAt: new Date(session.expiresAt),
      lastSeenAt: session.lastSeenAt,
    }, mongoSession ? { session: mongoSession } : {});
    return;
  }
  db.prepare(`
    INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at)
    VALUES (@tokenHash, @userId, @createdAt, @expiresAt, @lastSeenAt)
  `).run(session);
}

export async function getSession(db, tokenHash) {
  if (db.kind === 'mongodb') {
    const session = await db.sessions.findOne({ _id: tokenHash });
    if (!session) return undefined;
    const user = await getUserById(db, session.userId);
    if (!user) return undefined;
    return {
      ...user,
      userId: user.id,
      expiresAt: new Date(session.expiresAt).toISOString(),
    };
  }
  const session = db.prepare(`
    SELECT sessions.user_id AS userId, sessions.expires_at AS expiresAt,
      users.id, users.email, users.display_name AS displayName,
      users.role, users.customer_id AS customerId, users.active,
      users.must_change_password AS mustChangePassword
    FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ?
  `).get(tokenHash);
  return session ? {
    ...session,
    active: Boolean(session.active),
    mustChangePassword: Boolean(session.mustChangePassword),
  } : undefined;
}

export async function deleteSession(db, tokenHash) {
  if (db.kind === 'mongodb') {
    await db.sessions.deleteOne({ _id: tokenHash });
    return;
  }
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

export async function deleteUserSessions(db, userId, exceptTokenHash, session) {
  if (db.kind === 'mongodb') {
    const filter = { userId };
    if (exceptTokenHash) filter._id = { $ne: exceptTokenHash };
    await db.sessions.deleteMany(filter, session ? { session } : {});
    return;
  }
  if (exceptTokenHash) {
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(userId, exceptTokenHash);
  } else {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  }
}

export async function deleteExpiredSessions(db) {
  if (db.kind === 'mongodb') {
    await db.sessions.deleteMany({ expiresAt: { $lte: new Date() } });
    return;
  }
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString());
}

export async function getActiveOwnerCount(db) {
  if (db.kind === 'mongodb') return db.users.countDocuments({ role: 'owner', active: true });
  return db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'owner' AND active = 1").get().count;
}

export async function claimInitialOwner(db, userId, session) {
  if (db.kind !== 'mongodb') return await getUserCount(db) === 0;
  await db.metadata.updateOne(
    { _id: 'ownerClaim' },
    { $setOnInsert: { value: userId } },
    { upsert: true, session },
  );
  const claim = await db.metadata.findOne({ _id: 'ownerClaim' }, { session });
  return claim.value === userId;
}
