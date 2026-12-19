-- Fix two bugs in admin event and package management:
-- 1. update_event_settings rejected empty strings ('') for optional logo/artwork URLs.
-- 2. save_ticket_packages checked value ->> 'key' instead of value ->> 'package_key',
--    causing valid package lists to always fail with a duplicate-key error.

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

revoke all on function public.update_event_settings(uuid, text, text, date, text, text, integer, boolean, boolean, text, text) from public, anon, authenticated;
revoke all on function public.save_ticket_packages(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.update_event_settings(uuid, text, text, date, text, text, integer, boolean, boolean, text, text) to service_role;
grant execute on function public.save_ticket_packages(uuid, text, jsonb) to service_role;
