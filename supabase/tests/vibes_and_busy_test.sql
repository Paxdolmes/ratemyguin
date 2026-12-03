-- Vibes from pubs' websites, the map and drinkers; and "How busy is it?".
\set ON_ERROR_STOP on

insert into auth.users (id) values ('00000000-0000-0000-7e57-0000000000e1'), ('00000000-0000-0000-7e57-0000000000e2');
insert into public.profiles (id, handle, display_name, created_at) values
  ('00000000-0000-0000-7e57-0000000000e1', 'drinker_e1', 'Drinker One', now() - interval '1 year'),
  ('00000000-0000-0000-7e57-0000000000e2', 'drinker_e2', 'Drinker Two', now() - interval '1 year');
insert into public.pubs (id, name, address, city, country, location, osm_features, opened_on) values
  ('00000000-0000-0000-7e57-000000000e01', 'The Snug', '1 Vibe St', 'Vibeton', 'United Kingdom', 'SRID=4326;POINT(-1.6000 52.1000)', '{}', null),
  ('00000000-0000-0000-7e57-000000000e02', 'The Big Screen', '2 Vibe St', 'Vibeton', 'United Kingdom', 'SRID=4326;POINT(-1.6010 52.1000)', '{sport}', null),
  ('00000000-0000-0000-7e57-000000000e03', 'Ye Olde Vibe', '3 Vibe St', 'Vibeton', 'United Kingdom', 'SRID=4326;POINT(-1.6020 52.1000)', '{}', '1720-01-01'),
  ('00000000-0000-0000-7e57-000000000e04', 'The Unknown', '4 Vibe St', 'Vibeton', 'United Kingdom', 'SRID=4326;POINT(-1.6030 52.1000)', '{}', '2019-01-01');

-- The website reader found The Snug cosy and lively; anything else it sends is ignored.
do $$ declare n int; begin
  n := private.save_web_vibes('[{"pub_id": "00000000-0000-0000-7e57-000000000e01", "vibes": ["Lively", "Cosy", "Smoky"], "quotes": {"Cosy": "open fires all winter", "Lively": "live music every Friday"}}]');
  assert n = 1, n::text;
  assert (select vibes from public.pub_directory where id = '00000000-0000-0000-7e57-000000000e01') = '{Cosy,Lively}', 'website vibes, unknown ones dropped';
  assert (select web_vibe_quotes->>'Cosy' from public.pubs where id = '00000000-0000-0000-7e57-000000000e01') = 'open fires all winter', 'with the quotes';
  assert (select vibes from public.pub_directory where id = '00000000-0000-0000-7e57-000000000e02') = '{Sports}', 'sport on TV makes a Sports pub';
  assert (select vibes from public.pub_directory where id = '00000000-0000-0000-7e57-000000000e03') = '{Traditional}', 'open since 1720 is Traditional';
  assert (select vibes from public.pub_directory where id = '00000000-0000-0000-7e57-000000000e04') = '{}', 'nothing known, nothing guessed';
  assert (select vibes from public.pub_directory_near(52.1, -1.6, 2000) where id = '00000000-0000-0000-7e57-000000000e01') = '{Cosy,Lively}', 'pubs near me have them too';
  -- Read again a week later with nothing found: the site changed, so those go.
  n := private.save_web_vibes('[{"pub_id": "00000000-0000-0000-7e57-000000000e01", "vibes": [], "quotes": {}}]');
  assert (select vibes from public.pub_directory where id = '00000000-0000-0000-7e57-000000000e01') = '{}', 'cleared';
  assert (select web_vibe_quotes from public.pubs where id = '00000000-0000-0000-7e57-000000000e01') is null, 'quotes cleared';
end $$;

-- One drinker calling The Unknown cosy isn't enough; two are. Busy is the latest report in
-- the last two hours.
set session_replication_role = replica;
insert into public.ratings (pub_id, user_id, overall, taste, temperature, head, texture, pour, rated_at, weight, verification, vibe, busy) values
  ('00000000-0000-0000-7e57-000000000e04', '00000000-0000-0000-7e57-0000000000e1', 8, 8, 8, 8, 8, 8, now() - interval '3 hours', 1, 'gps', 'Cosy', 'packed'),
  ('00000000-0000-0000-7e57-000000000e04', '00000000-0000-0000-7e57-0000000000e2', 8, 8, 8, 8, 8, 8, now() - interval '40 minutes', 1, 'gps', null, 'quiet');
set session_replication_role = origin;
-- Someone who wasn't there, the pub's own staff (weight 0), and a rating for a visit last week
-- can't say it's packed now.
set session_replication_role = replica;
insert into public.ratings (pub_id, user_id, overall, taste, temperature, head, texture, pour, rated_at, weight, verification, busy, visited_on) values
  ('00000000-0000-0000-7e57-000000000e04', '00000000-0000-0000-7e57-0000000000e1', 8, 8, 8, 8, 8, 8, now() - interval '10 minutes', 0.4, 'none', 'packed', null),
  ('00000000-0000-0000-7e57-000000000e04', '00000000-0000-0000-7e57-0000000000e1', 8, 8, 8, 8, 8, 8, now() - interval '5 minutes', 0, 'gps', 'packed', null),
  ('00000000-0000-0000-7e57-000000000e04', '00000000-0000-0000-7e57-0000000000e2', 8, 8, 8, 8, 8, 8, now() - interval '2 minutes', 1, 'gps', 'packed', current_date - 6);
set session_replication_role = origin;
do $$ begin
  assert (select vibes from public.pub_directory where id = '00000000-0000-0000-7e57-000000000e04') = '{}', 'one drinker is not enough';
  assert (select busy_now from public.pub_directory where id = '00000000-0000-0000-7e57-000000000e04') = 'quiet', 'the latest report';
  assert (select busy_at from public.pub_directory where id = '00000000-0000-0000-7e57-000000000e04') > now() - interval '41 minutes', 'and when';
end $$;
set session_replication_role = replica;
insert into public.ratings (pub_id, user_id, overall, taste, temperature, head, texture, pour, rated_at, weight, verification, vibe) values
  ('00000000-0000-0000-7e57-000000000e04', '00000000-0000-0000-7e57-0000000000e1', 8, 8, 8, 8, 8, 8, now() - interval '20 days', 1, 'gps', 'Cosy'),
  ('00000000-0000-0000-7e57-000000000e04', '00000000-0000-0000-7e57-0000000000e2', 8, 8, 8, 8, 8, 8, now() - interval '30 days', 1, 'gps', 'Cosy');
update public.ratings set rated_at = now() - interval '5 hours' where pub_id = '00000000-0000-0000-7e57-000000000e04' and busy = 'quiet';
set session_replication_role = origin;
do $$ begin
  assert (select vibes from public.pub_directory where id = '00000000-0000-0000-7e57-000000000e04') = '{Cosy}', 'two drinkers agree';
  assert (select busy_now from public.pub_directory where id = '00000000-0000-0000-7e57-000000000e04') is null, 'old reports don''t count';
end $$;

-- Vibes and busy must be ones we know.
do $$ begin
  begin
    update public.ratings set busy = 'heaving' where pub_id = '00000000-0000-0000-7e57-000000000e04';
    assert false, 'unknown busy accepted';
  exception when check_violation then null;
  end;
  begin
    update public.pubs set web_vibes = '{Smoky}' where id = '00000000-0000-0000-7e57-000000000e04';
    assert false, 'unknown vibe accepted';
  exception when check_violation then null;
  end;
end $$;

\echo vibes_and_busy_test: ok
