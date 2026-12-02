-- Offers and events are free for every claimed pub, your own anonymous pints stay in your
-- history, and a monthly price index for a pint of Guinness.

-- ── Offers and events: free for any claimed pub ────────────────────────────
-- Offers fill "Offers near me" and give pubs a reason to claim their page, so posting them no
-- longer needs the paid plan (insights, alerts, photos and featured spots still do). The limit of
-- three running offers counts only the pub's own, not ones found on its website.
drop policy "planned pubs post offers" on public.offers;
create policy "pub staff post offers" on public.offers for insert to authenticated
  with check (private.is_staff(pub_id) and source = 'pub'
              and (select count(*) from public.offers o
                   where o.pub_id = offers.pub_id and o.source = 'pub' and o.ends_on >= current_date) < 3);

drop policy "planned pubs add events" on public.pub_events;
create policy "pub staff add events" on public.pub_events for insert to authenticated
  with check (private.is_staff(pub_id)
              and (select count(*) from public.pub_events e
                   where e.pub_id = pub_events.pub_id and e.starts_at > now()) < 20);

-- ── Your anonymous pints are still yours ───────────────────────────────────
-- An anonymous rating hides its author from everyone else, but its author still sees it as
-- theirs (their history, Passport and stamps). Name and handle stay hidden either way.
create or replace view public.public_ratings with (security_invoker = false) as
select r.id, r.pub_id,
  case when r.anonymous and r.user_id is distinct from auth.uid() then null else r.user_id end as user_id,
  r.overall, r.taste, r.temperature, r.head, r.texture, r.pour, r.atmosphere, r.price_pence,
  r.note, case when r.photo_hidden then null else r.photo_path end as photo_path, r.verification, r.rated_at,
  case when r.anonymous then null else pr.display_name end as display_name,
  case when r.anonymous then null else pr.handle end as handle,
  r.anonymous,
  resp.body as reply,
  r.tags, r.visited_on
from public.ratings r
left join public.profiles pr on pr.id = r.user_id
left join public.pub_responses resp on resp.rating_id = r.id
where not r.removed and (r.anonymous or pr.is_public or r.user_id = auth.uid()
  or exists (select 1 from public.follows f where f.follower = auth.uid() and f.followee = r.user_id))
  and not exists (select 1 from public.blocks b where b.blocker = auth.uid() and b.blocked = r.user_id);
grant select on public.public_ratings to anon, authenticated;

-- ── What a pint costs ──────────────────────────────────────────────────────
-- The median price drinkers paid each month over the last year, per city. Months with fewer
-- than five prices are left out, and so are ratings that don't count (staff, removed).
create function public.price_index(p_city text default 'London')
returns table (month date, median_pence int, pints int)
language sql stable security definer set search_path = public as $$
  select date_trunc('month', r.rated_at)::date,
    round(percentile_cont(0.5) within group (order by r.price_pence))::int,
    count(*)::int
  from ratings r join pubs p on p.id = r.pub_id
  where p.city = p_city and not r.removed and r.weight > 0 and r.price_pence is not null
    and r.rated_at >= date_trunc('month', now()) - interval '11 months'
  group by 1
  having count(*) >= 5
  order by 1
$$;
grant execute on function public.price_index(text) to anon, authenticated;
