-- The weekly refresh: new, renamed, redrawn, closed and reopened pubs; the broken-download
-- guard; booking links; and offers found on pubs' websites.
\set ON_ERROR_STOP on

insert into auth.users (id) values ('00000000-0000-0000-7e57-0000000000d1'), ('00000000-0000-0000-7e57-0000000000d2');
insert into public.profiles (id, handle, display_name, created_at) values
  ('00000000-0000-0000-7e57-0000000000d1', 'owner_d1', 'Owner', now() - interval '1 year'),
  ('00000000-0000-0000-7e57-0000000000d2', 'drinker_d2', 'Drinker', now() - interval '1 year');

-- Testford's pubs, as loaded from OpenStreetMap last week.
insert into public.pubs (id, name, address, city, country, location, osm_id, opening_hours, osm_seen_at) values
  ('00000000-0000-0000-7e57-000000000d01', 'The Old Bell', '1 High St', 'Testford', 'United Kingdom', 'SRID=4326;POINT(-1.5000 52.0000)', 'node/1', '12:00-23:00', now()),
  ('00000000-0000-0000-7e57-000000000d02', 'The Kings Arms', '2 High St', 'Testford', 'United Kingdom', 'SRID=4326;POINT(-1.5010 52.0000)', 'node/2', null, now()),
  ('00000000-0000-0000-7e57-000000000d03', 'The Owl', '3 High St', 'Testford', 'United Kingdom', 'SRID=4326;POINT(-1.5020 52.0000)', 'node/3', 'Mo-Su 11:00-23:00', now()),
  ('00000000-0000-0000-7e57-000000000d04', 'The Last Orders', '4 High St', 'Testford', 'United Kingdom', 'SRID=4326;POINT(-1.5030 52.0000)', 'node/4', null, now());
-- The Owl's owner set its own hours in the owner area.
update public.pubs set venue_updated_at = now(), opening_hours = 'Owner hours' where id = '00000000-0000-0000-7e57-000000000d03';
insert into public.pub_staff (pub_id, user_id, role) values ('00000000-0000-0000-7e57-000000000d03', '00000000-0000-0000-7e57-0000000000d1', 'owner');
set session_replication_role = replica;
insert into public.ratings (pub_id, user_id, overall, taste, temperature, head, texture, pour, rated_at, weight, verification)
values ('00000000-0000-0000-7e57-000000000d02', '00000000-0000-0000-7e57-0000000000d2', 9, 9, 9, 9, 9, 9, now() - interval '5 days', 1, 'gps');
set session_replication_role = origin;

-- Week 1: The Old Bell is renamed, The Kings Arms was redrawn as a building (new id),
-- The Owl has new hours on the map, The Last Orders is missing, and a new pub opened.
insert into private.osm_pub_import (run_id, osm_id, name, address, country, location, opening_hours, phone, reservation) values
  ('00000000-0000-0000-7e57-00000000aaa1', 'node/1', 'The Bell & Whistle', '1 High St', 'United Kingdom', 'SRID=4326;POINT(-1.5000 52.0000)', '12:00-00:00', '+44 1234 567890', 'yes'),
  ('00000000-0000-0000-7e57-00000000aaa1', 'way/20', 'Kings Arms', '2 High St', 'United Kingdom', 'SRID=4326;POINT(-1.5011 52.0001)', null, null, null),
  ('00000000-0000-0000-7e57-00000000aaa1', 'node/3', 'The Owl', '3 High St', 'United Kingdom', 'SRID=4326;POINT(-1.5020 52.0000)', 'Mo-Su 10:00-23:00', null, null),
  ('00000000-0000-0000-7e57-00000000aaa1', 'node/5', 'The New Inn', '5 High St', 'United Kingdom', 'SRID=4326;POINT(-1.5040 52.0000)', null, null, 'no');
do $$ declare r jsonb; begin
  r := private.finish_osm_import('00000000-0000-0000-7e57-00000000aaa1', 'Testford');
  assert (r->>'added')::int = 1 and (r->>'renamed')::int = 1 and (r->>'moved')::int = 1 and (r->>'closed')::int = 0, r::text;
  assert (select osm_id from public.pubs where id = '00000000-0000-0000-7e57-000000000d02') = 'way/20', 'a redrawn pub keeps its row';
  assert (select count(*) from public.ratings where pub_id = '00000000-0000-0000-7e57-000000000d02') = 1, 'and its ratings';
  assert not exists (select 1 from public.pub_changes where city = 'Testford' and new_name = 'Kings Arms'), 'a redraw is not news';
  assert (select name from public.pubs where id = '00000000-0000-0000-7e57-000000000d01') = 'The Bell & Whistle', 'renamed';
  assert (select opening_hours from public.pubs where id = '00000000-0000-0000-7e57-000000000d01') = '12:00-00:00', 'map hours update';
  assert (select phone || ' ' || reservation from public.pubs where id = '00000000-0000-0000-7e57-000000000d01') = '+44 1234 567890 yes', 'phone and bookings';
  assert (select opening_hours from public.pubs where id = '00000000-0000-0000-7e57-000000000d03') = 'Owner hours', 'the owner''s hours win';
  assert (select closed_at from public.pubs where id = '00000000-0000-0000-7e57-000000000d04') is null, 'one missing week is not a closure';
  assert exists (select 1 from public.pub_changes where city = 'Testford' and kind = 'new' and new_name = 'The New Inn'), 'new pub logged';
  assert exists (select 1 from public.pub_changes where city = 'Testford' and kind = 'renamed' and old_name = 'The Old Bell'), 'rename logged';
  assert not exists (select 1 from private.osm_pub_import where run_id = '00000000-0000-0000-7e57-00000000aaa1'), 'staging emptied';
