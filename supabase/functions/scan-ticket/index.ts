import { handleOptions, jsonResponse } from '../_shared/http.ts';
import { authFailureStatus, createServiceClient, requireEventAdmin } from '../_shared/supabase.ts';

Deno.serve(async (request: Request) => {
  const optionsResponse = handleOptions(request);
  if (optionsResponse) return optionsResponse;
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405);

  let supabase: ReturnType<typeof createServiceClient>;
  let admin: Awaited<ReturnType<typeof requireEventAdmin>>;
  try {
    supabase = createServiceClient();
    admin = await requireEventAdmin(request, supabase);
  } catch (error) {
    return jsonResponse(
      { error: error instanceof Error ? error.message : 'Admin access required' },
      authFailureStatus(error)
    );
  }

  let body: { token?: unknown };
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid ticket scan request' }, 400);
  }
  const token = typeof body.token === 'string' ? body.token.trim() : '';
  if (!/^[A-Za-z0-9_-]{40,64}$/.test(token)) {
    return jsonResponse({ result: 'invalid' }, 200);
  }

  const { data, error } = await supabase.rpc('scan_ticket', {
    p_token: token,
    p_admin_user_id: admin.user.id,
  });
  if (error) {
    console.error('Ticket scan verification failed:', error);
    return jsonResponse({ error: 'Ticket could not be verified; retry while online' }, 503);
  }
  if (!data || !['accepted', 'already_used', 'invalid', 'event_not_today'].includes(data.result)) {
    return jsonResponse({ error: 'Ticket verification returned an invalid response' }, 503);
  }
  return jsonResponse(data);
});
