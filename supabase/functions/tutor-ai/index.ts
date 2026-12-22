// Supabase Edge Function: tutor-ai
// Unified Living Cahier AI brain (Gemini 2.5 Flash + Gemini 2.5 Flash TTS + Storage cache)
// Actions: ask | debrief | debrief_reply | generate_lesson | generate_reading | lookup_word | scene_turn | diagnostic_finish | tts

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const TEXT_MODEL = Deno.env.get('GEMINI_MODEL') || 'gemini-2.5-flash';
const TTS_MODEL = Deno.env.get('GEMINI_TTS_MODEL') || 'gemini-2.5-flash-preview-tts';
const TTS_VOICE = Deno.env.get('GEMINI_TTS_VOICE') || 'Aoede';

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

// MUST STAY BYTE-FOR-BYTE IDENTICAL WITH src/lib/french.ts & scripts/generate-tts.mjs
function cleanTtsText(text: string): string {
  return String(text ?? '')
    .replace(/\s*\(\d+\)/g, '')
    .replace(/\s*[·/]\s*/g, ', ')
    .replace(/…/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function ttsClipKey(rawText: string): string {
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

function makeCardKey(kind: string, primary: string): string {
  const slug = String(primary ?? '')
    .normalize('NFC')
    .replace(/[\u2018\u2019\u02BC`]/g, "'")
    .replace(/[^a-zA-Zа-яА-ЯёЁ0-9\u00C0-\u024F\s']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .slice(0, 80);
  return `${kind}:${slug}`;
}

function parseJsonSafe<T>(raw: string): T {
  const trimmed = String(raw || '').trim();
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(unfenced) as T;
}

async function callGeminiJson<T>(
  apiKey: string,
  systemPrompt: string,
  userPrompt: string,
  temperature = 0.55,
): Promise<T> {
  const res = await fetch(`${GEMINI_API_BASE}/${TEXT_MODEL}:generateContent`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      generationConfig: {
        responseMimeType: 'application/json',
        temperature,
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini error ${res.status}: ${errText.slice(0, 260)}`);
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts
    ?.map((p: { text?: string }) => p.text || '')
    .join('')
    .trim();
  if (!text) {
    throw new Error('Gemini returned empty response');
  }
  return parseJsonSafe<T>(text);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function pcm16ToWav(pcm: Uint8Array, sampleRate = 24000, channels = 1): Uint8Array {
  const bitsPerSample = 16;
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const dataSize = pcm.byteLength;
  const buf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buf);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  new Uint8Array(buf, 44).set(pcm);
  return new Uint8Array(buf);
}

async function synthesizeAndCacheTts(
  apiKey: string,
  supabaseUrl: string,
  serviceRoleKey: string,
  rawText: string,
): Promise<{ url: string; cached: boolean }> {
  const cleaned = cleanTtsText(rawText);
  if (!cleaned) throw new Error('Empty TTS text');
  const key = ttsClipKey(rawText);

  const mp3Url = `${supabaseUrl}/storage/v1/object/public/tts/${key}.mp3`;
  const wavUrl = `${supabaseUrl}/storage/v1/object/public/tts/${key}.wav`;

  // Fast HEAD check for existing MP3 (legacy DeniseNeural) or WAV (Gemini TTS)
  const mp3Head = await fetch(mp3Url, { method: 'HEAD' });
  if (mp3Head.ok) return { url: mp3Url, cached: true };
  const wavHead = await fetch(wavUrl, { method: 'HEAD' });
  if (wavHead.ok) return { url: wavUrl, cached: true };

  // Synthesize via Gemini 2.5 Flash TTS
  const res = await fetch(`${GEMINI_API_BASE}/${TTS_MODEL}:generateContent`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            {
              text: `Prononce clairement en français de France (accent parisien naturel, débit posé), sans rien ajouter avant ni après : ${cleaned}`,
            },
          ],
        },
      ],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: TTS_VOICE },
          },
        },
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini TTS error ${res.status}: ${errText.slice(0, 200)}`);
  }

  const data = await res.json();
  const inline = data?.candidates?.[0]?.content?.parts?.find(
    (p: { inlineData?: { data?: string; mimeType?: string } }) => p.inlineData?.data,
  )?.inlineData;

  if (!inline?.data) {
    throw new Error('Gemini TTS returned no audio data');
  }

  const mime: string = inline.mimeType || 'audio/L16;codec=pcm;rate=24000';
  const rawBytes = base64ToBytes(inline.data);

  let uploadBytes = rawBytes;
  let contentType = 'audio/wav';
  let ext = 'wav';

  if (mime.includes('mpeg') || mime.includes('mp3')) {
    contentType = 'audio/mpeg';
    ext = 'mp3';
  } else if (mime.includes('wav')) {
    contentType = 'audio/wav';
    ext = 'wav';
  } else {
    const rateMatch = mime.match(/rate=(\d+)/i);
    const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
    uploadBytes = pcm16ToWav(rawBytes, sampleRate, 1);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey);
  const { error: upErr } = await admin.storage.from('tts').upload(`${key}.${ext}`, uploadBytes, {
    contentType,
    cacheControl: '31536000',
    upsert: true,
  });

  if (upErr) {
    throw new Error(`Storage upload failed: ${upErr.message}`);
  }

  return {
    url: `${supabaseUrl}/storage/v1/object/public/tts/${key}.${ext}`,
    cached: false,
  };
}

function sanitizeCard(raw: Record<string, unknown> | null | undefined) {
  if (!raw || typeof raw !== 'object') return null;
  const validKinds = ['fr_ru', 'ru_fr', 'audio', 'cloze', 'pronunciation'];
  const kind = validKinds.includes(String(raw.kind)) ? String(raw.kind) : 'fr_ru';
  const frontObj = (raw.front as Record<string, unknown>) || {};
  const backObj = (raw.back as Record<string, unknown>) || {};
  const frontPrimary = String(frontObj.primary || '').trim();
  const backPrimary = String(backObj.primary || '').trim();
  if (!frontPrimary || !backPrimary) return null;
  const tts = String(raw.tts_text || (kind === 'ru_fr' ? backPrimary : frontPrimary)).trim();
  return {
    kind,
    front: {
      primary: frontPrimary,
      subtitle: frontObj.subtitle ? String(frontObj.subtitle) : undefined,
      accepted: Array.isArray(frontObj.accepted)
        ? frontObj.accepted.map(String).filter(Boolean)
        : kind === 'ru_fr' || kind === 'cloze'
          ? [backPrimary]
          : undefined,
    },
    back: {
      primary: backPrimary,
      note: backObj.note ? String(backObj.note) : '',
    },
    tts_text: tts,
    tags: Array.isArray(raw.tags) ? raw.tags.map(String).filter(Boolean).slice(0, 5) : ['A1'],
  };
}

function sanitizeGeneratedSteps(rawSteps: unknown[]): unknown[] {
  if (!Array.isArray(rawSteps)) return [];
  const valid: unknown[] = [];
  let idx = 1;

  for (const item of rawSteps) {
    if (!item || typeof item !== 'object') continue;
    const s = item as Record<string, unknown>;
    const kind = String(s.kind || '');
    const id = String(s.id || `s${idx}`);

    if (kind === 'theory' && s.title && s.body && Array.isArray(s.examples) && s.examples.length) {
      valid.push({
        id,
        kind: 'theory',
        title: String(s.title),
        body: String(s.body),
        examples: s.examples
          .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object' && (e as Record<string, unknown>).fr))
          .slice(0, 6)
          .map(e => ({
            fr: String(e.fr),
            phonetic: e.phonetic ? String(e.phonetic) : undefined,
            note: e.note ? String(e.note) : undefined,
          })),
      });
      idx += 1;
    } else if (kind === 'story' && s.title && Array.isArray(s.sentences) && s.sentences.length && Array.isArray(s.questions) && s.questions.length) {
      valid.push({
        id,
        kind: 'story',
        title: String(s.title),
        subtitle: s.subtitle ? String(s.subtitle) : undefined,
        sentences: s.sentences
          .filter((ln): ln is Record<string, unknown> => Boolean(ln && typeof ln === 'object'))
          .slice(0, 8)
          .map(ln => ({ fr: String(ln.fr || ''), ru: String(ln.ru || '') }))
          .filter(ln => ln.fr),
        questions: s.questions
          .filter((q): q is Record<string, unknown> => Boolean(q && typeof q === 'object' && Array.isArray((q as Record<string, unknown>).options)))
          .slice(0, 3)
          .map(q => {
            const opts = (q.options as unknown[]).map(String).slice(0, 4);
            const ans = Math.max(0, Math.min(opts.length - 1, Number(q.answerIndex) || 0));
            return { prompt: String(q.prompt || ''), options: opts, answerIndex: ans };
          }),
      });
      idx += 1;
    } else if ((kind === 'choice' || kind === 'listen_choice') && s.prompt && Array.isArray(s.options) && s.options.length >= 2) {
      const options = s.options.map(String).slice(0, 4);
      const answerIndex = Math.max(0, Math.min(options.length - 1, Number(s.answerIndex) || 0));
      valid.push({
        id,
        kind,
        prompt: String(s.prompt),
        frenchFocus: s.frenchFocus ? String(s.frenchFocus) : undefined,
        audio: s.audio ? String(s.audio) : undefined,
        options,
        answerIndex,
        correctAnswer: String(s.correctAnswer || options[answerIndex]),
        interleaved: Boolean(s.interleaved),
      });
      idx += 1;
    } else if (kind === 'tile_build' && s.prompt && Array.isArray(s.tiles) && s.tiles.length >= 2 && Array.isArray(s.accepted) && s.accepted.length) {
      valid.push({
        id,
        kind: 'tile_build',
        prompt: String(s.prompt),
        tiles: s.tiles.map(String),
        accepted: s.accepted.map(String),
        audio: s.audio ? String(s.audio) : String(s.accepted[0]),
        interleaved: Boolean(s.interleaved),
      });
      idx += 1;
    } else if ((kind === 'type_recall' || kind === 'dictation') && s.prompt && Array.isArray(s.accepted) && s.accepted.length) {
      valid.push({
        id,
        kind,
        prompt: String(s.prompt),
        hintRu: s.hintRu ? String(s.hintRu) : undefined,
        accepted: s.accepted.map(String),
        audio: s.audio ? String(s.audio) : String(s.accepted[0]),
        interleaved: Boolean(s.interleaved),
      });
      idx += 1;
    } else if (kind === 'shadowing' && s.phrase) {
      valid.push({
        id,
        kind: 'shadowing',
        prompt: String(s.prompt || 'Послушай и повтори вслух в том же ритме'),
        phrase: String(s.phrase),
        phonetic: s.phonetic ? String(s.phonetic) : undefined,
        translation: String(s.translation || ''),
        tip: s.tip ? String(s.tip) : undefined,
        audio: String(s.audio || s.phrase),
      });
      idx += 1;
    } else if (kind === 'free_write' && s.prompt && s.sampleModel) {
      valid.push({
        id,
        kind: 'free_write',
        prompt: String(s.prompt),
        hintRu: s.hintRu ? String(s.hintRu) : undefined,
        checklist: Array.isArray(s.checklist) ? s.checklist.map(String).slice(0, 4) : undefined,
        sampleModel: String(s.sampleModel),
        sampleRu: s.sampleRu ? String(s.sampleRu) : undefined,
      });
      idx += 1;
    }
  }
  return valid;
}

const TUTOR_VOICE_STYLE = `Ты — умный, спокойный, лаконичный персональный тьютор по французскому языку (формат печатной тетради Cahier Français для взрослого ученика, носителя русского языка).
Стиль: без воды, без клише «отличный вопрос!», без смайликов и геймификации. Короткие, точные объяснения, живой современный французский (Франция), опора на конкретные примеры и произношение.`;

Deno.serve(async req => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return jsonRes({ error: 'Method not allowed' }, 405);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  const geminiKey = Deno.env.get('GEMINI_API_KEY') || '';

  if (!supabaseUrl || !supabaseAnonKey) {
    return jsonRes({ error: 'Supabase env is not configured' }, 500);
  }
  if (!geminiKey) {
    return jsonRes({ error: 'GEMINI_API_KEY is not configured in Supabase Secrets' }, 503);
  }

  const authHeader = req.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    return jsonRes({ error: 'Missing Authorization header' }, 401);
  }

  const userClient = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authHeader } },
  });

  const { data: userData, error: authErr } = await userClient.auth.getUser();
  if (authErr || !userData?.user) {
    return jsonRes({ error: 'Unauthorized' }, 401);
  }
  const userId = userData.user.id;

  let payload: Record<string, unknown>;
  try {
    payload = await req.json();
  } catch {
    return jsonRes({ error: 'Invalid JSON body' }, 400);
  }

  const action = String(payload.action || '');

  try {
    // Load learner profile when available (gracefully ignores missing table/row)
    const fetchProfile = async () => {
      const { data } = await userClient.from('learner_profiles').select('*').eq('user_id', userId).maybeSingle();
      return data || { display_name: 'Denis', cefr_level: 'A1', goal: '', context_note: '', interests: [] };
    };

    // ==================== 1. TTS (On-demand Gemini TTS + Storage Cache) ====================
    if (action === 'tts') {
      const text = String(payload.text || '').trim();
      if (!text) return jsonRes({ error: 'Missing text' }, 400);
      const result = await synthesizeAndCacheTts(geminiKey, supabaseUrl, serviceRoleKey, text);
      return jsonRes(result);
    }

    // ==================== 2. ASK TUTOR (Instant vermilion margin note) ====================
    if (action === 'ask') {
      const text = String(payload.text || '').trim();
      if (!text) return jsonRes({ error: 'Empty question' }, 400);
      const questionId = payload.questionId ? String(payload.questionId) : null;
      const context = (payload.context as Record<string, unknown>) || {};
      const profile = await fetchProfile();

      const out = await callGeminiJson<{
        answerMd: string;
        exampleFr?: string;
        exampleRu?: string;
        suggestedCard?: Record<string, unknown> | null;
      }>(
        geminiKey,
        `${TUTOR_VOICE_STYLE}
