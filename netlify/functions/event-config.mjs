import { ensureSchema, getPublicEventConfig } from './_shared/db.mjs';
import { formatPgDate, getIstTodayIso, isValidEventKey, jsonResponse } from './_shared/http.mjs';

export default async (request) => {
  if (request.method !== 'GET') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  try {
    const sql = await ensureSchema();
    const url = new URL(request.url);
    const eventKey = url.searchParams.get('eventKey');

    if (eventKey !== null && eventKey !== '') {
      if (!isValidEventKey(eventKey)) {
        return jsonResponse({ error: 'Invalid event key' }, 400);
      }
      const event = await getPublicEventConfig(sql, eventKey);
      if (!event) {
        return jsonResponse({ error: 'Event not found' }, 404);
      }
      return jsonResponse(event);
    }

    const istToday = getIstTodayIso();
    const rows = await sql`
      select
        s.event_key,
        s.event_name,
        s.event_date,
        s.venue,
        s.description,
        s.ticket_artwork_url,
        (
          select min(p.price_inr)::integer
          from ticket_packages p
          where p.event_key = s.event_key
            and p.is_active = true
        ) as minimum_price
      from event_settings s
      where s.is_published = true
        and s.event_date >= ${istToday}::date
      order by s.event_date asc
    `;

    return jsonResponse(
      rows.map((row) => ({
        key: row.event_key,
        name: row.event_name,
        date: formatPgDate(row.event_date),
        venue: row.venue,
        description: row.description || '',
        ticketArtworkUrl: row.ticket_artwork_url || null,
        minimumPrice: row.minimum_price === null ? null : Number(row.minimum_price),
      }))
    );
  } catch (error) {
    console.error('Public event configuration failed:', error);
    return jsonResponse({ error: 'Ticket availability is temporarily unavailable' }, 503);
  }
};

export const config = {
  path: '/api/event-config',
};
