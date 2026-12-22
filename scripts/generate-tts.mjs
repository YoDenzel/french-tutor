#!/usr/bin/env node
/**
 * Generates studio-quality French neural TTS MP3 clips (fr-FR-DeniseNeural via uvx edge-tts)
 * for all phrases in seed.ts + live Supabase lessons/cards, and uploads them to the public
 * Supabase Storage bucket `tts`.
 *
 * Usage: node --experimental-strip-types scripts/generate-tts.mjs
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { PHRASES_OF_DAY, SEED_CARDS, SEED_LESSONS } from '../src/lib/seed.ts';
import { DIAGNOSTIC_PROBES, SCENE_PRESETS, SEED_READINGS } from '../src/lib/livingSeed.ts';

const execFileAsync = promisify(execFile);
const VOICE = process.env.FRENCH_TTS_VOICE || 'fr-FR-DeniseNeural';
const BUCKET = 'tts';
const CONCURRENCY = 6;

function loadEnv() {
  const envPath = process.env.FRENCH_TUTOR_ENV || path.join(os.homedir(), '.french-tutor.env');
  const vars = { ...process.env };
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && !vars[m[1]]) vars[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
  return vars;
}

// MUST STAY BYTE-FOR-BYTE IDENTICAL WITH src/lib/french.ts
export function cleanTtsText(text) {
  return String(text ?? '')
    .replace(/\s*\(\d+\)/g, '')
    .replace(/\s*[·/]\s*/g, ', ')
    .replace(/…/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function ttsClipKey(rawText) {
  const s = cleanTtsText(rawText).normalize('NFC').toLowerCase();
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

function collectFromLesson(lesson, out) {
  for (const step of lesson.body?.steps || []) {
    if (step.kind === 'theory') {
      for (const ex of step.examples || []) if (ex.fr) out.add(ex.fr);
    } else if (step.kind === 'dialogue') {
      for (const ln of step.lines || []) if (ln.fr) out.add(ln.fr);
    } else if (step.kind === 'story') {
      for (const sen of step.sentences || []) if (sen.fr) out.add(sen.fr);
    } else if (step.kind === 'shadowing') {
      out.add(step.audio || step.phrase);
    } else if (step.kind === 'free_write') {
      if (step.sampleModel) out.add(step.sampleModel);
    }
    if (step.audio) out.add(step.audio);
  }
  for (const sc of lesson.body?.suggestedCards || []) {
    if (sc.tts_text) out.add(sc.tts_text);
  }
}

const env = loadEnv();
const SUPABASE_URL = env.SUPABASE_URL;
const SERVICE_KEY = env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in ~/.french-tutor.env');
  process.exit(1);
}

const sbHeaders = {
  apikey: SERVICE_KEY,
  Authorization: `Bearer ${SERVICE_KEY}`,
};

// 1. Ensure public storage bucket `tts` exists
const bucketCheck = await fetch(`${SUPABASE_URL}/storage/v1/bucket/${BUCKET}`, { headers: sbHeaders });
if (bucketCheck.status === 404 || bucketCheck.status === 400) {
  const createRes = await fetch(`${SUPABASE_URL}/storage/v1/bucket`, {
    method: 'POST',
    headers: { ...sbHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: BUCKET, name: BUCKET, public: true, allowed_mime_types: ['audio/mpeg'] }),
  });
  if (!createRes.ok) {
    console.error('Failed to create bucket:', createRes.status, await createRes.text());
    process.exit(1);
  }
  console.log('Created public Supabase Storage bucket:', BUCKET);
} else if (!bucketCheck.ok) {
  console.error('Bucket check error:', bucketCheck.status, await bucketCheck.text());
  process.exit(1);
}

