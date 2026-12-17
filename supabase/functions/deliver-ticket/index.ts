import { sendTicketNotifications } from '../_shared/notifications.ts';
import { handleOptions, jsonResponse } from '../_shared/http.ts';
import { authFailureStatus, createServiceClient, requireEventAdmin } from '../_shared/supabase.ts';

Deno.serve(async (request: Request) => {
  const optionsResponse = handleOptions(request);
  if (optionsResponse) return optionsResponse;
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405);

  let supabase: ReturnType<typeof createServiceClient>;
  try {
    supabase = createServiceClient();
    await requireEventAdmin(request, supabase);
  } catch (error) {
    return jsonResponse(
      { error: error instanceof Error ? error.message : 'Admin access required' },
      authFailureStatus(error)
    );
  }

  let body: { bookingId?: unknown };
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid ticket delivery request' }, 400);
  }
  const bookingId = String(body.bookingId || '');
  if (!/^[0-9a-f-]{36}$/i.test(bookingId)) {
    return jsonResponse({ error: 'Invalid booking ID' }, 400);
  }

  const { data: booking, error: bookingError } = await supabase
    .from('bookings')
    .select('id, event_key, booking_reference, customer_name, customer_phone, customer_email, status, tickets(ticket_pdf_path)')
    .eq('id', bookingId)
    .maybeSingle();
  if (bookingError) {
    console.error('Ticket delivery lookup failed:', bookingError);
    return jsonResponse({ error: 'Could not load ticket booking' }, 503);
  }
  if (!booking || booking.status !== 'approved') {
    return jsonResponse({ error: 'Only approved bookings can receive tickets' }, 409);
  }

  const ticket = Array.isArray(booking.tickets) ? booking.tickets[0] : booking.tickets;
  if (!ticket?.ticket_pdf_path) {
    return jsonResponse({ error: 'Ticket PDF is not available for this booking' }, 409);
  }

  const { data: pdf, error: downloadError } = await supabase.storage
    .from('issued-tickets')
    .download(ticket.ticket_pdf_path);
  if (downloadError || !pdf) {
    console.error('Ticket PDF download failed:', downloadError);
    return jsonResponse({ error: 'Could not load the issued ticket PDF' }, 503);
  }

  try {
    const notifications = await sendTicketNotifications(
      supabase,
      booking,
      new Uint8Array(await pdf.arrayBuffer())
    );
    return jsonResponse({ status: 'delivery_attempted', notifications });
  } catch (error) {
    console.error('Ticket delivery retry failed:', error);
    return jsonResponse({ error: 'Could not record ticket delivery status' }, 503);
  }
});
