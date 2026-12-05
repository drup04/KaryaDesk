import 'dotenv/config';
import { createDatabase, deleteUserSessions, getUserByEmail, updateUser } from './database.js';
import { askPasswordTwice, askText } from './cli-utils.js';
import { hashPassword } from './security.js';

const db = createDatabase();

try {
  const email = (await askText('Account email: ')).toLowerCase();
  const user = getUserByEmail(db, email);
  if (!user) throw new Error('No account exists with that email.');
  const password = await askPasswordTwice();
  updateUser(db, user.id, { passwordHash: await hashPassword(password), mustChangePassword: false });
  deleteUserSessions(db, user.id);
  console.log(`Password reset for ${email}. Existing sessions have been revoked.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Password could not be reset.');
  process.exitCode = 1;
} finally {
  db.close();
}
