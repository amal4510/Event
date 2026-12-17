import { handleOptions, jsonResponse } from '../_shared/http.ts';
import { readEvidenceFile } from '../_shared/uploads.ts';
import { createServiceClient } from '../_shared/supabase.ts';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

Deno.serve(async (request: Request) => {
  const optionsResponse = handleOptions(request);
  if (optionsResponse) return optionsResponse;
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405);

  let form: FormData;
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
    !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(eventKey) ||
    phoneDigits.length < 10 ||
    phoneDigits.length > 15 ||
    !EMAIL_PATTERN.test(email) ||
    !Number.isInteger(quantity) ||
    quantity !== 1 ||
    form.get('consent') !== 'on'
  ) {
    return jsonResponse({ error: 'Check the required booking details and privacy consent' }, 400);
  }

  let identity: Awaited<ReturnType<typeof readEvidenceFile>>;
  let paymentProof: Awaited<ReturnType<typeof readEvidenceFile>>;
  try {
    identity = await readEvidenceFile(form.get('identityDocument'), 'Identity document');
    paymentProof = await readEvidenceFile(form.get('paymentProof'), 'Payment screenshot');
  } catch (error) {
    return jsonResponse(
      { error: error instanceof Error ? error.message : 'Uploaded files are invalid' },
      400
    );
  }

  let supabase: ReturnType<typeof createServiceClient>;
  try {
    supabase = createServiceClient();
  } catch (error) {
    console.error('Booking service configuration failed:', error);
    return jsonResponse({ error: 'Booking service is not configured' }, 503);
  }

  const rateLimitSecret = Deno.env.get('BOOKING_RATE_LIMIT_SECRET');
  const clientIp =
    request.headers.get('x-real-ip') ||
    request.headers.get('x-forwarded-for')?.split(',')[0].trim();
  if (!rateLimitSecret || !clientIp) {
    console.error('Booking rate limiting is not configured or the client IP is unavailable');
    return jsonResponse({ error: 'Booking service is temporarily unavailable' }, 503);
  }

  let ipHash: string;
  try {
    const hmacKey = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(rateLimitSecret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const signature = new Uint8Array(
      await crypto.subtle.sign('HMAC', hmacKey, new TextEncoder().encode(clientIp))
    );
    ipHash = Array.from(signature, (byte) => byte.toString(16).padStart(2, '0')).join('');
  } catch (error) {
    console.error('Booking rate-limit key creation failed:', error);
    return jsonResponse({ error: 'Booking service is temporarily unavailable' }, 503);
  }

  const { data: allowed, error: rateLimitError } = await supabase.rpc('allow_booking_submission', {
    p_ip_hash: ipHash,
  });
  if (rateLimitError) {
    console.error('Booking rate-limit check failed:', rateLimitError);
    return jsonResponse({ error: 'Booking service is temporarily unavailable' }, 503);
  }
  if (allowed !== true) {
    return jsonResponse({ error: 'Too many booking attempts. Please wait before trying again.' }, 429);
  }

  const bookingId = crypto.randomUUID();
  const identityPath = `${bookingId}/identity.${identity.extension}`;
  const paymentPath = `${bookingId}/payment.${paymentProof.extension}`;
  const uploadedPaths: string[] = [];

  const identityUpload = await supabase.storage
    .from('booking-evidence')
    .upload(identityPath, identity.bytes, {
      contentType: identity.contentType,
      upsert: false,
    });
  if (identityUpload.error) {
    console.error('Identity document upload failed:', identityUpload.error);
    return jsonResponse({ error: 'Could not securely upload the identity document' }, 503);
  }
  uploadedPaths.push(identityPath);

  const paymentUpload = await supabase.storage
    .from('booking-evidence')
    .upload(paymentPath, paymentProof.bytes, {
      contentType: paymentProof.contentType,
      upsert: false,
    });
  if (paymentUpload.error) {
    console.error('Payment screenshot upload failed:', paymentUpload.error);
    const cleanup = await supabase.storage.from('booking-evidence').remove(uploadedPaths);
    if (cleanup.error) console.error('Failed to remove incomplete booking upload:', cleanup.error);
    return jsonResponse({ error: 'Could not securely upload the payment screenshot' }, 503);
  }
  uploadedPaths.push(paymentPath);

  const { data, error } = await supabase.rpc('create_pending_booking', {
    p_booking_id: bookingId,
    p_event_key: eventKey,
    p_customer_name: name,
    p_customer_phone: phone,
    p_customer_email: email,
    p_package_key: packageKey,
    p_quantity: quantity,
    p_identity_path: identityPath,
    p_payment_path: paymentPath,
  });

  if (error || !data?.reference) {
    console.error('Booking record creation failed:', error);
    const cleanup = await supabase.storage.from('booking-evidence').remove(uploadedPaths);
    if (cleanup.error) console.error('Failed to remove unlinked booking uploads:', cleanup.error);

    const databaseMessage = error?.message || '';
    if (databaseMessage.includes('Bookings are not open')) {
      return jsonResponse({ error: 'Ticket sales are paused. Please contact the organizer.' }, 409);
    }
    if (databaseMessage.includes('Not enough attendee places remain')) {
      return jsonResponse({ error: 'Not enough places remain for this package quantity.' }, 409);
    }
    if (databaseMessage.includes('Ticket package is not available')) {
      return jsonResponse({ error: 'That ticket package is no longer available.' }, 409);
    }
    if (databaseMessage.includes('Invalid booking details')) {
      return jsonResponse({ error: 'Check the booking details and try again.' }, 400);
    }
    return jsonResponse({ error: 'Could not create the booking application' }, 503);
  }

  return jsonResponse({ reference: String(data.reference), status: 'pending' }, 201);
});
