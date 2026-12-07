import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { closeDatabase, createDatabase, getUserCount, insertUser } from './database.js';
import { askPasswordTwice, askText } from './cli-utils.js';
import { hashPassword } from './security.js';

const db = await createDatabase();

try {
  if (await getUserCount(db) !== 0) {
    throw new Error('Accounts already exist. Use the team workspace to add another account.');
  }

  const displayName = await askText('Owner name: ');
  const email = (await askText('Owner email: ')).toLowerCase();
  const password = await askPasswordTwice();
  if (!displayName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Enter a name and a valid email address.');
  }

  const now = new Date().toISOString();
  await insertUser(db, {
    id: randomUUID(),
    email,
    displayName,
    passwordHash: await hashPassword(password),
    role: 'owner',
    active: true,
    mustChangePassword: false,
    createdAt: now,
    updatedAt: now,
  });
  console.log(`Owner account created for ${email}. You can now sign in to KaryaDesk.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Owner account could not be created.');
  process.exitCode = 1;
} finally {
  await closeDatabase(db);
}
