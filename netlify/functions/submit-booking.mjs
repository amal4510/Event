import crypto from 'node:crypto';
import { ensureSchema } from './_shared/db.mjs';
import { checkRateLimit, hashRateLimitIp } from './_shared/auth.mjs';
import { deleteBlob, EVIDENCE_STORE, putBlob } from './_shared/blobs.mjs';
import {
  getIstTodayIso,
  isEventAssetUrl,
  isSecurePaymentUrl,
  isValidEventKey,
  isValidPackageKey,
  jsonResponse,
} from './_shared/http.mjs';
import { readEvidenceFile } from './_shared/uploads.mjs';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default async (request) => {
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  let form;
  try {
    form = await request.formData();
  } catch {
    return jsonResponse({ error: 'Submit the booking using the provided form' }, 400);
  }

  const name = String(form.get('name') || '').trim();
  const phone = String(form.get('phone') || '').trim();
  const email = String(form.get('email') || '').trim().toLowerCase();
  const eventKey = String(form.get('eventKey') || '');
  const packageKey = String(form.get('packageKey') || '');
  const quantity = Number(form.get('quantity'));
  const phoneDigits = phone.replace(/\D/g, '');

  if (
    name.length < 2 ||
    name.length > 120 ||
    /[\u0000-\u001f\u007f]/.test(name) ||
    !isValidEventKey(eventKey) ||
    !isValidPackageKey(packageKey) ||
    phoneDigits.length < 10 ||
    phoneDigits.length > 15 ||
    !/^[0-9+() -]{10,20}$/.test(phone) ||
    !EMAIL_PATTERN.test(email) ||
    !Number.isInteger(quantity) ||
    quantity !== 1 ||
    form.get('consent') !== 'on'
  ) {
    return jsonResponse({ error: 'Check the required booking details and privacy consent' }, 400);
  }

  let paymentProof;
  let identityProof = null;
  try {
    paymentProof = await readEvidenceFile(form.get('paymentProof'), 'Payment screenshot');
    const maybeIdentity = form.get('identityDocument');
    if (maybeIdentity instanceof File && maybeIdentity.size > 0) {
      identityProof = await readEvidenceFile(maybeIdentity, 'Identity document');
    }
  } catch (error) {
    return jsonResponse(
      { error: error instanceof Error ? error.message : 'Uploaded files are invalid' },
      400
    );
  }

  let sql;
  try {
    sql = await ensureSchema();
  } catch (error) {
    console.error('Booking service database init failed:', error);
    return jsonResponse({ error: 'Booking service is not configured' }, 503);
  }

  try {
    const allowed = await checkRateLimit(sql, hashRateLimitIp(request), 10);
    if (!allowed) {
      return jsonResponse({ error: 'Too many booking attempts. Please wait before trying again.' }, 429);
    }
  } catch (error) {
    console.error('Booking rate-limit check failed:', error);
    return jsonResponse({ error: 'Booking service is temporarily unavailable' }, 503);
  }

  const bookingId = crypto.randomUUID();
  const paymentPath = `${bookingId}/payment.${paymentProof.extension}`;
  const identityPath = identityProof ? `${bookingId}/identity.${identityProof.extension}` : null;
  const uploadedKeys = [];

  try {
    await putBlob(EVIDENCE_STORE, paymentPath, paymentProof.bytes, paymentProof.contentType);
    uploadedKeys.push(paymentPath);
    if (identityProof && identityPath) {
      await putBlob(EVIDENCE_STORE, identityPath, identityProof.bytes, identityProof.contentType);
      uploadedKeys.push(identityPath);
    }
  } catch (error) {
    console.error('Booking evidence upload failed:', error);
    await Promise.all(uploadedKeys.map((key) => deleteBlob(EVIDENCE_STORE, key).catch(() => {})));
    return jsonResponse({ error: 'Could not securely upload the payment screenshot' }, 503);
  }

  try {
    const istToday = getIstTodayIso();
    const eventRows = await sql`
      select event_key, event_date, capacity_attendees, bookings_enabled, is_published
      from event_settings
      where event_key = ${eventKey}
        and is_published = true
      limit 1
    `;
    const settings = eventRows[0];
    const eventDate = settings
      ? typeof settings.event_date === 'string'
        ? settings.event_date.slice(0, 10)
        : settings.event_date.toISOString().slice(0, 10)
      : '';
    if (!settings || !settings.bookings_enabled || eventDate < istToday) {
      throw new Error('Bookings are not open');
    }

    const pkgRows = await sql`
      select package_key, price_inr, party_size, payment_url, payment_qr_url
      from ticket_packages
      where event_key = ${eventKey}
        and package_key = ${packageKey}
        and is_active = true
      limit 1
    `;
    const pkg = pkgRows[0];
    const hasPaymentOption =
      pkg &&
      ((typeof pkg.payment_url === 'string' && isSecurePaymentUrl(pkg.payment_url)) ||
        (typeof pkg.payment_qr_url === 'string' &&
          pkg.payment_qr_url.length > 0 &&
          isEventAssetUrl(pkg.payment_qr_url, eventKey)));
    if (!pkg || !hasPaymentOption) {
      throw new Error('Ticket package is not available');
    }

    const attendeeCount = Number(pkg.party_size);
    const refPrefix = eventKey.replace(/[^a-z]/g, '').slice(0, 3).toUpperCase() || 'EVT';

    const inserted = await sql`
      with locked_event as (
        select event_key, capacity_attendees
        from event_settings
        where event_key = ${eventKey}
          and is_published = true
          and bookings_enabled = true
          and event_date >= ${istToday}::date
        for update
      ),
      reserved as (
        select coalesce(sum(attendee_count), 0)::integer as total
        from bookings
        where event_key = ${eventKey}
          and status in ('pending', 'approved')
      )
      insert into bookings (
        id,
        event_key,
        booking_reference,
        customer_name,
        customer_phone,
        customer_email,
        package_key,
        quantity,
        party_size,
        attendee_count,
        total_amount_inr,
        identity_object_path,
        payment_object_path
      )
      select
        ${bookingId}::uuid,
        ${eventKey},
        ${refPrefix} || '-' || lpad(nextval('booking_reference_seq')::text, 5, '0'),
        ${name},
        ${phone},
        ${email},
        ${pkg.package_key},
        1,
        ${Number(pkg.party_size)},
        ${attendeeCount},
        ${Number(pkg.price_inr)},
        ${identityPath},
        ${paymentPath}
      from locked_event, reserved
      where locked_event.capacity_attendees is null
        or reserved.total + ${attendeeCount} <= locked_event.capacity_attendees
      returning booking_reference
    `;

    if (!inserted[0]?.booking_reference) {
      throw new Error('Not enough attendee places remain');
    }

    return jsonResponse(
      { reference: String(inserted[0].booking_reference), status: 'pending' },
      201
    );
  } catch (error) {
    console.error('Booking creation failed:', error);
    await Promise.all(uploadedKeys.map((key) => deleteBlob(EVIDENCE_STORE, key).catch(() => {})));
    const message = error instanceof Error ? error.message : '';
    if (message.includes('Bookings are not open')) {
      return jsonResponse({ error: 'Ticket sales are paused. Please contact the organizer.' }, 409);
    }
    if (message.includes('Not enough attendee places remain')) {
      return jsonResponse({ error: 'Not enough places remain for this package quantity.' }, 409);
    }
    if (message.includes('Ticket package is not available')) {
      return jsonResponse({ error: 'That ticket package is no longer available.' }, 409);
    }
    return jsonResponse({ error: 'Could not create the booking application' }, 503);
  }
};

export const config = {
  path: '/api/submit-booking',
};
