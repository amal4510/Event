-- Run this once in Supabase Dashboard -> SQL Editor for project aamiflubrodayezwkohz
-- (Tables, RLS policies, indexes, storage buckets, and is_event_admin() are already created.)

create or replace function public.get_public_events()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'key', settings.event_key,
    'name', settings.event_name,
    'date', settings.event_date,
    'venue', settings.venue,
    'description', settings.description,
    'ticketArtworkUrl', settings.ticket_artwork_url,
    'minimumPrice', (
      select min(packages.price_inr)
      from public.ticket_packages as packages
      where packages.event_key = settings.event_key
        and packages.is_active
    )
  ) order by settings.event_date), '[]'::jsonb)
  from public.event_settings as settings
  where settings.is_published
    and settings.event_date >= (now() at time zone 'Asia/Kolkata')::date;
$$;

create or replace function public.get_public_event_config(p_event_key text)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'eventKey', settings.event_key,
    'eventName', settings.event_name,
    'eventDate', settings.event_date,
    'venue', settings.venue,
    'description', settings.description,
    'brandLogoUrl', settings.brand_logo_url,
    'ticketArtworkUrl', settings.ticket_artwork_url,
    'bookingOpen',
      settings.bookings_enabled
      and settings.event_date >= (now() at time zone 'Asia/Kolkata')::date
      and exists (
        select 1 from public.ticket_packages
        where ticket_packages.event_key = settings.event_key
          and ticket_packages.is_active
      )
      and not exists (
        select 1 from public.ticket_packages
        where ticket_packages.event_key = settings.event_key
          and ticket_packages.is_active
          and (ticket_packages.payment_url is null or ticket_packages.payment_url !~ '^https://[^[:space:]]+$')
      )
      and (
        settings.capacity_attendees is null
        or settings.capacity_attendees > coalesce((
          select sum(bookings.attendee_count)
          from public.bookings
          where bookings.event_key = settings.event_key
            and bookings.status in ('pending', 'approved')
        ), 0)
      ),
    'capacity', settings.capacity_attendees,
    'availableAttendees',
      case
        when settings.capacity_attendees is null then null
        else greatest(
          0,
          settings.capacity_attendees - coalesce((
            select sum(bookings.attendee_count)
            from public.bookings
            where bookings.event_key = settings.event_key
              and bookings.status in ('pending', 'approved')
          ), 0)
        )
      end,
    'packages', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'key', packages.package_key,
        'name', packages.display_name,
        'price', packages.price_inr,
        'partySize', packages.party_size,
        'paymentUrl', packages.payment_url
      ) order by packages.price_inr), '[]'::jsonb)
      from public.ticket_packages as packages
      where packages.event_key = settings.event_key
        and packages.is_active
    )
  )
  from public.event_settings as settings
  where settings.event_key = p_event_key
    and settings.is_published;
$$;

