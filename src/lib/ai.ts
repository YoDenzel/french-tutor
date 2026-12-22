import type {
  AskTutorResponse,
  DebriefReplyCheck,
  DebriefReport,
  DiagnosticResult,
  DiagnosticSubmission,
  Lesson,
  ReadingGlossEntry,
  ReadingStory,
  SceneSession,
} from '../types';
import { CONFIG } from './config';
import { db } from './db';

async function invokeTutorAi<T>(payload: Record<string, unknown>, timeoutMs = 45000): Promise<T> {
  if (!CONFIG.SUPABASE_URL) {
    throw new Error('Облачный режим не настроен');
  }
  const token = db.getAccessToken();
  if (!token) {
    throw new Error('Нужен вход в облачный аккаунт Supabase, чтобы запустить AI-тьютора');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${CONFIG.SUPABASE_URL}/functions/v1/tutor-ai`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: CONFIG.SUPABASE_ANON_KEY,
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error || `Ошибка AI-сервера (${res.status})`);
    }
    return data as T;
  } catch (err: unknown) {
    if ((err as Error)?.name === 'AbortError') {
      throw new Error('Тьютор отвечает слишком долго — попробуй ещё раз');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export function isAiAvailable(): boolean {
  return Boolean(CONFIG.SUPABASE_URL && db.getAccessToken());
}

export async function aiAskTutor(params: {
  questionId?: string | null;
  lessonId?: string | null;
  stepId?: string | null;
  attemptId?: string | null;
  context?: Record<string, unknown>;
  text: string;
}): Promise<AskTutorResponse> {
  return invokeTutorAi<AskTutorResponse>({
    action: 'ask',
    ...params,
  });
}

export async function aiDebriefLesson(lessonId: string): Promise<DebriefReport> {
  return invokeTutorAi<DebriefReport>({
    action: 'debrief',
    lessonId,
  }, 55000);
}

export async function aiCheckDebriefReply(params: {
  lessonTitle: string;
  socraticQuestion: string;
  expectedConcept: string;
  userReply: string;
}): Promise<DebriefReplyCheck> {
  return invokeTutorAi<DebriefReplyCheck>({
    action: 'debrief_reply',
    ...params,
  });
}

export async function aiGenerateLesson(params: {
  subskillId?: string | null;
  focusTopic?: string;
} = {}): Promise<{ lesson: Lesson }> {
  return invokeTutorAi<{ lesson: Lesson }>({
    action: 'generate_lesson',
    ...params,
  }, 60000);
}

export async function aiGenerateReading(params: {
  topic?: string;
  level?: string;
  customPrompt?: string;
} = {}): Promise<{ reading: ReadingStory }> {
  return invokeTutorAi<{ reading: ReadingStory }>({
    action: 'generate_reading',
    ...params,
  }, 55000);
}

export async function aiLookupWord(params: {
  word: string;
  sentenceFr: string;
  level?: string;
}): Promise<{ entry: ReadingGlossEntry }> {
  return invokeTutorAi<{ entry: ReadingGlossEntry }>({
    action: 'lookup_word',
    ...params,
  }, 25000);
}

export async function aiSceneTurn(params: {
  sceneId?: string | null;
  customTopic?: string;
  level?: string;
  userMessage?: string;
  finishNow?: boolean;
}): Promise<{ scene: SceneSession }> {
  return invokeTutorAi<{ scene: SceneSession }>({
    action: 'scene_turn',
    ...params,
  }, 45000);
}

export async function aiFinishDiagnostic(submission: DiagnosticSubmission): Promise<DiagnosticResult> {
  return invokeTutorAi<DiagnosticResult>({
    action: 'diagnostic_finish',
    ...submission,
  }, 60000);
}

export async function aiEnsureTts(text: string): Promise<{ url: string; cached: boolean }> {
  return invokeTutorAi<{ url: string; cached: boolean }>({
    action: 'tts',
    text,
  }, 25000);
}
