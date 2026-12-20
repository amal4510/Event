import crypto from 'node:crypto';
import { ensureSchema } from '../netlify/functions/_shared/db.mjs';
import { hashPassword } from '../netlify/functions/_shared/auth.mjs';

const email = (process.env.ADMIN_EMAIL || process.argv[2] || '').trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD || process.argv[3] || '';
const role = (process.env.ADMIN_ROLE || process.argv[4] || 'owner').trim();

if (!email || !password || password.length < 8 || !['owner', 'staff'].includes(role)) {
  console.error('Usage: node scripts/create-admin.mjs <email> <password(min 8 chars)> [owner|staff]');
  console.error('Or set ADMIN_EMAIL, ADMIN_PASSWORD, and optional ADMIN_ROLE env vars.');
  process.exit(1);
}

const sql = await ensureSchema();
const passwordHash = hashPassword(password);
const rows = await sql`
  insert into event_admins (id, email, password_hash, role)
  values (${crypto.randomUUID()}::uuid, ${email}, ${passwordHash}, ${role})
  on conflict (email) do update
  set password_hash = excluded.password_hash,
      role = excluded.role
  returning id, email, role
`;
console.log(`Admin ready: ${rows[0].email} (${rows[0].role}) — id: ${rows[0].id}`);
