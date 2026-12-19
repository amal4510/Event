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
