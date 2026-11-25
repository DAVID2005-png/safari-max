alter table public.post_comments
  add column if not exists voice_path text;

grant insert (voice_path) on public.post_comments to authenticated;

alter table public.post_comments
  alter column body drop not null;

alter table public.post_comments
  drop constraint if exists post_comments_body_check;

alter table public.post_comments
  drop constraint if exists post_comments_body_or_voice_check;

alter table public.post_comments
  add constraint post_comments_body_or_voice_check
  check (
    char_length(coalesce(body, '')) <= 2000
    and (char_length(coalesce(body, '')) > 0 or voice_path is not null)
  );

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'post_comments_voice_path_owner_check'
      and conrelid = 'public.post_comments'::regclass
  ) then
    alter table public.post_comments
      add constraint post_comments_voice_path_owner_check
      check (voice_path is null or voice_path like (user_id::text || '/comment-audio/%'));
  end if;
end;
$$;

create table if not exists public.post_view_counts (
  post_id uuid primary key references public.posts (id) on delete cascade,
  view_count bigint not null default 0 check (view_count >= 0),
  updated_at timestamptz not null default now()
);

alter table public.post_view_counts enable row level security;
revoke all on public.post_view_counts from anon, authenticated;

drop policy if exists "Public can read view counts for published posts" on public.post_view_counts;
create policy "Public can read view counts for published posts"
on public.post_view_counts for select to anon, authenticated
using (
  exists (
    select 1
    from public.posts p
    where p.id = post_id
      and p.status = 'published'
      and public.is_account_active(p.user_id)
  )
);

grant select on public.post_view_counts to anon, authenticated;

create table if not exists public.post_viewers (
  post_id uuid not null references public.posts (id) on delete cascade,
  viewer_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, viewer_id)
);

alter table public.post_viewers enable row level security;
revoke all on public.post_viewers from anon, authenticated;

create or replace function public.record_post_view(p_post_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.is_active_user() then
    return;
  end if;

  if not exists (
    select 1
    from public.posts p
    where p.id = p_post_id
      and p.status = 'published'
      and p.user_id <> auth.uid()
      and public.is_account_active(p.user_id)
  ) then
    return;
  end if;

  insert into public.post_viewers (post_id, viewer_id)
  values (p_post_id, auth.uid())
  on conflict (post_id, viewer_id) do nothing;
  if not found then
    return;
  end if;

  insert into public.post_view_counts (post_id, view_count, updated_at)
  values (p_post_id, 1, now())
  on conflict (post_id) do update
  set view_count = public.post_view_counts.view_count + 1,
      updated_at = now();
end;
$$;

revoke all on function public.record_post_view(uuid) from public, anon, authenticated;
grant execute on function public.record_post_view(uuid) to authenticated;

drop policy if exists "Active users like published posts" on public.post_likes;
create policy "Active users like published posts"
on public.post_likes for insert to authenticated
with check (
  user_id = (select auth.uid())
  and (select public.is_active_user())
  and exists (
    select 1
    from public.posts p
    where p.id = post_id
      and p.status = 'published'
      and public.is_account_active(p.user_id)
  )
);

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'post_view_counts'
     ) then
    alter publication supabase_realtime add table public.post_view_counts;
  end if;
end;
$$;
