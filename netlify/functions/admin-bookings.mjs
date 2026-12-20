import crypto from 'node:crypto';
import { ensureSchema, getPublicEventConfig } from './_shared/db.mjs';
import { authFailureStatus, requireEventAdmin } from './_shared/auth.mjs';
import { ASSET_STORE, deleteBlobs, EVIDENCE_STORE, putBlob, TICKET_STORE } from './_shared/blobs.mjs';
import {
  formatPgDate,
  getIstTodayIso,
  isEventAssetUrl,
  isIsoDate,
  isSecurePaymentUrl,
  isValidEventKey,
  isValidPackageKey,
  isValidUuid,
  jsonResponse,
} from './_shared/http.mjs';
import { readImageFile } from './_shared/uploads.mjs';

const BOOKING_PAGE_SIZE = 100;

function fileUrl(bucket, key) {
  if (!key) return null;
  return `/api/admin-file?bucket=${encodeURIComponent(bucket)}&key=${encodeURIComponent(key)}`;
}

function extractEventAssetKey(url, eventKey) {
  if (typeof url !== 'string' || !url) return null;
  const prefix = `/api/asset?key=${eventKey}/`;
  if (!url.startsWith(prefix)) return null;
  const key = url.slice('/api/asset?key='.length);
  return key.includes('..') || key.includes('\\') ? null : key;
}

