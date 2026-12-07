import 'dotenv/config';
import {
  closeDatabase,
  createDatabase,
  deleteUserSessions,
  getUserByEmail,
  updateUser,
} from './database.js';
import { askPasswordTwice, askText } from './cli-utils.js';
import { hashPassword } from './security.js';

const db = await createDatabase();

try {
  const email = (await askText('Account email: ')).toLowerCase();
  const user = await getUserByEmail(db, email);
  if (!user) throw new Error('No account exists with that email.');
  const password = await askPasswordTwice();
  await updateUser(db, user.id, { passwordHash: await hashPassword(password), mustChangePassword: false });
  await deleteUserSessions(db, user.id);
  console.log(`Password reset for ${email}. Existing sessions have been revoked.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Password could not be reset.');
  process.exitCode = 1;
} finally {
  await closeDatabase(db);
}
