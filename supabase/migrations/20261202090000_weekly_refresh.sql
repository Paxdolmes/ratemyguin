-- The weekly refresh: pubs, offers and booking links keep themselves up to date.
--  * Each week every city is reloaded from OpenStreetMap into a staging table, then
--    private.finish_osm_import() applies it in one go: new pubs are added, renamed ones
--    updated, pubs OpenStreetMap redrew keep their ratings, and pubs missing for two weeks
--    are marked closed. Closed pubs are hidden, never deleted (deleting would delete ratings).
--  * Every change is logged in pub_changes, which feeds "New on the map".
--  * Phone numbers and whether a pub takes bookings come from OpenStreetMap; booking links
--    from the pub's own website, unless the pub sets its own in the owner area.
--  * Offers found on pubs' websites are renewed each week while the page still shows them,
--    and new ones read from the pages are added with private.add_web_offers().

-- ── Pubs: when we last saw them, closures, phone and booking ───────────────
alter table public.pubs
  add column osm_seen_at timestamptz,
  add column closed_at timestamptz,
  add column phone text check (char_length(phone) <= 40),
  add column reservation text check (reservation in ('yes', 'no', 'required', 'recommended')),
  add column booking_url text check (booking_url ~ '^https?://' and char_length(booking_url) <= 500),
  add column booking_url_source text check (booking_url_source in ('website', 'owner'));

-- Every pub loaded so far counts as seen now, so closures start counting from today.
update public.pubs set osm_seen_at = now() where osm_id is not null;

-- Names compared loosely: "The King's Arms" and "Kings Arms" are the same pub, and
-- "Pie & a pint" the same offer as "Pie and a pint".
create function private.name_key(p text) returns text language sql immutable as $$
  select regexp_replace(regexp_replace(replace(lower(p), '&', ' and '), '^\s*the\s+', ''), '[^a-z0-9]+', '', 'g')
$$;

create table public.pub_changes (
  id bigint generated always as identity primary key,
  pub_id uuid not null references public.pubs (id) on delete cascade,
  city text not null,
  kind text not null check (kind in ('new', 'renamed', 'closed', 'reopened')),
  old_name text,
  new_name text,
  detected_on date not null default current_date
);
create index pub_changes_recent_idx on public.pub_changes (city, detected_on desc);
alter table public.pub_changes enable row level security;
create policy "pub changes are public" on public.pub_changes for select using (true);

-- ── The weekly import ──────────────────────────────────────────────────────
create table private.osm_pub_import (
  run_id uuid not null,
  osm_id text not null,
  name text not null,
  address text not null,
  neighbourhood text,
  country text not null,
  location extensions.geography(point, 4326) not null,
  opening_hours text,
  website text,
  brand text,
  brand_wikidata text,
  image_url text,
  osm_features text[] not null default '{}',
  opened_on date,
  phone text,
  reservation text,
  loaded_at timestamptz not null default now(),
  primary key (run_id, osm_id)
);
revoke all on private.osm_pub_import from public, anon, authenticated;

create function private.finish_osm_import(p_run uuid, p_city text) returns jsonb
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
      brand, brand_wikidata, image_url, osm_features, opened_on, phone, reservation, osm_seen_at)
    select i.name, i.address, i.neighbourhood, p_city, i.country, i.location, i.osm_id, i.opening_hours, i.website,
      i.brand, i.brand_wikidata, i.image_url, i.osm_features, i.opened_on, i.phone, i.reservation, now()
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
revoke execute on function private.name_key(text) from public, anon, authenticated;

-- ── Closed pubs are hidden everywhere pubs are listed ──────────────────────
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
  p.phone, p.booking_url, p.reservation
from public.pubs p join public.pub_scores s on s.pub_id = p.id
join public.pub_features f on f.pub_id = p.id
where p.closed_at is null;
grant select on public.pub_directory to anon, authenticated;

create or replace function public.offers_near(p_lat double precision, p_lng double precision, p_metres int default 3000)
returns table (id uuid, pub_id uuid, pub_name text, neighbourhood text, kind text, title text, details text,
               days smallint[], ends_on date, metres int, lat double precision, lng double precision,
               source text, source_url text, found_on date, today boolean)
language sql stable set search_path = public, extensions as $$
  select o.id, p.id, p.name, p.neighbourhood, o.kind, o.title, o.details, o.days, o.ends_on,
    round(st_distance(p.location, st_point(p_lng, p_lat)::geography))::int,
    st_y(p.location::geometry), st_x(p.location::geometry), o.source, o.source_url, o.found_on,
    extract(dow from (now() at time zone 'Europe/London'))::smallint = any (o.days)
  from offers o join pubs p on p.id = o.pub_id
  where current_date between o.starts_on and o.ends_on
    and p.closed_at is null
    and st_dwithin(p.location, st_point(p_lng, p_lat)::geography, least(p_metres, 20000))
  order by 16 desc, (o.source = 'web'), p.location <-> st_point(p_lng, p_lat)::geography
  limit 80
$$;
grant execute on function public.offers_near(double precision, double precision, int) to anon, authenticated;

-- Closed pubs, so old links to them (Passport stamps, a shared link) can still say what happened.
create view public.closed_pubs with (security_invoker = false) as
select p.id, p.name, p.address, p.neighbourhood, p.city, p.country,
  extensions.st_y(p.location::extensions.geometry) as lat,
  extensions.st_x(p.location::extensions.geometry) as lng,
  p.closed_at
