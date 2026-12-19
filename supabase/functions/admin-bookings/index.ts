import { handleOptions, jsonResponse } from '../_shared/http.ts';
import { readImageFile } from '../_shared/uploads.ts';
import { authFailureStatus, createServiceClient, requireEventAdmin } from '../_shared/supabase.ts';

const EVIDENCE_BUCKET = 'booking-evidence';
const TICKET_BUCKET = 'issued-tickets';
const SIGNED_URL_SECONDS = 300;
const BOOKING_PAGE_SIZE = 100;

function isEventAssetUrl(value: string, eventKey: string): boolean {
  const projectUrl = Deno.env.get('SUPABASE_URL');
  if (!projectUrl) return false;
  if (value === '') return true;
  const uploadedPrefix = `/storage/v1/object/public/event-assets/${eventKey}/`;
  try {
    const url = new URL(value);
    return url.origin === new URL(projectUrl).origin &&
      url.pathname.startsWith(uploadedPrefix) &&
      !url.search &&
      !url.hash;
  } catch {
    return false;
  }
}

function isSecurePaymentUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && Boolean(url.hostname) &&
      !url.username && !url.password;
  } catch {
    return false;
  }
}

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

async function signedStorageUrl(
  supabase: ReturnType<typeof createServiceClient>,
  bucket: string,
  path: string | null
): Promise<string | null> {
  if (!path) return null;
  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(path, SIGNED_URL_SECONDS);
  if (error) throw new Error('Could not securely access uploaded booking evidence');
  return data.signedUrl;
}

