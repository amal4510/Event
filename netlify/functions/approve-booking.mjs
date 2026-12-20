import crypto from 'node:crypto';
import { ensureSchema } from './_shared/db.mjs';
import { authFailureStatus, requireEventAdmin, sha256Hex } from './_shared/auth.mjs';
import { ASSET_STORE, deleteBlob, getBlobWithMeta, putBlob, TICKET_STORE } from './_shared/blobs.mjs';
import { isValidUuid, jsonResponse } from './_shared/http.mjs';
import { sendTicketNotifications } from './_shared/notifications.mjs';
import { createTicketPdf } from './_shared/ticket-pdf.mjs';

function createToken() {
  return crypto.randomBytes(32).toString('base64url');
}

async function loadEventAsset(url, eventKey) {
  if (!url) return null;
  const prefix = `/api/asset?key=${eventKey}/`;
  if (!url.startsWith(prefix)) return null;
  const key = url.slice('/api/asset?key='.length);
  return await getBlobWithMeta(ASSET_STORE, key);
}

export default async (request) => {
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  let sql;
  let admin;
  try {
    sql = await ensureSchema();
    admin = await requireEventAdmin(request, sql);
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
    return jsonResponse({ error: 'Invalid approval request' }, 400);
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
      b.package_key,
      b.quantity,
      b.party_size,
      b.status,
      p.display_name as package_name,
      e.event_name,
      e.event_date,
      e.venue,
      e.brand_logo_url,
      e.ticket_artwork_url
    from bookings b
    join ticket_packages p on p.event_key = b.event_key and p.package_key = b.package_key
    join event_settings e on e.event_key = b.event_key
    where b.id = ${bookingId}::uuid
    limit 1
  `;
  const booking = rows[0];
  if (!booking || booking.status !== 'pending') {
    return jsonResponse({ error: 'Booking is no longer pending' }, 409);
  }

  const quantity = Number(booking.quantity);
  if (!booking.package_name || !Number.isInteger(quantity) || quantity < 1) {
    return jsonResponse({ error: 'Ticket package details are unavailable' }, 409);
  }

  let brandLogo = null;
  let artwork = null;
  try {
    [brandLogo, artwork] = await Promise.all([
      loadEventAsset(booking.brand_logo_url, booking.event_key),
      loadEventAsset(booking.ticket_artwork_url, booking.event_key),
    ]);
  } catch (error) {
    console.error('Ticket artwork loading failed:', error);
    return jsonResponse({ error: 'Could not load ticket artwork' }, 503);
  }

  const tokens = Array.from({ length: quantity }, createToken);
  const ticketCodes = tokens.map(
    (_, index) => `${booking.booking_reference}-${String(index + 1).padStart(2, '0')}`
  );
  const pdfPath = `${booking.id}/tickets-${crypto.randomUUID()}.pdf`;

  let pdfBytes;
  try {
    pdfBytes = await createTicketPdf({
      bookingReference: booking.booking_reference,
      customerName: booking.customer_name,
      packageName: booking.package_name,
      eventName: booking.event_name,
      eventDate: booking.event_date,
      venue: booking.venue,
      brandLogo,
      artwork,
      tickets: tokens.map((token, index) => ({
        token,
        code: ticketCodes[index],
        partySize: Number(booking.party_size),
      })),
    });
  } catch (error) {
    console.error('Ticket PDF generation failed:', error);
    return jsonResponse({ error: 'Could not generate the ticket PDF' }, 503);
  }

  try {
    await putBlob(TICKET_STORE, pdfPath, pdfBytes, 'application/pdf');
  } catch (error) {
    console.error('Ticket PDF upload failed:', error);
    return jsonResponse({ error: 'Could not securely store the ticket PDF' }, 503);
  }

  try {
    // Atomically transition booking from pending -> approved
    const approvedRows = await sql`
      update bookings
      set status = 'approved',
          approved_at = now(),
          approved_by = ${admin.id}::uuid
      where id = ${booking.id}::uuid
        and status = 'pending'
      returning id
    `;
    if (!approvedRows[0]) {
      await deleteBlob(TICKET_STORE, pdfPath).catch(() => {});
      return jsonResponse({ error: 'Booking is no longer pending' }, 409);
    }

    for (let i = 0; i < quantity; i += 1) {
      await sql`
        insert into tickets (id, ticket_code, booking_id, token_hash, party_size, ticket_pdf_path)
        values (
          ${crypto.randomUUID()}::uuid,
          ${ticketCodes[i]},
          ${booking.id}::uuid,
          ${sha256Hex(tokens[i])},
          ${Number(booking.party_size)},
          ${pdfPath}
        )
      `;
    }

    await sql`
      insert into event_admin_audit (admin_user_id, action, booking_id, details)
      values (
        ${admin.id}::uuid,
        'booking_approved',
        ${booking.id}::uuid,
        ${JSON.stringify({ ticketCount: quantity })}::jsonb
      )
    `;
  } catch (error) {
    console.error('Atomic ticket approval failed:', error);
    await deleteBlob(TICKET_STORE, pdfPath).catch(() => {});
    return jsonResponse({ error: 'Could not approve this booking or issue its tickets' }, 409);
  }

  let notifications;
  try {
    notifications = await sendTicketNotifications(sql, booking, pdfBytes);
  } catch (error) {
    console.error('Ticket approval completed but notification results failed to save:', error);
    return jsonResponse(
      {
        status: 'approved',
        ticketCount: quantity,
        error: 'Tickets were issued, but notification status could not be saved. Refresh the dashboard and retry delivery.',
      },
      503
    );
  }

  return jsonResponse({
    status: 'approved',
    ticketCount: quantity,
    notifications,
  });
};

export const config = {
  path: '/api/approve-booking',
};
