# AGENTS.md — French Socratic Tutor Workspace

This repository tracks Denis's French learning progress and curriculum (`A1 → A2 → B1+`) for the `socratic-tutor` skill.

## Source of Truth

All progress, curriculum modules, open mistakes, learned notes, and session logs live in `data/state.js` (`window.FRENCH_STATE`).

## Update Rules During / After Tutoring Sessions

1. **Before resuming a lesson:** Read `data/state.js` to load the active branch, subskill levels (0–5), current focus, and open mistakes/review items.
2. **Do not spoil unmastered mistakes:** Keep `spoilerLocked: true` on `mistakes[]` entries until the learner has worked through and resolved that misconception in Socratic dialogue. Once resolved, set `status: 'resolved'` and `spoilerLocked: false`.
3. **On any level change or end of session:**
   - Update `subskills[].level`, `evidence`, `gaps`, `lastCheckedAt`, and `nextReviewAt`.
   - Update `meta.currentFocusSubskillId`, `meta.updatedAt`, and `meta.sessionCount`.
   - Append any newly confirmed rules/phrases to `notes[]`.
   - Append or update the session record in `sessions[]`.
4. **Strict evaluation:** Follow `socratic-tutor/SKILL.md` — only raise a level after 2+ independent demonstrations including unprompted recall.
5. **Deploying updates:** If a git remote is configured, commit changes to `data/state.js` cleanly (and push only when asked by the user).