end $$;

-- Week 2, a fortnight on: The Last Orders is still missing, so it has closed.
update public.pubs set osm_seen_at = now() - interval '14 days' where id = '00000000-0000-0000-7e57-000000000d04';
insert into private.osm_pub_import (run_id, osm_id, name, address, country, location)
select '00000000-0000-0000-7e57-00000000aaa2', osm_id, name, address, country, location
from public.pubs where city = 'Testford' and osm_id <> 'node/4';
insert into public.offers (pub_id, kind, title, ends_on, source, source_url, found_on)
values ('00000000-0000-0000-7e57-000000000d04', 'food', 'Steak night £20', current_date + 6, 'web', 'https://last.example/', current_date);
do $$ declare r jsonb; begin
  r := private.finish_osm_import('00000000-0000-0000-7e57-00000000aaa2', 'Testford');
  assert (r->>'closed')::int = 1 and (r->>'added')::int = 0, r::text;
  assert (select closed_at from public.pubs where id = '00000000-0000-0000-7e57-000000000d04') is not null, 'closed after two weeks';
  assert exists (select 1 from public.pubs where id = '00000000-0000-0000-7e57-000000000d04'), 'but never deleted';
  assert not exists (select 1 from public.pub_directory where id = '00000000-0000-0000-7e57-000000000d04'), 'closed pubs are hidden';
  assert (select name from public.closed_pubs where id = '00000000-0000-0000-7e57-000000000d04') = 'The Last Orders', 'but old links can say it closed';
  assert not exists (select 1 from public.offers_near(52.0, -1.503, 500) where pub_id = '00000000-0000-0000-7e57-000000000d04'), 'and so are their offers';
  assert exists (select 1 from public.pub_changes where city = 'Testford' and kind = 'closed' and old_name = 'The Last Orders'), 'closure logged';
end $$;

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-7e57-0000000000d2';
do $$ begin
  insert into public.ratings (pub_id, user_id, overall, taste, temperature, head, texture, pour)
  values ('00000000-0000-0000-7e57-000000000d04', '00000000-0000-0000-7e57-0000000000d2', 8, 8, 8, 8, 8, 8);
  raise exception 'closed pubs cannot be rated';
exception when sqlstate 'P0001' then
  if sqlerrm <> 'This pub has closed.' then raise; end if;
end $$;
reset role;

-- Week 3: it's back.
insert into private.osm_pub_import (run_id, osm_id, name, address, country, location)
select '00000000-0000-0000-7e57-00000000aaa3', osm_id, name, address, country, location
from public.pubs where city = 'Testford';
do $$ declare r jsonb; begin
  r := private.finish_osm_import('00000000-0000-0000-7e57-00000000aaa3', 'Testford');
  assert (r->>'reopened')::int = 1, r::text;
  assert (select closed_at from public.pubs where id = '00000000-0000-0000-7e57-000000000d04') is null, 'reopened';
  assert exists (select 1 from public.pub_directory where id = '00000000-0000-0000-7e57-000000000d04'), 'listed again';
end $$;

-- A broken download, missing most of a city's pubs, is refused and changes nothing.
insert into public.pubs (name, address, city, country, location, osm_id, osm_seen_at)
select 'Pub ' || g, g || ' Long Rd', 'Bigton', 'United Kingdom', format('SRID=4326;POINT(-2.%s 53.0)', 1000 + g)::extensions.geography, 'node/90' || g, now() - interval '20 days'
from generate_series(1, 12) g;
insert into private.osm_pub_import (run_id, osm_id, name, address, country, location)
select '00000000-0000-0000-7e57-00000000aaa4', osm_id, name, address, country, location
from public.pubs where city = 'Bigton' limit 3;
do $$ begin
  perform private.finish_osm_import('00000000-0000-0000-7e57-00000000aaa4', 'Bigton');
  raise exception 'a broken download should be refused';
exception when sqlstate 'P0001' then
  if sqlerrm not like '%missing from this load%' then raise; end if;
end $$;
do $$ begin
  assert (select count(*) from public.pubs where city = 'Bigton' and closed_at is null) = 12, 'nothing closed';
end $$;

-- A city's first load adds its pubs without announcing them as new.
insert into private.osm_pub_import (run_id, osm_id, name, address, country, location) values
  ('00000000-0000-0000-7e57-00000000aaa5', 'node/801', 'The First', '1 New Rd', 'Ireland', 'SRID=4326;POINT(-6.26 53.35)'),
  ('00000000-0000-0000-7e57-00000000aaa5', 'node/802', 'The Second', '2 New Rd', 'Ireland', 'SRID=4326;POINT(-6.27 53.35)');