from public.pubs p
where p.closed_at is not null;
grant select on public.closed_pubs to anon, authenticated;

create function public.ratings_refuse_closed_pubs() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from pubs where id = new.pub_id and closed_at is not null) then
    raise exception 'This pub has closed.' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger ratings_refuse_closed_pubs before insert on public.ratings
  for each row execute function public.ratings_refuse_closed_pubs();

-- ── New on the map ─────────────────────────────────────────────────────────
-- Pubs that appeared, reopened or changed name in the last few weeks, newest first.
create function public.new_on_the_map(p_city text default 'London', p_weeks int default 8)
returns table (pub_id uuid, name text, neighbourhood text, kind text, old_name text, detected_on date,
               lat double precision, lng double precision)
language sql stable security definer set search_path = public as $$
  select * from (
    select distinct on (c.pub_id) c.pub_id, d.name, d.neighbourhood, c.kind, c.old_name, c.detected_on, d.lat, d.lng
    from pub_changes c join pub_directory d on d.id = c.pub_id
    where c.city = p_city and c.kind in ('new', 'renamed', 'reopened')
      and c.detected_on > current_date - least(greatest(p_weeks, 1), 26) * 7
    order by c.pub_id, c.detected_on desc, c.id desc
  ) x
  order by detected_on desc, name
  limit 60
$$;
grant execute on function public.new_on_the_map(text, int) to anon, authenticated;

-- ── Booking links ──────────────────────────────────────────────────────────
-- A pub's owner or manager sets (or clears) its booking link. Cleared, it goes back to
-- the link found on the pub's website, if any, at the next weekly refresh.
create function public.set_pub_booking_url(p_pub uuid, p_url text) returns void
language plpgsql security definer set search_path = public as $$
declare u text := nullif(trim(p_url), '');
begin
  if not exists (select 1 from pub_staff where pub_id = p_pub and user_id = auth.uid() and role in ('owner', 'manager')) then
    raise exception 'Only this pub''s owner or manager can change its booking link' using errcode = '42501';
  end if;
  if u is not null and (u !~ '^https?://[^\s]+$' or char_length(u) > 500) then
    raise exception 'Use a full web address, starting with https://' using errcode = '22023';
  end if;
  update pubs set booking_url = u, booking_url_source = case when u is null then null else 'owner' end where id = p_pub;
end $$;
revoke execute on function public.set_pub_booking_url(uuid, text) from public, anon;
grant execute on function public.set_pub_booking_url(uuid, text) to authenticated;

-- Booking links found on pubs' own websites by the weekly job: [{pub_id, url}], url null when
-- the site no longer has one. A link the pub set itself is never replaced.
create function private.save_booking_links(p_rows jsonb) returns int
language sql security definer set search_path = public as $$
  with r as (
    select (x->>'pub_id')::uuid as pub_id, nullif(x->>'url', '') as url from jsonb_array_elements(p_rows) x
  ), changed as (
    update pubs p set booking_url = r.url, booking_url_source = case when r.url is null then null else 'website' end
    from r
    where p.id = r.pub_id and p.booking_url_source is distinct from 'owner' and p.booking_url is distinct from r.url
      and (r.url is null or (r.url ~ '^https?://[^\s]+$' and char_length(r.url) <= 500))
    returning 1
  )
  select count(*)::int from changed
$$;
revoke execute on function private.save_booking_links(jsonb) from public, anon, authenticated;

-- ── Offers found on pubs' websites ─────────────────────────────────────────
alter table public.offers add column checked_on date;

-- The weekly check found these offers still on the pub's page: they run for four more weeks.
-- (An offer runs at most 90 days from its start, so a long-running one restarts today.)
create function private.renew_web_offers(p_ids uuid[]) returns int
language sql security definer set search_path = public as $$
  with renewed as (
    update offers set checked_on = current_date, ends_on = current_date + 28,
      starts_on = case when current_date + 28 > starts_on + 90 then current_date else starts_on end
    where id = any (p_ids) and source = 'web'
    returning 1
  )
  select count(*)::int from renewed
$$;
revoke execute on function private.renew_web_offers(uuid[]) from public, anon, authenticated;

-- New offers read from pubs' websites: [{pub_id, kind, title, details, days, source_url}].
-- Skips anything that breaks the offer rules, closed pubs and offers the pub already has.
create function private.add_web_offers(p_rows jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare
  n int := 0;
  r record;
begin
  for r in select * from jsonb_to_recordset(p_rows)
    as x(pub_id uuid, kind text, title text, details text, days smallint[], source_url text)
  loop
    begin
      insert into offers (pub_id, kind, title, details, days, starts_on, ends_on, source, source_url, found_on, checked_on)
      select r.pub_id, r.kind, trim(r.title), nullif(trim(r.details), ''), r.days, current_date, current_date + 28,
        'web', r.source_url, current_date, current_date
      where exists (select 1 from pubs p where p.id = r.pub_id and p.closed_at is null)
        and not exists (select 1 from offers o where o.pub_id = r.pub_id
                        and private.name_key(o.title) = private.name_key(r.title) and o.ends_on >= current_date - 56);
      if found then n := n + 1; end if;
    exception when check_violation or not_null_violation or foreign_key_violation or invalid_text_representation then
      null; -- an offer that breaks a rule is skipped, the rest still go in
    end;
  end loop;
  return n;
end $$;
revoke execute on function private.add_web_offers(jsonb) from public, anon, authenticated;
