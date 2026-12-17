import { jsonResponse } from '../_shared/http.ts';
import { createServiceClient } from '../_shared/supabase.ts';

Deno.serve(async (request: Request) => {
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405);

  const expectedSecret = Deno.env.get('DOCUMENT_CLEANUP_SECRET');
  const suppliedSecret = request.headers.get('x-cleanup-secret');
  if (!expectedSecret || !suppliedSecret || suppliedSecret !== expectedSecret) {
    return jsonResponse({ error: 'Unauthorized cleanup request' }, 401);
  }

  let supabase: ReturnType<typeof createServiceClient>;
  try {
    supabase = createServiceClient();
  } catch (error) {
    console.error('Document cleanup service configuration failed:', error);
    return jsonResponse({ error: 'Cleanup service is not configured' }, 503);
  }

  const { data: settingsList, error: settingsError } = await supabase
    .from('event_settings')
    .select('event_key, event_date');
  if (settingsError) {
    console.error('Document cleanup event date query failed:', settingsError);
    return jsonResponse({ error: 'Could not verify the document retention date' }, 503);
  }

  const dueEvents = (settingsList || []).filter((settings) => {
    const retentionDate = new Date(`${settings.event_date}T00:00:00.000Z`);
    retentionDate.setUTCDate(retentionDate.getUTCDate() + 30);
    return Date.now() >= retentionDate.getTime();
  });
  if (!dueEvents.length) {
    return jsonResponse({
      status: 'not_due',
      eventsChecked: settingsList?.length || 0,
    });
  }

  const bookingsResult = await supabase
    .from('bookings')
    .select('id, event_key, identity_object_path, payment_object_path')
    .in('event_key', dueEvents.map((event) => event.event_key));
  if (bookingsResult.error) {
    console.error('Document cleanup booking query failed:', bookingsResult.error);
    return jsonResponse({ error: 'Could not list documents for deletion' }, 503);
  }

  const bookings = bookingsResult.data || [];
  const bookingIds = bookings.map((booking) => booking.id);
  const bookingsWithEvidence = bookings
    .filter((booking) => booking.identity_object_path || booking.payment_object_path)
    .map((booking) => booking.id);
  const ticketsResult = bookingIds.length
    ? await supabase
        .from('tickets')
        .select('id, ticket_pdf_path')
        .in('booking_id', bookingIds)
        .not('ticket_pdf_path', 'is', null)
    : { data: [], error: null };
  if (ticketsResult.error) {
    console.error('Document cleanup ticket query failed:', ticketsResult.error);
    return jsonResponse({ error: 'Could not list ticket PDFs for deletion' }, 503);
  }
  const tickets = ticketsResult.data || [];
  const evidencePaths = bookings.flatMap((booking) =>
    [booking.identity_object_path, booking.payment_object_path].filter(
      (path): path is string => Boolean(path)
    )
  );
  const ticketPaths = [...new Set(
    tickets.map((ticket) => ticket.ticket_pdf_path).filter((path): path is string => Boolean(path))
  )];

  if (evidencePaths.length) {
    const { error } = await supabase.storage.from('booking-evidence').remove(evidencePaths);
    if (error) {
      console.error('Private booking evidence deletion failed:', error);
      return jsonResponse({ error: 'Could not delete all private booking evidence' }, 503);
    }
  }
  if (ticketPaths.length) {
    const { error } = await supabase.storage.from('issued-tickets').remove(ticketPaths);
    if (error) {
      console.error('Ticket PDF deletion failed:', error);
      return jsonResponse({ error: 'Could not delete all issued ticket PDFs' }, 503);
    }
  }

  const ticketIds = tickets.map((ticket) => ticket.id);
  const updates = await Promise.all([
    bookingsWithEvidence.length
      ? supabase
          .from('bookings')
          .update({
            identity_object_path: null,
            payment_object_path: null,
            evidence_deleted_at: new Date().toISOString(),
          })
          .in('id', bookingsWithEvidence)
      : Promise.resolve({ error: null }),
    ticketIds.length
      ? supabase.from('tickets').update({ ticket_pdf_path: null }).in('id', ticketIds)
      : Promise.resolve({ error: null }),
  ]);
  if (updates.some((result) => result.error)) {
    console.error('Document cleanup database update failed:', updates.map((result) => result.error));
    return jsonResponse({ error: 'Documents were removed but cleanup records could not be updated' }, 503);
  }

  return jsonResponse({
    status: 'deleted',
    bookingEvidenceFiles: evidencePaths.length,
    ticketPdfs: ticketPaths.length,
    events: dueEvents.map((event) => event.event_key),
  });
});
