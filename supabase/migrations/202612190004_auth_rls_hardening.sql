-- Harden Supabase Auth helper & RLS policies:
-- 1. Use (select auth.uid()) in is_event_admin() and restrict EXECUTE to authenticated + service_role.
-- 2. Restrict event_admins SELECT so signed-in users can only read their own role row
--    (owner/staff roster management runs server-side via Edge Functions with service_role).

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
    where user_id = (select auth.uid())
  );
$$;

revoke all on function public.is_event_admin() from public, anon;
grant execute on function public.is_event_admin() to authenticated, service_role;

drop policy if exists "Event admins can read admin roster" on public.event_admins;
create policy "Event admins can read own role"
on public.event_admins for select
to authenticated
using ((select auth.uid()) = user_id);
