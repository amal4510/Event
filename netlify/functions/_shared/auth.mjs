import crypto from 'node:crypto';
import { getClientIp } from './http.mjs';

export const SESSION_COOKIE_NAME = 'bea_admin_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

export class AdminAuthError extends Error {
  constructor(message, status = 401) {
    super(message);
    this.status = status;
  }
}

export function sha256Hex(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function hashRateLimitIp(request) {
  const secret = process.env.BOOKING_RATE_LIMIT_SECRET || process.env.SESSION_SECRET || 'bea-default-rate-salt';
  const ip = getClientIp(request);
  return crypto.createHmac('sha256', secret).update(ip).digest('hex');
}

export function parseCookie(request, name) {
  const header = request.headers.get('cookie') || '';
  for (const part of header.split(';')) {
    const [rawKey, ...rest] = part.trim().split('=');
    if (rawKey === name) {
      return decodeURIComponent(rest.join('='));
    }
  }
  return '';
}

export function getSessionToken(request) {
  const authHeader = request.headers.get('authorization') || '';
  const bearer = authHeader.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (bearer) return bearer;
  return parseCookie(request, SESSION_COOKIE_NAME);
}

export function buildSessionCookie(request, token, maxAgeSeconds) {
  const isHttps = request.url.startsWith('https://') || request.headers.get('x-forwarded-proto') === 'https';
  const attributes = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/api',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isHttps) attributes.push('Secure');
  return attributes.join('; ');
}

export async function createAdminSession(sql, adminId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = sha256Hex(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await sql`delete from admin_sessions where expires_at <= now()`;
  await sql`
    insert into admin_sessions (token_hash, admin_id, expires_at)
    values (${tokenHash}, ${adminId}, ${expiresAt.toISOString()})
  `;
  return {
    token,
    expiresAt: expiresAt.toISOString(),
    maxAgeSeconds: Math.floor(SESSION_TTL_MS / 1000),
  };
}

export async function deleteAdminSession(sql, token) {
  if (!token) return;
  await sql`delete from admin_sessions where token_hash = ${sha256Hex(token)}`;
}

export async function requireEventAdmin(request, sql) {
  const token = getSessionToken(request);
  if (!token) throw new AdminAuthError('Authentication required', 401);

  const tokenHash = sha256Hex(token);
  const rows = await sql`
    select a.id, a.email, a.role, s.expires_at
    from admin_sessions s
    join event_admins a on a.id = s.admin_id
    where s.token_hash = ${tokenHash}
      and s.expires_at > now()
    limit 1
  `;
  const admin = rows[0];
  if (!admin) throw new AdminAuthError('Authentication required', 401);
  if (admin.role !== 'owner' && admin.role !== 'staff') {
    throw new AdminAuthError('Admin access required', 403);
  }
  return { id: admin.id, email: admin.email, role: admin.role };
}

export async function checkRateLimit(sql, ipHash, maxPerHour = 10) {
  await sql`delete from booking_submission_attempts where submitted_at < now() - interval '24 hours'`;
  const rows = await sql`
    select count(*)::integer as recent
    from booking_submission_attempts
    where ip_hash = ${ipHash}
      and submitted_at > now() - interval '1 hour'
  `;
  if (Number(rows[0]?.recent || 0) >= maxPerHour) {
    return false;
  }
  await sql`insert into booking_submission_attempts (ip_hash) values (${ipHash})`;
  return true;
}

export function authFailureStatus(error) {
  return error instanceof AdminAuthError ? error.status : 503;
}