export default async (request) => {
  if (request.method !== 'GET' && request.method !== 'POST') {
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

  if (request.method === 'GET') {
    const url = new URL(request.url);
    const eventKey = url.searchParams.get('eventKey');
    const offsetValue = Number(url.searchParams.get('offset') || '0');
    if (!Number.isInteger(offsetValue) || offsetValue < 0) {
      return jsonResponse({ error: 'Invalid booking page offset' }, 400);
    }
    if (eventKey && !isValidEventKey(eventKey)) {
      return jsonResponse({ error: 'Invalid event selection' }, 400);
    }

    const eventsRaw = await sql`
      select * from event_settings order by event_date asc
    `;
    const events = eventsRaw.map((event) => ({
      ...event,
      event_date: formatPgDate(event.event_date),
    }));
    const settings = eventKey
      ? events.find((event) => event.event_key === eventKey) || null
      : events[0] || null;
    if (eventKey && !settings) {
      return jsonResponse({ error: 'Event not found' }, 404);
    }
    if (!settings) {
      return jsonResponse({
        adminRole: admin.role,
        istToday: getIstTodayIso(),
        events,
        settings: null,
        packages: [],
        availability: null,
        totals: { pending: 0, approved: 0, rejected: 0 },
        entrySummary: {
          totalTickets: 0,
          doneTickets: 0,
          pendingTickets: 0,
          totalAttendees: 0,
          doneAttendees: 0,
          pendingAttendees: 0,
        },
        entryList: [],
        bookings: [],
        nextOffset: null,
      });
    }

    const selectedEventKey = settings.event_key;
    const [bookingsRaw, packages, availability, statusCounts, entryRows] = await Promise.all([
      sql`
        select
          b.id,
          b.booking_reference,
          b.customer_name,
          b.customer_phone,
          b.customer_email,
          b.package_key,
          b.quantity,
          b.party_size,
          b.attendee_count,
          b.total_amount_inr,
          b.identity_object_path,
          b.payment_object_path,
          b.status,
          b.submitted_at,
          b.notification_status,
          p.display_name as package_display_name,
          coalesce(
            (
              select json_agg(
                json_build_object(
                  'ticket_code', t.ticket_code,
                  'status', t.status,
                  'party_size', t.party_size,
                  'ticket_pdf_path', t.ticket_pdf_path
                )
              )
              from tickets t
              where t.booking_id = b.id
            ),
            '[]'::json
          ) as tickets
        from bookings b
        left join ticket_packages p
          on p.event_key = b.event_key and p.package_key = b.package_key
        where b.event_key = ${selectedEventKey}
        order by b.submitted_at desc
        limit ${BOOKING_PAGE_SIZE}
        offset ${offsetValue}
      `,
      sql`
        select *
        from ticket_packages
        where event_key = ${selectedEventKey}
          and is_active = true
        order by price_inr asc
      `,
      getPublicEventConfig(sql, selectedEventKey),
      sql`
        select
          count(*) filter (where status = 'pending')::integer as pending,
          count(*) filter (where status = 'approved')::integer as approved,
          count(*) filter (where status = 'rejected')::integer as rejected
        from bookings
        where event_key = ${selectedEventKey}
      `,
      sql`
        select
          t.id as ticket_id,
          t.ticket_code,
          t.party_size,
          t.status as ticket_status,
          t.used_at,
          scanner.email as used_by_email,
          b.id as booking_id,
          b.booking_reference,
          b.customer_name,
          b.customer_phone,
          b.customer_email,
          b.package_key,
          b.approved_at,
          p.display_name as package_display_name
        from tickets t
        join bookings b on b.id = t.booking_id
        left join ticket_packages p
          on p.event_key = b.event_key and p.package_key = b.package_key
        left join event_admins scanner on scanner.id = t.used_by
        where b.event_key = ${selectedEventKey}
          and b.status = 'approved'
          and t.status in ('valid', 'used')
        order by b.customer_name asc, t.ticket_code asc
      `,
    ]);

    const totals = {
      pending: Number(statusCounts[0]?.pending || 0),
      approved: Number(statusCounts[0]?.approved || 0),
      rejected: Number(statusCounts[0]?.rejected || 0),
    };
    const totalCount = totals.pending + totals.approved + totals.rejected;

    const entryList = entryRows.map((row) => ({
      ticket_id: row.ticket_id,
      ticket_code: row.ticket_code,
      party_size: Number(row.party_size),
      ticket_status: row.ticket_status,
      used_at: row.used_at,
      used_by_email: row.used_by_email || null,
      booking_id: row.booking_id,
      booking_reference: row.booking_reference,
      customer_name: row.customer_name,
      customer_phone: row.customer_phone,
      customer_email: row.customer_email,
      package_key: row.package_key,
      package_name: row.package_display_name || row.package_key,
      approved_at: row.approved_at,
    }));

    const entrySummary = entryList.reduce(
      (acc, item) => {
        acc.totalTickets += 1;
        acc.totalAttendees += item.party_size;
        if (item.ticket_status === 'used') {
          acc.doneTickets += 1;
          acc.doneAttendees += item.party_size;
        } else {
          acc.pendingTickets += 1;
          acc.pendingAttendees += item.party_size;
        }
        return acc;
      },
      {
        totalTickets: 0,
        doneTickets: 0,
        pendingTickets: 0,
        totalAttendees: 0,
        doneAttendees: 0,
        pendingAttendees: 0,
      }
    );

    const bookings = bookingsRaw.map((booking) => {
      const tickets = Array.isArray(booking.tickets) ? booking.tickets : [];
      return {
        ...booking,
        ticket_packages: { display_name: booking.package_display_name || booking.package_key },
        tickets,
        identityUrl: fileUrl(EVIDENCE_STORE, booking.identity_object_path),
        paymentUrl: fileUrl(EVIDENCE_STORE, booking.payment_object_path),
        ticketUrl: fileUrl(TICKET_STORE, tickets[0]?.ticket_pdf_path || null),
      };
    });

    return jsonResponse({
      adminRole: admin.role,
      istToday: getIstTodayIso(),
      events,
      settings,
      packages,
      availability,
      totals,
      entrySummary,
      entryList,
      bookings,
      nextOffset: offsetValue + bookings.length < totalCount ? offsetValue + bookings.length : null,
    });
  }

  const contentType = request.headers.get('content-type') || '';
  if (contentType.includes('multipart/form-data')) {
    if (admin.role !== 'owner') {
      return jsonResponse({ error: 'Only the event owner can change event assets' }, 403);
    }
    let form;
    try {
      form = await request.formData();
    } catch {
      return jsonResponse({ error: 'Invalid event asset upload' }, 400);
    }
    const kind = String(form.get('kind') || '');
    const eventKey = String(form.get('eventKey') || '');
    const assetLabels = {
      'brand-logo': 'Brand logo',
      'ticket-artwork': 'Ticket artwork',
      'package-qr': 'Package payment QR code',
    };
    if (
      form.get('action') !== 'uploadEventAsset' ||
      !assetLabels[kind] ||
      !isValidEventKey(eventKey)
    ) {
      return jsonResponse({ error: 'Unsupported admin action' }, 400);
    }
    try {
      const image = await readImageFile(form.get('asset'), assetLabels[kind]);
      const key = `${eventKey}/${kind}-${crypto.randomUUID()}.${image.extension}`;
      await putBlob(ASSET_STORE, key, image.bytes, image.contentType);
      return jsonResponse({ assetUrl: `/api/asset?key=${key}` });
    } catch (error) {
      return jsonResponse(
        { error: error instanceof Error ? error.message : 'Event asset is invalid' },
        400
      );
    }
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid admin request' }, 400);
  }

  if (body.action === 'reject') {
    const bookingId = String(body.bookingId || '');
    if (!isValidUuid(bookingId)) {
      return jsonResponse({ error: 'Invalid booking ID' }, 400);
    }
    const reason =
      typeof body.reason === 'string' && body.reason.trim()
        ? body.reason.trim().slice(0, 500)
        : 'Rejected by administrator';
    const updated = await sql`
      update bookings
      set status = 'rejected',
          rejection_reason = ${reason}
      where id = ${bookingId}::uuid
        and status = 'pending'
      returning id
    `;
    if (!updated[0]) {
      return jsonResponse({ error: 'Could not reject this booking' }, 409);
    }
    await sql`
      insert into event_admin_audit (admin_user_id, action, booking_id, details)
      values (${admin.id}::uuid, 'booking_rejected', ${bookingId}::uuid, ${JSON.stringify({ reason })}::jsonb)
    `;
    return jsonResponse({ status: 'rejected' });
  }

  if (body.action === 'saveEvent') {
    if (admin.role !== 'owner') {
      return jsonResponse({ error: 'Only the event owner can change event settings' }, 403);
    }
    const eventKey = typeof body.eventKey === 'string' ? body.eventKey.trim() : '';
    const eventName = typeof body.eventName === 'string' ? body.eventName.trim() : '';
    const eventDate = typeof body.eventDate === 'string' ? body.eventDate : '';
    const venue = typeof body.venue === 'string' ? body.venue.trim() : '';
    const description = typeof body.description === 'string' ? body.description.trim() : '';
    const capacity = body.capacity === null || body.capacity === '' ? null : Number(body.capacity);
    const bookingsEnabled = body.bookingsEnabled === true;
    const isPublished = body.isPublished === true;
    const brandLogoUrl = typeof body.brandLogoUrl === 'string' ? body.brandLogoUrl.trim() : '';
    const ticketArtworkUrl =
      typeof body.ticketArtworkUrl === 'string' ? body.ticketArtworkUrl.trim() : '';

    if (
      !isValidEventKey(eventKey) ||
      eventName.length < 3 ||
      eventName.length > 120 ||
      !isIsoDate(eventDate) ||
      venue.length < 2 ||
      venue.length > 160 ||
      description.length > 1000 ||
      (capacity !== null && (!Number.isInteger(capacity) || capacity < 1))
    ) {
      return jsonResponse({ error: 'Check the event name, slug, date, venue, description and capacity' }, 400);
    }
    if (!isEventAssetUrl(brandLogoUrl, eventKey) || !isEventAssetUrl(ticketArtworkUrl, eventKey)) {
      return jsonResponse({ error: 'Ticket artwork must use assets uploaded for this event' }, 400);
    }

    if (capacity !== null) {
      const reservedRows = await sql`
        select coalesce(sum(attendee_count), 0)::integer as reserved
        from bookings
        where event_key = ${eventKey}
          and status in ('pending', 'approved')
      `;
      if (capacity < Number(reservedRows[0]?.reserved || 0)) {
        return jsonResponse({ error: 'Capacity cannot be lower than already reserved attendee places' }, 400);
      }
    }

    if (bookingsEnabled) {
      const pkgRows = await sql`
        select payment_url, payment_qr_url
        from ticket_packages
        where event_key = ${eventKey}
          and is_active = true
      `;
      if (!pkgRows.length) {
        return jsonResponse(
          { error: 'Add at least one active package with a payment/UPI link or QR code before opening bookings' },
          400
        );
      }
      if (
        pkgRows.some((pkg) => {
          const hasLink = typeof pkg.payment_url === 'string' && isSecurePaymentUrl(pkg.payment_url);
          const hasQr =
            typeof pkg.payment_qr_url === 'string' &&
            pkg.payment_qr_url.length > 0 &&
            isEventAssetUrl(pkg.payment_qr_url, eventKey);
          return !hasLink && !hasQr;
        })
      ) {
        return jsonResponse(
          { error: 'Every active package needs a payment/UPI link or QR code before opening bookings' },
          400
        );
      }
    }

    await sql`
      insert into event_settings (
        event_key,
        event_name,
        event_date,
        venue,
        description,
        capacity_attendees,
        bookings_enabled,
        is_published,
        brand_logo_url,
        ticket_artwork_url,
        updated_at
      )
      values (
        ${eventKey},
        ${eventName},
        ${eventDate}::date,
        ${venue},
        ${description},
        ${capacity},
        ${bookingsEnabled},
        ${isPublished},
        ${brandLogoUrl || null},
        ${ticketArtworkUrl || null},
        now()
      )
      on conflict (event_key) do update
      set event_name = excluded.event_name,
          event_date = excluded.event_date,
          venue = excluded.venue,
          description = excluded.description,
          capacity_attendees = excluded.capacity_attendees,
          bookings_enabled = excluded.bookings_enabled,
          is_published = excluded.is_published,
          brand_logo_url = excluded.brand_logo_url,
          ticket_artwork_url = excluded.ticket_artwork_url,
          updated_at = now()
    `;
    return jsonResponse({ status: 'updated', eventKey });
  }

  if (body.action === 'savePackages') {
    if (admin.role !== 'owner') {
      return jsonResponse({ error: 'Only the event owner can edit ticket packages' }, 403);
    }
    const eventKey = typeof body.eventKey === 'string' ? body.eventKey.trim() : '';
    const packages = body.packages;
    if (!isValidEventKey(eventKey) || !Array.isArray(packages) || packages.length > 12) {
      return jsonResponse({ error: 'Invalid event or package list' }, 400);
    }

    const eventExists = await sql`
      select bookings_enabled from event_settings where event_key = ${eventKey} limit 1
    `;
    if (!eventExists[0]) {
      return jsonResponse({ error: 'Event does not exist' }, 404);
    }

    const normalized = [];
    const seenKeys = new Set();
    for (const item of packages) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        return jsonResponse({ error: 'A ticket package has invalid details' }, 400);
      }
      const key = typeof item.key === 'string' ? item.key.trim() : '';
      const name = typeof item.name === 'string' ? item.name.trim() : '';
      const price = Number(item.price);
      const partySize = Number(item.partySize);
      const paymentUrl = typeof item.paymentUrl === 'string' ? item.paymentUrl.trim() : '';
      const paymentQrUrl = typeof item.paymentQrUrl === 'string' ? item.paymentQrUrl.trim() : '';
      if (
        !isValidPackageKey(key) ||
        seenKeys.has(key) ||
        name.length < 2 ||
        name.length > 100 ||
        !Number.isInteger(price) ||
        price < 1 ||
        price > 10000000 ||
        ![1, 2].includes(partySize) ||
        (paymentUrl !== '' && !isSecurePaymentUrl(paymentUrl)) ||
        !isEventAssetUrl(paymentQrUrl, eventKey)
      ) {
        return jsonResponse(
          { error: 'A package name, amount, party size, payment/UPI URL, or QR image is invalid' },
          400
        );
      }
      seenKeys.add(key);
      normalized.push({
        key,
        name,
        price,
        partySize,
        paymentUrl: paymentUrl || null,
        paymentQrUrl: paymentQrUrl || null,
      });
    }

    if (
      eventExists[0].bookings_enabled &&
      (!normalized.length || normalized.some((pkg) => !pkg.paymentUrl && !pkg.paymentQrUrl))
    ) {
      return jsonResponse(
        { error: 'Every active package needs a payment/UPI link or QR code while bookings are open' },
        400
      );
    }

    const previousQrRows = await sql`
      select payment_qr_url
      from ticket_packages
      where event_key = ${eventKey}
        and payment_qr_url is not null
    `;
    const previousQrUrls = new Set(previousQrRows.map((row) => row.payment_qr_url).filter(Boolean));
    const keptQrUrls = new Set(normalized.map((pkg) => pkg.paymentQrUrl).filter(Boolean));

    await sql`update ticket_packages set is_active = false where event_key = ${eventKey}`;
    for (const pkg of normalized) {
      await sql`
        insert into ticket_packages (
          event_key, package_key, display_name, price_inr, party_size, payment_url, payment_qr_url, is_active
        )
        values (
          ${eventKey},
          ${pkg.key},
          ${pkg.name},
          ${pkg.price},
          ${pkg.partySize},
          ${pkg.paymentUrl},
          ${pkg.paymentQrUrl},
          true
        )
        on conflict (event_key, package_key) do update
        set display_name = excluded.display_name,
            price_inr = excluded.price_inr,
            party_size = excluded.party_size,
            payment_url = excluded.payment_url,
            payment_qr_url = excluded.payment_qr_url,
            is_active = true
      `;
    }

    const remainingQrRows = await sql`
      select payment_qr_url
      from ticket_packages
      where event_key = ${eventKey}
        and payment_qr_url is not null
    `;
    const activeReferences = new Set(remainingQrRows.map((row) => row.payment_qr_url).filter(Boolean));
    const obsoleteQrKeys = [...previousQrUrls]
      .filter((url) => !keptQrUrls.has(url) && !activeReferences.has(url))
      .map((url) => extractEventAssetKey(url, eventKey))
      .filter((key) => key && key.startsWith(`${eventKey}/package-qr-`));
    if (obsoleteQrKeys.length) {
      await deleteBlobs(ASSET_STORE, obsoleteQrKeys).catch(() => {});
    }

    return jsonResponse({ status: 'updated' });
  }

  if (body.action === 'deleteEvent') {
    if (admin.role !== 'owner') {
      return jsonResponse({ error: 'Only the event owner can delete events' }, 403);
    }
    const eventKey = typeof body.eventKey === 'string' ? body.eventKey.trim() : '';
    if (!isValidEventKey(eventKey)) {
      return jsonResponse({ error: 'Invalid event key' }, 400);
    }

    const eventRows = await sql`
      select event_key, event_name, brand_logo_url, ticket_artwork_url
      from event_settings
      where event_key = ${eventKey}
      limit 1
    `;
    const eventRow = eventRows[0];
    if (!eventRow) {
      return jsonResponse({ error: 'Event not found' }, 404);
    }

    const [bookingBlobRows, ticketBlobRows, packageQrRows] = await Promise.all([
      sql`
        select identity_object_path, payment_object_path
        from bookings
        where event_key = ${eventKey}
      `,
      sql`
        select t.ticket_pdf_path
        from tickets t
        join bookings b on b.id = t.booking_id
        where b.event_key = ${eventKey}
      `,
      sql`
        select payment_qr_url
        from ticket_packages
        where event_key = ${eventKey}
          and payment_qr_url is not null
      `,
    ]);

    const evidenceKeys = bookingBlobRows.flatMap((row) => [
      row.identity_object_path,
      row.payment_object_path,
    ]);
    const ticketKeys = ticketBlobRows.map((row) => row.ticket_pdf_path);
    const assetKeys = [
      extractEventAssetKey(eventRow.brand_logo_url, eventKey),
      extractEventAssetKey(eventRow.ticket_artwork_url, eventKey),
      ...packageQrRows.map((row) => extractEventAssetKey(row.payment_qr_url, eventKey)),
    ];

    // Delete bookings first so tickets cascade cleanly before ticket_packages are dropped.
    await sql`delete from bookings where event_key = ${eventKey}`;
    await sql`delete from event_settings where event_key = ${eventKey}`;

    await sql`
      insert into event_admin_audit (admin_user_id, action, details)
      values (
        ${admin.id}::uuid,
        'event_deleted',
        ${JSON.stringify({
          eventKey,
          eventName: eventRow.event_name,
          deletedBookings: bookingBlobRows.length,
          deletedTickets: ticketBlobRows.length,
        })}::jsonb
      )
    `;

    await Promise.allSettled([
      deleteBlobs(EVIDENCE_STORE, evidenceKeys),
      deleteBlobs(TICKET_STORE, ticketKeys),
      deleteBlobs(ASSET_STORE, assetKeys),
    ]);

    return jsonResponse({
      status: 'deleted',
      eventKey,
      deletedBookings: bookingBlobRows.length,
      deletedTickets: ticketBlobRows.length,
    });
  }

  if (body.action === 'deleteBooking') {
    if (admin.role !== 'owner') {
      return jsonResponse({ error: 'Only the event owner can delete bookings' }, 403);
    }
    const bookingId = String(body.bookingId || '');
    if (!isValidUuid(bookingId)) {
      return jsonResponse({ error: 'Invalid booking ID' }, 400);
    }

    const bookingRows = await sql`
      select
        id,
        event_key,
        booking_reference,
        customer_name,
        status,
        identity_object_path,
        payment_object_path
      from bookings
      where id = ${bookingId}::uuid
      limit 1
    `;
    const booking = bookingRows[0];
    if (!booking) {
      return jsonResponse({ error: 'Booking not found' }, 404);
    }

    const ticketRows = await sql`
      select ticket_pdf_path
      from tickets
      where booking_id = ${bookingId}::uuid
    `;

    // Deleting the booking cascades to its tickets; audit references are set to null.
    await sql`delete from bookings where id = ${bookingId}::uuid`;

    await sql`
      insert into event_admin_audit (admin_user_id, action, details)
      values (
        ${admin.id}::uuid,
        'booking_deleted',
        ${JSON.stringify({
          eventKey: booking.event_key,
          bookingReference: booking.booking_reference,
          customerName: booking.customer_name,
          previousStatus: booking.status,
          deletedTickets: ticketRows.length,
        })}::jsonb
      )
    `;

    await Promise.allSettled([
      deleteBlobs(EVIDENCE_STORE, [booking.identity_object_path, booking.payment_object_path]),
      deleteBlobs(
        TICKET_STORE,
        ticketRows.map((row) => row.ticket_pdf_path)
      ),
    ]);

    return jsonResponse({
      status: 'deleted',
      bookingId,
      bookingReference: booking.booking_reference,
    });
  }

  return jsonResponse({ error: 'Unsupported admin action' }, 400);
};

export const config = {
  path: '/api/admin-bookings',
};
