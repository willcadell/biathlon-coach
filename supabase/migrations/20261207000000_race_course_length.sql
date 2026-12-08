-- 545-coaching: a race records the length of its course, in kilometres. Nullable with no default:
-- range and dry-fire sessions, and races logged before this, simply have none.

alter table workouts add column if not exists course_km numeric(5, 2) check (course_km > 0 and course_km <= 200);
