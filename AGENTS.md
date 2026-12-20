# AGENTS.md — Français · Socratic Tutor v2

Personal French learning app (PWA + FSRS Anki + Adaptive Lessons) paired with the `socratic-tutor` skill.

Live site: `https://yodenzel.github.io/french-tutor/`

## Architecture

- **Frontend:** Pure static ES modules (`index.html`, `styles.css`, `src/*.js`), PWA (`manifest.webmanifest`, `sw.js`), deployed on GitHub Pages.
- **Database:** Supabase Postgres (`supabase/migrations/001_init.sql`) with 6 RLS-protected tables (`skills`, `lessons`, `attempts`, `questions`, `cards`, `reviews`) and transactional RPC `apply_debrief(p_payload jsonb, p_user_id uuid)`.
- **Local secrets (never commit):** `~/.french-tutor.env` holds `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `LEARNER_USER_ID`.

## Debrief Workflow («обсудим урок»)

When Denis says «обсудим урок» (or starts a tutoring session):

1. **Fetch pending state** in one call:
   - Via Supabase MCP (preferred when configured), OR
   - Via `node scripts/tutor-cli.mjs pending` (returns completed un-debriefed lessons, `attempts`, open `questions`, `skills`, and `srsSummary`).
2. **Answer Denis's open `questions` first** — concisely, referencing the exact attached exercise context.
3. **Run Socratic verification (`socratic-tutor/SKILL.md`):**
   - Ask **ONE question at a time** (end immediately after the question).
   - Target the exact `wrong`/`near` attempts, high-`lapses` Anki cards, and 1–2 unprompted transfer checks without hints.
4. **Apply debrief atomically** via `apply_debrief` (or `node scripts/tutor-cli.mjs apply <payload.json>`):
   - `lesson_id` + `debrief_md`
   - `answers[]`: `{ question_id, answer_md }`
   - `skills[]`: raise `level` only after 2+ independent checks including unprompted recall
   - `cards[]`: new FSRS cards (`source: 'debrief'`, unique `card_key`) for weak spots
   - `next_lesson`: next adaptive lesson (`body.steps` + `body.suggestedCards`) tailored to Denis's real gaps.
5. **No `git push` needed** for new lessons, progress, or cards — the app syncs live from Supabase!