Ответь на вопрос ученика прямо на полях упражнения.
Верни СТРОГО JSON формата:
{
  "answerMd": "2-4 коротких ясных предложения на русском с сутью правила и нюансом произношения/употребления",
  "exampleFr": "один живой пример фразы на французском",
  "exampleRu": "перевод этого примера на русский",
  "suggestedCard": null ИЛИ { "kind": "fr_ru"|"ru_fr"|"cloze", "front": { "primary": "...", "subtitle": "..." }, "back": { "primary": "...", "note": "..." }, "tts_text": "...", "tags": ["A1", "..."] }
}`,
        `Профиль ученика: уровень ${profile.cefr_level || 'A1'}.
Контекст шага: ${JSON.stringify(context)}
Вопрос ученика: "${text}"`,
        0.4,
      );

      const fullAnswerMd = out.exampleFr
        ? `${out.answerMd}\n\nПример: ${out.exampleFr}${out.exampleRu ? ` — ${out.exampleRu}` : ''}`
        : out.answerMd;

      if (questionId) {
        await userClient
          .from('questions')
          .update({
            status: 'answered',
            answer_md: fullAnswerMd,
            answered_at: new Date().toISOString(),
          })
          .eq('id', questionId)
          .eq('user_id', userId);
      }

      return jsonRes({
        answerMd: out.answerMd,
        exampleFr: out.exampleFr || '',
        exampleRu: out.exampleRu || '',
        suggestedCard: sanitizeCard(out.suggestedCard),
        questionId,
      });
    }

    // ==================== 3. LESSON DEBRIEF (Margin annotations + Socratic prompt) ====================
    if (action === 'debrief') {
      const lessonId = String(payload.lessonId || '');
      if (!lessonId) return jsonRes({ error: 'Missing lessonId' }, 400);

      const [profile, lessonRes, attemptsRes, questionsRes, skillsRes] = await Promise.all([
        fetchProfile(),
        userClient.from('lessons').select('*').eq('id', lessonId).single(),
        userClient.from('attempts').select('*').eq('lesson_id', lessonId).order('created_at', { ascending: true }),
        userClient.from('questions').select('*').eq('lesson_id', lessonId).eq('status', 'open'),
        userClient.from('skills').select('*'),
      ]);

      if (lessonRes.error || !lessonRes.data) {
        return jsonRes({ error: 'Lesson not found' }, 404);
      }
      const lesson = lessonRes.data;
      const attempts = attemptsRes.data || [];
      const openQuestions = questionsRes.data || [];
      const skill = (skillsRes.data || []).find((s: { id: string }) => s.id === lesson.subskill_id) || null;

      const out = await callGeminiJson<Record<string, unknown>>(
        geminiKey,
        `${TUTOR_VOICE_STYLE}
