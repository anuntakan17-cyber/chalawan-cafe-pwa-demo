begin;

create function public.chalawan_staff_directory()
returns table (user_id uuid, email text, manager boolean, confirmed boolean)
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.chalawan_staff s where s.user_id = auth.uid() and s.manager) then
    raise exception 'Manager access required' using errcode = '42501';
  end if;
  return query
    select s.user_id, u.email::text, s.manager, u.email_confirmed_at is not null
    from public.chalawan_staff s join auth.users u on u.id = s.user_id
    order by s.manager desc, u.email;
end;
$$;

create function public.chalawan_staff_manage(p_email text, p_action text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  target uuid;
  verified boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended('chalawan.staff.manage', 0));
  if not exists (select 1 from public.chalawan_staff where user_id = actor and manager) then
    raise exception 'Manager access required' using errcode = '42501';
  end if;
  if p_action is null or p_action not in ('cashier', 'manager', 'remove')
    or p_email is null or length(btrim(p_email)) not between 3 and 254 then
    raise exception 'Invalid staff action' using errcode = '22023';
  end if;
  select u.id, u.email_confirmed_at is not null into target, verified
    from auth.users u where lower(u.email) = lower(btrim(p_email));
  if target = actor then
    raise exception 'Cannot change your own access' using errcode = '22023';
  end if;
  if p_action = 'remove' then
    delete from public.chalawan_staff where user_id = target;
    return;
  end if;
  if target is null or (not verified and not exists (
    select 1 from public.chalawan_staff where user_id = target
  )) then
    raise exception 'Verified account required' using errcode = '22023';
  end if;
  insert into public.chalawan_staff(user_id, manager) values (target, p_action = 'manager')
    on conflict (user_id) do update set manager = excluded.manager;
end;
$$;

revoke all on function public.chalawan_staff_directory() from public, anon, authenticated;
revoke all on function public.chalawan_staff_manage(text, text) from public, anon, authenticated;
grant execute on function public.chalawan_staff_directory() to authenticated;
grant execute on function public.chalawan_staff_manage(text, text) to authenticated;
commit;