create table if not exists public.user_activity (
  user_id uuid primary key references auth.users (id) on delete cascade,
  last_seen_at timestamptz not null default now()
);
create index if not exists user_activity_last_seen_idx on public.user_activity (last_seen_at desc);
revoke all on public.user_activity from anon, authenticated;

do $$
begin
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'profiles'
      and column_name = 'last_seen_at'
  ) then
    execute 'insert into public.user_activity (user_id, last_seen_at)
      select id, last_seen_at from public.profiles where last_seen_at is not null
      on conflict (user_id) do update set last_seen_at = excluded.last_seen_at';
    alter table public.profiles drop column if exists last_seen_at;
  end if;
end;
$$;

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references public.profiles (id) on delete cascade,
  participant_one uuid not null references public.profiles (id) on delete cascade,
  participant_two uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (participant_one <> participant_two),
  check (created_by = participant_one or created_by = participant_two)
);

create unique index if not exists conversations_direct_pair_idx
on public.conversations (
  least(participant_one, participant_two),
  greatest(participant_one, participant_two)
);
create index if not exists conversations_participant_one_updated_idx on public.conversations (participant_one, updated_at desc);
create index if not exists conversations_participant_two_updated_idx on public.conversations (participant_two, updated_at desc);

create table if not exists public.conversation_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  sender_id uuid not null references public.profiles (id) on delete cascade,
  body text not null default '' check (char_length(body) <= 4000),
  voice_path text,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  check (char_length(btrim(body)) > 0 or voice_path is not null)
);

create index if not exists conversation_messages_feed_idx on public.conversation_messages (conversation_id, created_at desc);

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
    case when requested_username ~ '^[A-Za-z0-9._]{3,30}$' then requested_username else null end,
    case when char_length(requested_display_name) between 1 and 80 then requested_display_name else 'Utilisateur' end
  )
  on conflict (id) do nothing;

  if new.email_confirmed_at is not null and lower(new.email) = 'safarimax@gmail.com' then
    insert into public.user_roles (user_id, role)
    values (new.id, 'admin')
    on conflict (user_id, role) do nothing;
  else
    delete from public.user_roles where user_id = new.id and role = 'admin';
  end if;
  return new;
end;
$$;

create or replace function public.record_last_seen()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and account_status = 'active'
  ) then
    raise exception 'Active account not found' using errcode = '42501';
  end if;

  insert into public.user_activity (user_id, last_seen_at)
  values ((select auth.uid()), now())
  on conflict (user_id) do update set last_seen_at = excluded.last_seen_at;
end;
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

create or replace function public.touch_conversation_after_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.conversations set updated_at = now() where id = new.conversation_id;
  return new;
end;
$$;

alter table public.user_activity enable row level security;
drop policy if exists "Users and admins read private activity" on public.user_activity;
create policy "Users and admins read private activity"
on public.user_activity for select to authenticated
using (user_id = (select auth.uid()) or (select public.is_admin()));

drop trigger if exists conversations_set_updated_at on public.conversations;
create trigger conversations_set_updated_at
before update on public.conversations
for each row execute function public.set_updated_at();

drop trigger if exists conversation_message_touches_conversation on public.conversation_messages;
create trigger conversation_message_touches_conversation
after insert on public.conversation_messages
for each row execute function public.touch_conversation_after_message();

alter table public.conversations enable row level security;
alter table public.conversation_messages enable row level security;

drop policy if exists "Conversation participants can read conversations" on public.conversations;
create policy "Conversation participants can read conversations"
on public.conversations for select to authenticated
using ((select public.is_conversation_member(id)));

drop policy if exists "Users start conversations with followed accounts" on public.conversations;
create policy "Users start conversations with followed accounts"
on public.conversations for insert to authenticated
with check (
  created_by = (select auth.uid())
  and (participant_one = (select auth.uid()) or participant_two = (select auth.uid()))
  and (select public.is_active_user())
  and public.is_account_active(case when participant_one = (select auth.uid()) then participant_two else participant_one end)
  and exists (
    select 1 from public.user_follows
    where follower_id = (select auth.uid())
      and followed_id = case when participant_one = (select auth.uid()) then participant_two else participant_one end
  )
);

drop policy if exists "Conversation participants read messages" on public.conversation_messages;
create policy "Conversation participants read messages"
on public.conversation_messages for select to authenticated
using ((select public.is_conversation_member(conversation_id)));

drop policy if exists "Active participants send messages" on public.conversation_messages;
create policy "Active participants send messages"
on public.conversation_messages for insert to authenticated
with check (
  sender_id = (select auth.uid())
  and (select public.is_active_user())
  and (select public.is_conversation_member(conversation_id))
);

drop policy if exists "Recipients mark messages as read" on public.conversation_messages;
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

drop policy if exists "Senders delete their own messages" on public.conversation_messages;
create policy "Senders delete their own messages"
on public.conversation_messages for delete to authenticated
using (sender_id = (select auth.uid()));

revoke all on public.conversations, public.conversation_messages from anon, authenticated;
grant select on public.conversations, public.conversation_messages to authenticated;
grant insert (created_by, participant_one, participant_two) on public.conversations to authenticated;
grant insert (conversation_id, sender_id, body, voice_path) on public.conversation_messages to authenticated;
grant update (read_at) on public.conversation_messages to authenticated;
grant delete on public.conversation_messages to authenticated;
grant select on public.user_activity to authenticated;
grant execute on function public.record_last_seen() to authenticated;
grant execute on function public.is_conversation_member(uuid) to authenticated;
grant execute on function public.is_conversation_member_path(text) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('voice-messages', 'voice-messages', false, 20971520, array['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Conversation members read voice messages" on storage.objects;
create policy "Conversation members read voice messages"
on storage.objects for select to authenticated
using (
  bucket_id = 'voice-messages'
  and public.is_conversation_member_path((storage.foldername(name))[1])
);

drop policy if exists "Active members upload their own voice messages" on storage.objects;
create policy "Active members upload their own voice messages"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'voice-messages'
  and (storage.foldername(name))[2] = (select auth.uid())::text
  and public.is_conversation_member_path((storage.foldername(name))[1])
  and (select public.is_active_user())
);

drop policy if exists "Owners delete their own voice messages" on storage.objects;
create policy "Owners delete their own voice messages"
on storage.objects for delete to authenticated
using (
  bucket_id = 'voice-messages'
  and (storage.foldername(name))[2] = (select auth.uid())::text
);

do $$
declare
  table_name text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach table_name in array array['posts', 'post_likes', 'post_comments', 'profiles', 'user_activity', 'moderation_reports', 'conversations', 'conversation_messages'] loop
      if not exists (
        select 1 from pg_publication_tables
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