Ты проводишь короткий, точный редакторский разбор пройденного урока («пометки на полях»).
Верни СТРОГО JSON:
{
  "summaryMd": "2-3 ёмких предложения итогового разбора на русском: что уверенно получилось, где главный сбой, на чём держать фокус",
  "freeWriteReviews": [
    {
      "stepId": "...",
      "prompt": "...",
      "userAnswer": "что написал ученик",
      "praiseRu": "что в его фразе уже хорошо (1 фраза)",
      "naturalFr": "естественный исправленный вариант носителя",
      "noteRu": "точная причина правки (1-2 предложения)"
    }
  ],
  "mistakeNotes": [
    {
      "stepId": "...",
      "prompt": "...",
      "userAnswer": "...",
      "expected": "...",
      "tipRu": "короткое мнемоническое объяснение (1-2 предложения)"
    }
  ],
  "questionReplies": [
    { "questionId": "uuid", "questionText": "...", "answerMd": "короткий чёткий ответ" }
  ],
  "socraticPrompt": {
    "questionRu": "один короткий активный проверочный вопрос по самой важной теме/ошибке этого урока (попроси ученика самому сказать/перевести 1 фразу)",
    "hintRu": "мягкая подсказка если нужно",
    "expectedConcept": "что мы ждём увидеть в ответе"
  },
  "skillPatch": {
    "id": "subskill_id",
    "level": 2,
    "evidenceAdd": ["1 конкретный факт, что уже получается"],
    "gapsKeep": ["1-2 оставшихся пробела"]
  },
  "suggestedCards": [
    { "kind": "ru_fr"|"fr_ru"|"cloze"|"audio", "front": { "primary": "...", "subtitle": "..." }, "back": { "primary": "...", "note": "..." }, "tts_text": "...", "tags": ["A1", "..."] }
  ]
}
Правила:
- Если free_write шагов не было, верни пустой массив freeWriteReviews.
- В mistakeNotes включи только реальные ошибки/акценты (verdict !== 'correct' и не free_write), максимум 5 штук.
- suggestedCards: 2-4 карточки по реальным ошибкам или ключевым фразам урока.
- skillPatch.level: повышай максимум на +1 (в пределах 0..5) только если попытки в основном верные.`,
        JSON.stringify({
          profile,
          lesson: {
            id: lesson.id,
            title: lesson.title,
            subtitle: lesson.subtitle,
            subskill_id: lesson.subskill_id,
          },
          skill,
          attempts: attempts.slice(-30),
          openQuestions,
        }),
        0.45,
      );

      const cards = Array.isArray(out.suggestedCards)
        ? out.suggestedCards.map(c => sanitizeCard(c as Record<string, unknown>)).filter(Boolean)
        : [];

      return jsonRes({
        summaryMd: String(out.summaryMd || 'Урок разобран.'),
        freeWriteReviews: Array.isArray(out.freeWriteReviews) ? out.freeWriteReviews : [],
        mistakeNotes: Array.isArray(out.mistakeNotes) ? out.mistakeNotes : [],
        questionReplies: Array.isArray(out.questionReplies) ? out.questionReplies : [],
        socraticPrompt: out.socraticPrompt || null,
        skillPatch: out.skillPatch || null,
        suggestedCards: cards,
      });
    }

    // ==================== 4. DEBRIEF SOCRATIC REPLY CHECK ====================
    if (action === 'debrief_reply') {
      const userReply = String(payload.userReply || '').trim();
      const socraticQuestion = String(payload.socraticQuestion || '');
      const expectedConcept = String(payload.expectedConcept || '');
      if (!userReply) return jsonRes({ error: 'Empty reply' }, 400);

      const out = await callGeminiJson<{ verdict: string; feedbackRu: string; modelFr?: string }>(
        geminiKey,
        `${TUTOR_VOICE_STYLE}
