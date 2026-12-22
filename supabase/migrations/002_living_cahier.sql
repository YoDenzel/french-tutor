-- Français · Living Cahier (AI Tutor, Reading i+1, Scenes, Diagnostic & On-Demand Gemini TTS)

-- 1. Learner Profile (personalized context for AI tutor, readings, scenes & diagnostic)
create table if not exists public.learner_profiles (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  display_name text not null default 'Denis',
  cefr_level text not null default 'A1',
  goal text not null default '',
  context_note text not null default '',
  interests text[] not null default '{}'::text[],
  diagnostic_completed_at timestamptz,
  diagnostic_summary text,
  updated_at timestamptz not null default now()
);

-- 2. Readings (Comprehensible Input i+1 micro-stories with tap-to-gloss dictionary)
create table if not exists public.readings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null,
  subtitle text not null default '',
  level text not null default 'A1',
  topic text not null default '',
  body jsonb not null default '{}'::jsonb,
  completed_at timestamptz,
  score_correct int,
  score_total int,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists readings_user_created_idx on public.readings (user_id, created_at desc);

-- 3. Scenes (5-turn guided French roleplay with vermilion margin corrections)
create table if not exists public.scenes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  slug text not null default '',
  title text not null,
  setting text not null default '',
  partner_name text not null default 'Claire',
  partner_role text not null default '',
  level text not null default 'A1',
  max_turns int not null default 5,
  status text not null default 'active' check (status in ('active', 'completed')),
  messages jsonb not null default '[]'::jsonb,
  summary jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists scenes_user_updated_idx on public.scenes (user_id, updated_at desc);

-- 4. Allow new card sources (reading, scene, ask, diagnostic)
alter table public.cards drop constraint if exists cards_source_check;
alter table public.cards
  add constraint cards_source_check
  check (source in ('lesson', 'debrief', 'manual', 'reading', 'scene', 'ask', 'diagnostic'));

-- 5. Allow WAV alongside MP3 in public tts bucket for on-demand Gemini TTS clips
update storage.buckets
set allowed_mime_types = array['audio/mpeg', 'audio/wav', 'audio/x-wav']
where id = 'tts';

-- 6. Row Level Security
alter table public.learner_profiles enable row level security;
alter table public.readings enable row level security;
alter table public.scenes enable row level security;

drop policy if exists "learner_profiles_own" on public.learner_profiles;
create policy "learner_profiles_own" on public.learner_profiles
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "readings_own" on public.readings;
create policy "readings_own" on public.readings
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "scenes_own" on public.scenes;
create policy "scenes_own" on public.scenes
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

grant select, insert, update, delete on public.learner_profiles, public.readings, public.scenes to authenticated, service_role;

-- 7. Realtime publication (safe idempotent)
do $$
begin
  alter publication supabase_realtime add table public.learner_profiles;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.readings;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.scenes;
exception when duplicate_object then null;
end $$;
