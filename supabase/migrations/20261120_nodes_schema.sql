-- Curi nodes schema (2026-11-20 redesign), captured from the live
-- database by read-only introspection on 2026-12-11 so the repo and
-- production agree again. The redesign replaced the
-- courses/sections/lessons model (20261103_curi_init.sql) with a pure
-- prerequisite graph:
--
--   nodes          every unit of content; is_goal = entry point
--   node_prereqs   edge node_id -> prereq_id means "node_id depends on
--                  prereq_id" (learn the prereq first); cycles rejected
--                  by trigger; publish is per-node
--   node_progress  self-marked done, global per node; goal_id records
--                  the goal being pursued when last touched
--   profiles       one row per auth user; is_creator gates node insert
--
-- Content stays jsonb {version:1, blocks:[video|markdown|quiz|
-- whiteboard|references]}. Nothing locks a learner out: prerequisites
-- are a suggested path only.
--
-- WARNING: applying this to a database that still has the old tables
-- drops them (that is what the redesign did in production).

create extension if not exists "pgcrypto";

-- Drop the pre-redesign tables -------------------------------------------
drop table if exists public.lesson_progress cascade;
drop table if exists public.lessons cascade;
drop table if exists public.section_dependencies cascade;
drop table if exists public.sections cascade;
drop table if exists public.courses cascade;

-- Tables ------------------------------------------------------------------

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text check (display_name is null or char_length(display_name) <= 200),
  is_creator boolean not null default false,
  created_at timestamptz not null default now()
);
-- If profiles came from the init migration, add the length check.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_display_name_length'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_display_name_length
      check (display_name is null or char_length(display_name) <= 200);
  end if;
end $$;

