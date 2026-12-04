-- Categories from OpenStreetMap: kept by the weekly import and added to pub_directory's vibes.
\set ON_ERROR_STOP on

-- Maptown's first load: a listed building, a pub with live music, and one the map says nothing about.
insert into private.osm_pub_import (run_id, osm_id, name, address, country, location, osm_vibes) values
  ('00000000-0000-0000-7e57-00000000bbb1', 'node/7e57901', 'The Listed Arms', '1 Map St', 'United Kingdom', 'SRID=4326;POINT(-1.6000 52.1000)', '{Traditional}'),
  ('00000000-0000-0000-7e57-00000000bbb1', 'node/7e57902', 'The Music Box', '2 Map St', 'United Kingdom', 'SRID=4326;POINT(-1.6010 52.1000)', '{Lively}'),
  ('00000000-0000-0000-7e57-00000000bbb1', 'node/7e57903', 'The Plain', '3 Map St', 'United Kingdom', 'SRID=4326;POINT(-1.6020 52.1000)', '{}');
do $$ begin
  perform private.finish_osm_import('00000000-0000-0000-7e57-00000000bbb1', 'Maptown');
  assert (select vibes from public.pub_directory where city = 'Maptown' and name = 'The Listed Arms') = '{Traditional}', 'listed is Traditional';
  assert (select vibes from public.pub_directory where city = 'Maptown' and name = 'The Music Box') = '{Lively}', 'live music is Lively';
  assert (select vibes from public.pub_directory where city = 'Maptown' and name = 'The Plain') = '{}', 'nothing recorded, nothing shown';
end $$;

-- A week later the map no longer has The Music Box's live music, and The Plain is now listed.
insert into private.osm_pub_import (run_id, osm_id, name, address, country, location, osm_vibes) values
  ('00000000-0000-0000-7e57-00000000bbb2', 'node/7e57901', 'The Listed Arms', '1 Map St', 'United Kingdom', 'SRID=4326;POINT(-1.6000 52.1000)', '{Traditional}'),
  ('00000000-0000-0000-7e57-00000000bbb2', 'node/7e57902', 'The Music Box', '2 Map St', 'United Kingdom', 'SRID=4326;POINT(-1.6010 52.1000)', '{}'),
  ('00000000-0000-0000-7e57-00000000bbb2', 'node/7e57903', 'The Plain', '3 Map St', 'United Kingdom', 'SRID=4326;POINT(-1.6020 52.1000)', '{Traditional}');
do $$ begin
  perform private.finish_osm_import('00000000-0000-0000-7e57-00000000bbb2', 'Maptown');
  assert (select vibes from public.pub_directory where city = 'Maptown' and name = 'The Music Box') = '{}', 'a tag taken off the map takes its vibe away';
  assert (select vibes from public.pub_directory where city = 'Maptown' and name = 'The Plain') = '{Traditional}', 'a new tag adds one';
  -- The pub's own website and the map are combined, each vibe once.
  update public.pubs set web_vibes = '{Cosy,Traditional}' where city = 'Maptown' and name = 'The Listed Arms';
  assert (select vibes from public.pub_directory where city = 'Maptown' and name = 'The Listed Arms') = '{Cosy,Traditional}', 'website and map';
  assert (select vibes from public.pub_directory_near(52.1, -1.6, 500) where name = 'The Listed Arms') = '{Cosy,Traditional}', 'nearby pubs too';
  begin
    update public.pubs set osm_vibes = '{Smoky}' where city = 'Maptown' and name = 'The Plain';
    assert false, 'unknown vibe accepted';
  exception when check_violation then null;
  end;
end $$;

\echo map_vibes_test: ok