Проверь короткий ответ ученика на проверочный сократический вопрос.
Верни СТРОГО JSON:
{
  "verdict": "strong" | "close" | "retry",
  "feedbackRu": "1-2 коротких предложения обратной связи на русском",
  "modelFr": "эталонная естественная фраза на французском (если уместно)"
}`,
        `Вопрос: ${socraticQuestion}\nОжидаемая идея: ${expectedConcept}\nОтвет ученика: ${userReply}`,
        0.35,
      );

      return jsonRes({
        verdict: ['strong', 'close', 'retry'].includes(out.verdict) ? out.verdict : 'close',
        feedbackRu: String(out.feedbackRu || ''),
        modelFr: out.modelFr ? String(out.modelFr) : undefined,
      });
    }

    // ==================== 5. GENERATE ADAPTIVE LESSON ====================
    if (action === 'generate_lesson') {
      const requestedSubskill = payload.subskillId ? String(payload.subskillId) : null;
      const focusTopic = payload.focusTopic ? String(payload.focusTopic).trim() : '';

      const [profile, skillsRes, lessonsRes, attemptsRes] = await Promise.all([
        fetchProfile(),
        userClient.from('skills').select('*').order('branch_order').order('sort_order'),
        userClient.from('lessons').select('id,slug,sort_order,subskill_id,title,status').order('sort_order'),
        userClient.from('attempts').select('kind,prompt_snapshot,answer,verdict,created_at').order('created_at', { ascending: false }).limit(25),
      ]);

      const skills = skillsRes.data || [];
      const existingLessons = lessonsRes.data || [];
      const recentAttempts = attemptsRes.data || [];

      const targetSkill =
        skills.find((s: { id: string }) => s.id === requestedSubskill) ||
        skills.find((s: { branch: string; level: number; target: number }) => s.branch === (profile.cefr_level || 'A1') && s.level < s.target) ||
        skills[0];

      const maxOrder = existingLessons.reduce((m: number, l: { sort_order?: number }) => Math.max(m, Number(l.sort_order || 0)), 0);
      const nextOrder = maxOrder + 1;

      const generated = await callGeminiJson<Record<string, unknown>>(
        geminiKey,
        `${TUTOR_VOICE_STYLE}