Deno.serve(async (request: Request) => {
  const optionsResponse = handleOptions(request);
  if (optionsResponse) return optionsResponse;
  if (request.method !== 'GET' && request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  let supabase: ReturnType<typeof createServiceClient>;
  let admin: Awaited<ReturnType<typeof requireEventAdmin>>;
  try {
    supabase = createServiceClient();
    admin = await requireEventAdmin(request, supabase);
  } catch (error) {
    const status = authFailureStatus(error);
    return jsonResponse({ error: error instanceof Error ? error.message : 'Admin access required' }, status);
  }

  if (request.method === 'GET') {
    const url = new URL(request.url);
    const eventKey = url.searchParams.get('eventKey');
    const offsetValue = Number(url.searchParams.get('offset') || '0');
    if (!Number.isInteger(offsetValue) || offsetValue < 0) {
      return jsonResponse({ error: 'Invalid booking page offset' }, 400);
    }
    if (eventKey && !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(eventKey)) {
      return jsonResponse({ error: 'Invalid event selection' }, 400);
    }

    const eventsResult = await supabase
      .from('event_settings')
      .select('*')
      .order('event_date', { ascending: true });
    if (eventsResult.error) {
      console.error('Admin event list query failed:', eventsResult.error);
      return jsonResponse({ error: 'Could not load event settings' }, 503);
    }
    const events = eventsResult.data || [];
    const settings = eventKey
      ? events.find((event) => event.event_key === eventKey) || null
      : events[0] || null;
    if (eventKey && !settings) return jsonResponse({ error: 'Event not found' }, 404);
    if (!settings) {
      return jsonResponse({
        adminRole: admin.role,
        events,
        settings: null,
        packages: [],
        availability: null,
        totals: { pending: 0, approved: 0, rejected: 0 },
        bookings: [],
        nextOffset: null,
      });
    }

    const selectedEventKey = settings.event_key;
    const [bookingsResult, packagesResult, availabilityResult, pendingCount, approvedCount, rejectedCount] = await Promise.all([
      supabase
        .from('bookings')
        .select('id, booking_reference, customer_name, customer_phone, customer_email, package_key, quantity, party_size, attendee_count, total_amount_inr, identity_object_path, payment_object_path, status, submitted_at, notification_status, ticket_packages(display_name), tickets(ticket_code, status, party_size, ticket_pdf_path)')
        .eq('event_key', selectedEventKey)
        .order('submitted_at', { ascending: false })
        .range(offsetValue, offsetValue + BOOKING_PAGE_SIZE - 1),
      supabase.from('ticket_packages').select('*').eq('event_key', selectedEventKey).eq('is_active', true).order('price_inr'),
      supabase.rpc('get_public_event_config', { p_event_key: selectedEventKey }),
      supabase.from('bookings').select('id', { count: 'exact', head: true }).eq('event_key', selectedEventKey).eq('status', 'pending'),
      supabase.from('bookings').select('id', { count: 'exact', head: true }).eq('event_key', selectedEventKey).eq('status', 'approved'),
      supabase.from('bookings').select('id', { count: 'exact', head: true }).eq('event_key', selectedEventKey).eq('status', 'rejected'),
    ]);

    const queryError =
      bookingsResult.error ||
      packagesResult.error ||
      availabilityResult.error ||
      pendingCount.error ||
      approvedCount.error ||
      rejectedCount.error;
    if (queryError) {
      console.error('Admin dashboard query failed:', queryError);
      return jsonResponse({ error: 'Could not load the event dashboard' }, 503);
    }

    try {
      const bookings = await Promise.all(
        (bookingsResult.data || []).map(async (booking) => ({
          ...booking,
          identityUrl: await signedStorageUrl(supabase, EVIDENCE_BUCKET, booking.identity_object_path),
          paymentUrl: await signedStorageUrl(supabase, EVIDENCE_BUCKET, booking.payment_object_path),
          ticketUrl: await signedStorageUrl(
            supabase,
            TICKET_BUCKET,
            booking.tickets?.[0]?.ticket_pdf_path || null
          ),
        }))
      );
      return jsonResponse({
        adminRole: admin.role,
        events,
        settings,
        packages: packagesResult.data || [],
        availability: availabilityResult.data,
        totals: {
          pending: pendingCount.count || 0,
          approved: approvedCount.count || 0,
          rejected: rejectedCount.count || 0,
        },
        bookings,
        nextOffset:
          offsetValue + (bookingsResult.data || []).length <
          (pendingCount.count || 0) + (approvedCount.count || 0) + (rejectedCount.count || 0)
            ? offsetValue + (bookingsResult.data || []).length
            : null,
      });
    } catch (error) {
      console.error('Signed booking evidence URL creation failed:', error);
      return jsonResponse({ error: 'Could not securely load booking evidence links' }, 503);
    }
  }

  const contentType = request.headers.get('content-type') || '';
  if (contentType.includes('multipart/form-data')) {
    if (admin.role !== 'owner') {
      return jsonResponse({ error: 'Only the event owner can change event assets' }, 403);
    }
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return jsonResponse({ error: 'Invalid event asset upload' }, 400);
    }
    const kind = String(form.get('kind') || '');
    const eventKey = String(form.get('eventKey') || '');
    const assetLabels: Record<string, string> = {
      'brand-logo': 'Brand logo',
      'ticket-artwork': 'Ticket artwork',
    };
    if (
      form.get('action') !== 'uploadEventAsset' ||
      !assetLabels[kind] ||
      !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(eventKey)
    ) {
      return jsonResponse({ error: 'Unsupported admin action' }, 400);
    }
    try {
      const image = await readImageFile(form.get('asset'), assetLabels[kind]);
      const path = `${eventKey}/${kind}-${crypto.randomUUID()}.${image.extension}`;
      const { error } = await supabase.storage.from('event-assets').upload(path, image.bytes, {
        contentType: image.contentType,
        upsert: true,
      });
      if (error) {
        console.error('Event asset upload failed:', error);
        return jsonResponse({ error: 'Could not upload the event asset' }, 503);
      }
      const { data } = supabase.storage.from('event-assets').getPublicUrl(path);
      return jsonResponse({ assetUrl: data.publicUrl });
    } catch (error) {
      return jsonResponse(
        { error: error instanceof Error ? error.message : 'Event asset is invalid' },
        400
      );
    }
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid admin request' }, 400);
  }

  if (body.action === 'reject') {
    const bookingId = String(body.bookingId || '');
    if (!/^[0-9a-f-]{36}$/i.test(bookingId)) {
      return jsonResponse({ error: 'Invalid booking ID' }, 400);
    }
    const reason = typeof body.reason === 'string' ? body.reason : '';
    const { error } = await supabase.rpc('reject_booking', {
      p_booking_id: bookingId,
      p_admin_user_id: admin.user.id,
      p_reason: reason,
    });
    if (error) {
      console.error('Booking rejection failed:', error);
      return jsonResponse({ error: 'Could not reject this booking' }, 409);
    }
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
    const capacity = body.capacity === null ? null : Number(body.capacity);
    const bookingsEnabled = body.bookingsEnabled === true;
    const isPublished = body.isPublished === true;
    const brandLogoUrl = typeof body.brandLogoUrl === 'string' ? body.brandLogoUrl.trim() : '';
    const ticketArtworkUrl =
      typeof body.ticketArtworkUrl === 'string' ? body.ticketArtworkUrl.trim() : '';
    if (
      !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(eventKey) ||
      eventKey.length > 60 ||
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
    if (
      !isEventAssetUrl(brandLogoUrl, eventKey) ||
      !isEventAssetUrl(ticketArtworkUrl, eventKey)
    ) {
      return jsonResponse({ error: 'Ticket artwork must use assets uploaded for this event' }, 400);
    }
    const { error } = await supabase.rpc('update_event_settings', {
      p_admin_user_id: admin.user.id,
      p_event_key: eventKey,
      p_event_name: eventName,
      p_event_date: eventDate,
      p_venue: venue,
      p_description: description,
      p_capacity_attendees: capacity,
      p_bookings_enabled: bookingsEnabled,
      p_is_published: isPublished,
      p_brand_logo_url: brandLogoUrl || null,
      p_ticket_artwork_url: ticketArtworkUrl || null,
    });
    if (error) {
      console.error('Event settings update failed:', error);
      return jsonResponse({ error: error.message || 'Could not update event settings' }, 400);
    }
    return jsonResponse({ status: 'updated', eventKey });
  }

  if (body.action === 'savePackages') {
    if (admin.role !== 'owner') {
      return jsonResponse({ error: 'Only the event owner can edit ticket packages' }, 403);
    }
    const eventKey = typeof body.eventKey === 'string' ? body.eventKey.trim() : '';
    const packages = body.packages;
    if (
      !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(eventKey) ||
      !Array.isArray(packages) ||
      packages.length > 12
    ) {
      return jsonResponse({ error: 'Invalid event or package list' }, 400);
    }
    const normalizedPackages = [];
    const seenKeys = new Set<string>();
    for (const item of packages) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        return jsonResponse({ error: 'A ticket package has invalid details' }, 400);
      }
      const packageRecord = item as Record<string, unknown>;
      const packageKey = typeof packageRecord.key === 'string' ? packageRecord.key.trim() : '';
      const displayName = typeof packageRecord.name === 'string' ? packageRecord.name.trim() : '';
      const price = Number(packageRecord.price);
      const partySize = Number(packageRecord.partySize);
      const paymentUrl = typeof packageRecord.paymentUrl === 'string' ? packageRecord.paymentUrl.trim() : '';
      if (
        !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(packageKey) ||
        packageKey.length > 60 ||
        seenKeys.has(packageKey) ||
        displayName.length < 2 ||
        displayName.length > 100 ||
        !Number.isInteger(price) ||
        price < 1 ||
        price > 10000000 ||
        ![1, 2].includes(partySize) ||
        (paymentUrl !== '' && !isSecurePaymentUrl(paymentUrl))
      ) {
        return jsonResponse({ error: 'A package name, amount, party size or HTTPS payment URL is invalid' }, 400);
      }
      seenKeys.add(packageKey);
      normalizedPackages.push({
        package_key: packageKey,
        display_name: displayName,
        price_inr: price,
        party_size: partySize,
        payment_url: paymentUrl,
      });
    }
    const { error } = await supabase.rpc('save_ticket_packages', {
      p_admin_user_id: admin.user.id,
      p_event_key: eventKey,
      p_packages: normalizedPackages,
    });
    if (error) {
      console.error('Ticket package update failed:', error);
      return jsonResponse({ error: error.message || 'Could not save ticket packages' }, 400);
    }
    return jsonResponse({ status: 'updated' });
  }

  return jsonResponse({ error: 'Unsupported admin action' }, 400);
});
