-- Français · Socratic Tutor v2
-- 6 core tables + RLS (single-user safe) + atomic apply_debrief RPC

create extension if not exists pgcrypto;

-- 1. Skills (CEFR branches A1 -> A2 -> B1+, levels 0-5)
create table if not exists public.skills (
  id text not null,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  branch text not null,
  branch_title text not null,
  branch_order int not null default 1,
  sort_order int not null default 1,
  title text not null,
  short_title text not null,
  level int not null default 0 check (level between 0 and 5),
  target int not null default 4 check (target between 1 and 5),
  evidence jsonb not null default '[]'::jsonb,
  gaps jsonb not null default '[]'::jsonb,
  syllabus jsonb not null default '[]'::jsonb,
  criteria jsonb not null default '{}'::jsonb,
  next_check_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

-- 2. Lessons (stored in DB so AI tutor can generate adaptive lessons without git push)
create table if not exists public.lessons (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  slug text not null,
  sort_order int not null default 1,
  branch_id text not null default 'a1-basics',
  subskill_id text not null,
  title text not null,
  subtitle text not null default '',
  duration_min int not null default 8,
  status text not null default 'available'
    check (status in ('draft', 'recommended', 'active', 'available', 'completed', 'archived')),
  body jsonb not null default '{}'::jsonb,
  origin text not null default 'seed' check (origin in ('seed', 'agent')),
  completed_at timestamptz,
  debriefed_at timestamptz,
  debrief_md text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, slug)
);

-- 3. Attempts (append-only exercise telemetry for tutor debrief)
create table if not exists public.attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  lesson_id uuid not null references public.lessons(id) on delete cascade,
  step_id text not null,
  kind text not null,
  prompt_snapshot jsonb not null default '{}'::jsonb,
  answer text not null default '',
  verdict text not null check (verdict in ('correct', 'near', 'wrong')),
  listens int not null default 0,
  ms int not null default 0,
  device text not null default 'web',
  created_at timestamptz not null default now()
);

-- 4. Questions (contextual "Ask tutor" captured directly inside exercises)
create table if not exists public.questions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  lesson_id uuid references public.lessons(id) on delete set null,
  step_id text,
  attempt_id uuid references public.attempts(id) on delete set null,
  context jsonb not null default '{}'::jsonb,
  text text not null,
  status text not null default 'open' check (status in ('open', 'answered')),
  answer_md text,
  created_at timestamptz not null default now(),
  answered_at timestamptz
);

-- 5. Cards (Anki / FSRS flashcards from lessons, debrief mistakes, or manual input)
create table if not exists public.cards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  card_key text not null,
  kind text not null check (kind in ('fr_ru', 'ru_fr', 'audio', 'cloze', 'pronunciation')),
  front jsonb not null,
  back jsonb not null,
  tts_text text not null default '',
  tags text[] not null default '{}'::text[],
  subskill_id text,
  source text not null default 'manual' check (source in ('lesson', 'debrief', 'manual')),
  source_ref text,
  due timestamptz not null default now(),
  stability double precision not null default 0,
  difficulty double precision not null default 0,
  elapsed_days int not null default 0,
  scheduled_days int not null default 0,
  reps int not null default 0,
  lapses int not null default 0,
  state int not null default 0 check (state between 0 and 3), -- 0:New, 1:Learning, 2:Review, 3:Relearning
  last_review timestamptz,
  suspended boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, card_key)
);

-- 6. Reviews (append-only FSRS review log)
create table if not exists public.reviews (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  card_id uuid not null references public.cards(id) on delete cascade,
  rating int not null check (rating between 1 and 4), -- 1:Again, 2:Hard, 3:Good, 4:Easy
  state_before jsonb not null default '{}'::jsonb,
  scheduled_days int not null default 0,
  ms int not null default 0,
  device text not null default 'web',
  created_at timestamptz not null default now()
);

-- Indexes for fast mobile queries
create index if not exists idx_lessons_user_status on public.lessons (user_id, status, sort_order);
create index if not exists idx_attempts_user_lesson on public.attempts (user_id, lesson_id, created_at);
create index if not exists idx_questions_user_status on public.questions (user_id, status, created_at desc);
create index if not exists idx_cards_user_due on public.cards (user_id, suspended, due);
create index if not exists idx_reviews_user_created on public.reviews (user_id, created_at desc);

-- Row Level Security
alter table public.skills enable row level security;
alter table public.lessons enable row level security;
alter table public.attempts enable row level security;
alter table public.questions enable row level security;
alter table public.cards enable row level security;
alter table public.reviews enable row level security;

