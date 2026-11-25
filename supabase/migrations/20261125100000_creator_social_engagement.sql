alter table public.posts
  add column if not exists sound_path text;

grant insert (sound_path) on public.posts to authenticated;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'posts_sound_path_owner_check'
      and conrelid = 'public.posts'::regclass
  ) then
    alter table public.posts
      add constraint posts_sound_path_owner_check
      check (sound_path is null or sound_path like user_id::text || '/sounds/%');
  end if;
end;
$$;

create table if not exists public.post_favorites (
  user_id uuid not null references public.profiles (id) on delete cascade,
  post_id uuid not null references public.posts (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);

create index if not exists post_favorites_user_created_idx
  on public.post_favorites (user_id, created_at desc);

create table if not exists public.user_notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  actor_id uuid not null references public.profiles (id) on delete cascade,
  notification_type text not null
    check (notification_type in ('like', 'comment', 'follow', 'repost')),
  post_id uuid references public.posts (id) on delete cascade,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  check (recipient_id <> actor_id)
);

create index if not exists user_notifications_recipient_created_idx
  on public.user_notifications (recipient_id, created_at desc);
create index if not exists user_notifications_unread_idx
  on public.user_notifications (recipient_id, created_at desc)
  where read_at is null;

alter table public.post_favorites enable row level security;
alter table public.user_notifications enable row level security;

revoke all on public.post_favorites, public.user_notifications from anon, authenticated;

create policy "Users read their own favorites"
on public.post_favorites for select to authenticated
using (user_id = (select auth.uid()));

create policy "Active users save published posts"
on public.post_favorites for insert to authenticated
with check (
  user_id = (select auth.uid())
  and (select public.is_active_user())
  and exists (
    select 1 from public.posts
    where id = post_id and status = 'published'
  )
);

create policy "Users remove their own favorites"
on public.post_favorites for delete to authenticated
using (user_id = (select auth.uid()));

create policy "Users read notifications addressed to them"
on public.user_notifications for select to authenticated
using (recipient_id = (select auth.uid()));

create policy "Users mark their own notifications as read"
on public.user_notifications for update to authenticated
using (recipient_id = (select auth.uid()))
with check (recipient_id = (select auth.uid()));

grant select, insert, delete on public.post_favorites to authenticated;
grant select on public.user_notifications to authenticated;
grant update (read_at) on public.user_notifications to authenticated;

create or replace function public.create_post_activity_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  post_owner uuid;
begin
  select p.user_id into post_owner
  from public.posts p
  where p.id = new.post_id;

  if post_owner is not null and post_owner <> new.user_id then
    insert into public.user_notifications (recipient_id, actor_id, notification_type, post_id)
    values (post_owner, new.user_id, tg_argv[0], new.post_id);
  end if;
  return new;
end;
$$;

revoke all on function public.create_post_activity_notification() from public, anon, authenticated;

drop trigger if exists post_like_notification on public.post_likes;
create trigger post_like_notification
after insert on public.post_likes
for each row execute function public.create_post_activity_notification('like');

drop trigger if exists post_comment_notification on public.post_comments;
create trigger post_comment_notification
after insert on public.post_comments
for each row
when (new.status = 'published')
execute function public.create_post_activity_notification('comment');

drop trigger if exists post_repost_notification on public.post_reposts;
create trigger post_repost_notification
after insert on public.post_reposts
for each row execute function public.create_post_activity_notification('repost');

create or replace function public.create_follow_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.user_notifications (recipient_id, actor_id, notification_type)
  values (new.followed_id, new.follower_id, 'follow');
  return new;
end;
$$;

revoke all on function public.create_follow_notification() from public, anon, authenticated;

drop trigger if exists user_follow_notification on public.user_follows;
create trigger user_follow_notification
after insert on public.user_follows
for each row execute function public.create_follow_notification();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'social-media',
  'social-media',
  true,
  524288000,
  array[
    'video/mp4', 'video/webm', 'video/quicktime',
    'image/jpeg', 'image/png', 'image/webp',
    'audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/webm', 'audio/ogg', 'audio/aac'
  ]
)
on conflict (id) do update
set allowed_mime_types = excluded.allowed_mime_types;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'user_notifications'
     ) then
    alter publication supabase_realtime add table public.user_notifications;
  end if;
end;
$$;
