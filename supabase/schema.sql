create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Студент',
  avatar_path text,
  pet_name text not null default 'Пиксель',
  pet_emoji text not null default '🐱',
  pet_color text not null default '#f8e6c6',
  study_minutes integer not null default 60 check (study_minutes between 15 and 360),
  reminder_time time not null default '18:00',
  reminders_enabled boolean not null default false,
  last_checkin date,
  streak integer not null default 0 check (streak >= 0),
  created_at timestamptz not null default now()
);

create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 160),
  subject text not null default '',
  requirements text not null default '',
  priority text not null default 'normal' check (priority in ('low','normal','high')),
  difficulty text not null default 'Среднее' check (difficulty in ('Лёгкое','Среднее','Сложное')),
  estimated_minutes integer not null default 45 check (estimated_minutes between 5 and 10000),
  deadline date,
  status text not null default 'active' check (status in ('active','done','archived')),
  source_file_path text,
  source_file_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists tasks_owner_deadline_idx on public.tasks(user_id, deadline);

create table if not exists public.task_steps (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  task_id uuid not null references public.tasks(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 180),
  scheduled_on date not null,
  estimated_minutes integer not null default 30 check (estimated_minutes between 5 and 10000),
  position integer not null default 0,
  status text not null default 'todo' check (status in ('todo','done')),
  report_path text,
  report_feedback text,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists task_steps_owner_date_idx on public.task_steps(user_id, scheduled_on, position);

create table if not exists public.pet_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  hunger integer not null default 70 check (hunger between 0 and 100),
  mood integer not null default 72 check (mood between 0 and 100),
  energy integer not null default 56 check (energy between 0 and 100),
  xp integer not null default 0 check (xp >= 0),
  level integer not null default 1 check (level > 0),
  last_fed_on date,
  updated_at timestamptz not null default now()
);

create table if not exists public.pet_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  event_type text not null check (event_type in ('daily_checkin','step_done','feed','play')),
  detail text not null,
  reward integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists pet_events_owner_created_idx on public.pet_events(user_id, created_at desc);

alter table public.profiles enable row level security;
alter table public.tasks enable row level security;
alter table public.task_steps enable row level security;
alter table public.pet_state enable row level security;
alter table public.pet_events enable row level security;

grant select, insert, update on public.profiles to authenticated;
grant select, insert, update, delete on public.tasks to authenticated;
grant select, insert, update, delete on public.task_steps to authenticated;
grant select, insert, update on public.pet_state to authenticated;
grant select, insert on public.pet_events to authenticated;

drop policy if exists "profile owner read" on public.profiles;
create policy "profile owner read" on public.profiles for select to authenticated using ((select auth.uid()) = id);
drop policy if exists "profile owner insert" on public.profiles;
create policy "profile owner insert" on public.profiles for insert to authenticated with check ((select auth.uid()) = id);
drop policy if exists "profile owner update" on public.profiles;
create policy "profile owner update" on public.profiles for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

drop policy if exists "task owner access" on public.tasks;
create policy "task owner access" on public.tasks for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "step owner access" on public.task_steps;
create policy "step owner access" on public.task_steps for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "pet state owner access" on public.pet_state;
create policy "pet state owner access" on public.pet_state for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "pet event owner read" on public.pet_events;
create policy "pet event owner read" on public.pet_events for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "pet event owner insert" on public.pet_events;
create policy "pet event owner insert" on public.pet_events for insert to authenticated with check ((select auth.uid()) = user_id);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('assignments', 'assignments', false, 8388608, array['application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document','text/plain','text/markdown','image/jpeg','image/png','image/webp']),
  ('reports', 'reports', false, 8388608, array['image/jpeg','image/png','image/webp']),
  ('avatars', 'avatars', false, 4194304, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public=false, file_size_limit=excluded.file_size_limit, allowed_mime_types=excluded.allowed_mime_types;

drop policy if exists "private user files access" on storage.objects;
create policy "private user files access" on storage.objects for all to authenticated
using (bucket_id in ('assignments','reports','avatars') and (select auth.uid())::text = (storage.foldername(name))[1])
with check (bucket_id in ('assignments','reports','avatars') and (select auth.uid())::text = (storage.foldername(name))[1]);