Составь ОДИН цельный, живой, персонализированный урок французского языка (7–8 шагов, ~8 минут) по SLA-принципам:
1) theory (краткое правило + 3-4 живых примера с фонетикой и пометками)
2) story (мини-история 4-5 фраз с переводом + 2 вопроса на понимание)
3) choice или listen_choice (проверка понимания; для listen_choice обязательно поле audio на французском!)
4) tile_build (собери фразу из перемешанных слов; tiles в перемешанном порядке, accepted — массив допустимых фраз)
5) dictation или type_recall (ввод с акцентами, accepted + audio)
6) shadowing (1 красивая естественная фраза с фонетикой, переводом и tip по произношению)
7) free_write (короткий творческий ответ 1-2 фразы + checklist из 2-3 пунктов + sampleModel и sampleRu)

Также добавь 3 suggestedCards (разнообразные: ru_fr, fr_ru, audio/cloze).

СТРОГИЙ JSON формат:
{
  "title": "Короткий живой заголовок на русском (3-6 слов)",
  "subtitle": "1 предложение, чему научимся и в какой ситуации",
  "duration_min": 8,
  "steps": [ ... ],
  "suggestedCards": [ ... ]
}

ОЧЕНЬ ВАЖНО:
- Используй ТОЛЬКО указанные kind: theory, story, choice, listen_choice, tile_build, type_recall, dictation, shadowing, free_write.
- У каждого шага уникальный id ("s1", "s2", ...).
- В choice / listen_choice: options (массив 3-4 строк), answerIndex (число 0..options.length-1), correctAnswer (строка = options[answerIndex]).
- Не повторяй уже пройденные уроки по заголовку/содержанию; учти ошибки из recentAttempts и контекст ученика!`,
        JSON.stringify({
          profile,
          targetSkill,
          focusTopic: focusTopic || undefined,
          existingLessonTitles: existingLessons.map((l: { title: string; subskill_id: string }) => `${l.subskill_id}: ${l.title}`),
          recentMistakes: recentAttempts.filter((a: { verdict: string }) => a.verdict !== 'correct').slice(0, 10),
        }),
        0.65,
      );

      const steps = sanitizeGeneratedSteps((generated.steps as unknown[]) || []);
      if (steps.length < 3) {
        throw new Error('Generated lesson had too few valid steps');
      }
      const suggestedCards = Array.isArray(generated.suggestedCards)
        ? generated.suggestedCards.map(c => sanitizeCard(c as Record<string, unknown>)).filter(Boolean)
        : [];

      const slug = `ai-${targetSkill?.id || 'fr'}-${Date.now().toString(36)}`;

      // Demote previous recommended lessons cleanly
      await userClient
        .from('lessons')
        .update({ status: 'available', updated_at: new Date().toISOString() })
        .eq('user_id', userId)
        .eq('status', 'recommended');

      const { data: inserted, error: insErr } = await userClient
        .from('lessons')
        .insert({
          user_id: userId,
          slug,
          sort_order: nextOrder,
          branch_id: targetSkill?.branch || 'A1',
          subskill_id: targetSkill?.id || 'a1-reading',
          title: String(generated.title || `Практика: ${targetSkill?.short_title || 'Французский'}`),
          subtitle: String(generated.subtitle || ''),
          duration_min: Math.max(5, Math.min(15, Number(generated.duration_min) || 8)),
          status: 'recommended',
          origin: 'agent',
          body: { steps, suggestedCards },
        })
        .select('*')
        .single();

      if (insErr) throw new Error(`Lesson save failed: ${insErr.message}`);
      return jsonRes({ lesson: inserted });
    }

    // ==================== 6. GENERATE READING i+1 ====================
    if (action === 'generate_reading') {
      const topic = String(payload.topic || 'Утро в кофейне').trim();
      const level = String(payload.level || 'A1').trim();
      const customPrompt = String(payload.customPrompt || '').trim();

      const [profile, cardsRes] = await Promise.all([
        fetchProfile(),
        userClient.from('cards').select('front,back,tts_text').limit(30),
      ]);

      const knownVocab = (cardsRes.data || [])
        .map((c: { tts_text?: string }) => c.tts_text)
        .filter(Boolean)
        .slice(0, 20);

      const out = await callGeminiJson<{
        title: string;
        subtitle: string;
        sentences: Array<{ fr: string; ru: string }>;
        glossary: Record<string, { lemma: string; pos?: string; ru: string; note?: string }>;
        questions: Array<{ prompt: string; options: string[]; answerIndex: number }>;
      }>(
        geminiKey,
        `${TUTOR_VOICE_STYLE}
Напиши атмосферную французскую микро-историю / заметку для чтения по принципу Comprehensible Input (i+1): 90% понятной лексики уровня ${level} и 10% новых выражений, понятных из контекста.
Объём: 6–8 естественных предложений. Текст должен звучать как живой очерк или дневниковая сцена, а не скучный учебник.

Верни СТРОГО JSON:
{
  "title": "Короткий французский заголовок (например, Un café près du parc)",
  "subtitle": "Короткое описание на русском (1 фраза)",
  "sentences": [
    { "fr": "Естественное предложение по-французски.", "ru": "Точный перевод на русский." }
  ],
  "glossary": {
    "ключевое_слово_в_нижнем_регистре": {
      "lemma": "словарная форма (с артиклем для сущ., например le matin)",
      "pos": "сущ. / гл. / прил. / выраж.",
      "ru": "перевод в этом контексте",
      "note": "короткая заметка о грамматике/произношении (необязательно)"
    }
  },
  "questions": [
    { "prompt": "Вопрос на понимание (на русском)", "options": ["...", "...", "..."], "answerIndex": 0 }
  ]
}

