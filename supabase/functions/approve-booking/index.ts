import { createTicketPdf } from '../_shared/ticket-pdf.ts';
import { sendTicketNotifications, type NotificationResults } from '../_shared/notifications.ts';
import { handleOptions, jsonResponse } from '../_shared/http.ts';
import { authFailureStatus, createServiceClient, requireEventAdmin } from '../_shared/supabase.ts';
import { readImageFile } from '../_shared/uploads.ts';

function createToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

async function loadEventImage(
  url: string | null,
  label: string,
  eventKey: string
): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  if (!url) return null;
  const projectUrl = Deno.env.get('SUPABASE_URL');
  if (!projectUrl) throw new Error('Supabase project URL is not configured');
  const allowedPrefix = new URL(
    `/storage/v1/object/public/event-assets/${eventKey}/`,
    projectUrl
  ).toString();
  if (!url.startsWith(allowedPrefix)) throw new Error(`${label} must use a configured event asset`);

  const response = await fetch(url, { redirect: 'error' });
  if (!response.ok) throw new Error(`Could not load ${label}`);
  const contentType = response.headers.get('content-type')?.split(';')[0] || '';
  if (!['image/jpeg', 'image/png'].includes(contentType)) {
    throw new Error(`${label} must be a JPG or PNG`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > 8 * 1024 * 1024) throw new Error(`${label} exceeds 8 MB`);
  const form = new FormData();
  form.set('image', new File([bytes], 'event-image', { type: contentType }));
  const image = await readImageFile(form.get('image'), label);
  return { bytes: image.bytes, contentType: image.contentType };
}

Deno.serve(async (request: Request) => {
  const optionsResponse = handleOptions(request);
  if (optionsResponse) return optionsResponse;
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405);

  let supabase: ReturnType<typeof createServiceClient>;
  let admin: Awaited<ReturnType<typeof requireEventAdmin>>;
  try {
    supabase = createServiceClient();
    admin = await requireEventAdmin(request, supabase);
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
    return jsonResponse({ error: 'Invalid approval request' }, 400);
  }
  const bookingId = String(body.bookingId || '');
  if (!/^[0-9a-f-]{36}$/i.test(bookingId)) {
    return jsonResponse({ error: 'Invalid booking ID' }, 400);
  }

  const { data: booking, error: bookingError } = await supabase
    .from('bookings')
    .select('id, event_key, booking_reference, customer_name, customer_phone, customer_email, package_key, quantity, party_size, status, ticket_packages(display_name)')
    .eq('id', bookingId)
    .maybeSingle();
  if (bookingError) {
    console.error('Booking approval lookup failed:', bookingError);
    return jsonResponse({ error: 'Could not load booking details' }, 503);
  }
  if (!booking || booking.status !== 'pending') {
    return jsonResponse({ error: 'Booking is no longer pending' }, 409);
  }

  const packageDetails = Array.isArray(booking.ticket_packages)
    ? booking.ticket_packages[0]
    : booking.ticket_packages;
  if (!packageDetails?.display_name || !Number.isInteger(booking.quantity) || booking.quantity < 1) {
    return jsonResponse({ error: 'Ticket package details are unavailable' }, 409);
  }

  const { data: settings, error: settingsError } = await supabase
    .from('event_settings')
    .select('event_name, event_date, venue, brand_logo_url, ticket_artwork_url')
    .eq('event_key', booking.event_key)
    .single();
  if (settingsError) {
    console.error('Ticket event settings lookup failed:', settingsError);
    return jsonResponse({ error: 'Could not load event ticket details' }, 503);
  }

  let brandLogo: Awaited<ReturnType<typeof loadEventImage>>;
  let artwork: Awaited<ReturnType<typeof loadEventImage>>;
  try {
    [brandLogo, artwork] = await Promise.all([
      loadEventImage(settings.brand_logo_url, 'Brand logo', booking.event_key),
      loadEventImage(settings.ticket_artwork_url, 'Ticket artwork', booking.event_key),
    ]);
  } catch (error) {
    console.error('Ticket artwork loading failed:', error);
    return jsonResponse(
      { error: error instanceof Error ? error.message : 'Could not load ticket artwork' },
      503
    );
  }

  const tokens = Array.from({ length: booking.quantity }, createToken);
  const ticketCodes = tokens.map(
    (_, index) => `${booking.booking_reference}-${String(index + 1).padStart(2, '0')}`
  );
  const pdfPath = `${booking.id}/tickets-${crypto.randomUUID()}.pdf`;

  let pdfBytes: Uint8Array;
  try {
    pdfBytes = await createTicketPdf({
      bookingReference: booking.booking_reference,
      customerName: booking.customer_name,
      packageName: packageDetails.display_name,
      eventName: settings.event_name,
      eventDate: settings.event_date,
      venue: settings.venue,
      brandLogo,
      artwork,
      tickets: tokens.map((token, index) => ({
        token,
        code: ticketCodes[index],
        partySize: booking.party_size,
      })),
    });
  } catch (error) {
    console.error('Ticket PDF generation failed:', error);
    return jsonResponse({ error: 'Could not generate the ticket PDF' }, 503);
  }

  const { error: uploadError } = await supabase.storage
    .from('issued-tickets')
    .upload(pdfPath, pdfBytes, {
      contentType: 'application/pdf',
      upsert: false,
    });
  if (uploadError) {
    console.error('Ticket PDF upload failed:', uploadError);
    return jsonResponse({ error: 'Could not securely store the ticket PDF' }, 503);
  }

  const { error: approvalError } = await supabase.rpc('approve_booking_and_issue_tickets', {
    p_booking_id: booking.id,
    p_admin_user_id: admin.user.id,
    p_tokens: tokens,
    p_ticket_codes: ticketCodes,
    p_ticket_pdf_path: pdfPath,
  });
  if (approvalError) {
    console.error('Atomic ticket approval failed:', approvalError);
    const cleanup = await supabase.storage.from('issued-tickets').remove([pdfPath]);
    if (cleanup.error) console.error('Failed to remove unused ticket PDF:', cleanup.error);
    return jsonResponse({ error: 'Could not approve this booking or issue its tickets' }, 409);
  }

  let notifications: NotificationResults;
  try {
    notifications = await sendTicketNotifications(supabase, booking, pdfBytes);
  } catch (error) {
    console.error('Ticket approval completed but notification results failed to save:', error);
    return jsonResponse({
      status: 'approved',
      ticketCount: booking.quantity,
      error: 'Tickets were issued, but notification status could not be saved. Refresh the dashboard and retry delivery.',
    }, 503);
  }
  return jsonResponse({
    status: 'approved',
    ticketCount: booking.quantity,
    notifications,
  });
});
