import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../netlify/functions/_shared/db.mjs';

const migrationPath = path.resolve(
  process.cwd(),
  'netlify/database/migrations/20261220183500_init_event_ticketing.sql'
);
const sqlText = fs.readFileSync(migrationPath, 'utf8');
const db = getDb();
const client = await db.pool.connect();
try {
  await client.query(sqlText);
  console.log('Applied initial Netlify Database schema (tables, indexes, default event & packages).');
} finally {
  client.release();
  await db.pool.end();
}
