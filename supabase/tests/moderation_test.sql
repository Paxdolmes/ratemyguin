-- Reported ratings: a note reported as offensive by two people is hidden, as photos are, and
-- the morning email lists the day's reports.
\set ON_ERROR_STOP on

insert into auth.users (id) values
  ('00000000-0000-0000-7e57-0000000000f1'), ('00000000-0000-0000-7e57-0000000000f2'), ('00000000-0000-0000-7e57-0000000000f3');
insert into public.profiles (id, handle, display_name, created_at, is_public) values
  ('00000000-0000-0000-7e57-0000000000f1', 'writer_f1', 'Writer', now() - interval '1 year', true),
  ('00000000-0000-0000-7e57-0000000000f2', 'reader_f2', 'Reader', now() - interval '1 year', true),
  ('00000000-0000-0000-7e57-0000000000f3', 'reader_f3', 'Reader', now() - interval '1 year', true);
insert into public.pubs (id, name, address, city, country, location) values
  ('00000000-0000-0000-7e57-000000000f01', 'The Reported Arms', '1 Mod St', 'Modtown', 'United Kingdom', 'SRID=4326;POINT(-1.7000 52.2000)');
set session_replication_role = replica;
insert into public.ratings (id, pub_id, user_id, overall, taste, temperature, head, texture, pour, rated_at, weight, verification, note, photo_path) values
  ('00000000-0000-0000-7e57-00000000f0a1', '00000000-0000-0000-7e57-000000000f01', '00000000-0000-0000-7e57-0000000000f1', 7, 7, 7, 7, 7, 7, now() - interval '1 day', 1, 'gps', 'Something nasty', 'f1/photo.jpg');
set session_replication_role = origin;

-- One report: still shown, and listed for the morning email.
insert into public.rating_reports (rating_id, reporter, reason, detail) values
  ('00000000-0000-0000-7e57-00000000f0a1', '00000000-0000-0000-7e57-0000000000f2', 'offensive', 'Rude about the barman');
do $$ begin
  assert (select note from public.public_ratings where id = '00000000-0000-0000-7e57-00000000f0a1') = 'Something nasty', 'one report hides nothing';
  assert (select count(*) from private.recent_reports() where rating_id = '00000000-0000-0000-7e57-00000000f0a1') = 1, 'listed for the email';
  assert (select pub_name || ' ' || reason || ' ' || reports from private.recent_reports() where rating_id = '00000000-0000-0000-7e57-00000000f0a1') = 'The Reported Arms offensive 1', 'with the pub and reason';
end $$;

-- A second person reports it as offensive: the note and photo are hidden until someone looks.
insert into public.rating_reports (rating_id, reporter, reason) values
  ('00000000-0000-0000-7e57-00000000f0a1', '00000000-0000-0000-7e57-0000000000f3', 'offensive');
do $$ begin
  assert (select note is null and photo_path is null from public.public_ratings where id = '00000000-0000-0000-7e57-00000000f0a1'), 'hidden from everyone';
  assert (select overall from public.public_ratings where id = '00000000-0000-0000-7e57-00000000f0a1') = 7, 'the scores still count';
  assert (select note_hidden and photo_hidden from public.ratings where id = '00000000-0000-0000-7e57-00000000f0a1'), 'flagged';
  assert (select max(reports) from private.recent_reports() where rating_id = '00000000-0000-0000-7e57-00000000f0a1') = 2, 'both reports counted';
  assert (select count(*) from private.recent_reports(interval '0 seconds')) = 0, 'only recent reports';
end $$;

\echo moderation_test: ok
