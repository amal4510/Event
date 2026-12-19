import { createClient, type SupabaseClient, type User } from 'npm:@supabase/supabase-js@2';

export class AdminAuthError extends Error {
  constructor(message: string, readonly status: 401 | 403) {
    super(message);
  }
}

function getSecretKey(): string | undefined {
  const secretKeysRaw = Deno.env.get('SUPABASE_SECRET_KEYS');
  if (secretKeysRaw) {
    try {
      const parsed = JSON.parse(secretKeysRaw) as Record<string, unknown>;
      if (typeof parsed.default === 'string' && parsed.default) return parsed.default;
    } catch {
      // Fall back to legacy SUPABASE_SERVICE_ROLE_KEY below.
    }
  }
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
}

export function createServiceClient(): SupabaseClient {
  const url = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = getSecretKey();
  if (!url || !serviceRoleKey) {
    throw new Error('Supabase service configuration is missing');
  }
  return createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export async function requireEventAdmin(
  request: Request,
  supabase: SupabaseClient
): Promise<{ user: User; role: 'owner' | 'staff' }> {
  const authorization = request.headers.get('authorization') || '';
  const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) throw new AdminAuthError('Authentication required', 401);

  const { data: userData, error: userError } = await supabase.auth.getUser(token);
  if (userError || !userData.user) throw new AdminAuthError('Authentication required', 401);

  const { data: admin, error: adminError } = await supabase
    .from('event_admins')
    .select('role')
    .eq('user_id', userData.user.id)
    .maybeSingle();
  if (adminError) {
    console.error('Admin roster query failed:', adminError);
    throw new Error(
      'Could not verify admin access. Check the event_admins table grants and database migrations.'
    );
  }
  if (admin?.role !== 'owner' && admin?.role !== 'staff') {
    throw new AdminAuthError('Admin access required', 403);
  }
  return { user: userData.user, role: admin.role };
}

export function authFailureStatus(error: unknown): number {
  return error instanceof AdminAuthError ? error.status : 503;
}