do $$ declare r jsonb; begin
  r := private.finish_osm_import('00000000-0000-0000-7e57-00000000aaa5', 'Newtown');
  assert (r->>'added')::int = 2 and (r->>'first_load')::boolean, r::text;
  assert not exists (select 1 from public.new_on_the_map('Newtown')), 'first loads are not news';
  assert (select count(*) from public.new_on_the_map('Testford')) = 3, 'renamed, new and reopened';
  assert (select kind from public.new_on_the_map('Testford') where pub_id = '00000000-0000-0000-7e57-000000000d04') = 'reopened', 'latest change wins';
end $$;

-- Booking links: the one on the pub's website, unless the owner sets their own.
select private.save_booking_links('[{"pub_id": "00000000-0000-0000-7e57-000000000d01", "url": "https://www.opentable.co.uk/r/bell"},
                                    {"pub_id": "00000000-0000-0000-7e57-000000000d03", "url": "https://owl.example/book"}]');
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-7e57-0000000000d1';
select public.set_pub_booking_url('00000000-0000-0000-7e57-000000000d03', 'https://owl.example/reserve');
do $$ begin
  perform public.set_pub_booking_url('00000000-0000-0000-7e57-000000000d03', 'javascript:alert(1)');
  raise exception 'booking links must be web addresses';
exception when sqlstate '22023' then null;
end $$;
do $$ begin
  perform public.set_pub_booking_url('00000000-0000-0000-7e57-000000000d01', 'https://bell.example/book');
  raise exception 'only the pub''s owner sets its link';
exception when insufficient_privilege then null;
end $$;
reset role;
select private.save_booking_links('[{"pub_id": "00000000-0000-0000-7e57-000000000d03", "url": "https://owl.example/from-the-site"}]');
do $$ begin
  assert (select booking_url from public.pub_directory where id = '00000000-0000-0000-7e57-000000000d01') = 'https://www.opentable.co.uk/r/bell', 'website link';
  assert (select booking_url from public.pub_directory where id = '00000000-0000-0000-7e57-000000000d03') = 'https://owl.example/reserve', 'the owner''s link wins';
end $$;
select private.save_booking_links('[{"pub_id": "00000000-0000-0000-7e57-000000000d01", "url": null}]');
do $$ begin
  assert (select booking_url from public.pubs where id = '00000000-0000-0000-7e57-000000000d01') is null, 'gone from the site, gone from the app';
end $$;

-- Offers from pubs' websites: renewed while the page still shows them; new ones checked.
insert into public.offers (id, pub_id, kind, title, starts_on, ends_on, source, source_url, found_on) values
  ('00000000-0000-0000-7e57-00000000e001', '00000000-0000-0000-7e57-000000000d01', 'food', 'Pie and a pint for £15',
   current_date - 70, current_date - 2, 'web', 'https://bell.example/offers', current_date - 70);
update public.pubs set closed_at = now() where id = '00000000-0000-0000-7e57-000000000d03';
do $$ declare n int; begin
  n := private.renew_web_offers(array['00000000-0000-0000-7e57-00000000e001']::uuid[]);
  assert n = 1, 'renewed';
  assert (select ends_on from public.offers where id = '00000000-0000-0000-7e57-00000000e001') = current_date + 28, 'for four weeks';
  assert (select starts_on from public.offers where id = '00000000-0000-0000-7e57-00000000e001') = current_date, 'long runners restart today';
  n := private.add_web_offers('[
    {"pub_id": "00000000-0000-0000-7e57-000000000d01", "kind": "food", "title": "Ten wings for £8", "details": "Every Wednesday", "days": [3], "source_url": "https://bell.example/whats-on"},
    {"pub_id": "00000000-0000-0000-7e57-000000000d01", "kind": "pint", "title": "Bottomless brunch", "details": null, "days": [6], "source_url": "https://bell.example/brunch"},
    {"pub_id": "00000000-0000-0000-7e57-000000000d01", "kind": "food", "title": "Pie & a pint for £15", "details": null, "days": [4], "source_url": "https://bell.example/offers"},
    {"pub_id": "00000000-0000-0000-7e57-000000000d01", "kind": "food", "title": "Steak night", "details": null, "days": [9], "source_url": "https://bell.example/steak"},
    {"pub_id": "00000000-0000-0000-7e57-000000000d01", "kind": "food", "title": "Curry club", "details": null, "days": [2], "source_url": "ftp://bell.example/"},
    {"pub_id": "00000000-0000-0000-7e57-000000000d03", "kind": "food", "title": "Owl roast", "details": null, "days": [0], "source_url": "https://owl.example/"}
  ]');
  assert n = 1, format('only the good new offer goes in, got %s', n);
  assert (select ends_on - starts_on from public.offers where title = 'Ten wings for £8') = 28, 'new web offers run four weeks';
end $$;

\echo 'weekly_refresh_test: ok'
