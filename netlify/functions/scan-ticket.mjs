import { ensureSchema } from './_shared/db.mjs';
import { authFailureStatus, requireEventAdmin, sha256Hex } from './_shared/auth.mjs';
import { getIstTodayIso, jsonResponse } from './_shared/http.mjs';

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
    return jsonResponse({ error: 'Invalid ticket scan request' }, 400);
  }

  const token = typeof body.token === 'string' ? body.token.trim() : '';
  if (!/^[A-Za-z0-9_-]{40,64}$/.test(token)) {
    return jsonResponse({ result: 'invalid' }, 200);
  }

  try {
    const tokenHash = sha256Hex(token);
    const istToday = getIstTodayIso();

    const matchedRows = await sql`
      select
        t.id,
        t.ticket_code,
        t.party_size,
        t.status,
        t.used_at,
        t.booking_id,
        b.customer_name,
        e.event_name,
        e.event_date
      from tickets t
      join bookings b on b.id = t.booking_id
      join event_settings e on e.event_key = b.event_key
      where t.token_hash = ${tokenHash}
      limit 1
    `;
    const ticket = matchedRows[0];
    if (!ticket) {
      return jsonResponse({ result: 'invalid' });
    }
    if (ticket.status === 'used') {
      return jsonResponse({
        result: 'already_used',
        ticketCode: ticket.ticket_code,
        usedAt: ticket.used_at,
      });
    }
    if (ticket.status !== 'valid') {
      return jsonResponse({ result: 'invalid' });
    }

    const eventDate =
      typeof ticket.event_date === 'string'
        ? ticket.event_date.slice(0, 10)
        : ticket.event_date.toISOString().slice(0, 10);
    if (eventDate !== istToday) {
      return jsonResponse({
        result: 'event_not_today',
        eventName: ticket.event_name,
      });
    }

    // Atomic transition: only the first concurrent gate scan updates status from 'valid' to 'used'
    const updated = await sql`
      update tickets
      set status = 'used',
          used_at = now(),
          used_by = ${admin.id}::uuid
      where id = ${ticket.id}::uuid
        and status = 'valid'
      returning id, ticket_code, party_size, used_at
    `;

    if (!updated[0]) {
      return jsonResponse({
        result: 'already_used',
        ticketCode: ticket.ticket_code,
        usedAt: ticket.used_at,
      });
    }

    await sql`
      insert into event_admin_audit (admin_user_id, action, booking_id, ticket_id)
      values (${admin.id}::uuid, 'ticket_scanned', ${ticket.booking_id}::uuid, ${ticket.id}::uuid)
    `;

    return jsonResponse({
      result: 'accepted',
      ticketCode: updated[0].ticket_code,
      partySize: Number(updated[0].party_size),
      customerName: ticket.customer_name,
      eventName: ticket.event_name,
    });
  } catch (error) {
    console.error('Ticket scan verification failed:', error);
    return jsonResponse({ error: 'Ticket could not be verified; retry while online' }, 503);
  }
};

export const config = {
  path: '/api/scan-ticket',
};
