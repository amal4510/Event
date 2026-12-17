import { handleOptions, jsonResponse } from '../_shared/http.ts';
import { createServiceClient } from '../_shared/supabase.ts';

Deno.serve(async (request: Request) => {
  const optionsResponse = handleOptions(request);
  if (optionsResponse) return optionsResponse;
  if (request.method !== 'GET') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  try {
    const supabase = createServiceClient();
    const url = new URL(request.url);
    const eventKey = url.searchParams.get('eventKey');
    const { data, error } = eventKey
      ? await supabase.rpc('get_public_event_config', { p_event_key: eventKey })
      : await supabase.rpc('get_public_events');
    if (error) {
      console.error('Public event configuration query failed:', error);
      return jsonResponse({ error: 'Ticket availability is temporarily unavailable' }, 503);
    }
    if (!data) return jsonResponse({ error: 'Event configuration is not available' }, 503);
    return jsonResponse(data);
  } catch (error) {
    console.error('Public event configuration failed:', error);
    return jsonResponse({ error: 'Ticket availability is temporarily unavailable' }, 503);
  }
});
