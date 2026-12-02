-- Free offers for claimed pubs, anonymous pints in their author's history, the price index,
-- and the weekly push digest.
\set ON_ERROR_STOP on

insert into auth.users (id) values ('00000000-0000-0000-f1ee-0000000000e1'), ('00000000-0000-0000-f1ee-0000000000e2');
insert into public.profiles (id, handle, display_name, created_at) values
  ('00000000-0000-0000-f1ee-0000000000e1', 'author_e1', 'Author', now() - interval '1 year'),
  ('00000000-0000-0000-f1ee-0000000000e2', 'other_e2', 'Other', now() - interval '1 year');
insert into public.pubs (id, name, address, city, country, location) values
  ('00000000-0000-0000-f1ee-000000000e01', 'The Price Is Right', '1 Penny Lane', 'Priceton', 'United Kingdom', 'SRID=4326;POINT(-3.0 54.0)');
insert into public.pub_staff (pub_id, user_id, role) values ('00000000-0000-0000-f1ee-000000000e01', '00000000-0000-0000-f1ee-0000000000e2', 'owner');

-- Six priced pints this month and four last month (too few to count), one anonymous.
set session_replication_role = replica;
insert into public.ratings (id, pub_id, user_id, overall, taste, temperature, head, texture, pour, price_pence, anonymous, rated_at, weight, verification)
select ('00000000-0000-0000-f1ee-0000000001' || lpad(g::text, 2, '0'))::uuid, '00000000-0000-0000-f1ee-000000000e01', '00000000-0000-0000-f1ee-0000000000e1',
  8, 8, 8, 8, 8, 8, 600 + g * 10, g = 1, date_trunc('month', now()) + make_interval(hours => g), 1, 'gps'
from generate_series(1, 6) g;
insert into public.ratings (pub_id, user_id, overall, taste, temperature, head, texture, pour, price_pence, rated_at, weight, verification)
select '00000000-0000-0000-f1ee-000000000e01', '00000000-0000-0000-f1ee-0000000000e1', 8, 8, 8, 8, 8, 8, 500,
  date_trunc('month', now()) - make_interval(days => g), 1, 'gps'
from generate_series(1, 4) g;
set session_replication_role = origin;

-- The author still sees their anonymous pint as theirs; nobody else learns who it was.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-f1ee-0000000000e1';
do $$ begin
  assert (select user_id from public.public_ratings where id = '00000000-0000-0000-f1ee-000000000101') = '00000000-0000-0000-f1ee-0000000000e1', 'mine';
  assert (select display_name from public.public_ratings where id = '00000000-0000-0000-f1ee-000000000101') is null, 'still no name shown';
  assert (select count(*) from public.public_ratings where user_id = '00000000-0000-0000-f1ee-0000000000e1') = 10, 'all my pints';
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-f1ee-0000000000e2';
do $$ begin
  assert (select user_id from public.public_ratings where id = '00000000-0000-0000-f1ee-000000000101') is null, 'anonymous to others';
  assert (select count(*) from public.public_ratings where user_id = '00000000-0000-0000-f1ee-0000000000e1') = 9, 'others see the rest';
end $$;

-- The price index: this month's median of six prices; last month had too few.
do $$ declare r record; begin
  assert (select count(*) from public.price_index('Priceton')) = 1, 'only months with five or more prices';
  select * into r from public.price_index('Priceton');
  assert r.month = date_trunc('month', now())::date and r.pints = 6 and r.median_pence = 635, r::text;
end $$;

-- Offers: free for the pub's staff, three of its own at a time; ones found on its website don't count.
reset role;
insert into public.offers (pub_id, kind, title, ends_on, source, source_url, found_on)
select '00000000-0000-0000-f1ee-000000000e01', 'food', 'Web deal ' || g || ' for £' || (5 + g), current_date + 20, 'web', 'https://price.example/', current_date
from generate_series(1, 3) g;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-f1ee-0000000000e2';
insert into public.offers (pub_id, kind, title, ends_on)
select '00000000-0000-0000-f1ee-000000000e01', 'food', 'Own deal ' || g || ' for £' || (5 + g), current_date + 6 from generate_series(1, 3) g;
do $$ begin
  insert into public.offers (pub_id, kind, title, ends_on) values ('00000000-0000-0000-f1ee-000000000e01', 'food', 'One too many for £9', current_date + 6);
  raise exception 'three of its own at a time';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  insert into public.offers (pub_id, kind, title, ends_on, source, source_url) values ('00000000-0000-0000-f1ee-000000000e01', 'food', 'Sneaky web deal £1', current_date + 6, 'web', 'https://x.example/');
  raise exception 'staff post their own offers, not website ones';
exception when insufficient_privilege then null;
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-f1ee-0000000000e1';
do $$ begin
  insert into public.offers (pub_id, kind, title, ends_on) values ('00000000-0000-0000-f1ee-000000000e01', 'food', 'Not my pub £5', current_date + 6);
  raise exception 'only the pub''s staff post its offers';
exception when insufficient_privilege then null;
end $$;

-- The weekly push digest.
select public.save_push_token('ExponentPushToken[author-phone]', 'Priceton', 'ios');
do $$ begin
  assert (select count(*) from public.push_tokens) = 1, 'I see my phone';
  perform public.save_push_token('not a token', 'Priceton', 'ios');
  raise exception 'only Expo push tokens';
exception when check_violation then null;
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-f1ee-0000000000e2';
do $$ begin
  assert (select count(*) from public.push_tokens) = 0, 'others don''t see it';
end $$;
reset role;
set role anon;
do $$ begin
  perform public.save_push_token('ExponentPushToken[anon]', 'Priceton', 'ios');
  raise exception 'signed-out people can''t sign up a phone';
exception when insufficient_privilege then null;
end $$;
reset role;
do $$ declare d record; begin
  select * into d from private.weekly_digest() where token = 'ExponentPushToken[author-phone]';
  assert d.title = 'This week in Priceton', d.title;
  assert d.body = '6 new offers. Best pint right now: The Price Is Right.', d.body;
end $$;
delete from public.profiles where id = '00000000-0000-0000-f1ee-0000000000e1';
do $$ begin
  assert not exists (select 1 from public.push_tokens where token = 'ExponentPushToken[author-phone]'), 'gone with the account';
end $$;

\echo 'free_offers_and_fixes_test: ok'
