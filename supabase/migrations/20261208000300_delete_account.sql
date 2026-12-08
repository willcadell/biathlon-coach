-- 545-coaching: a person can delete their own account.
--
-- Deleting the auth user cascades to the athlete and coach rows and so to
-- everything hanging off them. Three things don't follow by themselves:
--
-- * A club whose only admin is leaving. If other coaches are on it, one of them
--   has to be made an admin first, so the club isn't left with nobody in charge.
--   If there are none, the club closes with the account; its athletes keep
--   their own training and only lose the membership.
-- * clubs.created_by, which would block the delete.
-- * Cowbells, which have no foreign key to a person.
--
-- Stored files are removed by the app before it calls this (SQL can't delete
-- them). Anonymous training contributions aren't linked to anyone, so they stay.

-- What deleting would do, so the app can say before anything happens.
create or replace function account_deletion_plan()
returns jsonb
language sql stable security definer set search_path = public
as $$
  with mine as (
    -- clubs where the caller is the only admin
    select c.id, c.name,
      exists (select 1 from coach_assignments o where o.club_id = c.id and o.coach_id <> auth.uid()) as has_other_coaches,
      (select count(distinct m.athlete_id) from athlete_memberships m
        where m.club_id = c.id and m.athlete_id <> auth.uid()) as athletes
    from clubs c
    where exists (select 1 from coach_assignments a where a.club_id = c.id and a.coach_id = auth.uid() and a.is_admin)
      and not exists (select 1 from coach_assignments a where a.club_id = c.id and a.coach_id <> auth.uid() and a.is_admin)
  )
  select jsonb_build_object(
    'platformAdmin', is_platform_admin(auth.uid()),
    'blocked', coalesce((select jsonb_agg(name order by name) from mine where has_other_coaches), '[]'::jsonb),
    'closing', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'athletes', athletes) order by name)
                         from mine where not has_other_coaches), '[]'::jsonb)
  )
$$;

create or replace function delete_my_account()
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_plan jsonb;
begin
  if v_me is null then
    raise exception 'Sign in first';
  end if;
  v_plan := account_deletion_plan();
  if (v_plan->>'platformAdmin')::boolean then
    raise exception 'The platform admin account can''t be deleted from the app';
  end if;
  if jsonb_array_length(v_plan->'blocked') > 0 then
    raise exception 'Make another coach an admin of % first', v_plan->'blocked'->>0;
  end if;

  delete from clubs where id in (select (c->>'id')::uuid from jsonb_array_elements(v_plan->'closing') c);
  update clubs set created_by = null where created_by = v_me;
  delete from feed_cowbells where user_id = v_me;
  delete from auth.users where id = v_me;
end;
$$;

revoke execute on function account_deletion_plan() from public, anon;
revoke execute on function delete_my_account() from public, anon;
grant execute on function account_deletion_plan() to authenticated;
grant execute on function delete_my_account() to authenticated;
