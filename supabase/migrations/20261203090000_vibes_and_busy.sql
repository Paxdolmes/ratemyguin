-- Every pub sorted into Cosy, Lively, Sports and Traditional, so Discover's filters work before
-- anyone has rated a pub; and "How busy is it?" from drinkers.
--
-- A pub's vibes come from:
--  * its own website, read by Claude each week (read-vibes.mjs). Each vibe is backed by words
--    quoted from the page, kept in web_vibe_quotes;
--  * live sport on TV (OpenStreetMap, the owner, or two drinkers) makes it a Sports pub, and a
--    pub on the map as open since before 1945 is Traditional;
--  * drinkers: a vibe two of them picked when rating it in the last year;
--  * the atmosphere set on the pub itself.
-- Busy: the latest "How busy is it?" from a rating in the last two hours, by someone who was
-- there (a verified visit, not a rating for an earlier visit). Ratings by the pub's own staff
-- count for neither.

alter table public.pubs
  add column web_vibes text[] not null default '{}'
    check (web_vibes <@ array['Traditional', 'Cosy', 'Lively', 'Sports']::text[]),
  add column web_vibe_quotes jsonb,
  add column web_vibes_read_at timestamptz;

alter table public.ratings
  add column vibe text check (vibe in ('Traditional', 'Cosy', 'Lively', 'Sports')),
  add column busy text check (busy in ('quiet', 'steady', 'busy', 'packed'));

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
      p.web_vibes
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

-- The weekly reader's vibes for the pubs whose websites it read: [{pub_id, vibes, quotes}].
-- A pub read with none found loses any it had from its website, as the site has changed.
create function private.save_web_vibes(p_rows jsonb) returns int
language sql security definer set search_path = public as $$
  with r as (
    select (x->>'pub_id')::uuid as pub_id,
      array(select distinct v from jsonb_array_elements_text(coalesce(x->'vibes', '[]')) v
            where v in ('Traditional', 'Cosy', 'Lively', 'Sports') order by v) as vibes,
      nullif(x->'quotes', '{}'::jsonb) as quotes
    from jsonb_array_elements(p_rows) x
  ), saved as (
    update pubs p set web_vibes = r.vibes, web_vibe_quotes = r.quotes, web_vibes_read_at = now()
    from r where p.id = r.pub_id
    returning 1
  )
  select count(*)::int from saved
$$;
revoke execute on function private.save_web_vibes(jsonb) from public, anon, authenticated;
