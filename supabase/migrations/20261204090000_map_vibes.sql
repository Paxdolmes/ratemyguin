-- Cosy, Lively, Sports and Traditional from OpenStreetMap too, so pubs whose websites say
-- nothing about them, or that have no website, can still be found by the filters. Only facts
-- the map records, never guessed from a name:
--  * a listed or historic building (heritage, listed_status, HE_ref or historic tags) is
--    Traditional;
--  * a pub mapped with live music or karaoke is Lively.
-- The weekly import keeps them in pubs.osm_vibes, and pub_directory adds them to vibes.

alter table public.pubs
  add column osm_vibes text[] not null default '{}'
    check (osm_vibes <@ array['Traditional', 'Cosy', 'Lively', 'Sports']::text[]);
alter table private.osm_pub_import add column osm_vibes text[] not null default '{}';

-- As in 20261202090000_weekly_refresh, plus osm_vibes.
create or replace function private.finish_osm_import(p_run uuid, p_city text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  in_load int;
  open_before int;
  first_load boolean;
  n_missing int;
  n_moved int := 0;
  n_renamed int := 0;
  n_reopened int := 0;
  n_added int := 0;
  n_closed int := 0;
begin
  select count(*) into in_load from private.osm_pub_import where run_id = p_run;
  select count(*) into open_before from pubs where city = p_city and osm_id is not null and closed_at is null;
  first_load := open_before = 0;
  if in_load = 0 then
    raise exception 'Nothing was loaded for %', p_city;
  end if;

  -- 1. Pubs OpenStreetMap redrew (a point traced as a building, say) come back with a new id.
  --    Keep the pub and its ratings: same name within 50 m, and its old id has gone.
  with cand as (
    select p.id, i.osm_id,
      row_number() over (partition by p.id order by st_distance(p.location, i.location)) as by_pub,
      row_number() over (partition by i.osm_id order by st_distance(p.location, i.location)) as by_osm
    from private.osm_pub_import i
    join pubs p on p.city = p_city and p.osm_id is not null and p.osm_id <> i.osm_id
      and st_dwithin(p.location, i.location, 50)
      and private.name_key(p.name) = private.name_key(i.name)
    where i.run_id = p_run
      and not exists (select 1 from pubs x where x.osm_id = i.osm_id)
      and not exists (select 1 from private.osm_pub_import j where j.run_id = p_run and j.osm_id = p.osm_id)
  )
  update pubs p set osm_id = c.osm_id from cand c where p.id = c.id and c.by_pub = 1 and c.by_osm = 1;
  get diagnostics n_moved = row_count;

  -- A load missing lots of the pubs we have is a broken download, not a wave of closures:
  -- refuse it, and the whole import (including the step above) is undone.
  select count(*) into n_missing from pubs p
  where p.city = p_city and p.osm_id is not null and p.closed_at is null
    and not exists (select 1 from private.osm_pub_import i where i.run_id = p_run and i.osm_id = p.osm_id);
  if n_missing > greatest(5, open_before * 0.1) then
    raise exception '% of the % open pubs in % are missing from this load, so it was not applied', n_missing, open_before, p_city;
  end if;

  -- 2. Log reopenings and renames (a new name is often a relaunch) before applying them.
  insert into pub_changes (pub_id, city, kind, old_name, new_name)
  select p.id, p_city, 'reopened', p.name, i.name
  from private.osm_pub_import i join pubs p on p.osm_id = i.osm_id
  where i.run_id = p_run and p.closed_at is not null;
  get diagnostics n_reopened = row_count;

  insert into pub_changes (pub_id, city, kind, old_name, new_name)
  select p.id, p_city, 'renamed', p.name, i.name
  from private.osm_pub_import i join pubs p on p.osm_id = i.osm_id
  where i.run_id = p_run and p.closed_at is null and private.name_key(p.name) <> private.name_key(i.name);
  get diagnostics n_renamed = row_count;

  -- 3. Update the pubs we have. OpenStreetMap's hours and website win, unless the pub
  --    has updated its own details in the owner area.
  update pubs p set
    name = i.name,
    address = i.address,
    neighbourhood = coalesce(i.neighbourhood, p.neighbourhood),
    location = i.location,
    opening_hours = case when p.venue_updated_at is null then coalesce(i.opening_hours, p.opening_hours) else p.opening_hours end,
    website = case when p.venue_updated_at is null then coalesce(i.website, p.website) else p.website end,
    brand = coalesce(i.brand, p.brand),
    brand_wikidata = coalesce(i.brand_wikidata, p.brand_wikidata),
    image_url = coalesce(p.image_url, i.image_url),
    osm_features = i.osm_features,
    osm_vibes = i.osm_vibes,
    opened_on = coalesce(i.opened_on, p.opened_on),
    phone = coalesce(i.phone, p.phone),
    reservation = coalesce(i.reservation, p.reservation),
    osm_seen_at = now(),
    closed_at = null
  from private.osm_pub_import i
  where i.run_id = p_run and p.osm_id = i.osm_id;

  -- 4. New pubs. On a city's first load every pub is new to us, so none are announced.
  with added as (
    insert into pubs (name, address, neighbourhood, city, country, location, osm_id, opening_hours, website,
      brand, brand_wikidata, image_url, osm_features, osm_vibes, opened_on, phone, reservation, osm_seen_at)
    select i.name, i.address, i.neighbourhood, p_city, i.country, i.location, i.osm_id, i.opening_hours, i.website,
      i.brand, i.brand_wikidata, i.image_url, i.osm_features, i.osm_vibes, i.opened_on, i.phone, i.reservation, now()
    from private.osm_pub_import i
    where i.run_id = p_run and not exists (select 1 from pubs p where p.osm_id = i.osm_id)
    on conflict (osm_id) do nothing
    returning id, name
  ), logged as (
    insert into pub_changes (pub_id, city, kind, new_name)
    select id, p_city, 'new', name from added where not first_load
    returning 1
  )
  select count(*) into n_added from added;

  -- 5. Pubs missing from this load and unseen for two weeks have closed: hidden, never deleted.
  with gone as (
    update pubs p set closed_at = now()
    where p.city = p_city and p.osm_id is not null and p.closed_at is null
      and p.osm_seen_at < now() - interval '13 days'
      and not exists (select 1 from private.osm_pub_import i where i.run_id = p_run and i.osm_id = p.osm_id)
    returning p.id, p.name
  ), logged as (
    insert into pub_changes (pub_id, city, kind, old_name)
    select id, p_city, 'closed', name from gone
    returning 1
  )
  select count(*) into n_closed from gone;

  delete from private.osm_pub_import where run_id = p_run or loaded_at < now() - interval '1 day';
  return jsonb_build_object('city', p_city, 'in_load', in_load, 'added', n_added, 'renamed', n_renamed,
    'moved', n_moved, 'closed', n_closed, 'reopened', n_reopened, 'first_load', first_load);
end $$;
revoke execute on function private.finish_osm_import(uuid, text) from public, anon, authenticated;

-- As in 20261203090000_vibes_and_busy, with the map's vibes added.
create or replace view public.pub_directory with (security_invoker = false) as
select p.id, p.name, p.address, p.neighbourhood, p.city, p.country, p.atmosphere, p.opening_hours,
  extensions.st_y(p.location::extensions.geometry) as lat,
  extensions.st_x(p.location::extensions.geometry) as lng,
  s.rating_count, s.verified_share, s.average_overall, s.pour, s.taste_temperature, s.consistency,
  s.atmosphere_service, s.value, s.median_price_pence, s.excellence_index, s.award,
  p.website, p.brand, p.logo_url, p.image_url,
  s.pint_score, s.pub_score, s.price_updated_at, s.under_review,
  f.features, p.opened_on, p.created_at as added_at,
  p.venue_note, p.lines_cleaned_on, p.accreditations, p.venue_updated_at,
  exists (select 1 from public.pub_staff st where st.pub_id = p.id and st.role in ('owner', 'manager')) as claimed,
  p.phone, p.booking_url, p.reservation,
  array(
    select distinct v from unnest(
      p.web_vibes || p.osm_vibes
      || coalesce(crowd.vibes, '{}')
      || case when p.atmosphere is not null then array[p.atmosphere] else '{}' end
      || case when 'sport' = any (f.features) then array['Sports'] else '{}' end
      || case when p.opened_on < date '1945-01-01' then array['Traditional'] else '{}' end
    ) v order by v
  ) as vibes,
  busy.busy as busy_now, busy.rated_at as busy_at
from public.pubs p join public.pub_scores s on s.pub_id = p.id
join public.pub_features f on f.pub_id = p.id
left join lateral (
  select array_agg(x.vibe) as vibes from (
    select r.vibe from public.ratings r
    where r.pub_id = p.id and r.vibe is not null and not r.removed and r.weight > 0
      and r.rated_at > now() - interval '365 days'
    group by r.vibe having count(distinct r.user_id) >= 2
  ) x
) crowd on true
left join lateral (
  select r.busy, r.rated_at from public.ratings r
  where r.pub_id = p.id and r.busy is not null and not r.removed and r.weight > 0 and r.verification <> 'none'
    and r.rated_at > now() - interval '2 hours'
    and (r.visited_on is null or r.visited_on >= current_date - 1) -- not a rating for an earlier visit
  order by r.rated_at desc limit 1
) busy on true
where p.closed_at is null;
grant select on public.pub_directory to anon, authenticated;
