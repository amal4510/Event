import { ensureSchema } from './_shared/db.mjs';
import { authFailureStatus, requireEventAdmin } from './_shared/auth.mjs';
import { getBlobWithMeta, TICKET_STORE } from './_shared/blobs.mjs';
import { isValidUuid, jsonResponse } from './_shared/http.mjs';
import { sendTicketNotifications } from './_shared/notifications.mjs';

export default async (request) => {
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  let sql;
  try {
    sql = await ensureSchema();
    await requireEventAdmin(request, sql);
  } catch (error) {
    return jsonResponse(
      { error: error instanceof Error ? error.message : 'Admin access required' },
      authFailureStatus(error)
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid ticket delivery request' }, 400);
  }

  const bookingId = String(body.bookingId || '');
  if (!isValidUuid(bookingId)) {
    return jsonResponse({ error: 'Invalid booking ID' }, 400);
  }

  const rows = await sql`
    select
      b.id,
      b.event_key,
      b.booking_reference,
      b.customer_name,
      b.customer_phone,
      b.customer_email,
      b.status,
      (
        select t.ticket_pdf_path
        from tickets t
        where t.booking_id = b.id
          and t.ticket_pdf_path is not null
        limit 1
      ) as ticket_pdf_path
    from bookings b
    where b.id = ${bookingId}::uuid
    limit 1
  `;
  const booking = rows[0];
  if (!booking || booking.status !== 'approved') {
    return jsonResponse({ error: 'Only approved bookings can receive tickets' }, 409);
  }
  if (!booking.ticket_pdf_path) {
    return jsonResponse({ error: 'Ticket PDF is not available for this booking' }, 409);
  }

  const pdf = await getBlobWithMeta(TICKET_STORE, booking.ticket_pdf_path);
  if (!pdf) {
    return jsonResponse({ error: 'Could not load the issued ticket PDF' }, 503);
  }

  try {
    const notifications = await sendTicketNotifications(sql, booking, pdf.bytes);
    return jsonResponse({ status: 'delivery_attempted', notifications });
  } catch (error) {
    console.error('Ticket delivery retry failed:', error);
    return jsonResponse({ error: 'Could not record ticket delivery status' }, 503);
  }
};

export const config = {
  path: '/api/deliver-ticket',
};