ВАЖНО про glossary: включи 20–35 основных слов из текста (существительные, глаголы в встретившихся формах, прилагательные, наречия), ключами строго в нижнем регистре без пунктуации (например "prends", "matin", "boulangerie", "toujours"), чтобы тап по почти любому слову открывал глоссу мгновенно!`,
        `Профиль ученика: ${JSON.stringify(profile)}
Уровень: ${level}
Тема: ${topic}
${customPrompt ? `Пожелание ученика: ${customPrompt}` : ''}
Знакомые фразы из колоды: ${knownVocab.join(' | ')}`,
        0.72,
      );

      const sentences = (out.sentences || []).filter(s => s?.fr).slice(0, 10);
      if (sentences.length < 3) throw new Error('Reading generation returned too few sentences');
      const questions = (out.questions || [])
        .filter(q => q?.prompt && Array.isArray(q.options) && q.options.length >= 2)
        .slice(0, 3)
        .map(q => ({
          prompt: String(q.prompt),
          options: q.options.map(String).slice(0, 4),
          answerIndex: Math.max(0, Math.min(q.options.length - 1, Number(q.answerIndex) || 0)),
        }));

      // Normalize glossary keys to lowercase NFC
      const glossary: Record<string, { lemma: string; pos?: string; ru: string; note?: string }> = {};
      for (const [k, v] of Object.entries(out.glossary || {})) {
        if (!v || !v.ru) continue;
        const nk = k.normalize('NFC').toLowerCase().replace(/[.,!?;:«»"()]/g, '').trim();
        if (nk) glossary[nk] = v;
      }

      const { data: inserted, error: insErr } = await userClient
        .from('readings')
        .insert({
          user_id: userId,
          title: String(out.title || topic),
          subtitle: String(out.subtitle || ''),
          level,
          topic: customPrompt || topic,
          body: { sentences, glossary, questions },
        })
        .select('*')
        .single();

      if (insErr) throw new Error(`Reading save failed: ${insErr.message}`);
      return jsonRes({ reading: inserted });
    }

    // ==================== 7. LOOKUP WORD (Fallback contextual word tap) ====================
    if (action === 'lookup_word') {
      const word = String(payload.word || '').trim();
      const sentenceFr = String(payload.sentenceFr || '').trim();
      const level = String(payload.level || 'A1');
      if (!word) return jsonRes({ error: 'Missing word' }, 400);

      const out = await callGeminiJson<{
        lemma: string;
        pos: string;
        ru: string;
        note: string;
      }>(
        geminiKey,
        `${TUTOR_VOICE_STYLE}
Дай мгновенную контекстную словарную сноску для французского слова из предложения.
Верни СТРОГО JSON:
{
  "lemma": "словарная форма (с артиклем le/la/un/une для существительных)",
  "pos": "сущ. м.р. / сущ. ж.р. / гл. / прил. / предл. / выраж.",
  "ru": "точный перевод в данном предложении (1-4 слова)",
  "note": "1 короткое предложение: форма глагола, произношение или устойчивый оборот"
}`,
        `Слово: "${word}"\nПредложение: "${sentenceFr}"\nУровень ученика: ${level}`,
        0.25,
      );

      return jsonRes({
        entry: {
          lemma: String(out.lemma || word),
          pos: String(out.pos || ''),
          ru: String(out.ru || ''),
          note: String(out.note || ''),
        },
      });
    }

    // ==================== 8. SCENE TURN (5-turn Roleplay + Vermilion Margin Corrections) ====================
    if (action === 'scene_turn') {
      const sceneId = payload.sceneId ? String(payload.sceneId) : null;
      const userMessage = payload.userMessage ? String(payload.userMessage).trim() : '';
      const finishNow = Boolean(payload.finishNow);
      const profile = await fetchProfile();

      // Mode A: Start a brand new custom scene
      if (!sceneId) {
        const customTopic = String(payload.customTopic || 'Заказ кофе и круассана в парижской кофейне').trim();
        const level = String(payload.level || profile.cefr_level || 'A1');

        const created = await callGeminiJson<{
          title: string;
          setting: string;
          partner_name: string;
          partner_role: string;
          openerFr: string;
          openerRu: string;
          openerHints: string[];
        }>(
          geminiKey,
          `${TUTOR_VOICE_STYLE}
