import { ensureSchema } from './_shared/db.mjs';
import { deleteBlobs, EVIDENCE_STORE, TICKET_STORE } from './_shared/blobs.mjs';
import { formatPgDate, jsonResponse } from './_shared/http.mjs';

export default async (request) => {
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const expectedSecret = process.env.DOCUMENT_CLEANUP_SECRET;
  const suppliedSecret = request.headers.get('x-cleanup-secret');
  if (!expectedSecret || !suppliedSecret || suppliedSecret !== expectedSecret) {
    return jsonResponse({ error: 'Unauthorized cleanup request' }, 401);
  }

  try {
    const sql = await ensureSchema();
    const settingsList = await sql`select event_key, event_date from event_settings`;
    const dueEvents = settingsList.filter((settings) => {
      const retentionDate = new Date(`${formatPgDate(settings.event_date)}T00:00:00.000Z`);
      retentionDate.setUTCDate(retentionDate.getUTCDate() + 30);
      return Date.now() >= retentionDate.getTime();
    });

    if (!dueEvents.length) {
      return jsonResponse({ status: 'not_due', eventsChecked: settingsList.length });
    }

    const dueKeys = dueEvents.map((event) => event.event_key);
    const bookings = await sql`
      select id, identity_object_path, payment_object_path
      from bookings
      where event_key = any(${dueKeys}::text[])
    `;
    const bookingIds = bookings.map((b) => b.id);
    const tickets = bookingIds.length
      ? await sql`
          select id, ticket_pdf_path
          from tickets
          where booking_id = any(${bookingIds}::uuid[])
            and ticket_pdf_path is not null
        `
      : [];

    const evidencePaths = bookings.flatMap((b) =>
      [b.identity_object_path, b.payment_object_path].filter(Boolean)
    );
    const ticketPaths = [...new Set(tickets.map((t) => t.ticket_pdf_path).filter(Boolean))];

    await Promise.all([
      deleteBlobs(EVIDENCE_STORE, evidencePaths),
      deleteBlobs(TICKET_STORE, ticketPaths),
    ]);

    const evidenceBookingIds = bookings
      .filter((b) => b.identity_object_path || b.payment_object_path)
      .map((b) => b.id);
    if (evidenceBookingIds.length) {
      await sql`
        update bookings
        set identity_object_path = null,
            payment_object_path = null,
            evidence_deleted_at = now()
        where id = any(${evidenceBookingIds}::uuid[])
      `;
    }
    const ticketIds = tickets.map((t) => t.id);
    if (ticketIds.length) {
      await sql`
        update tickets
        set ticket_pdf_path = null
        where id = any(${ticketIds}::uuid[])
      `;
    }

    return jsonResponse({
      status: 'deleted',
      bookingEvidenceFiles: evidencePaths.length,
      ticketPdfs: ticketPaths.length,
      events: dueKeys,
    });
  } catch (error) {
    console.error('Document cleanup failed:', error);
    return jsonResponse({ error: 'Document cleanup failed' }, 503);
  }
};

export const config = {
  path: '/api/cleanup-booking-evidence',
};
