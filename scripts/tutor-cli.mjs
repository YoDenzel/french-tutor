#!/usr/bin/env node
/**
 * Local CLI for the AI Socratic Tutor agent to read pending lessons/attempts/questions/SRS stats
 * from Supabase and apply a debrief atomically via public.apply_debrief().
 *
 * Reads credentials from ~/.french-tutor.env (never committed to git):
 *   SUPABASE_URL=https://<ref>.supabase.co
 *   SUPABASE_SERVICE_ROLE_KEY=...
 *   LEARNER_USER_ID=<uuid>
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function loadEnv() {
  const envPath = process.env.FRENCH_TUTOR_ENV || path.join(os.homedir(), '.french-tutor.env');
  const vars = { ...process.env };
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && !vars[m[1]]) {
        vars[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
      }
    }
  }
  return vars;
}

const env = loadEnv();
const URL_BASE = env.SUPABASE_URL;
const SERVICE_KEY = env.SUPABASE_SERVICE_ROLE_KEY;
const USER_ID = env.LEARNER_USER_ID;

if (!URL_BASE || !SERVICE_KEY) {
  console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY (set in ~/.french-tutor.env).');
  process.exit(1);
}

async function sbFetch(restPath, options = {}) {
  const res = await fetch(`${URL_BASE}/rest/v1/${restPath}`, {
    ...options,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Supabase ${res.status}: ${text}`);
  }
  return text ? JSON.parse(text) : null;
}

const cmd = process.argv[2];

if (cmd === 'pending') {
  const userFilter = USER_ID ? `&user_id=eq.${USER_ID}` : '';
  const [lessons, questions, skills, cards] = await Promise.all([
    sbFetch(`lessons?status=eq.completed&debriefed_at=is.null${userFilter}&order=completed_at.asc`),
    sbFetch(`questions?status=eq.open${userFilter}&order=created_at.asc`),
    sbFetch(`skills?select=id,branch,title,level,target,evidence,gaps${userFilter}&order=branch_order,sort_order`),
    sbFetch(`cards?select=id,card_key,kind,subskill_id,due,reps,lapses,state,suspended${userFilter}`),
  ]);

  const lessonIds = lessons.map(l => l.id);
  const attempts = lessonIds.length
    ? await sbFetch(`attempts?lesson_id=in.(${lessonIds.join(',')})&order=created_at.asc`)
    : [];

  const now = new Date();
  const dueCards = cards.filter(c => !c.suspended && (c.state === 0 || new Date(c.due) <= now)).length;
  const lapsedCards = cards.filter(c => c.lapses > 0).sort((a, b) => b.lapses - a.lapses).slice(0, 10);

  console.log(
    JSON.stringify(
      {
        pendingLessons: lessons,
        attempts,
        openQuestions: questions,
        skills,
        srsSummary: { totalCards: cards.length, dueNow: dueCards, topLapsed: lapsedCards },
      },
      null,
      2,
    ),
  );
} else if (cmd === 'apply') {
  const file = process.argv[3];
  if (!file) {
    console.error('Usage: node scripts/tutor-cli.mjs apply <payload.json>');
    process.exit(1);
  }
  const payload = JSON.parse(fs.readFileSync(file, 'utf8'));
  const result = await sbFetch('rpc/apply_debrief', {
    method: 'POST',
    body: JSON.stringify({ p_payload: payload, p_user_id: USER_ID || null }),
  });
  console.log(JSON.stringify(result, null, 2));
} else {
  console.error('Commands:\n  node scripts/tutor-cli.mjs pending\n  node scripts/tutor-cli.mjs apply <payload.json>');
  process.exit(1);
}