Создай короткую жизненную ролевую сцену на 5 реплик для практики французского (уровень ${level}).
Верни СТРОГО JSON:
{
  "title": "Короткое название сцены на русском (3-5 слов)",
  "setting": "1-2 предложения декораций и твоей задачи в сцене на русском",
  "partner_name": "Французское имя собеседника (например, Camille)",
  "partner_role": "Роль на русском (например, бариста в Лионе)",
  "openerFr": "Естественная первая реплика собеседника по-французски (1-2 коротких предложения)",
  "openerRu": "Перевод этой реплики на русский",
  "openerHints": ["подсказка-вариант ответа 1 по-французски", "вариант 2 по-французски"]
}`,
          `Профиль ученика: ${JSON.stringify(profile)}\nЗапрос сцены: "${customTopic}"\nУровень: ${level}`,
          0.7,
        );

        const firstMsg = {
          id: crypto.randomUUID(),
          role: 'partner',
          fr: String(created.openerFr || 'Bonjour ! Qu’est-ce que je vous sers ?'),
          ru: String(created.openerRu || 'Здравствуйте! Что вам подать?'),
          hints: Array.isArray(created.openerHints) ? created.openerHints.map(String).slice(0, 3) : [],
          createdAt: new Date().toISOString(),
        };

        const { data: inserted, error: insErr } = await userClient
          .from('scenes')
          .insert({
            user_id: userId,
            slug: `scene-${Date.now().toString(36)}`,
            title: String(created.title || customTopic),
            setting: String(created.setting || customTopic),
            partner_name: String(created.partner_name || 'Claire'),
            partner_role: String(created.partner_role || 'собеседник'),
            level,
            max_turns: 5,
            status: 'active',
            messages: [firstMsg],
          })
          .select('*')
          .single();

        if (insErr) throw new Error(`Scene create failed: ${insErr.message}`);
        return jsonRes({ scene: inserted });
      }

      // Mode B: Continue or finish an existing scene
      const { data: scene, error: scErr } = await userClient.from('scenes').select('*').eq('id', sceneId).single();
      if (scErr || !scene) return jsonRes({ error: 'Scene not found' }, 404);

      const history = Array.isArray(scene.messages) ? [...scene.messages] : [];
      const prevUserTurns = history.filter((m: { role: string }) => m.role === 'user').length;
      const nextUserTurnNumber = userMessage ? prevUserTurns + 1 : prevUserTurns;
      const willFinish = finishNow || nextUserTurnNumber >= Number(scene.max_turns || 5);

      const out = await callGeminiJson<{
        marginNote?: {
          status: 'natural' | 'polish' | 'fix';
          naturalFr?: string;
          explanationRu: string;
          suggestedCard?: Record<string, unknown> | null;
        };
        replyFr?: string;
        replyRu?: string;
        hints?: string[];
        summary?: {
          verdictRu: string;
          strengths: string[];
          nextFocus: string[];
          suggestedCards: Record<string, unknown>[];
        };
      }>(
        geminiKey,
        `${TUTOR_VOICE_STYLE}
Ты одновременно:
1) собеседник ${scene.partner_name} (${scene.partner_role}) в сцене «${scene.title}» (${scene.setting}), уровень ${scene.level};
2) невидимый редактор на полях тетради, который мягко и точно правит последнюю реплику ученика.

Верни СТРОГО JSON:
{
  "marginNote": {
    "status": "natural" | "polish" | "fix",
    "naturalFr": "как естественно сказал бы француз (если status !== 'natural', иначе пустая строка)",
    "explanationRu": "1-2 очень коротких предложения на русском: что отлично или почему лучше сказать иначе",
    "suggestedCard": null ИЛИ { "kind": "ru_fr"|"fr_ru", "front": { "primary": "...", "subtitle": "..." }, "back": { "primary": "...", "note": "..." }, "tts_text": "...", "tags": ["${scene.level}", "сцена"] }
  },
  "replyFr": "Естественный ответ ${scene.partner_name} (1-2 коротких предложения, держи уровень ${scene.level}). ${willFinish ? 'Это финальная реплика — красиво закрой сцену.' : 'Подтолкни диалог дальше коротким вопросом или реакцией.'}",
  "replyRu": "Перевод реплики ${scene.partner_name} на русский",
  "hints": ${willFinish ? '[]' : '["короткая подсказка-опора 1 на французском", "вариант 2 на французском"]'},
  "summary": ${
    willFinish
      ? `{
    "verdictRu": "2 коротких предложения: как ученик справился со сценой",
    "strengths": ["1-2 сильных момента"],
    "nextFocus": ["1-2 конкретных пункта на закрепление"],
    "suggestedCards": [ { "kind": "ru_fr", "front": { "primary": "...", "subtitle": "Из сцены" }, "back": { "primary": "...", "note": "..." }, "tts_text": "...", "tags": ["${scene.level}", "сцена"] } ]
  }`
      : 'null'
  }
}`,
        JSON.stringify({
          profile,
          scene: {
            title: scene.title,
            setting: scene.setting,
            level: scene.level,
            turn: nextUserTurnNumber,
            maxTurns: scene.max_turns,
          },
          history: history.map((m: { role: string; fr: string }) => ({ role: m.role, fr: m.fr })),
          newUserMessage: userMessage || '(ученик попросил завершить сцену и подвести итог)',
        }),
        0.55,
      );

      if (userMessage) {
        const cleanMargin = out.marginNote
          ? {
              status: ['natural', 'polish', 'fix'].includes(out.marginNote.status) ? out.marginNote.status : 'polish',
              naturalFr: out.marginNote.naturalFr ? String(out.marginNote.naturalFr) : undefined,
              explanationRu: String(out.marginNote.explanationRu || ''),
              suggestedCard: sanitizeCard(out.marginNote.suggestedCard),
            }
          : null;

        history.push({
          id: crypto.randomUUID(),
          role: 'user',
          fr: userMessage,
          marginNote: cleanMargin,
          createdAt: new Date().toISOString(),
        });
      }

      if (out.replyFr) {
        history.push({
          id: crypto.randomUUID(),
          role: 'partner',
          fr: String(out.replyFr),
          ru: String(out.replyRu || ''),
          hints: Array.isArray(out.hints) ? out.hints.map(String).slice(0, 3) : [],
          createdAt: new Date().toISOString(),
        });
      }

      const cleanSummary = willFinish && out.summary
        ? {
            verdictRu: String(out.summary.verdictRu || 'Сцена пройдена.'),
            strengths: Array.isArray(out.summary.strengths) ? out.summary.strengths.map(String).slice(0, 3) : [],
            nextFocus: Array.isArray(out.summary.nextFocus) ? out.summary.nextFocus.map(String).slice(0, 3) : [],
            suggestedCards: Array.isArray(out.summary.suggestedCards)
              ? out.summary.suggestedCards.map(c => sanitizeCard(c)).filter(Boolean)
              : [],
          }
        : scene.summary;

      const { data: updated, error: upErr } = await userClient
        .from('scenes')
        .update({
          messages: history,
          status: willFinish ? 'completed' : 'active',
          summary: cleanSummary,
          updated_at: new Date().toISOString(),
        })
        .eq('id', sceneId)
        .eq('user_id', userId)
        .select('*')
        .single();

      if (upErr) throw new Error(`Scene update failed: ${upErr.message}`);
      return jsonRes({ scene: updated });
    }

    // ==================== 9. 3-MINUTE DIAGNOSTIC FINISH ====================
    if (action === 'diagnostic_finish') {
      const displayName = String(payload.displayName || 'Denis').trim() || 'Denis';
      const goal = String(payload.goal || '').trim();
      const contextNote = String(payload.contextNote || '').trim();
      const interests = Array.isArray(payload.interests) ? payload.interests.map(String).filter(Boolean) : [];
      const answers = Array.isArray(payload.answers) ? payload.answers : [];

      const { data: skills } = await userClient.from('skills').select('id,branch,title,level,target');

      const out = await callGeminiJson<{
        cefrLevel: 'A1' | 'A2' | 'B1+';
        summaryRu: string;
        strengths: string[];
        focusAreas: string[];
        skillUpdates: Array<{ id: string; level: number; evidence: string[]; gaps: string[] }>;
        starterCards: Record<string, unknown>[];
      }>(
        geminiKey,
        `${TUTOR_VOICE_STYLE}
