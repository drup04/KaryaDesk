import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { MongoClient } from 'mongodb';

const sqlitePath = path.resolve(process.env.LEGACY_SQLITE_PATH || 'data/karyadesk.sqlite');
const uri = process.env.MONGODB_URI;

if (!uri) throw new Error('Set MONGODB_URI in Backend/.env before migrating data.');
if (!fs.existsSync(sqlitePath)) {
  throw new Error(`SQLite database was not found at ${sqlitePath}.`);
}

const sqlite = new Database(sqlitePath, { readonly: true, fileMustExist: true });
const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 });

try {
  await client.connect();
  const database = client.db(process.env.MONGODB_DATABASE || undefined);
  const records = database.collection('records');
  const metadata = database.collection('metadata');
  const users = database.collection('users');
  const sessions = database.collection('sessions');

  await Promise.all([
    records.createIndex({ collection: 1, id: 1 }, { unique: true }),
    records.createIndex({ collection: 1, position: 1 }),
    users.createIndex({ email: 1 }, { unique: true }),
    sessions.createIndex({ userId: 1 }),
    sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
  ]);
  const existingCounts = await Promise.all([
    records.countDocuments(),
    metadata.countDocuments(),
    users.countDocuments(),
    sessions.countDocuments(),
  ]);
  if (existingCounts.some((count) => count > 0)) {
    throw new Error('Atlas destination is not empty. Migration stopped without changing either database.');
  }

  const recordRows = sqlite.prepare(
    'SELECT collection, id, position, payload FROM records ORDER BY collection, position',
  ).all();
  const userRows = sqlite.prepare('SELECT * FROM users').all();
  const sessionRows = sqlite.prepare('SELECT * FROM sessions').all();
  const metadataRows = sqlite.prepare('SELECT key, value FROM metadata').all();
  const recordDocuments = recordRows.map((row) => ({
    _id: `${row.collection}:${row.id}`,
    collection: row.collection,
    id: row.id,
    position: row.position,
    payload: JSON.parse(row.payload),
  }));
  const userDocuments = userRows.map((user) => ({
    _id: user.id,
    email: user.email.toLowerCase(),
    displayName: user.display_name,
    passwordHash: user.password_hash,
    role: user.role,
    active: Boolean(user.active),
    mustChangePassword: Boolean(user.must_change_password),
    createdAt: user.created_at,
    updatedAt: user.updated_at,
  }));
  const sessionDocuments = sessionRows.map((session) => ({
    _id: session.token_hash,
    tokenHash: session.token_hash,
    userId: session.user_id,
    createdAt: session.created_at,
    expiresAt: new Date(session.expires_at),
    lastSeenAt: session.last_seen_at,
  }));

  const owner = userDocuments.find((user) => user.role === 'owner');
  const metadataDocuments = metadataRows.map((row) => ({
    _id: row.key,
    value: row.key === 'revision' ? Number(row.value) : row.value,
  }));
  if (owner && !metadataDocuments.some((document) => document._id === 'ownerClaim')) {
    metadataDocuments.push({ _id: 'ownerClaim', value: owner._id });
  } else if (userDocuments.length > 0
    && !metadataDocuments.some((document) => document._id === 'ownerClaim')) {
    metadataDocuments.push({ _id: 'ownerClaim', value: 'none' });
  }

  const session = client.startSession();
  try {
    await session.withTransaction(async () => {
      if (recordDocuments.length) await records.insertMany(recordDocuments, { session });
      if (userDocuments.length) await users.insertMany(userDocuments, { session });
      if (sessionDocuments.length) await sessions.insertMany(sessionDocuments, { session });
      if (metadataDocuments.length) await metadata.insertMany(metadataDocuments, { session });
    });
  } finally {
    await session.endSession();
  }

  console.log(
    `Migrated ${recordDocuments.length} records, ${userDocuments.length} accounts, and ${sessionDocuments.length} sessions to Atlas.`,
  );
} finally {
  sqlite.close();
  await client.close();
}
