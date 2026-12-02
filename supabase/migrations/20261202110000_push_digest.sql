-- A weekly digest by push notification: new offers and new pubs in your city, and the best
-- pint right now. People switch it on in the app; we keep the phone's Expo push token and the
-- city to tell them about (never their location). Switching it off deletes the token, and so
-- does deleting the account.

create table public.push_tokens (
  token text primary key check (token ~ '^Expo(nent)?PushToken\[[^\]]+\]$'),
  user_id uuid not null references public.profiles (id) on delete cascade,
  city text not null default 'London' check (char_length(city) <= 60),
  platform text check (platform in ('ios', 'android')),
  created_at timestamptz not null default now()
);
create index push_tokens_user_idx on public.push_tokens (user_id);
alter table public.push_tokens enable row level security;
create policy "see your push tokens" on public.push_tokens for select using (user_id = auth.uid());
create policy "remove your push tokens" on public.push_tokens for delete using (user_id = auth.uid());

-- Switch the digest on for this phone (a phone passed to someone else moves to their account).
create function public.save_push_token(p_token text, p_city text default 'London', p_platform text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  insert into push_tokens (token, user_id, city, platform)
  values (p_token, auth.uid(), coalesce(nullif(trim(p_city), ''), 'London'), p_platform)
  on conflict (token) do update set user_id = excluded.user_id, city = excluded.city,
    platform = excluded.platform, created_at = now();
end $$;
revoke execute on function public.save_push_token(text, text, text) from public, anon;
grant execute on function public.save_push_token(text, text, text) to authenticated;

-- This week's digest for each phone, only where there is news.
create function private.weekly_digest() returns table (token text, title text, body text)
language sql stable security definer set search_path = public as $$
  with news as (
    select c.city,
      (select count(*) from offers o join pubs p on p.id = o.pub_id
       where p.city = c.city and p.closed_at is null and o.created_at > now() - interval '7 days'
         and o.ends_on >= current_date)::int as offers,
      (select count(distinct x.pub_id) from pub_changes x
       where x.city = c.city and x.kind in ('new', 'renamed', 'reopened') and x.detected_on > current_date - 7)::int as pubs,
      (select d.name from pub_directory d where d.city = c.city and d.excellence_index is not null
       order by d.excellence_index desc, d.rating_count desc limit 1) as top_pub
    from (select distinct city from push_tokens) c
  )
  select t.token, 'This week in ' || n.city,
    concat_ws(' and ',
      case when n.offers > 0 then n.offers || case when n.offers = 1 then ' new offer' else ' new offers' end end,
      case when n.pubs > 0 then n.pubs || case when n.pubs = 1 then ' new pub' else ' new pubs' end || ' on the map' end)
    || '.' || coalesce(' Best pint right now: ' || n.top_pub || '.', '')
  from push_tokens t join news n on n.city = t.city
  where n.offers > 0 or n.pubs > 0
$$;
revoke execute on function private.weekly_digest() from public, anon, authenticated;
