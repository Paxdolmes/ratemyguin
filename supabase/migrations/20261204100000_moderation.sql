-- Apple asks apps with user content to act on reports promptly. Photos reported by two people
-- were already hidden until someone had looked; now a rating's note reported as offensive by
-- two people is hidden too. Each morning the reports from the last day are emailed to us
-- (report-alerts.mjs, run by quality-alerts.yml), and "Remove a rating" takes one down.

alter table public.ratings add column note_hidden boolean not null default false;

-- As in 20261103150000_app_store, plus hiding the note.
create or replace function public.hide_reported_photos() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.reason in ('photo', 'offensive') and (
    select count(*) from rating_reports where rating_id = new.rating_id and reason in ('photo', 'offensive')) >= 2 then
    update ratings set photo_hidden = true where id = new.rating_id;
  end if;
  if new.reason = 'offensive' and (
    select count(*) from rating_reports where rating_id = new.rating_id and reason = 'offensive') >= 2 then
    update ratings set note_hidden = true where id = new.rating_id;
  end if;
  return new;
end $$;

-- As in 20261202100000_free_offers_and_fixes, with a hidden note left out.
create or replace view public.public_ratings with (security_invoker = false) as
select r.id, r.pub_id,
  case when r.anonymous and r.user_id is distinct from auth.uid() then null else r.user_id end as user_id,
  r.overall, r.taste, r.temperature, r.head, r.texture, r.pour, r.atmosphere, r.price_pence,
  case when r.note_hidden then null else r.note end as note,
  case when r.photo_hidden then null else r.photo_path end as photo_path, r.verification, r.rated_at,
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

-- The reports from the last day, for the morning email.
create function private.recent_reports(p_since interval default interval '1 day')
returns table (reported_at timestamptz, reason text, detail text, rating_id uuid, pub_id uuid, pub_name text,
  note text, has_photo boolean, note_hidden boolean, photo_hidden boolean, removed boolean, reports int)
language sql stable security definer set search_path = public as $$
  select rr.created_at, rr.reason, rr.detail, r.id, p.id, p.name, r.note, r.photo_path is not null,
    r.note_hidden, r.photo_hidden, r.removed,
    (select count(*)::int from rating_reports x where x.rating_id = r.id)
  from rating_reports rr
  join ratings r on r.id = rr.rating_id
  join pubs p on p.id = r.pub_id
  where rr.created_at > now() - p_since
  order by rr.created_at
$$;
revoke execute on function private.recent_reports(interval) from public, anon, authenticated;
