import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeDatabase, createDatabase } from './database.js';
import { createApp } from './app.js';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(currentDir, '..', '..');
const frontendDist = process.env.FRONTEND_DIST || path.join(projectRoot, 'Frontend', 'dist');
const db = await createDatabase();
const app = createApp(db, { frontendDist });
const port = Number(process.env.PORT ?? 4000);
const host = process.env.HOST || (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535.');
}

const server = app.listen(port, host, () => {
  console.log(`KaryaDesk API listening at http://${host}:${port}`);
});

function shutdown(signal) {
  console.log(`${signal} received; closing KaryaDesk API.`);
  server.close((error) => {
    void closeDatabase(db).catch((error) => {
      console.error('Database shutdown failed:', error);
      process.exitCode = 1;
    });
    if (error) {
      console.error('HTTP server shutdown failed:', error);
      process.exitCode = 1;
    }
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