create or replace function public.create_pending_booking(
  p_booking_id uuid,
  p_event_key text,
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
    or p_event_key is null
    or p_event_key !~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$'
    or p_customer_name is null
    or p_customer_phone is null
    or p_customer_email is null
    or length(trim(p_customer_name)) not between 2 and 120
    or p_customer_name ~ '[[:cntrl:]]'
    or p_customer_phone !~ '^[0-9+() -]{10,20}$'
    or p_customer_email !~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$'
    or p_quantity is distinct from 1
    or (p_identity_path is not null
      and p_identity_path not like p_booking_id::text || '/identity.%')
    or p_payment_path is null
    or p_payment_path not like p_booking_id::text || '/payment.%'
  then
    raise exception 'Invalid booking details';
  end if;

  select *
  into v_settings
  from public.event_settings
  where event_key = p_event_key
    and is_published
  for update;

  if not found or not v_settings.bookings_enabled
    or v_settings.event_date < (now() at time zone 'Asia/Kolkata')::date
  then
    raise exception 'Bookings are not open';
  end if;

  select *
  into v_package
  from public.ticket_packages
  where event_key = p_event_key
    and package_key = p_package_key
    and is_active
    and payment_url ~ '^https://[^[:space:]]+$';

  if not found then
    raise exception 'Ticket package is not available';
  end if;

  v_attendee_count := v_package.party_size;

  select coalesce(sum(attendee_count), 0)::integer
  into v_reserved
  from public.bookings
  where event_key = p_event_key
    and status in ('pending', 'approved');

  if v_settings.capacity_attendees is not null
    and v_reserved + v_attendee_count > v_settings.capacity_attendees
  then
    raise exception 'Not enough attendee places remain';
  end if;

  v_reference := upper(left(regexp_replace(p_event_key, '[^a-z]', '', 'g'), 3))
    || '-' || lpad(nextval('public.booking_reference_seq')::text, 5, '0');

  insert into public.bookings (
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
  values (
    p_booking_id,
    p_event_key,
    v_reference,
    trim(p_customer_name),
    trim(p_customer_phone),
    lower(trim(p_customer_email)),
    v_package.package_key,
    1,
    v_package.party_size,
    v_attendee_count,
    v_package.price_inr,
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
  v_event public.event_settings%rowtype;
begin
  if not exists (select 1 from public.event_admins where user_id = p_admin_user_id) then
    raise exception 'Admin access required';
  end if;

  select * into v_ticket
  from public.tickets
  where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
    and status = 'valid';
  if found then
    select * into v_booking from public.bookings where id = v_ticket.booking_id;
    select * into v_event from public.event_settings where event_key = v_booking.event_key;
    if not found or v_event.event_date <> (now() at time zone 'Asia/Kolkata')::date then
      return jsonb_build_object('result', 'event_not_today', 'eventName', v_event.event_name);
    end if;

    update public.tickets
    set status = 'used',
        used_at = now(),
        used_by = p_admin_user_id
    where id = v_ticket.id and status = 'valid'
    returning * into v_ticket;
    if not found then
      select * into v_ticket from public.tickets where token_hash =
        encode(extensions.digest(p_token, 'sha256'), 'hex');
      if found and v_ticket.status = 'used' then
        return jsonb_build_object(
          'result', 'already_used',
          'ticketCode', v_ticket.ticket_code,
          'usedAt', v_ticket.used_at
        );
      end if;
      return jsonb_build_object('result', 'invalid');
    end if;

    insert into public.event_admin_audit (admin_user_id, action, booking_id, ticket_id)
    values (p_admin_user_id, 'ticket_scanned', v_ticket.booking_id, v_ticket.id);
    return jsonb_build_object(
      'result', 'accepted',
      'ticketCode', v_ticket.ticket_code,
      'partySize', v_ticket.party_size,
      'customerName', v_booking.customer_name,
      'eventName', v_event.event_name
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
  p_event_key text,
  p_event_name text,
  p_event_date date,
  p_venue text,
  p_description text,
  p_capacity_attendees integer,
  p_bookings_enabled boolean,
  p_is_published boolean,
  p_brand_logo_url text,
  p_ticket_artwork_url text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_brand_logo_url text := nullif(trim(coalesce(p_brand_logo_url, '')), '');
  v_ticket_artwork_url text := nullif(trim(coalesce(p_ticket_artwork_url, '')), '');
begin
  if not exists (
    select 1 from public.event_admins
    where user_id = p_admin_user_id and role = 'owner'
  ) then
    raise exception 'Event owner access required';
  end if;
  if p_event_key is null
    or p_event_key !~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$'
    or length(p_event_key) > 60
    or length(trim(p_event_name)) not between 3 and 120
    or length(trim(p_venue)) not between 2 and 160
    or length(coalesce(p_description, '')) > 1000
    or p_event_date is null
    or (p_capacity_attendees is not null and p_capacity_attendees < 1)
  then
    raise exception 'Invalid event details';
  end if;
  if v_brand_logo_url is not null
    and v_brand_logo_url !~ '^https://[^[:space:]]+/storage/v1/object/public/event-assets/[a-z0-9-]+/'
  then
    raise exception 'Brand logo must use an uploaded event asset';
  end if;
  if v_ticket_artwork_url is not null
    and v_ticket_artwork_url !~ '^https://[^[:space:]]+/storage/v1/object/public/event-assets/[a-z0-9-]+/'
  then
    raise exception 'Ticket artwork must use an uploaded event asset';
  end if;

  perform 1 from public.event_settings where event_key = p_event_key for update;
  if p_capacity_attendees is not null and p_capacity_attendees < coalesce((
    select sum(attendee_count)
    from public.bookings
    where event_key = p_event_key
      and status in ('pending', 'approved')
  ), 0) then
    raise exception 'Capacity cannot be lower than already reserved attendee places';
  end if;
  if p_bookings_enabled and not exists (
    select 1 from public.ticket_packages
    where event_key = p_event_key
      and is_active
      and payment_url ~ '^https://[^[:space:]]+$'
  ) then
    raise exception 'Add at least one active package with a secure payment link before opening bookings';
  end if;
  if p_bookings_enabled and exists (
    select 1 from public.ticket_packages
    where event_key = p_event_key
      and is_active
      and (payment_url is null or payment_url !~ '^https://[^[:space:]]+$')
  ) then
    raise exception 'Every active package needs its own secure payment link before opening bookings';
  end if;

  insert into public.event_settings (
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
    p_event_key,
    trim(p_event_name),
    p_event_date,
    trim(p_venue),
    trim(coalesce(p_description, '')),
    p_capacity_attendees,
    p_bookings_enabled,
    p_is_published,
    v_brand_logo_url,
    v_ticket_artwork_url,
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
      updated_at = now();
end;
$$;

create or replace function public.save_ticket_packages(
  p_admin_user_id uuid,
  p_event_key text,
  p_packages jsonb
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_package record;
  v_count integer;
begin
  if not exists (
    select 1 from public.event_admins
    where user_id = p_admin_user_id and role = 'owner'
  ) then
    raise exception 'Event owner access required';
  end if;
  if p_event_key is null or p_event_key !~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$' then
    raise exception 'Invalid event key';
  end if;
  perform 1 from public.event_settings where event_key = p_event_key for update;
  if not found then
    raise exception 'Event does not exist';
  end if;
  if p_packages is null or jsonb_typeof(p_packages) <> 'array' then
    raise exception 'Packages must be an array';
  end if;
  select count(*) into v_count from jsonb_array_elements(p_packages);
  if v_count > 12 then
    raise exception 'An event can have at most 12 packages';
  end if;
  if v_count <> (
    select count(distinct value ->> 'package_key')
    from jsonb_array_elements(p_packages)
  ) then
    raise exception 'Package keys must be unique within an event';
  end if;

  update public.ticket_packages
  set is_active = false
  where event_key = p_event_key;

  for v_package in
    select * from jsonb_to_recordset(p_packages) as item(
      package_key text,
      display_name text,
      price_inr integer,
      party_size integer,
      payment_url text
    )
  loop
    if v_package.package_key is null
      or v_package.display_name is null
      or v_package.price_inr is null
      or v_package.party_size is null
      or v_package.package_key !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
      or length(v_package.package_key) > 60
      or length(trim(v_package.display_name)) not between 2 and 100
      or v_package.price_inr not between 1 and 10000000
      or v_package.party_size not in (1, 2)
      or (nullif(trim(v_package.payment_url), '') is not null
        and trim(v_package.payment_url) !~ '^https://[^[:space:]]+$')
    then
      raise exception 'A package has invalid details or payment link';
    end if;

    insert into public.ticket_packages (
      event_key, package_key, display_name, price_inr, party_size, payment_url, is_active
    )
    values (
      p_event_key,
      v_package.package_key,
      trim(v_package.display_name),
      v_package.price_inr,
      v_package.party_size,
      nullif(trim(v_package.payment_url), ''),
      true
    )
    on conflict (event_key, package_key) do update
    set display_name = excluded.display_name,
        price_inr = excluded.price_inr,
        party_size = excluded.party_size,
        payment_url = excluded.payment_url,
        is_active = true;
  end loop;

  if exists (
    select 1 from public.event_settings
    where event_key = p_event_key and bookings_enabled
  ) and (
    not exists (
      select 1 from public.ticket_packages
      where event_key = p_event_key and is_active
    )
    or exists (
      select 1 from public.ticket_packages
      where event_key = p_event_key
        and is_active
        and (payment_url is null or payment_url !~ '^https://[^[:space:]]+$')
    )
  ) then
    raise exception 'Every active package needs its own secure payment link while bookings are open';
  end if;
end;
$$;

revoke all on function public.get_public_events() from public;
revoke all on function public.get_public_event_config(text) from public;
revoke all on function public.create_pending_booking(uuid, text, text, text, text, text, integer, text, text) from public, anon, authenticated;
revoke all on function public.allow_booking_submission(text) from public, anon, authenticated;
revoke all on function public.approve_booking_and_issue_tickets(uuid, uuid, text[], text[], text) from public, anon, authenticated;
revoke all on function public.reject_booking(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.scan_ticket(text, uuid) from public, anon, authenticated;
revoke all on function public.update_event_settings(uuid, text, text, date, text, text, integer, boolean, boolean, text, text) from public, anon, authenticated;
revoke all on function public.save_ticket_packages(uuid, text, jsonb) from public, anon, authenticated;

grant execute on function public.get_public_events() to anon, authenticated, service_role;
grant execute on function public.get_public_event_config(text) to anon, authenticated, service_role;
grant execute on function public.create_pending_booking(uuid, text, text, text, text, text, integer, text, text) to service_role;
grant execute on function public.allow_booking_submission(text) to service_role;
grant execute on function public.approve_booking_and_issue_tickets(uuid, uuid, text[], text[], text) to service_role;
grant execute on function public.reject_booking(uuid, uuid, text) to service_role;
grant execute on function public.scan_ticket(text, uuid) to service_role;
grant execute on function public.update_event_settings(uuid, text, text, date, text, text, integer, boolean, boolean, text, text) to service_role;
grant execute on function public.save_ticket_packages(uuid, text, jsonb) to service_role;

-- Tighten GraphQL / Data API exposure on private event tables
revoke all on table public.booking_submission_attempts from anon, authenticated;
revoke all on table public.bookings, public.tickets, public.event_admins, public.event_admin_audit from anon;

-- After inviting your admin user in Supabase Auth -> Users, promote them with:
-- insert into public.event_admins (user_id, role)
-- values ('YOUR_AUTH_USER_UUID', 'owner');
