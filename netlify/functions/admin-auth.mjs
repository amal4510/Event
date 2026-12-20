import { ensureSchema } from './_shared/db.mjs';
import {
  AdminAuthError,
  buildSessionCookie,
  checkRateLimit,
  createAdminSession,
  deleteAdminSession,
  getSessionToken,
  hashRateLimitIp,
  requireEventAdmin,
  verifyPassword,
} from './_shared/auth.mjs';
import { jsonResponse } from './_shared/http.mjs';

export default async (request) => {
  let sql;
  try {
    sql = await ensureSchema();
  } catch (error) {
    console.error('Admin auth database init failed:', error);
    return jsonResponse({ error: 'Database is not configured. Enable Netlify DB.' }, 503);
  }

  if (request.method === 'GET') {
    try {
      const admin = await requireEventAdmin(request, sql);
      return jsonResponse({ user: admin });
    } catch (error) {
      const status = error instanceof AdminAuthError ? error.status : 503;
      return jsonResponse({ error: error.message || 'Authentication required' }, status);
    }
  }

  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid auth request' }, 400);
  }

  if (body.action === 'logout') {
    const token = getSessionToken(request);
    await deleteAdminSession(sql, token);
    return jsonResponse(
      { ok: true },
      200,
      { 'Set-Cookie': buildSessionCookie(request, '', 0) }
    );
  }

  if (body.action === 'login') {
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!email || !password) {
      return jsonResponse({ error: 'Enter both email and password.' }, 400);
    }

    const allowed = await checkRateLimit(sql, `login-${hashRateLimitIp(request)}`, 20);
    if (!allowed) {
      return jsonResponse({ error: 'Too many sign-in attempts. Please wait before trying again.' }, 429);
    }

    const rows = await sql`
      select id, email, password_hash, role
      from event_admins
      where email = ${email}
      limit 1
    `;
    const admin = rows[0];
    if (!admin || !verifyPassword(password, admin.password_hash)) {
      return jsonResponse({ error: 'Invalid email or password.' }, 401);
    }

    const session = await createAdminSession(sql, admin.id);
    return jsonResponse(
      {
        user: { id: admin.id, email: admin.email, role: admin.role },
        expiresAt: session.expiresAt,
      },
      200,
      { 'Set-Cookie': buildSessionCookie(request, session.token, session.maxAgeSeconds) }
    );
  }

  return jsonResponse({ error: 'Unsupported auth action' }, 400);
};

export const config = {
  path: '/api/admin-auth',
};
