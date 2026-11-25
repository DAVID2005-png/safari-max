create extension if not exists pgcrypto with schema extensions;

create type public.account_status as enum ('active', 'suspended', 'deleted');
create type public.post_status as enum ('published', 'hidden', 'removed');
create type public.media_kind as enum ('video', 'image');
create type public.report_status as enum ('pending', 'reviewed', 'dismissed');

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text unique check (username is null or username ~ '^[A-Za-z0-9._]{3,30}$'),
  display_name text not null default 'Utilisateur' check (char_length(display_name) between 1 and 80),
  bio text not null default '' check (char_length(bio) <= 500),
  avatar_path text,
  account_status public.account_status not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.user_roles (
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('admin')),
  created_at timestamptz not null default now(),
  primary key (user_id, role)
);

create table public.user_activity (
  user_id uuid primary key references auth.users (id) on delete cascade,
  last_seen_at timestamptz not null default now()
);

create table public.posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  caption text not null default '' check (char_length(caption) <= 2200),
  media_path text not null,
  media_kind public.media_kind not null,
  duration_seconds numeric(10,2) check (duration_seconds is null or duration_seconds >= 0),
  sound_title text check (sound_title is null or char_length(sound_title) <= 160),
  sound_artist text check (sound_artist is null or char_length(sound_artist) <= 160),
  filter_name text check (filter_name is null or char_length(filter_name) <= 80),
  status public.post_status not null default 'published',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.user_follows (
  follower_id uuid not null references public.profiles (id) on delete cascade,
  followed_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, followed_id),
  check (follower_id <> followed_id)
);

create table public.post_likes (
  user_id uuid not null references public.profiles (id) on delete cascade,
  post_id uuid not null references public.posts (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);

create table public.post_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  parent_id uuid references public.post_comments (id) on delete cascade,
  body text not null check (char_length(body) between 1 and 2000),
  status public.post_status not null default 'published',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.post_reposts (
  user_id uuid not null references public.profiles (id) on delete cascade,
  post_id uuid not null references public.posts (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);

create table public.post_shares (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  post_id uuid not null references public.posts (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references public.profiles (id) on delete cascade,
  participant_one uuid not null references public.profiles (id) on delete cascade,
  participant_two uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (participant_one <> participant_two),
  check (created_by = participant_one or created_by = participant_two)
);

create unique index conversations_direct_pair_idx
on public.conversations (
  least(participant_one, participant_two),
  greatest(participant_one, participant_two)
);
create index conversations_participant_one_updated_idx on public.conversations (participant_one, updated_at desc);
create index conversations_participant_two_updated_idx on public.conversations (participant_two, updated_at desc);

create table public.conversation_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  sender_id uuid not null references public.profiles (id) on delete cascade,
  body text not null default '' check (char_length(body) <= 4000),
  voice_path text,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  check (char_length(btrim(body)) > 0 or voice_path is not null)
);

create table public.moderation_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles (id) on delete cascade,
  post_id uuid references public.posts (id) on delete cascade,
  reported_user_id uuid references public.profiles (id) on delete cascade,
  reason text not null check (char_length(reason) between 3 and 1000),
  status public.report_status not null default 'pending',
  resolution text check (resolution is null or char_length(resolution) <= 1000),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  check (post_id is not null or reported_user_id is not null)
);

create table public.moderation_actions (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references auth.users (id),
  target_user_id uuid references auth.users (id) on delete set null,
  post_id uuid references public.posts (id) on delete set null,
  action text not null check (action in ('suspend_account', 'restore_account', 'delete_account_content', 'hide_post', 'restore_post', 'remove_post')),
  reason text not null check (char_length(reason) between 3 and 1000),
  created_at timestamptz not null default now()
);

create index posts_feed_idx on public.posts (created_at desc) where status = 'published';
create index posts_user_created_idx on public.posts (user_id, created_at desc);
create index user_activity_last_seen_idx on public.user_activity (last_seen_at desc);
create index post_comments_post_created_idx on public.post_comments (post_id, created_at desc) where status = 'published';
create index user_follows_followed_idx on public.user_follows (followed_id, created_at desc);
create index moderation_reports_pending_idx on public.moderation_reports (created_at desc) where status = 'pending';
create index conversation_messages_feed_idx on public.conversation_messages (conversation_id, created_at desc);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function public.set_updated_at();

create trigger posts_set_updated_at
before update on public.posts
for each row execute function public.set_updated_at();

create trigger comments_set_updated_at
before update on public.post_comments
for each row execute function public.set_updated_at();

create trigger conversations_set_updated_at
before update on public.conversations
for each row execute function public.set_updated_at();

create or replace function public.touch_conversation_after_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.conversations
  set updated_at = now()
  where id = new.conversation_id;
  return new;
end;
$$;

create trigger conversation_message_touches_conversation
after insert on public.conversation_messages
for each row execute function public.touch_conversation_after_message();

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.user_roles
    where user_id = (select auth.uid())
      and role = 'admin'
  );
