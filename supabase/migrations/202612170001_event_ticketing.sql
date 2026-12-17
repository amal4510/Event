create extension if not exists pgcrypto with schema extensions;

create sequence if not exists public.booking_reference_seq;

create table if not exists public.event_settings (
  event_key text primary key check (event_key = 'nye-2027'),
  event_name text not null default 'New Year Eve 2027',
  event_date date not null default date '2026-12-31',
  venue text not null default 'Sayli Resort, Boisar',
  capacity_attendees integer check (capacity_attendees is null or capacity_attendees > 0),
  bookings_enabled boolean not null default false,
  upi_id text,
  payee_name text,
  payment_qr_url text,
  brand_logo_url text,
  ticket_artwork_url text,
  updated_at timestamptz not null default now()
);

insert into public.event_settings (event_key)
values ('nye-2027')
on conflict (event_key) do nothing;

create table if not exists public.ticket_packages (
  package_key text primary key,
  display_name text not null,
  price_inr integer not null check (price_inr > 0),
  party_size integer not null check (party_size in (1, 2)),
  is_active boolean not null default true
);

insert into public.ticket_packages (package_key, display_name, price_inr, party_size)
values
  ('single-entry', 'Single Entry', 899, 1),
  ('single-starters', 'Single + Starters', 1199, 1),
  ('couple-entry', 'Couple Entry', 1699, 2),
  ('couple-starters', 'Couple + Starters', 2027, 2)
on conflict (package_key) do update
set display_name = excluded.display_name,
    price_inr = excluded.price_inr,
    party_size = excluded.party_size,
    is_active = true;

create table if not exists public.event_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'staff')),
  created_at timestamptz not null default now()
);

create table if not exists public.bookings (
  id uuid primary key,
  booking_reference text not null unique,
  customer_name text not null,
  customer_phone text not null,
  customer_email text not null,
  package_key text not null references public.ticket_packages (package_key),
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
  approved_by uuid references auth.users (id) on delete set null
);