Проведи точную стартовую диагностику уровня ученика по его ответам и целям.
Верни СТРОГО JSON:
{
  "cefrLevel": "A1" | "A2" | "B1+",
  "summaryRu": "3-4 коротких ясных предложения: реальная точка старта, сильные стороны и план на первые 2 недели",
  "strengths": ["2-3 сильных пункта"],
  "focusAreas": ["2-3 главных приоритета"],
  "skillUpdates": [
    { "id": "id существующего навыка из списка skills", "level": 0..5, "evidence": ["1-2 факта"], "gaps": ["1-2 пробела"] }
  ],
  "starterCards": [
    { "kind": "ru_fr"|"fr_ru"|"cloze", "front": { "primary": "...", "subtitle": "..." }, "back": { "primary": "...", "note": "..." }, "tts_text": "...", "tags": ["диагностика", "..."] }
  ]
}
ВАЖНО:
- В skillUpdates обновляй только те навыки из переданного списка skills, по которым есть данные из ответов (обычно 4-6 навыков A1 или A2).
- Не завышай уровень: если есть базовые ошибки в артиклях/глаголах — ставь 1–2, не 4.
- starterCards: 3-5 карточек прямо по реальным промахам или интересам ученика.`,
        JSON.stringify({
          displayName,
          goal,
          contextNote,
          interests,
          answers,
          skills: skills || [],
        }),
        0.4,
      );

      const cefrLevel = ['A1', 'A2', 'B1+'].includes(out.cefrLevel) ? out.cefrLevel : 'A1';
      const nowIso = new Date().toISOString();

      // 1. Save learner profile
      await userClient.from('learner_profiles').upsert(
        {
          user_id: userId,
          display_name: displayName,
          cefr_level: cefrLevel,
          goal,
          context_note: contextNote,
          interests,
          diagnostic_completed_at: nowIso,
          diagnostic_summary: String(out.summaryRu || ''),
          updated_at: nowIso,
        },
        { onConflict: 'user_id' },
      );

      // 2. Apply skill updates
      const validIds = new Set((skills || []).map((s: { id: string }) => s.id));
      for (const su of out.skillUpdates || []) {
        if (!su?.id || !validIds.has(su.id)) continue;
        await userClient
          .from('skills')
          .update({
            level: Math.max(0, Math.min(5, Number(su.level) || 0)),
            evidence: Array.isArray(su.evidence) ? su.evidence.map(String).slice(0, 4) : [],
            gaps: Array.isArray(su.gaps) ? su.gaps.map(String).slice(0, 4) : [],
            updated_at: nowIso,
          })
          .eq('user_id', userId)
          .eq('id', su.id);
      }

      // 3. Upsert starter cards
      const cleanCards = (out.starterCards || [])
        .map(c => sanitizeCard(c))
        .filter((c): c is NonNullable<ReturnType<typeof sanitizeCard>> => Boolean(c));

      for (const c of cleanCards) {
        await userClient.from('cards').upsert(
          {
            user_id: userId,
            card_key: makeCardKey(c.kind, c.front.primary),
            kind: c.kind,
            front: c.front,
            back: c.back,
            tts_text: c.tts_text,
            tags: c.tags,
            source: 'diagnostic',
            source_ref: 'diagnostic',
            updated_at: nowIso,
          },
          { onConflict: 'user_id,card_key' },
        );
      }

      return jsonRes({
        cefrLevel,
        summaryRu: String(out.summaryRu || ''),
        strengths: Array.isArray(out.strengths) ? out.strengths.map(String) : [],
        focusAreas: Array.isArray(out.focusAreas) ? out.focusAreas.map(String) : [],
        skillUpdates: out.skillUpdates || [],
        starterCards: cleanCards,
      });
    }

    return jsonRes({ error: `Unknown action: ${action}` }, 400);
  } catch (err: unknown) {
    console.error('[tutor-ai]', action, err);
    return jsonRes({ error: (err as Error)?.message || 'Internal tutor-ai error' }, 500);
  }
});
