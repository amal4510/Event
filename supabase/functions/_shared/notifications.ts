import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

type BookingNotificationDetails = {
  id: string;
  event_key: string;
  booking_reference: string;
  customer_name: string;
  customer_phone: string;
  customer_email: string;
};

type EventNotificationDetails = {
  event_name: string;
  event_date: string;
  venue: string;
};

type ChannelResult = {
  status: 'sent' | 'not_configured' | 'failed';
  detail?: string;
};

export type NotificationResults = {
  email: ChannelResult;
  whatsapp: ChannelResult;
};

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

async function sendEmail(
  booking: BookingNotificationDetails,
  event: EventNotificationDetails,
  pdfBytes: Uint8Array
): Promise<ChannelResult> {
  const apiKey = Deno.env.get('RESEND_API_KEY');
  const from = Deno.env.get('TICKET_EMAIL_FROM');
  if (!apiKey || !from) return { status: 'not_configured' };
  const eventDate = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${event.event_date}T00:00:00.000Z`));

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [booking.customer_email],
        subject: `Your ${event.event_name} entry ticket`,
        html: `<p>Hello ${escapeHtml(booking.customer_name)},</p><p>Your payment has been verified and your ticket is approved. The ticket PDF is attached. Present its QR code at ${escapeHtml(event.venue)} on ${escapeHtml(eventDate)}.</p><p>Event: ${escapeHtml(event.event_name)}</p><p>Booking reference: ${escapeHtml(booking.booking_reference)}</p><p>One scan admits the guest(s) specified on each ticket.</p>`,
        attachments: [{
          filename: `${booking.booking_reference}-tickets.pdf`,
          content: toBase64(pdfBytes),
        }],
      }),
    });
    if (!response.ok) {
      const detail = await response.text();
      return { status: 'failed', detail: `Email provider returned ${response.status}: ${detail.slice(0, 500)}` };
    }
    return { status: 'sent' };
  } catch (error) {
    console.error('Ticket email delivery failed:', error);
    return { status: 'failed', detail: 'Email delivery request failed' };
  }
}

async function sendWhatsApp(
  booking: BookingNotificationDetails,
  pdfBytes: Uint8Array
): Promise<ChannelResult> {
  const accessToken = Deno.env.get('WHATSAPP_ACCESS_TOKEN');
  const phoneNumberId = Deno.env.get('WHATSAPP_PHONE_NUMBER_ID');
  const apiVersion = Deno.env.get('WHATSAPP_GRAPH_API_VERSION');
  const templateName = Deno.env.get('WHATSAPP_TICKET_TEMPLATE');
  const templateLanguage = Deno.env.get('WHATSAPP_TICKET_TEMPLATE_LANGUAGE');
  if (!accessToken || !phoneNumberId || !apiVersion || !templateName || !templateLanguage) {
    return { status: 'not_configured' };
  }

  const digits = booking.customer_phone.replace(/\D/g, '');
  const phone = digits.length === 10 ? `91${digits}` : digits;
  if (phone.length < 10 || phone.length > 15) {
    return { status: 'failed', detail: 'Customer phone number is not in international format' };
  }

  try {
    const uploadForm = new FormData();
    uploadForm.append('messaging_product', 'whatsapp');
    uploadForm.append(
      'file',
      new Blob([pdfBytes], { type: 'application/pdf' }),
      `${booking.booking_reference}-tickets.pdf`
    );
    const mediaResponse = await fetch(
      `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/media`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}` },
        body: uploadForm,
      }
    );
    const mediaResult = await mediaResponse.json();
    if (!mediaResponse.ok || typeof mediaResult.id !== 'string') {
      return {
        status: 'failed',
        detail: `WhatsApp media upload failed (${mediaResponse.status})`,
      };
    }

    const sendResponse = await fetch(
      `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: phone,
          type: 'template',
          template: {
            name: templateName,
            language: { code: templateLanguage },
            components: [
              {
                type: 'header',
                parameters: [{
                  type: 'document',
                  document: {
                    id: mediaResult.id,
                    filename: `${booking.booking_reference}-tickets.pdf`,
                  },
                }],
              },
              {
                type: 'body',
                parameters: [
                  { type: 'text', text: booking.customer_name },
                  { type: 'text', text: booking.booking_reference },
                ],
              },
            ],
          },
        }),
      }
    );
    if (!sendResponse.ok) {
      return { status: 'failed', detail: `WhatsApp send failed (${sendResponse.status})` };
    }
    return { status: 'sent' };
  } catch (error) {
    console.error('WhatsApp ticket delivery failed:', error);
    return { status: 'failed', detail: 'WhatsApp delivery request failed' };
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character] || character);
}

export async function sendTicketNotifications(
  supabase: SupabaseClient,
  booking: BookingNotificationDetails,
  pdfBytes: Uint8Array
): Promise<NotificationResults> {
  const { data: event, error: eventError } = await supabase
    .from('event_settings')
    .select('event_name, event_date, venue')
    .eq('event_key', booking.event_key)
    .single();
  if (eventError || !event) {
    console.error('Ticket notification event lookup failed:', eventError);
    throw new Error('Could not load event details for ticket delivery');
  }

  const [email, whatsapp] = await Promise.all([
    sendEmail(booking, event, pdfBytes),
    sendWhatsApp(booking, pdfBytes),
  ]);
  const notifications = { email, whatsapp };
  const failed = [email, whatsapp]
    .filter((result) => result.status !== 'sent')
    .map((result) => result.detail || result.status);

  const { error } = await supabase
    .from('bookings')
    .update({
      notification_status: {
        email: email.status,
        whatsapp: whatsapp.status,
      },
      notification_error: failed.length ? failed.join('; ').slice(0, 1000) : null,
    })
    .eq('id', booking.id);
  if (error) {
    console.error('Failed to record ticket delivery status:', error);
    throw new Error('Ticket was approved, but delivery status could not be saved');
  }
  return notifications;
}