create table if not exists public.nodes (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  summary text check (summary is null or char_length(summary) <= 500),
  content jsonb not null default '{"blocks": [], "version": 1}'::jsonb,
  published boolean not null default false,
  is_goal boolean not null default false,
  creator_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.node_prereqs (
  node_id uuid not null references public.nodes (id) on delete cascade,
  prereq_id uuid not null references public.nodes (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (node_id, prereq_id),
  check (node_id <> prereq_id)
);

create table if not exists public.node_progress (
  user_id uuid not null references auth.users (id) on delete cascade,
  node_id uuid not null references public.nodes (id) on delete cascade,
  done boolean not null default false,
  goal_id uuid references public.nodes (id) on delete set null,
  last_viewed_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, node_id)
);

create index if not exists idx_nodes_creator
  on public.nodes (creator_id, updated_at desc);
create index if not exists idx_nodes_goals
  on public.nodes (updated_at desc) where (is_goal and published);
create index if not exists idx_nodes_published_title
  on public.nodes (title) where published;
create index if not exists idx_prereqs_prereq
  on public.node_prereqs (prereq_id);
create index if not exists idx_progress_recent
  on public.node_progress (user_id, last_viewed_at desc);

-- Functions ----------------------------------------------------------------

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create or replace function public.node_visible(nid uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select exists (
    select 1 from public.nodes n
    where n.id = nid and (n.published or n.creator_id = auth.uid())
  );
$$;

create or replace function public.node_owned(nid uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select exists (select 1 from public.nodes n where n.id = nid and n.creator_id = auth.uid());
$$;

create or replace function public.check_prereq_loop()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if exists (
    with recursive up(id) as (
      select new.prereq_id
      union
      select p.prereq_id from public.node_prereqs p join up on p.node_id = up.id
    )
    select 1 from up where up.id = new.node_id
  ) then
    raise exception 'That would make a loop: the node you picked already depends on this one.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

-- Auto-create a profile row on signup; never fail the signup.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  begin
    insert into public.profiles (id, display_name)
    values (new.id, left(coalesce(new.raw_user_meta_data ->> 'display_name', new.email, ''), 200))
    on conflict (id) do nothing;
  exception when others then
    raise warning 'curi handle_new_user(%): % (%)', new.id, sqlerrm, sqlstate;
  end;
  return new;
end;
$$;

-- The only creator-flag write path: direct profiles INSERT/UPDATE are
-- grant-blocked for anon/authenticated (see Grants). Also repairs a
-- missing profile row. Executable by any authenticated user — creator
-- onboarding is open self-serve for now (decision 2026-12-11).
create or replace function public.set_creator_mode(enable boolean)
returns boolean
language plpgsql
security definer
set search_path to ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Sign in first.' using errcode = '28000';
  end if;
  insert into public.profiles (id, display_name)
  select u.id, left(coalesce(u.raw_user_meta_data ->> 'display_name', u.email, ''), 200)
  from auth.users u where u.id = uid
  on conflict (id) do nothing;

  update public.profiles set is_creator = coalesce(enable, false) where id = uid;
  return coalesce(enable, false);
end;
$$;

-- Triggers -----------------------------------------------------------------

drop trigger if exists nodes_touch on public.nodes;
create trigger nodes_touch
  before update on public.nodes
  for each row execute function public.touch_updated_at();

drop trigger if exists progress_touch on public.node_progress;
create trigger progress_touch
  before update on public.node_progress
  for each row execute function public.touch_updated_at();

drop trigger if exists node_prereqs_no_loop on public.node_prereqs;
create trigger node_prereqs_no_loop
  before insert or update on public.node_prereqs
  for each row execute function public.check_prereq_loop();

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Row Level Security ---------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.nodes enable row level security;
alter table public.node_prereqs enable row level security;
alter table public.node_progress enable row level security;

-- Profiles: public read (creator display); update-own policy exists but
-- is unreachable today because authenticated lacks the UPDATE grant.
drop policy if exists "profiles readable by authenticated" on public.profiles;
drop policy if exists "profiles insert own" on public.profiles;
drop policy if exists "profiles readable" on public.profiles;
create policy "profiles readable"
  on public.profiles for select to anon, authenticated using (true);
drop policy if exists "profiles update own" on public.profiles;
create policy "profiles update own"
  on public.profiles for update to authenticated
  using (auth.uid() = id) with check (auth.uid() = id);

-- Nodes: published or own readable (anon included); insert is
-- creator-only; update/delete own only.
drop policy if exists "nodes readable" on public.nodes;
create policy "nodes readable"
  on public.nodes for select to anon, authenticated
  using (published or creator_id = auth.uid());
drop policy if exists "nodes insert by creators" on public.nodes;
create policy "nodes insert by creators"
  on public.nodes for insert to authenticated
  with check (
    creator_id = auth.uid()
    and exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_creator)
  );
drop policy if exists "nodes update own" on public.nodes;
create policy "nodes update own"
  on public.nodes for update to authenticated
  using (creator_id = auth.uid()) with check (creator_id = auth.uid());
drop policy if exists "nodes delete own" on public.nodes;
create policy "nodes delete own"
  on public.nodes for delete to authenticated using (creator_id = auth.uid());

-- Edges: readable only when both ends are visible (an unpublished
-- prereq hides the edge from learners); insert requires owning the
-- dependent node and visibility of the prereq, so creators can build
-- on other creators' published nodes. No update policy by design.
drop policy if exists "prereqs readable" on public.node_prereqs;
create policy "prereqs readable"
  on public.node_prereqs for select to anon, authenticated
  using (node_visible(node_id) and node_visible(prereq_id));
drop policy if exists "prereqs insert own" on public.node_prereqs;
create policy "prereqs insert own"
  on public.node_prereqs for insert to authenticated
  with check (node_owned(node_id) and node_visible(prereq_id));
drop policy if exists "prereqs delete own" on public.node_prereqs;
create policy "prereqs delete own"
  on public.node_prereqs for delete to authenticated using (node_owned(node_id));

-- Progress: own rows only; node must be visible to write.
drop policy if exists "progress own" on public.node_progress;
create policy "progress own"
  on public.node_progress for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and node_visible(node_id));

-- Grants (as live) -----------------------------------------------------------
-- Supabase default privileges grant broadly on new public tables; the
-- profiles carve-out below is the one deliberate restriction: no direct
-- profile INSERT/UPDATE for anon/authenticated (set_creator_mode is the
-- write path). RLS above is the real enforcement layer.

grant select, insert, update, delete, references, trigger, truncate
  on public.nodes, public.node_prereqs, public.node_progress
  to anon, authenticated, service_role;
grant select, delete, references, trigger, truncate
  on public.profiles to anon, authenticated;
revoke insert, update on public.profiles from anon, authenticated;
grant select, insert, update, delete, references, trigger, truncate
  on public.profiles to service_role;

revoke execute on function public.set_creator_mode(boolean) from public, anon;
grant execute on function public.set_creator_mode(boolean) to authenticated, service_role;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
grant execute on function public.handle_new_user() to service_role;
