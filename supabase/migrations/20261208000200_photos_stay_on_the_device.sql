-- 545-coaching: stop the app being usable as a place to keep and share files.
--
-- APPLY ONLY AFTER the app that keeps photos on the device is live: an older
-- copy of the app uploads the photo first and would fail to save a target.
--
-- 1. target-photos takes no more uploads. The app keeps photos on the device
--    (see src/lib/photoStore.ts). What is already there can still be read and
--    deleted by its owner.
-- 2. club-logos is public, and a club admin could put any number of files in
--    their club's folder. Now it is one file, logo.jpg, which is all the app
--    ever writes.
-- 3. Anyone can become a coach and create clubs, so (2) needs a limit on those:
--    three per account (the platform admin excepted).

drop policy "athlete manages own bout photos" on storage.objects;

create policy "athlete reads own bout photos" on storage.objects for select
  using (bucket_id = 'target-photos' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "athlete deletes own bout photos" on storage.objects for delete
  using (bucket_id = 'target-photos' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy "club admin manages own club's logo file" on storage.objects;

create policy "club admin manages own club's logo file" on storage.objects for all
  using (
    bucket_id = 'club-logos'
    and exists (
      select 1 from coach_assignments
      where coach_assignments.club_id::text = (storage.foldername(objects.name))[1]
        and coach_assignments.coach_id = auth.uid() and coach_assignments.is_admin
    )
  )
  with check (
    bucket_id = 'club-logos'
    and objects.name = (storage.foldername(objects.name))[1] || '/logo.jpg'
    and exists (
      select 1 from coach_assignments
      where coach_assignments.club_id::text = (storage.foldername(objects.name))[1]
        and coach_assignments.coach_id = auth.uid() and coach_assignments.is_admin
    )
  );

-- A trigger, so it holds for create_club and for a direct insert alike.
create or replace function limit_clubs_per_account()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if not is_platform_admin(new.created_by)
     and (select count(*) from clubs where created_by = new.created_by) >= 3 then
    raise exception 'One account can create up to 3 clubs';
  end if;
  return new;
end;
$$;

create trigger limit_clubs_per_account
  before insert on clubs
  for each row execute function limit_clubs_per_account();