$$;

create or replace function public.is_active_user()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles
    where id = (select auth.uid())
      and account_status = 'active'
  );
$$;

create or replace function public.record_last_seen()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1
    from public.profiles
    where id = (select auth.uid())
      and account_status = 'active'
  ) then
    raise exception 'Active account not found' using errcode = '42501';
  end if;

  insert into public.user_activity (user_id, last_seen_at)
  values ((select auth.uid()), now())
  on conflict (user_id) do update
  set last_seen_at = excluded.last_seen_at;
end;
$$;

create or replace function public.is_account_active(target_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles
    where id = target_user_id
      and account_status = 'active'
  );
$$;

create or replace function public.is_conversation_member(target_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.conversations
    where id = target_conversation_id
      and ((select auth.uid()) = participant_one or (select auth.uid()) = participant_two)
      and (select public.is_active_user())
  );
$$;

create or replace function public.is_conversation_member_path(target_path text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if target_path is null
     or target_path !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  return public.is_conversation_member(target_path::uuid);
end;
$$;

create or replace function public.handle_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  requested_username text := new.raw_user_meta_data ->> 'username';
  requested_display_name text := nullif(btrim(new.raw_user_meta_data ->> 'display_name'), '');
begin
  insert into public.profiles (id, username, display_name)
  values (
    new.id,
    case
      when requested_username ~ '^[A-Za-z0-9._]{3,30}$' then requested_username
      else null
    end,
    case
      when char_length(requested_display_name) between 1 and 80 then requested_display_name
      else 'Utilisateur'
    end
  )
  on conflict (id) do nothing;

  if new.email_confirmed_at is not null
     and lower(new.email) = 'safarimax@gmail.com' then
    insert into public.user_roles (user_id, role)
    values (new.id, 'admin')
    on conflict (user_id, role) do nothing;
  else
    delete from public.user_roles
    where user_id = new.id and role = 'admin';
  end if;

  return new;
end;
$$;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_auth_user();

create trigger on_auth_user_email_confirmed
after update of email, email_confirmed_at on auth.users
for each row execute function public.handle_auth_user();

insert into public.profiles (id)
select id from auth.users
on conflict (id) do nothing;

insert into public.user_roles (user_id, role)
select id, 'admin'
from auth.users
where email_confirmed_at is not null
  and lower(email) = 'safarimax@gmail.com'
on conflict (user_id, role) do nothing;

do $$
declare
  table_name text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach table_name in array array['posts', 'post_likes', 'post_comments', 'profiles', 'user_activity', 'moderation_reports', 'conversations', 'conversation_messages'] loop
      if not exists (
        select 1
        from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = table_name
      ) then
        execute format('alter publication supabase_realtime add table public.%I', table_name);
      end if;
    end loop;
  end if;
end;
$$;

create or replace function public.admin_set_account_status(
  target_user_id uuid,
  next_status public.account_status,
  action_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  if next_status = 'deleted' then
    raise exception 'Use the protected account-deletion service for permanent deletion';
  end if;
  if char_length(action_reason) not between 3 and 1000 then
    raise exception 'A moderation reason between 3 and 1000 characters is required';
  end if;

  update public.profiles
  set account_status = next_status
  where id = target_user_id;

  if not found then
    raise exception 'Account not found';
  end if;

  insert into public.moderation_actions (admin_id, target_user_id, action, reason)
  values (
    (select auth.uid()),
    target_user_id,
    case when next_status = 'suspended' then 'suspend_account' else 'restore_account' end,
    action_reason
  );
end;
$$;

create or replace function public.admin_moderate_post(
  target_post_id uuid,
  next_status public.post_status,
  action_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;
  if char_length(action_reason) not between 3 and 1000 then
    raise exception 'A moderation reason between 3 and 1000 characters is required';
  end if;

  update public.posts
  set status = next_status
  where id = target_post_id;

  if not found then
    raise exception 'Post not found';
  end if;

  insert into public.moderation_actions (admin_id, post_id, action, reason)
  values (
    (select auth.uid()),
    target_post_id,
    case next_status
      when 'hidden' then 'hide_post'
      when 'removed' then 'remove_post'
      else 'restore_post'
    end,
    action_reason
  );
end;
$$;

alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.user_activity enable row level security;
alter table public.posts enable row level security;
alter table public.user_follows enable row level security;
alter table public.post_likes enable row level security;
alter table public.post_comments enable row level security;
alter table public.post_reposts enable row level security;
alter table public.post_shares enable row level security;
alter table public.conversations enable row level security;
alter table public.conversation_messages enable row level security;
alter table public.moderation_reports enable row level security;
alter table public.moderation_actions enable row level security;

create policy "Profiles are publicly readable"
on public.profiles for select to anon, authenticated
using (true);

create policy "Users update their own profile"
on public.profiles for update to authenticated
using (id = (select auth.uid()) and account_status = 'active')
with check (id = (select auth.uid()) and account_status = 'active');

create policy "Admins manage profiles"
on public.profiles for all to authenticated
using ((select public.is_admin()))
with check ((select public.is_admin()));

create policy "Users can read their own role"
on public.user_roles for select to authenticated
using (user_id = (select auth.uid()));

create policy "Admins can read roles"
on public.user_roles for select to authenticated
using ((select public.is_admin()));

create policy "Users and admins read private activity"
on public.user_activity for select to authenticated
using (user_id = (select auth.uid()) or (select public.is_admin()));

create policy "Published posts are visible"
on public.posts for select to anon, authenticated
using (
  (status = 'published' and public.is_account_active(user_id))
  or user_id = (select auth.uid())
  or (select public.is_admin())
);

create policy "Active users publish posts"
on public.posts for insert to authenticated
with check (
  user_id = (select auth.uid())
  and (select public.is_active_user())
);

create policy "Owners edit their published posts"
on public.posts for update to authenticated
using (user_id = (select auth.uid()) and status = 'published')
with check (user_id = (select auth.uid()) and status = 'published');

create policy "Admins manage posts"
on public.posts for all to authenticated
using ((select public.is_admin()))
with check ((select public.is_admin()));

create policy "Users delete their own posts"
on public.posts for delete to authenticated
using (user_id = (select auth.uid()));

create policy "Follows are publicly readable"
on public.user_follows for select to anon, authenticated
using (true);

create policy "Active users follow active accounts"
on public.user_follows for insert to authenticated
with check (
  follower_id = (select auth.uid())
  and (select public.is_active_user())
  and public.is_account_active(followed_id)
);

create policy "Users unfollow themselves"
on public.user_follows for delete to authenticated
using (follower_id = (select auth.uid()) or (select public.is_admin()));

create policy "Likes are publicly readable"
on public.post_likes for select to anon, authenticated
using (true);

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

create policy "Users remove their own likes"
on public.post_likes for delete to authenticated
using (user_id = (select auth.uid()) or (select public.is_admin()));

create policy "Published comments are visible"
on public.post_comments for select to anon, authenticated
using (
  (status = 'published' and exists (
    select 1 from public.posts
    where id = post_id and status = 'published' and public.is_account_active(user_id)
  ))
  or user_id = (select auth.uid())
  or (select public.is_admin())
);

create policy "Active users comment on published posts"
on public.post_comments for insert to authenticated
with check (
  user_id = (select auth.uid())
  and (select public.is_active_user())
  and exists (select 1 from public.posts where id = post_id and status = 'published')
);

create policy "Owners edit their published comments"
on public.post_comments for update to authenticated
using (user_id = (select auth.uid()) and status = 'published')
with check (user_id = (select auth.uid()) and status = 'published');

create policy "Admins manage comments"
on public.post_comments for all to authenticated
using ((select public.is_admin()))
with check ((select public.is_admin()));

create policy "Owners delete their comments"
on public.post_comments for delete to authenticated
using (user_id = (select auth.uid()));

create policy "Reposts are publicly readable"
on public.post_reposts for select to anon, authenticated
using (true);

create policy "Active users repost published posts"
on public.post_reposts for insert to authenticated
with check (
  user_id = (select auth.uid())
  and (select public.is_active_user())
  and exists (select 1 from public.posts where id = post_id and status = 'published')
);

create policy "Users undo their own reposts"
on public.post_reposts for delete to authenticated
using (user_id = (select auth.uid()) or (select public.is_admin()));

create policy "Share counts are publicly readable"
on public.post_shares for select to anon, authenticated
using (true);

create policy "Active users record shares"
on public.post_shares for insert to authenticated
with check (
  user_id = (select auth.uid())
  and (select public.is_active_user())
  and exists (select 1 from public.posts where id = post_id and status = 'published')
);

create policy "Conversation participants can read conversations"
on public.conversations for select to authenticated
using ((select public.is_conversation_member(id)));

create policy "Users start conversations with followed accounts"
on public.conversations for insert to authenticated
with check (
  created_by = (select auth.uid())
  and (participant_one = (select auth.uid()) or participant_two = (select auth.uid()))
  and (select public.is_active_user())
  and exists (
    select 1
    from public.user_follows
    where follower_id = (select auth.uid())
      and followed_id = case
        when participant_one = (select auth.uid()) then participant_two
        else participant_one
      end
  )
);

create policy "Conversation participants read messages"
on public.conversation_messages for select to authenticated
using ((select public.is_conversation_member(conversation_id)));

create policy "Active participants send messages"
on public.conversation_messages for insert to authenticated
with check (
  sender_id = (select auth.uid())
  and (select public.is_active_user())
  and (select public.is_conversation_member(conversation_id))
);

create policy "Recipients mark messages as read"
on public.conversation_messages for update to authenticated
using (
  sender_id <> (select auth.uid())
  and read_at is null
  and (select public.is_conversation_member(conversation_id))
)
with check (
  sender_id <> (select auth.uid())
  and read_at is not null
  and (select public.is_conversation_member(conversation_id))
);

create policy "Senders delete their own messages"
on public.conversation_messages for delete to authenticated
using (sender_id = (select auth.uid()));

create policy "Users read their own reports"
on public.moderation_reports for select to authenticated
using (reporter_id = (select auth.uid()) or (select public.is_admin()));

create policy "Active users submit reports"
on public.moderation_reports for insert to authenticated
with check (
  reporter_id = (select auth.uid())
  and (select public.is_active_user())
);

create policy "Admins update reports"
on public.moderation_reports for update to authenticated
using ((select public.is_admin()))
with check ((select public.is_admin()));

create policy "Admins read moderation history"
on public.moderation_actions for select to authenticated
using ((select public.is_admin()));

create policy "Admins manage moderation history"
on public.moderation_actions for all to authenticated
using ((select public.is_admin()))
with check ((select public.is_admin()));

revoke all on public.profiles, public.user_roles, public.posts, public.user_follows,
  public.post_likes, public.post_comments, public.post_reposts, public.post_shares,
  public.user_activity, public.conversations, public.conversation_messages,
  public.moderation_reports, public.moderation_actions
from anon, authenticated;

grant select on public.profiles, public.posts, public.user_follows, public.post_likes,
  public.post_comments, public.post_reposts, public.post_shares
to anon, authenticated;
grant select on public.conversations, public.conversation_messages to authenticated;
grant update (username, display_name, bio, avatar_path) on public.profiles to authenticated;
grant select on public.user_roles, public.moderation_reports, public.moderation_actions to authenticated;
grant select on public.user_activity to authenticated;
grant insert (user_id, caption, media_path, media_kind, duration_seconds, sound_title, sound_artist, filter_name)
  on public.posts to authenticated;
grant update (caption, media_path, media_kind, duration_seconds, sound_title, sound_artist, filter_name)
  on public.posts to authenticated;
grant delete on public.posts to authenticated;
grant insert (follower_id, followed_id) on public.user_follows to authenticated;
grant delete on public.user_follows to authenticated;
grant insert (user_id, post_id) on public.post_likes to authenticated;
grant delete on public.post_likes to authenticated;
grant insert (post_id, user_id, parent_id, body) on public.post_comments to authenticated;
grant update (body) on public.post_comments to authenticated;
grant delete on public.post_comments to authenticated;
grant insert (user_id, post_id) on public.post_reposts to authenticated;
grant delete on public.post_reposts to authenticated;
grant insert (user_id, post_id) on public.post_shares to authenticated;
grant insert (created_by, participant_one, participant_two) on public.conversations to authenticated;
grant insert (conversation_id, sender_id, body, voice_path) on public.conversation_messages to authenticated;
grant update (read_at) on public.conversation_messages to authenticated;
grant delete on public.conversation_messages to authenticated;
grant insert (reporter_id, post_id, reported_user_id, reason) on public.moderation_reports to authenticated;
grant update (status, resolution, resolved_at) on public.moderation_reports to authenticated;
grant execute on function public.is_admin(), public.is_account_active(uuid) to anon, authenticated;
grant execute on function public.is_active_user() to authenticated;
grant execute on function public.is_conversation_member(uuid) to authenticated;
grant execute on function public.is_conversation_member_path(text) to authenticated;
grant execute on function public.record_last_seen() to authenticated;
grant execute on function public.admin_set_account_status(uuid, public.account_status, text) to authenticated;
grant execute on function public.admin_moderate_post(uuid, public.post_status, text) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'social-media',
  'social-media',
  true,
  524288000,
  array['video/mp4', 'video/webm', 'video/quicktime', 'image/jpeg', 'image/png', 'image/webp', 'audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/webm']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('voice-messages', 'voice-messages', false, 20971520, array['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create policy "Conversation members read voice messages"
on storage.objects for select to authenticated
using (
  bucket_id = 'voice-messages'
  and public.is_conversation_member_path((storage.foldername(name))[1])
);

create policy "Active members upload their own voice messages"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'voice-messages'
  and (storage.foldername(name))[2] = (select auth.uid())::text
  and public.is_conversation_member_path((storage.foldername(name))[1])
  and (select public.is_active_user())
);

create policy "Owners delete their own voice messages"
on storage.objects for delete to authenticated
using (
  bucket_id = 'voice-messages'
  and (storage.foldername(name))[2] = (select auth.uid())::text
);

create policy "Authenticated users upload their own social media"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'social-media'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and (select public.is_active_user())
);

create policy "Owners and admins update social media"
on storage.objects for update to authenticated
using (
  bucket_id = 'social-media'
  and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or (select public.is_admin())
  )
)
with check (
  bucket_id = 'social-media'
  and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or (select public.is_admin())
  )
);

create policy "Owners and admins delete social media"
on storage.objects for delete to authenticated
using (
  bucket_id = 'social-media'
  and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or (select public.is_admin())
  )
);

create policy "Authenticated users upload their own avatars"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'avatars'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and (select public.is_active_user())
);

create policy "Owners and admins update avatars"
on storage.objects for update to authenticated
using (
  bucket_id = 'avatars'
  and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or (select public.is_admin())
  )
)
with check (
  bucket_id = 'avatars'
  and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or (select public.is_admin())
  )
);

create policy "Owners and admins delete avatars"
on storage.objects for delete to authenticated
using (
  bucket_id = 'avatars'
  and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or (select public.is_admin())
  )
);