drop policy if exists skills_owner on public.skills;
create policy skills_owner on public.skills
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists lessons_owner on public.lessons;
create policy lessons_owner on public.lessons
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists attempts_owner on public.attempts;
create policy attempts_owner on public.attempts
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists questions_owner on public.questions;
create policy questions_owner on public.questions
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists cards_owner on public.cards;
create policy cards_owner on public.cards
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists reviews_owner on public.reviews;
create policy reviews_owner on public.reviews
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Transactional RPC: apply a completed Socratic debrief atomically.
-- Can be called by the learner's authenticated session or by the AI tutor using service_role (passing p_user_id).
create or replace function public.apply_debrief(
  p_payload jsonb,
  p_user_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := coalesce(auth.uid(), p_user_id);
  v_lesson_id uuid;
  v_q jsonb;
  v_s jsonb;
  v_c jsonb;
  v_next jsonb;
  v_answered int := 0;
  v_skills_updated int := 0;
  v_cards_upserted int := 0;
  v_next_lesson_id uuid := null;
begin
  if v_uid is null then
    raise exception 'apply_debrief requires auth.uid() or p_user_id';
  end if;

  -- 1. Mark lesson as debriefed
  if p_payload ? 'lesson_id' and nullif(p_payload->>'lesson_id', '') is not null then
    v_lesson_id := (p_payload->>'lesson_id')::uuid;
    update public.lessons
    set
      status = 'completed',
      completed_at = coalesce(completed_at, now()),
      debriefed_at = now(),
      debrief_md = coalesce(p_payload->>'debrief_md', debrief_md),
      updated_at = now()
    where id = v_lesson_id and user_id = v_uid;
  end if;

  -- 2. Answer open questions
  if p_payload ? 'answers' and jsonb_typeof(p_payload->'answers') = 'array' then
    for v_q in select * from jsonb_array_elements(p_payload->'answers') loop
      update public.questions
      set
        status = 'answered',
        answer_md = v_q->>'answer_md',
        answered_at = now()
      where id = (v_q->>'question_id')::uuid
        and user_id = v_uid;
      if found then
        v_answered := v_answered + 1;
      end if;
    end loop;
  end if;

  -- 3. Update skills (levels, evidence, gaps)
  if p_payload ? 'skills' and jsonb_typeof(p_payload->'skills') = 'array' then
    for v_s in select * from jsonb_array_elements(p_payload->'skills') loop
      update public.skills
      set
        level = coalesce((v_s->>'level')::int, level),
        evidence = coalesce(v_s->'evidence', evidence),
        gaps = coalesce(v_s->'gaps', gaps),
        next_check_at = case
          when v_s ? 'next_check_at' and nullif(v_s->>'next_check_at', '') is not null
          then (v_s->>'next_check_at')::timestamptz
          else next_check_at
        end,
        updated_at = now()
      where id = v_s->>'id'
        and user_id = v_uid;
      if found then
        v_skills_updated := v_skills_updated + 1;
      end if;
    end loop;
  end if;

  -- 4. Upsert debrief cards (dedup by card_key)
  if p_payload ? 'cards' and jsonb_typeof(p_payload->'cards') = 'array' then
    for v_c in select * from jsonb_array_elements(p_payload->'cards') loop
      insert into public.cards (
        user_id, card_key, kind, front, back, tts_text, tags, subskill_id, source, source_ref
      ) values (
        v_uid,
        v_c->>'card_key',
        coalesce(v_c->>'kind', 'fr_ru'),
        coalesce(v_c->'front', '{}'::jsonb),
        coalesce(v_c->'back', '{}'::jsonb),
        coalesce(v_c->>'tts_text', ''),
        coalesce(array(select jsonb_array_elements_text(v_c->'tags')), '{}'::text[]),
        v_c->>'subskill_id',
        coalesce(v_c->>'source', 'debrief'),
        v_c->>'source_ref'
      )
      on conflict (user_id, card_key) do update set
        front = excluded.front,
        back = excluded.back,
        tts_text = excluded.tts_text,
        tags = excluded.tags,
        updated_at = now();
      v_cards_upserted := v_cards_upserted + 1;
    end loop;
  end if;

  -- 5. Optionally insert or promote next adaptive lesson
  if p_payload ? 'next_lesson' and jsonb_typeof(p_payload->'next_lesson') = 'object' then
    v_next := p_payload->'next_lesson';

    update public.lessons
    set status = 'available', updated_at = now()
    where user_id = v_uid and status = 'recommended';

    insert into public.lessons (
      user_id, slug, sort_order, branch_id, subskill_id, title, subtitle, duration_min, status, body, origin
    ) values (
      v_uid,
      v_next->>'slug',
      coalesce((v_next->>'sort_order')::int, 10),
      coalesce(v_next->>'branch_id', 'a1-basics'),
      coalesce(v_next->>'subskill_id', 'a1-reading'),
      v_next->>'title',
      coalesce(v_next->>'subtitle', ''),
      coalesce((v_next->>'duration_min')::int, 8),
      'recommended',
      coalesce(v_next->'body', '{}'::jsonb),
      'agent'
    )
    on conflict (user_id, slug) do update set
      title = excluded.title,
      subtitle = excluded.subtitle,
      body = excluded.body,
      status = 'recommended',
      updated_at = now()
    returning id into v_next_lesson_id;
  end if;

  return jsonb_build_object(
    'ok', true,
    'lesson_id', v_lesson_id,
    'answers_applied', v_answered,
    'skills_updated', v_skills_updated,
    'cards_upserted', v_cards_upserted,
    'next_lesson_id', v_next_lesson_id
  );
end;
$$;

-- Helper: lightweight health ping for GitHub Actions anti-sleep cron
create or replace function public.health_ping()
returns timestamptz
language sql
security definer
set search_path = public
as $$
  select now();
$$;

grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on public.skills, public.lessons, public.attempts, public.questions, public.cards, public.reviews to authenticated, service_role;
revoke all on function public.apply_debrief(jsonb, uuid) from public;
grant execute on function public.health_ping() to anon, authenticated;
grant execute on function public.apply_debrief(jsonb, uuid) to authenticated, service_role;