create table if not exists public.tickets (
  id uuid primary key default gen_random_uuid(),
  ticket_code text not null unique,
  booking_id uuid not null references public.bookings (id) on delete cascade,
  token_hash text not null unique,
  party_size integer not null check (party_size in (1, 2)),
  status text not null default 'valid' check (status in ('valid', 'used', 'void')),
  ticket_pdf_path text,
  used_at timestamptz,
  used_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.event_admin_audit (
  id bigint generated always as identity primary key,
  admin_user_id uuid references auth.users (id) on delete set null,
  action text not null,
  booking_id uuid references public.bookings (id) on delete set null,
  ticket_id uuid references public.tickets (id) on delete set null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.booking_submission_attempts (
  id bigint generated always as identity primary key,
  ip_hash text not null,
  submitted_at timestamptz not null default now()
);

create index if not exists booking_submission_attempts_recent_idx
on public.booking_submission_attempts (ip_hash, submitted_at desc);
create index if not exists booking_submission_attempts_submitted_at_idx
on public.booking_submission_attempts (submitted_at);

create or replace function public.is_event_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.event_admins
    where user_id = auth.uid()
  );
$$;

alter table public.event_settings enable row level security;
alter table public.ticket_packages enable row level security;
alter table public.event_admins enable row level security;
alter table public.bookings enable row level security;
alter table public.tickets enable row level security;
alter table public.event_admin_audit enable row level security;
alter table public.booking_submission_attempts enable row level security;

drop policy if exists "Public event settings" on public.event_settings;
create policy "Public event settings"
on public.event_settings for select
to anon, authenticated
using (true);

drop policy if exists "Public active ticket packages" on public.ticket_packages;
create policy "Public active ticket packages"
on public.ticket_packages for select
to anon, authenticated
using (is_active);

drop policy if exists "Event admins can read admin roster" on public.event_admins;
create policy "Event admins can read admin roster"
on public.event_admins for select
to authenticated
using (public.is_event_admin());

drop policy if exists "Event admins can read bookings" on public.bookings;
create policy "Event admins can read bookings"
on public.bookings for select
to authenticated
using (public.is_event_admin());

drop policy if exists "Event admins can read tickets" on public.tickets;
create policy "Event admins can read tickets"
on public.tickets for select
to authenticated
using (public.is_event_admin());

drop policy if exists "Event admins can read audit log" on public.event_admin_audit;
create policy "Event admins can read audit log"
on public.event_admin_audit for select
to authenticated
using (public.is_event_admin());

grant select on public.event_settings, public.ticket_packages to anon, authenticated;
grant select on public.event_admins, public.bookings, public.tickets, public.event_admin_audit to authenticated;
grant execute on function public.is_event_admin() to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('booking-evidence', 'booking-evidence', false, 8388608, array['image/jpeg', 'image/png', 'application/pdf']),
  ('issued-tickets', 'issued-tickets', false, 33554432, array['application/pdf']),
  ('event-assets', 'event-assets', true, 8388608, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.get_public_event_config()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'eventName', settings.event_name,
    'eventDate', settings.event_date,
    'venue', settings.venue,
    'bookingOpen',
      settings.bookings_enabled
      and settings.capacity_attendees is not null
      and settings.upi_id is not null
      and settings.payment_qr_url is not null
      and settings.event_date >= (now() at time zone 'Asia/Kolkata')::date
      and settings.capacity_attendees > coalesce((
        select sum(bookings.attendee_count)
        from public.bookings
        where bookings.status in ('pending', 'approved')
      ), 0),
    'capacity', settings.capacity_attendees,
    'availableAttendees',
      case
        when settings.capacity_attendees is null then null
        else greatest(
          0,
          settings.capacity_attendees - coalesce((
            select sum(bookings.attendee_count)
            from public.bookings
            where bookings.status in ('pending', 'approved')
          ), 0)
        )
      end,
    'upiId', settings.upi_id,
    'payeeName', settings.payee_name,
    'paymentQrUrl', settings.payment_qr_url,
    'brandLogoUrl', settings.brand_logo_url,
    'ticketArtworkUrl', settings.ticket_artwork_url,
    'packages', (
      select jsonb_agg(jsonb_build_object(
        'key', packages.package_key,
        'name', packages.display_name,
        'price', packages.price_inr,
        'partySize', packages.party_size
      ) order by packages.price_inr)
      from public.ticket_packages as packages
      where packages.is_active
    )
  )
  from public.event_settings as settings
  where settings.event_key = 'nye-2027';
$$;

grant execute on function public.get_public_event_config() to anon, authenticated;

create or replace function public.create_pending_booking(
  p_booking_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_customer_email text,
  p_package_key text,
  p_quantity integer,
  p_identity_path text,
  p_payment_path text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_settings public.event_settings%rowtype;
  v_package public.ticket_packages%rowtype;
  v_reserved integer;
  v_attendee_count integer;
  v_reference text;
begin
  if p_booking_id is null
    or p_customer_name is null
    or p_customer_phone is null
    or p_customer_email is null
    or length(trim(p_customer_name)) not between 2 and 120
    or p_customer_name ~ '[[:cntrl:]]'
    or p_customer_phone !~ '^[0-9+() -]{10,20}$'
    or p_customer_email !~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$'
    or p_quantity not between 1 and 10
    or p_identity_path is null
    or p_payment_path is null
    or p_identity_path not like p_booking_id::text || '/identity.%'
    or p_payment_path not like p_booking_id::text || '/payment.%'
  then
    raise exception 'Invalid booking details';
  end if;

  select *
  into v_settings
  from public.event_settings
  where event_key = 'nye-2027'
  for update;

  if not found or not v_settings.bookings_enabled or v_settings.capacity_attendees is null
    or v_settings.upi_id is null or v_settings.payment_qr_url is null
    or v_settings.event_date < (now() at time zone 'Asia/Kolkata')::date
  then
    raise exception 'Bookings are not open';
  end if;

  select *
  into v_package
  from public.ticket_packages
  where package_key = p_package_key and is_active;

  if not found then
    raise exception 'Ticket package is not available';
  end if;

  v_attendee_count := p_quantity * v_package.party_size;

  select coalesce(sum(attendee_count), 0)::integer
  into v_reserved
  from public.bookings
  where status in ('pending', 'approved');

  if v_reserved + v_attendee_count > v_settings.capacity_attendees then
    raise exception 'Not enough attendee places remain';
  end if;

  v_reference := 'NYE-' || lpad(nextval('public.booking_reference_seq')::text, 5, '0');

  insert into public.bookings (
    id,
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
  values (
    p_booking_id,
    v_reference,
    trim(p_customer_name),
    trim(p_customer_phone),
    lower(trim(p_customer_email)),
    v_package.package_key,
    p_quantity,
    v_package.party_size,
    v_attendee_count,
    v_package.price_inr * p_quantity,
    p_identity_path,
    p_payment_path
  );

  return jsonb_build_object('id', p_booking_id, 'reference', v_reference);
end;
$$;

create or replace function public.allow_booking_submission(p_ip_hash text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_recent_count integer;
begin
  if p_ip_hash is null or p_ip_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'Invalid rate-limit key';
  end if;

  perform pg_advisory_xact_lock(hashtext(p_ip_hash)::bigint);
  delete from public.booking_submission_attempts
  where submitted_at < now() - interval '24 hours';

  select count(*)::integer
  into v_recent_count
  from public.booking_submission_attempts
  where ip_hash = p_ip_hash
    and submitted_at > now() - interval '1 hour';

  if v_recent_count >= 10 then
    return false;
  end if;

  insert into public.booking_submission_attempts (ip_hash) values (p_ip_hash);
  return true;
end;
$$;

create or replace function public.approve_booking_and_issue_tickets(
  p_booking_id uuid,
  p_admin_user_id uuid,
  p_tokens text[],
  p_ticket_codes text[],
  p_ticket_pdf_path text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_booking public.bookings%rowtype;
  v_ticket_code text;
  v_ticket_id uuid;
  v_tickets jsonb := '[]'::jsonb;
  v_token text;
  i integer;
begin
  if not exists (select 1 from public.event_admins where user_id = p_admin_user_id) then
    raise exception 'Admin access required';
  end if;

  select *
  into v_booking
  from public.bookings
  where id = p_booking_id
  for update;

  if not found or v_booking.status <> 'pending' then
    raise exception 'Booking is not pending';
  end if;

  if coalesce(array_length(p_tokens, 1), 0) <> v_booking.quantity
    or coalesce(array_length(p_ticket_codes, 1), 0) <> v_booking.quantity
    or p_ticket_pdf_path is null
    or p_ticket_pdf_path not like p_booking_id::text || '/tickets-%.pdf'
  then
    raise exception 'Ticket count does not match package quantity';
  end if;

  for i in 1..v_booking.quantity loop
    v_token := p_tokens[i];
    if v_token is null or length(v_token) < 32 then
      raise exception 'Invalid ticket token';
    end if;

    v_ticket_code := p_ticket_codes[i];
    if v_ticket_code is null or length(v_ticket_code) > 40 then
      raise exception 'Invalid ticket code';
    end if;
    insert into public.tickets (
      ticket_code,
      booking_id,
      token_hash,
      party_size,
      ticket_pdf_path
    )
    values (
      v_ticket_code,
      p_booking_id,
      encode(extensions.digest(v_token, 'sha256'), 'hex'),
      v_booking.party_size,
      p_ticket_pdf_path
    )
    returning id into v_ticket_id;

    v_tickets := v_tickets || jsonb_build_array(jsonb_build_object(
      'id', v_ticket_id,
      'code', v_ticket_code,
      'partySize', v_booking.party_size
    ));
  end loop;

  update public.bookings
  set status = 'approved',
      approved_at = now(),
      approved_by = p_admin_user_id
  where id = p_booking_id;

  insert into public.event_admin_audit (admin_user_id, action, booking_id, details)
  values (
    p_admin_user_id,
    'booking_approved',
    p_booking_id,
    jsonb_build_object('ticketCount', v_booking.quantity)
  );

  return v_tickets;
end;
$$;

create or replace function public.reject_booking(
  p_booking_id uuid,
  p_admin_user_id uuid,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not exists (select 1 from public.event_admins where user_id = p_admin_user_id) then
    raise exception 'Admin access required';
  end if;

  update public.bookings
  set status = 'rejected',
      rejection_reason = left(coalesce(nullif(trim(p_reason), ''), 'Rejected by administrator'), 500)
  where id = p_booking_id and status = 'pending';

  if not found then
    raise exception 'Booking is not pending';
  end if;

  insert into public.event_admin_audit (admin_user_id, action, booking_id, details)
  values (
    p_admin_user_id,
    'booking_rejected',
    p_booking_id,
    jsonb_build_object('reason', left(coalesce(nullif(trim(p_reason), ''), 'Rejected by administrator'), 500))
  );
end;
$$;

create or replace function public.scan_ticket(
  p_token text,
  p_admin_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_ticket public.tickets%rowtype;
  v_booking public.bookings%rowtype;
begin
  if not exists (select 1 from public.event_admins where user_id = p_admin_user_id) then
    raise exception 'Admin access required';
  end if;

  if not exists (
    select 1
    from public.event_settings
    where event_key = 'nye-2027'
      and event_date = (now() at time zone 'Asia/Kolkata')::date
  ) then
    return jsonb_build_object('result', 'event_not_today');
  end if;

  update public.tickets
  set status = 'used',
      used_at = now(),
      used_by = p_admin_user_id
  where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
    and status = 'valid'
  returning * into v_ticket;

  if found then
    select * into v_booking from public.bookings where id = v_ticket.booking_id;
    insert into public.event_admin_audit (admin_user_id, action, booking_id, ticket_id)
    values (p_admin_user_id, 'ticket_scanned', v_ticket.booking_id, v_ticket.id);
    return jsonb_build_object(
      'result', 'accepted',
      'ticketCode', v_ticket.ticket_code,
      'partySize', v_ticket.party_size,
      'customerName', v_booking.customer_name
    );
  end if;

  select * into v_ticket
  from public.tickets
  where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');

  if found and v_ticket.status = 'used' then
    return jsonb_build_object(
      'result', 'already_used',
      'ticketCode', v_ticket.ticket_code,
      'usedAt', v_ticket.used_at
    );
  end if;

  return jsonb_build_object('result', 'invalid');
end;
$$;

create or replace function public.update_event_settings(
  p_admin_user_id uuid,
  p_capacity_attendees integer,
  p_bookings_enabled boolean,
  p_upi_id text,
  p_payee_name text,
  p_payment_qr_url text,
  p_brand_logo_url text,
  p_ticket_artwork_url text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not exists (select 1 from public.event_admins where user_id = p_admin_user_id) then
    raise exception 'Admin access required';
  end if;
  perform 1
  from public.event_settings
  where event_key = 'nye-2027'
  for update;
  if p_capacity_attendees is null or p_capacity_attendees < 1 then
    raise exception 'A positive attendee capacity is required';
  end if;
  if p_bookings_enabled and (
    nullif(trim(p_upi_id), '') is null
    or nullif(trim(p_payee_name), '') is null
    or nullif(trim(p_payment_qr_url), '') is null
  ) then
    raise exception 'UPI payment details are required before opening bookings';
  end if;
  if p_capacity_attendees < coalesce((
    select sum(attendee_count)
    from public.bookings
    where status in ('pending', 'approved')
  ), 0) then
    raise exception 'Capacity cannot be lower than already reserved attendee places';
  end if;

  update public.event_settings
  set capacity_attendees = p_capacity_attendees,
      bookings_enabled = p_bookings_enabled,
      upi_id = nullif(trim(p_upi_id), ''),
      payee_name = nullif(trim(p_payee_name), ''),
      payment_qr_url = nullif(trim(p_payment_qr_url), ''),
      brand_logo_url = nullif(trim(p_brand_logo_url), ''),
      ticket_artwork_url = nullif(trim(p_ticket_artwork_url), ''),
      updated_at = now()
  where event_key = 'nye-2027';
end;
$$;

revoke all on function public.create_pending_booking(uuid, text, text, text, text, integer, text, text) from public, anon, authenticated;
revoke all on function public.allow_booking_submission(text) from public, anon, authenticated;
revoke all on function public.approve_booking_and_issue_tickets(uuid, uuid, text[], text[], text) from public, anon, authenticated;
revoke all on function public.reject_booking(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.scan_ticket(text, uuid) from public, anon, authenticated;
revoke all on function public.update_event_settings(uuid, integer, boolean, text, text, text, text, text) from public, anon, authenticated;

grant execute on function public.create_pending_booking(uuid, text, text, text, text, integer, text, text) to service_role;
grant execute on function public.allow_booking_submission(text) to service_role;
grant execute on function public.approve_booking_and_issue_tickets(uuid, uuid, text[], text[], text) to service_role;
grant execute on function public.reject_booking(uuid, uuid, text) to service_role;
grant execute on function public.scan_ticket(text, uuid) to service_role;
grant execute on function public.update_event_settings(uuid, integer, boolean, text, text, text, text, text) to service_role;
