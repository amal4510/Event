import { neon } from '@netlify/neon';

let cachedSql = null;
let schemaReadyPromise = null;

export function getSql() {
  if (!cachedSql) {
    const dbUrl =
      process.env.NETLIFY_DATABASE_URL ||
      process.env.NETLIFY_DB_URL ||
      process.env.DATABASE_URL;
    if (!dbUrl) {
      throw new Error(
        'Database is not configured. Enable Netlify Database (NETLIFY_DATABASE_URL or NETLIFY_DB_URL).'
      );
    }
    cachedSql = process.env.NETLIFY_DATABASE_URL ? neon() : neon(dbUrl);
  }
  return cachedSql;
}

export async function ensureSchema() {
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      const sql = getSql();
      await sql`create sequence if not exists booking_reference_seq`;
      await sql`
        create table if not exists event_settings (
          event_key text primary key check (event_key ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$' and length(event_key) <= 60),
          event_name text not null default 'New Year Eve 2027',
          event_date date not null default date '2026-12-31',
          venue text not null default 'Sayli Resort, Boisar',
          description text not null default '',
          capacity_attendees integer check (capacity_attendees is null or capacity_attendees > 0),
          bookings_enabled boolean not null default false,
          is_published boolean not null default false,
          brand_logo_url text,
          ticket_artwork_url text,
          updated_at timestamptz not null default now()
        )
      `;
      await sql`
        insert into event_settings (event_key, description, is_published)
        values (
          'nye-2027',
          'Celebrate, dine, dance and count down to 2027 with Brothers Event & Art.',
          true
        )
        on conflict (event_key) do nothing
      `;
      await sql`
        create table if not exists ticket_packages (
          event_key text not null default 'nye-2027' references event_settings (event_key) on delete cascade,
          package_key text not null check (package_key ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
          display_name text not null,
          price_inr integer not null check (price_inr > 0),
          party_size integer not null check (party_size in (1, 2)),
          payment_url text,
          is_active boolean not null default true,
          primary key (event_key, package_key)
        )
      `;
      await sql`
        insert into ticket_packages (event_key, package_key, display_name, price_inr, party_size, is_active)
        values
          ('nye-2027', 'single-entry', 'Single Entry', 899, 1, true),
          ('nye-2027', 'single-starters', 'Single + Starters', 1199, 1, true),
          ('nye-2027', 'couple-entry', 'Couple Entry', 1699, 2, true),
          ('nye-2027', 'couple-starters', 'Couple + Starters', 2027, 2, true),
          ('nye-2027', 'vip-cottage', 'Private cottage package', 5999, 2, true)
        on conflict (event_key, package_key) do nothing
      `;
      await sql`
        create table if not exists event_admins (
          id uuid primary key,
          email text not null unique,
          password_hash text not null,
          role text not null check (role in ('owner', 'staff')),
          created_at timestamptz not null default now()
        )
      `;
      await sql`
        create table if not exists admin_sessions (
          token_hash text primary key,
          admin_id uuid not null references event_admins (id) on delete cascade,
          expires_at timestamptz not null,
          created_at timestamptz not null default now()
        )
      `;
      await sql`
        create index if not exists admin_sessions_expires_at_idx
        on admin_sessions (expires_at)
      `;
      await sql`
        create table if not exists bookings (
          id uuid primary key,
          event_key text not null default 'nye-2027',
          booking_reference text not null unique,
          customer_name text not null,
          customer_phone text not null,
          customer_email text not null,
          package_key text not null,
          quantity integer not null check (quantity between 1 and 10),
          party_size integer not null check (party_size in (1, 2)),
          attendee_count integer not null check (attendee_count > 0),
          total_amount_inr integer not null check (total_amount_inr > 0),
          identity_object_path text,
          payment_object_path text,
          privacy_consent_at timestamptz not null default now(),
          notification_status jsonb not null default '{}'::jsonb,
          notification_error text,
          evidence_deleted_at timestamptz,
          status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
          rejection_reason text,
          submitted_at timestamptz not null default now(),
          approved_at timestamptz,
          approved_by uuid references event_admins (id) on delete set null,
          constraint bookings_event_package_fkey
            foreign key (event_key, package_key)
            references ticket_packages (event_key, package_key)
        )
      `;
      await sql`
        create index if not exists bookings_event_status_submitted_idx
        on bookings (event_key, status, submitted_at desc)
      `;
      await sql`
        create table if not exists tickets (
          id uuid primary key,
          ticket_code text not null unique,
          booking_id uuid not null references bookings (id) on delete cascade,
          token_hash text not null unique,
          party_size integer not null check (party_size in (1, 2)),
          status text not null default 'valid' check (status in ('valid', 'used', 'void')),
          ticket_pdf_path text,
          used_at timestamptz,
          used_by uuid references event_admins (id) on delete set null,
          created_at timestamptz not null default now()
        )
      `;
      await sql`
        create table if not exists event_admin_audit (
          id bigint generated always as identity primary key,
          admin_user_id uuid references event_admins (id) on delete set null,
          action text not null,
          booking_id uuid references bookings (id) on delete set null,
          ticket_id uuid references tickets (id) on delete set null,
          details jsonb not null default '{}'::jsonb,
          created_at timestamptz not null default now()
        )
      `;
      await sql`
        create table if not exists booking_submission_attempts (
          id bigint generated always as identity primary key,
          ip_hash text not null,
          submitted_at timestamptz not null default now()
        )
      `;
      await sql`
        create index if not exists booking_submission_attempts_recent_idx
        on booking_submission_attempts (ip_hash, submitted_at desc)
      `;
      await sql`
        create index if not exists booking_submission_attempts_submitted_at_idx
        on booking_submission_attempts (submitted_at)
      `;
      await sql`
        create index if not exists event_settings_public_date_idx
        on event_settings (event_date)
        where is_published
      `;
    })().catch((error) => {
      schemaReadyPromise = null;
      throw error;
    });
  }
  await schemaReadyPromise;
  return getSql();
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
      select package_key, display_name, price_inr, party_size, payment_url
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
  const allPackagesHavePaymentUrl =
    packages.length > 0 &&
    packages.every(
      (pkg) => typeof pkg.payment_url === 'string' && /^https:\/\/\S+$/.test(pkg.payment_url)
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
      allPackagesHavePaymentUrl &&
      (capacity === null || capacity > reserved),
    capacity,
    availableAttendees,
    packages: packages.map((pkg) => ({
      key: pkg.package_key,
      name: pkg.display_name,
      price: Number(pkg.price_inr),
      partySize: Number(pkg.party_size),
      paymentUrl: pkg.payment_url || null,
    })),
  };
}