// 2. Collect all phrases from seed + live Supabase
const rawSet = new Set();
for (const p of PHRASES_OF_DAY) rawSet.add(p.fr);
for (const c of SEED_CARDS) if (c.tts_text) rawSet.add(c.tts_text);
for (const l of SEED_LESSONS) collectFromLesson(l, rawSet);
for (const r of SEED_READINGS) {
  for (const s of r.body?.sentences || []) if (s.fr) rawSet.add(s.fr);
  for (const entry of Object.values(r.body?.glossary || {})) {
    if (entry?.lemma) rawSet.add(entry.lemma);
  }
}
for (const sc of SCENE_PRESETS) {
  if (sc.openerFr) rawSet.add(sc.openerFr);
  for (const h of sc.openerHints || []) if (h) rawSet.add(h);
}
for (const dp of DIAGNOSTIC_PROBES) {
  if (dp.audio) rawSet.add(dp.audio);
}

// Also fetch any agent-generated lessons & cards currently in Supabase
const [liveLessonsRes, liveCardsRes] = await Promise.all([
  fetch(`${SUPABASE_URL}/rest/v1/lessons?select=body`, { headers: sbHeaders }),
  fetch(`${SUPABASE_URL}/rest/v1/cards?select=tts_text`, { headers: sbHeaders }),
]);
if (liveLessonsRes.ok) {
  for (const l of await liveLessonsRes.json()) collectFromLesson(l, rawSet);
}
if (liveCardsRes.ok) {
  for (const c of await liveCardsRes.json()) if (c.tts_text) rawSet.add(c.tts_text);
}

// Deduplicate by clip key
const byKey = new Map();
for (const raw of rawSet) {
  const cleaned = cleanTtsText(raw);
  if (!cleaned) continue;
  const key = ttsClipKey(raw);
  if (!byKey.has(key)) byKey.set(key, cleaned);
}

// 3. List existing objects in bucket to skip already-uploaded clips
const existing = new Set();
let offset = 0;
while (true) {
  const listRes = await fetch(`${SUPABASE_URL}/storage/v1/object/list/${BUCKET}`, {
    method: 'POST',
    headers: { ...sbHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({ prefix: '', limit: 1000, offset }),
  });
  if (!listRes.ok) break;
  const rows = await listRes.json();
  for (const r of rows) existing.add(r.name);
  if (rows.length < 1000) break;
  offset += 1000;
}

const todo = [...byKey.entries()].filter(([key]) => !existing.has(`${key}.mp3`));
console.log(`Total unique phrases: ${byKey.size}, already uploaded: ${existing.size}, to generate: ${todo.length}`);

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fr-tts-'));
let done = 0;
let failed = 0;

async function processItem([key, text]) {
  const outFile = path.join(tmpDir, `${key}.mp3`);
  try {
    await execFileAsync('uvx', ['edge-tts', '--voice', VOICE, '--text', text, '--write-media', outFile], {
      timeout: 30000,
    });
    const bytes = fs.readFileSync(outFile);
    const upRes = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${key}.mp3`, {
      method: 'POST',
      headers: {
        ...sbHeaders,
        'Content-Type': 'audio/mpeg',
        'x-upsert': 'true',
        'cache-control': '31536000',
      },
      body: bytes,
    });
    if (!upRes.ok) throw new Error(`Upload ${upRes.status}: ${await upRes.text()}`);
    done += 1;
    if (done % 15 === 0 || done === todo.length) {
      console.log(`Uploaded ${done}/${todo.length} (${key}.mp3 ← "${text.slice(0, 42)}")`);
    }
  } catch (err) {
    failed += 1;
    console.error(`Failed [${key}] "${text}":`, err?.message || err);
  } finally {
    try {
      fs.unlinkSync(outFile);
    } catch {
      // ignore
    }
  }
}

let cursor = 0;
async function worker() {
  while (cursor < todo.length) {
    const item = todo[cursor++];
    await processItem(item);
  }
}

await Promise.all(Array.from({ length: Math.min(CONCURRENCY, todo.length || 1) }, worker));
fs.rmSync(tmpDir, { recursive: true, force: true });
console.log(`TTS sync complete: uploaded=${done}, failed=${failed}, total=${byKey.size}`);
if (failed > 0) process.exit(1);
