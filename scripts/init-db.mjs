import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../netlify/functions/_shared/db.mjs';

const migrationsDir = path.resolve(process.cwd(), 'netlify/database/migrations');
const migrationFiles = fs
  .readdirSync(migrationsDir)
  .filter((name) => name.endsWith('.sql'))
  .sort();
const db = getDb();
const client = await db.pool.connect();
try {
  for (const file of migrationFiles) {
    const sqlText = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    await client.query(sqlText);
  }
  console.log(`Applied ${migrationFiles.length} Netlify Database migration(s).`);
} finally {
  client.release();
  await db.pool.end();
}
