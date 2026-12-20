import crypto from 'node:crypto';
import { getDatabase } from '@netlify/database';
import { isEventAssetUrl, isSecurePaymentUrl } from './http.mjs';

let cachedDb = null;
let bootstrapPromise = null;

function hashPasswordScrypt(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function getDb() {
  if (!cachedDb) {
    const connectionString =
      process.env.NETLIFY_DB_URL ||
      process.env.DATABASE_URL ||
      process.env.NETLIFY_DATABASE_URL;
    cachedDb = connectionString
      ? getDatabase({ connectionString })
      : getDatabase();
  }
  return cachedDb;
}

export function getSql() {
  return getDb().sql;
}

async function maybeBootstrapAdmin(sql) {
  const email = (process.env.ADMIN_BOOTSTRAP_EMAIL || '').trim().toLowerCase();
  const password = process.env.ADMIN_BOOTSTRAP_PASSWORD || '';
  if (!email || password.length < 8) return;

  const existing = await sql`select count(*)::integer as total from event_admins`;
  if (Number(existing[0]?.total || 0) > 0) return;

  await sql`
    insert into event_admins (id, email, password_hash, role)
    values (${crypto.randomUUID()}::uuid, ${email}, ${hashPasswordScrypt(password)}, 'owner')
    on conflict (email) do nothing
  `;
}

export async function ensureSchema() {
  const sql = getSql();
  if (!bootstrapPromise) {
    bootstrapPromise = maybeBootstrapAdmin(sql).catch((error) => {
      bootstrapPromise = null;
      console.error('Admin bootstrap check failed:', error);
    });
  }
  await bootstrapPromise;
  return sql;
}

export async function getPublicEventConfig(sql, eventKey, includeUnpublished = false) {
  const rows = includeUnpublished
    ? await sql`
        select *
        from event_settings
        where event_key = ${eventKey}
        limit 1
      `
    : await sql`
        select *
        from event_settings
        where event_key = ${eventKey}
          and is_published = true
        limit 1
      `;
  const settings = rows[0];
  if (!settings) return null;

  const [packages, reservedRows] = await Promise.all([
    sql`
      select package_key, display_name, price_inr, party_size, payment_url, payment_qr_url
      from ticket_packages
      where event_key = ${eventKey}
        and is_active = true
      order by price_inr asc
    `,
    sql`
      select coalesce(sum(attendee_count), 0)::integer as reserved
      from bookings
      where event_key = ${eventKey}
        and status in ('pending', 'approved')
    `,
  ]);

  const reserved = Number(reservedRows[0]?.reserved || 0);
  const eventDate =
    typeof settings.event_date === 'string'
      ? settings.event_date.slice(0, 10)
      : settings.event_date.toISOString().slice(0, 10);
  const istToday = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const allPackagesHavePaymentOption =
    packages.length > 0 &&
    packages.every(
      (pkg) =>
        (typeof pkg.payment_url === 'string' && isSecurePaymentUrl(pkg.payment_url)) ||
        (typeof pkg.payment_qr_url === 'string' &&
          pkg.payment_qr_url.length > 0 &&
          isEventAssetUrl(pkg.payment_qr_url, eventKey))
    );
  const capacity =
    settings.capacity_attendees === null || settings.capacity_attendees === undefined
      ? null
      : Number(settings.capacity_attendees);
  const availableAttendees = capacity === null ? null : Math.max(0, capacity - reserved);

  return {
    eventKey: settings.event_key,
    eventName: settings.event_name,
    eventDate,
    venue: settings.venue,
    description: settings.description || '',
    brandLogoUrl: settings.brand_logo_url || null,
    ticketArtworkUrl: settings.ticket_artwork_url || null,
    bookingOpen:
      settings.bookings_enabled === true &&
      eventDate >= istToday &&
      allPackagesHavePaymentOption &&
      (capacity === null || capacity > reserved),
    capacity,
    availableAttendees,
    packages: packages.map((pkg) => ({
      key: pkg.package_key,
      name: pkg.display_name,
      price: Number(pkg.price_inr),
      partySize: Number(pkg.party_size),
      paymentUrl: pkg.payment_url || null,
      paymentQrUrl: pkg.payment_qr_url || null,
    })),
  };
}
