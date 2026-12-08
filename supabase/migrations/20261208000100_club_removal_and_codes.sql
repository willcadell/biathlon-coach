-- 545-coaching: a club can undo a join code that got out.
--
-- Until now anyone holding a club or program code joined at once, only they
-- could leave, and the code could not be changed.
--
-- 1. A club admin can remove an athlete from the club. The existing triggers on
--    athlete_memberships then take the athlete's posts and cowbells off its feed.
-- 2. New codes. The club's athlete and coach codes are the admin's to change; a
--    program code can be changed by any coach who manages that program. The old
--    code stops working at once, and nobody already in is affected.
-- 3. The coach invite code is for admins (see get_coach_join_code), but every
--    member could read the column straight off the clubs row. Reading it is now
--    only possible through that function.
-- 4. A club admin could write any column of their own club, codes and name
--    included. The only direct write the app makes is the logo.

create or replace function remove_athlete_from_club(p_club_id uuid, p_athlete_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not exists (
    select 1 from coach_assignments
    where club_id = p_club_id and coach_id = auth.uid() and is_admin
  ) then
    raise exception 'Only a club admin can remove an athlete';
  end if;
  delete from athlete_memberships where club_id = p_club_id and athlete_id = p_athlete_id;
end;
$$;

create or replace function new_club_join_code(p_club_id uuid)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_code text;
begin
  if not exists (
    select 1 from coach_assignments
    where club_id = p_club_id and coach_id = auth.uid() and is_admin
  ) then
    raise exception 'Only a club admin can change the join code';
  end if;
  update clubs set join_code = random_join_code() where id = p_club_id returning join_code into v_code;
  return v_code;
end;
$$;

create or replace function new_coach_join_code(p_club_id uuid)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_code text;
begin
  if not exists (
    select 1 from coach_assignments
    where club_id = p_club_id and coach_id = auth.uid() and is_admin
  ) then
    raise exception 'Only a club admin can change the coach invite code';
  end if;
  update clubs set coach_join_code = random_join_code() where id = p_club_id returning coach_join_code into v_code;
  return v_code;
end;
$$;

create or replace function new_program_join_code(p_program_id uuid)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_code text;
begin
  if not coach_can_manage_program(p_program_id) then
    raise exception 'You do not coach this program';
  end if;
  update programs set join_code = random_join_code() where id = p_program_id returning join_code into v_code;
  return v_code;
end;
$$;

revoke execute on function remove_athlete_from_club(uuid, uuid) from public, anon;
revoke execute on function new_club_join_code(uuid) from public, anon;
revoke execute on function new_coach_join_code(uuid) from public, anon;
revoke execute on function new_program_join_code(uuid) from public, anon;
grant execute on function remove_athlete_from_club(uuid, uuid) to authenticated;
grant execute on function new_club_join_code(uuid) to authenticated;
grant execute on function new_coach_join_code(uuid) to authenticated;
grant execute on function new_program_join_code(uuid) to authenticated;

-- Column rights: everything on a club except the coach invite code can still be
-- read (row policies decide whose), and only the logo can be written directly.
revoke select, update on clubs from anon, authenticated;
grant select (id, name, created_by, created_at, join_code, logo_path) on clubs to authenticated;
grant update (logo_path) on clubs to authenticated;
