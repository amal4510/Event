insert into public.ticket_packages (
  event_key,
  package_key,
  display_name,
  price_inr,
  party_size,
  is_active
)
select
  'nye-2027',
  'vip-cottage',
  'Private cottage package',
  5999,
  2,
  true
where exists (
  select 1 from public.event_settings where event_key = 'nye-2027'
)
on conflict (event_key, package_key) do update
set display_name = excluded.display_name,
    price_inr = excluded.price_inr,
    party_size = excluded.party_size,
    is_active = true;
