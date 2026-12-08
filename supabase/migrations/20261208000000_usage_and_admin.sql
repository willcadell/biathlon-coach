-- 545-coaching: a little instrumentation, and the operator's view of sign-ups and use.
--
-- app_events holds what the app noticed going wrong, and when it was opened: a kind, an HTTP status,
-- a short scrubbed detail and the time. No training data, notes or photos. Nothing reads or writes
-- the table directly: the app adds through log_app_events (signed-in users, their own events,
-- rate limited), and only a platform admin reads it, through platform_stats. Rows are kept 90 days.

create table app_events (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users (id) on delete cascade,
  kind text not null check (kind in ('open', 'error', 'server_error', 'request_failed')),
  status int,
  detail text check (char_length(detail) <= 300),
  occurred_at timestamptz not null,
  received_at timestamptz not null default now()
);
create index app_events_recent on app_events (occurred_at desc);
alter table app_events enable row level security;
revoke all on app_events from anon, authenticated;

create or replace function log_app_events(p_events jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if jsonb_typeof(p_events) <> 'array' then return; end if;
  -- A phone stuck in a loop must not fill the table.
  if (select count(*) from app_events where user_id = auth.uid() and received_at > now() - interval '1 day') >= 300 then return; end if;

  insert into app_events (user_id, kind, status, detail, occurred_at)
  select auth.uid(), e->>'kind',
         case when e->>'status' ~ '^[0-9]{1,3}$' then (e->>'status')::int end,
         left(e->>'detail', 300),
         least(coalesce((e->>'at')::timestamptz, now()), now())
  from (select e from jsonb_array_elements(p_events) with ordinality as t(e, n) where n <= 50) batch
  where e->>'kind' in ('open', 'error', 'server_error', 'request_failed');

  delete from app_events where received_at < now() - interval '90 days';
end;
$$;
revoke execute on function log_app_events(jsonb) from public, anon;
grant execute on function log_app_events(jsonb) to authenticated;

-- Everything the admin page shows, in one answer. Counts and names only: who signed up and when,
-- how much the app is used, and what has been going wrong. Test (dev mode) data is left out.
create or replace function platform_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  result jsonb;
begin
  if not platform_may_read() then raise exception 'Not available'; end if;

  with weeks as (
    select generate_series(date_trunc('week', now()) - interval '11 weeks', date_trunc('week', now()), interval '1 week') as week
  ),
  activity as (
    select athlete_id as user_id, started_at as at from workouts where not is_test
    union all
    select user_id, occurred_at from app_events where kind = 'open'
  )
  select jsonb_build_object(
    'totals', jsonb_build_object(
      'accounts', (select count(*) from auth.users),
      'athletes', (select count(*) from athletes),
      'coaches', (select count(*) from coaches where not is_test),
      'clubs', (select count(*) from clubs)
    ),
    'active7', (select count(distinct user_id) from activity where at > now() - interval '7 days'),
    'active30', (select count(distinct user_id) from activity where at > now() - interval '30 days'),
    'weeks', (
      select jsonb_agg(jsonb_build_object(
        'week', to_char(w.week, 'YYYY-MM-DD'),
        'signups', (select count(*) from auth.users u where date_trunc('week', u.created_at) = w.week),
        'workouts', (select count(*) from workouts x where not x.is_test and date_trunc('week', x.started_at) = w.week),
        'precision', (select count(*) from precision_bouts x where not x.is_test and date_trunc('week', x.shot_at) = w.week),
        'metal', (select count(*) from metal_bouts x where not x.is_test and date_trunc('week', x.shot_at) = w.week)
      ) order by w.week)
      from weeks w
    ),
    'signups', (
      select coalesce(jsonb_agg(s order by s->>'joined' desc), '[]'::jsonb)
      from (
        select jsonb_build_object(
          'name', coalesce(a.display_name, c.display_name, ''),
          'joined', u.created_at,
          'athlete', a.id is not null,
          'coach', c.id is not null,
          'club', (select string_agg(distinct cl.name, ', ') from clubs cl
                   where cl.id in (select club_id from athlete_memberships m where m.athlete_id = u.id
                                   union select club_id from coach_assignments ca where ca.coach_id = u.id)),
          'workouts', (select count(*) from workouts x where x.athlete_id = u.id and not x.is_test),
          'lastActive', (select max(at) from activity y where y.user_id = u.id)
        ) as s
        from auth.users u
        left join athletes a on a.id = u.id
        left join coaches c on c.id = u.id
        order by u.created_at desc
        limit 50
      ) recent
    ),
    'problems', jsonb_build_object(
      'counts', (
        select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'status', status, 'n', n, 'people', people) order by n desc), '[]'::jsonb)
        from (select kind, status, count(*) as n, count(distinct user_id) as people
              from app_events where kind <> 'open' and occurred_at > now() - interval '7 days'
              group by kind, status) g
      ),
      'latest', (
        select coalesce(jsonb_agg(jsonb_build_object('kind', e.kind, 'status', e.status, 'detail', e.detail, 'at', e.occurred_at,
                        'name', coalesce(a.display_name, c.display_name, '')) order by e.occurred_at desc), '[]'::jsonb)
        from (select * from app_events where kind <> 'open' order by occurred_at desc limit 30) e
        left join athletes a on a.id = e.user_id
        left join coaches c on c.id = e.user_id
      )
    )
  ) into result;
  return result;
end;
$$;
revoke execute on function platform_stats() from public, anon;
grant execute on function platform_stats() to authenticated;
