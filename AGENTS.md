# AGENTS.md — Français · Socratic Tutor v3 (Vue 3 + Vite + TypeScript)

Personal French learning PWA (Vue 3 + Vite + TypeScript + FSRS Anki + Adaptive Lessons) paired with the `socratic-tutor` skill.

Live site: `https://yodenzel.github.io/french-tutor/` (built & deployed via `.github/workflows/deploy.yml`).

## Architecture

- **Frontend:** Vue 3 (`<script setup lang="ts">`) + Vite 6 + TypeScript (`src/App.vue`, `src/components/*.vue`, `src/composables/useTutorStore.ts`, `src/lib/*.ts`), PWA (`public/manifest.webmanifest`, `public/sw.js`).
- **Database:** Supabase Postgres (`supabase/migrations/001_init.sql`) with 6 RLS-protected tables (`skills`, `lessons`, `attempts`, `questions`, `cards`, `reviews`) and transactional RPC `apply_debrief(p_payload jsonb, p_user_id uuid)`.
- **Local secrets (never commit):** `~/.french-tutor.env` holds `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `LEARNER_USER_ID`.

## Supported Lesson Step Kinds (`lessons.body.steps`)

`theory`, `story` (Comprehensible Input), `tap_silent`, `choice`, `listen_choice`, `tile_build`, `type_recall`, `dictation`, `shadowing`, `dialogue`, `free_write` (Forced Output saved to `attempts` with `verdict: 'near'` for Socratic review). Steps may include `interleaved: true` for spiral review of earlier rules.

## Debrief Workflow («обсудим урок»)

When Denis says «обсудим урок» (or starts a tutoring session):

1. **Fetch pending state** via `node scripts/tutor-cli.mjs pending` (returns completed un-debriefed lessons, `attempts` including `free_write` and `shadowing`, open `questions`, `skills`, and `srsSummary`).
2. **Answer Denis's open `questions` first** — concisely, referencing the exact attached exercise context.
3. **Review `free_write` attempts & run Socratic verification (`socratic-tutor/SKILL.md`):**
   - Ask **ONE question at a time** (end immediately after the question).
   - Target `wrong`/`near` attempts, Denis's `free_write` sentences, hard `shadowing` phrases, high-`lapses` Anki cards, and 1–2 unprompted transfer checks.
4. **Apply debrief atomically** via `node scripts/tutor-cli.mjs apply <payload.json>`:
   - `lesson_id` + `debrief_md`
   - `answers[]`: `{ question_id, answer_md }`
   - `skills[]`: raise `level` only after 2+ independent checks including unprompted recall
   - `cards[]`: new FSRS cards (`source: 'debrief'`, unique `card_key`) for weak spots
   - `next_lesson`: next adaptive lesson (`body.steps` + `body.suggestedCards`) tailored to Denis's real gaps (include interleaving, `shadowing`/`story`, and `free_write`).
5. **Generate neural audio for new phrases:** run `node --experimental-strip-types scripts/generate-tts.mjs` so any new lesson/card phrases get `fr-FR-DeniseNeural` MP3 clips uploaded to Supabase Storage `tts` (idempotent — skips existing clips).
6. **No `git push` needed** for new lessons, progress, cards, or audio — the app syncs live from Supabase!
