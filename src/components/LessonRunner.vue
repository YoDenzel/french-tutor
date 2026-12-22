<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { Check, Mic, Play, Square, Turtle, Volume2, X } from 'lucide-vue-next';
import type { LessonStep, Verdict } from '../types';
import { CONFIG } from '../lib/config';
import { db } from '../lib/db';
import {
  applyDesktopPostfixShortcut,
  gradeFrenchInput,
  insertCharAtCursor,
  speakFrench,
  speechSupported,
  stopSpeaking,
} from '../lib/french';
import { useTutorStore } from '../composables/useTutorStore';
import AccentBar from './AccentBar.vue';

const props = defineProps<{
  lessonId: string;
  initialStep: number;
}>();

const { snap, closeLesson, openDebrief, refreshSnap, openAsk, showToast, setTab } = useTutorStore();

const lesson = computed(() => snap.value?.lessons.find(l => l.id === props.lessonId) ?? null);
const steps = computed(() => lesson.value?.body?.steps || []);

const stepIdx = ref(props.initialStep);
const startedAt = ref(Date.now());
const listens = ref(0);

// Interactive per-step state
const tapSet = ref<Set<number>>(new Set());
const builtTiles = ref<number[]>([]);
const revealedLines = ref<Set<number>>(new Set());
const typedValue = ref('');
const recallInputEl = ref<HTMLInputElement | HTMLTextAreaElement | null>(null);

// Story state
const playingStoryIdx = ref<number | null>(null);
const storyAnswers = ref<Record<number, number>>({});

// Shadowing state (optional local voice recording for self-comparison)
const isRecording = ref(false);
const recordedUrl = ref<string | null>(null);
const recordingSupported = typeof window !== 'undefined' && 'MediaRecorder' in window && Boolean(navigator.mediaDevices?.getUserMedia);
let mediaRecorder: MediaRecorder | null = null;
let recordChunks: Blob[] = [];
let activeStream: MediaStream | null = null;

// Step result
const stepResult = ref<{
  verdict: Verdict;
  chosenIdx?: number;
  userAnswer: string;
  expected: string;
  diffHtml?: string;
  attemptId?: string;
  note?: string;
} | null>(null);

// Summary cards selection
const summarySelected = ref<Set<number>>(new Set());

watch(
  lesson,
  l => {
    if (l?.body?.suggestedCards) {
      summarySelected.value = new Set(l.body.suggestedCards.map((_, i) => i));
    }
  },
  { immediate: true },
);

const isSummary = computed(() => stepIdx.value >= steps.value.length);
const step = computed<LessonStep | null>(() => (isSummary.value ? null : steps.value[stepIdx.value] ?? null));
const progressPct = computed(() =>
  Math.round((Math.min(stepIdx.value + 1, steps.value.length + 1) / (steps.value.length + 1)) * 100),
);
const lessonQuestions = computed(() =>
  (snap.value?.questions || []).filter(q => q.lesson_id === lesson.value?.id && q.status === 'open'),
);

function cleanupAudio() {
  stopSpeaking();
  playingStoryIdx.value = null;
  if (mediaRecorder && isRecording.value) {
    try {
      mediaRecorder.stop();
    } catch {
      // ignore
    }
  }
  if (activeStream) {
    activeStream.getTracks().forEach(t => t.stop());
    activeStream = null;
  }
  if (recordedUrl.value) {
    URL.revokeObjectURL(recordedUrl.value);
    recordedUrl.value = null;
  }
  isRecording.value = false;
}

onBeforeUnmount(cleanupAudio);

function resetStepState() {
  cleanupAudio();
  startedAt.value = Date.now();
  listens.value = 0;
  tapSet.value = new Set();
  builtTiles.value = [];
  revealedLines.value = new Set();
  typedValue.value = '';
  storyAnswers.value = {};
  stepResult.value = null;
}

function playAudio(text: string | undefined, rate = 0.94, countListen = false) {
  if (!text) return;
  if (countListen) listens.value += 1;
  speakFrench(text, rate);
}

function playStorySentence(idx: number, text: string) {
  playingStoryIdx.value = idx;
  listens.value += 1;
  speakFrench(text, 0.9, () => {
    if (playingStoryIdx.value === idx) playingStoryIdx.value = null;
  });
}

function playFullStory(sentences: Array<{ fr: string }>, startAt = 0) {
  if (startAt >= sentences.length) {
    playingStoryIdx.value = null;
    return;
  }
  playingStoryIdx.value = startAt;
  if (startAt === 0) listens.value += 1;
  speakFrench(sentences[startAt].fr, 0.9, () => {
    if (playingStoryIdx.value === startAt) {
      playFullStory(sentences, startAt + 1);
    }
  });
}

function stopStoryAudio() {
  stopSpeaking();
  playingStoryIdx.value = null;
}

function toggleLine(idx: number) {
  const next = new Set(revealedLines.value);
  if (next.has(idx)) next.delete(idx);
  else next.add(idx);
  revealedLines.value = next;
}

function toggleTapChar(idx: number) {
  const next = new Set(tapSet.value);
  if (next.has(idx)) next.delete(idx);
  else next.add(idx);
  tapSet.value = next;
}

function addTile(ti: number) {
  builtTiles.value = [...builtTiles.value, ti];
}

function removeTile(pos: number) {
  const next = [...builtTiles.value];
  next.splice(pos, 1);
  builtTiles.value = next;
}

function handleTextInput(e: Event) {
  const el = e.target as HTMLInputElement | HTMLTextAreaElement;
  const converted = applyDesktopPostfixShortcut(el);
  typedValue.value = converted ?? el.value;
}

function insertAccent(ch: string) {
  if (!recallInputEl.value) {
    typedValue.value += ch;
    return;
  }
  typedValue.value = insertCharAtCursor(recallInputEl.value, ch);
}

async function toggleRecording() {
  if (isRecording.value && mediaRecorder) {
    mediaRecorder.stop();
    isRecording.value = false;
    return;
  }
  if (!recordingSupported) return;
  try {
    if (recordedUrl.value) {
      URL.revokeObjectURL(recordedUrl.value);
      recordedUrl.value = null;
    }
    activeStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recordChunks = [];
    mediaRecorder = new MediaRecorder(activeStream);
    mediaRecorder.ondataavailable = e => {
      if (e.data.size > 0) recordChunks.push(e.data);
    };
    mediaRecorder.onstop = () => {
      const blob = new Blob(recordChunks, { type: mediaRecorder?.mimeType || 'audio/webm' });
      recordedUrl.value = URL.createObjectURL(blob);
      activeStream?.getTracks().forEach(t => t.stop());
      activeStream = null;
    };
    mediaRecorder.start();
    isRecording.value = true;
  } catch {
    showToast('Нет доступа к микрофону — можно просто повторить вслух');
  }
}

function playRecordedSelf() {
  if (!recordedUrl.value) return;
  const audio = new Audio(recordedUrl.value);
  audio.play().catch(() => {});
}

async function autoCreateCardFromMistake(curStep: LessonStep) {
  if (!lesson.value) return;
  const l = lesson.value;
  if (curStep.kind === 'tap_silent') {
    await db.addCard({
      kind: 'pronunciation',
      front: { primary: curStep.word, subtitle: 'Отметь немые буквы', word: curStep.word, silentIndices: curStep.silentIndices },
      back: { primary: curStep.translation || curStep.word, note: `Немые буквы: ${curStep.correctAnswer}` },
      tts_text: curStep.audio || curStep.word,
      tags: [l.branch_id || 'A1', 'из урока'],
      subskill_id: l.subskill_id,
      source: 'lesson',
      source_ref: `${l.slug}:${curStep.id}`,
    });
  } else if (curStep.kind === 'dictation') {
    await db.addCard({
      kind: 'audio',
      front: { primary: 'Послушай и запиши фразу', subtitle: 'Аудио-диктант из урока' },
      back: { primary: curStep.accepted[0], note: curStep.hintRu || '' },
      tts_text: curStep.audio || curStep.accepted[0],
      tags: [l.branch_id || 'A1', 'аудио', 'из урока'],
      subskill_id: l.subskill_id,
      source: 'lesson',
      source_ref: `${l.slug}:${curStep.id}`,
    });
  } else if (curStep.kind === 'type_recall' || curStep.kind === 'tile_build') {
    await db.addCard({
      kind: 'ru_fr',
      front: { primary: curStep.prompt.replace(/^[^:]+:\s*/, ''), subtitle: 'Активное вспоминание', accepted: curStep.accepted },
      back: { primary: curStep.accepted[0], note: '' },
      tts_text: curStep.audio || curStep.accepted[0],
      tags: [l.branch_id || 'A1', 'из урока'],
      subskill_id: l.subskill_id,
      source: 'lesson',
      source_ref: `${l.slug}:${curStep.id}`,
    });
  } else if (curStep.kind === 'choice' || curStep.kind === 'listen_choice') {
    await db.addCard({
      kind: 'fr_ru',
      front: { primary: curStep.frenchFocus || curStep.audio || curStep.prompt, subtitle: curStep.prompt },
      back: { primary: curStep.correctAnswer, note: '' },
      tts_text: curStep.audio || curStep.frenchFocus || '',
      tags: [l.branch_id || 'A1', 'из урока'],
      subskill_id: l.subskill_id,
      source: 'lesson',
      source_ref: `${l.slug}:${curStep.id}`,
    });
  }
}

async function pickOption(idx: number) {
  if (!lesson.value || !step.value || stepResult.value) return;
  if (step.value.kind !== 'choice' && step.value.kind !== 'listen_choice' && step.value.kind !== 'dialogue') return;

  const isRight = idx === step.value.answerIndex;
  const verdict: Verdict = isRight ? 'correct' : 'wrong';
  const userAnswer = step.value.options[idx];
  const expected = step.value.options[step.value.answerIndex];
  const rec = await db.recordAttempt({
    lessonId: lesson.value.id,
    stepId: step.value.id,
    kind: step.value.kind,
    promptSnapshot: { prompt: step.value.prompt, expected },
    answer: userAnswer,
    verdict,
    listens: listens.value,
    ms: Date.now() - startedAt.value,
  });
  if (!isRight) await autoCreateCardFromMistake(step.value);
  else if ('audio' in step.value && step.value.audio) speakFrench(step.value.audio);

  stepResult.value = { verdict, chosenIdx: idx, userAnswer, expected, attemptId: rec.id };
  await refreshSnap();
}

async function pickStoryOption(qIdx: number, optIdx: number) {
  if (!lesson.value || !step.value || step.value.kind !== 'story') return;
  if (qIdx in storyAnswers.value) return;
  storyAnswers.value = { ...storyAnswers.value, [qIdx]: optIdx };

  const allAnswered = step.value.questions.every((_, i) => i in storyAnswers.value);
  if (allAnswered) {
    const rightCount = step.value.questions.filter((q, i) => storyAnswers.value[i] === q.answerIndex).length;
    const verdict: Verdict =
      rightCount === step.value.questions.length ? 'correct' : rightCount > 0 ? 'near' : 'wrong';
    const rec = await db.recordAttempt({
      lessonId: lesson.value.id,
      stepId: step.value.id,
      kind: 'story',
      promptSnapshot: { title: step.value.title, total: step.value.questions.length },
      answer: `${rightCount}/${step.value.questions.length} верных`,
      verdict,
      listens: listens.value,
      ms: Date.now() - startedAt.value,
    });
    stepResult.value = {
      verdict,
      userAnswer: `${rightCount} из ${step.value.questions.length}`,
      expected: `Верно отвечено на ${rightCount} из ${step.value.questions.length} вопросов по истории`,
      attemptId: rec.id,
    };
    await refreshSnap();
  }
}

async function finishShadowing(status: 'ok' | 'hard') {
  if (!lesson.value || !step.value || step.value.kind !== 'shadowing') return;
  const verdict: Verdict = status === 'ok' ? 'correct' : 'near';
  const rec = await db.recordAttempt({
    lessonId: lesson.value.id,
    stepId: step.value.id,
    kind: 'shadowing',
    promptSnapshot: { phrase: step.value.phrase, translation: step.value.translation },
    answer: status === 'ok' ? 'Проговорил уверенно' : 'Было сложно — разобрать произношение',
    verdict,
    listens: listens.value,
    ms: Date.now() - startedAt.value,
  });
  stepResult.value = {
    verdict,
    userAnswer: status === 'ok' ? 'Получилось' : 'Было сложно',
    expected: step.value.phrase,
    note: status === 'hard' ? 'Отметил для тутора — проговорим сложный момент на разборе.' : 'Отлично! Переходим дальше.',
    attemptId: rec.id,
  };
  await refreshSnap();
}

async function checkCurrentStep() {
  if (!lesson.value || !step.value || stepResult.value) return;
  const s = step.value;
  let verdict: Verdict = 'wrong';
  let userAnswer = '';
  let expected = '';
  let diffHtml: string | undefined;
  let note: string | undefined;

  if (s.kind === 'tap_silent') {
    const exp = new Set(s.silentIndices);
    const exact = tapSet.value.size === exp.size && [...exp].every(i => tapSet.value.has(i));
    verdict = exact ? 'correct' : 'wrong';
    const chars = Array.from(s.word);
    userAnswer = [...tapSet.value].sort((a, b) => a - b).map(i => chars[i]).join(', ') || '(ничего)';
    expected = `${s.word} · немые: ${s.correctAnswer}`;
  } else if (s.kind === 'type_recall' || s.kind === 'dictation') {
    userAnswer = typedValue.value;
    const graded = gradeFrenchInput(userAnswer, s.accepted);
    verdict = graded.verdict;
    expected = graded.matchedExpected;
    diffHtml = graded.diffHtml;
  } else if (s.kind === 'tile_build') {
    userAnswer = builtTiles.value
      .map((ti, pos) => {
        const w = s.tiles[ti];
        return pos === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w;
      })
      .join(' ');
    const graded = gradeFrenchInput(userAnswer, s.accepted);
    verdict = graded.verdict;
    expected = graded.matchedExpected;
    diffHtml = graded.diffHtml;
  } else if (s.kind === 'free_write') {
    userAnswer = typedValue.value.trim();
    if (!userAnswer) {
      showToast('Напиши хотя бы одну короткую фразу по-французски');
      return;
    }
    verdict = 'near'; // signals "for tutor debrief" within DB verdict check constraint
    expected = s.sampleModel;
    note = 'Сохранено для разбора с тутором в чате! Сравни свой вариант с примерным ориентиром выше.';
  }

  const rec = await db.recordAttempt({
    lessonId: lesson.value.id,
    stepId: s.id,
    kind: s.kind,
    promptSnapshot: {
      prompt: 'prompt' in s ? s.prompt : s.title,
      expected,
      ...(s.kind === 'free_write' ? { needsTutorReview: true, sampleModel: s.sampleModel } : {}),
    },
    answer: userAnswer,
    verdict,
    listens: listens.value,
    ms: Date.now() - startedAt.value,
  });

  if (verdict === 'wrong') await autoCreateCardFromMistake(s);
  if ('audio' in s && s.audio) speakFrench(s.audio);

  stepResult.value = { verdict, userAnswer, expected, diffHtml, note, attemptId: rec.id };
  await refreshSnap();
}

async function nextStep() {
  if (!lesson.value) return;
  stepIdx.value += 1;
  resetStepState();
  if (stepIdx.value >= steps.value.length) {
    await db.completeLesson(lesson.value);
  } else {
    await db.saveLessonProgress(lesson.value, stepIdx.value);
  }
  await refreshSnap();
}

async function handleClose() {
  cleanupAudio();
  if (lesson.value && !isSummary.value && stepIdx.value > 0) {
    await db.saveLessonProgress(lesson.value, stepIdx.value);
    await refreshSnap();
    showToast(`Прогресс сохранён · шаг ${stepIdx.value + 1} из ${steps.value.length}`);
  }
  closeLesson();
}

function handleOpenAsk() {
  if (!lesson.value) return;
  const s = step.value;
  openAsk({
    lessonId: lesson.value.id,
    stepId: s?.id || null,
    attemptId: stepResult.value?.attemptId || null,
    context: {
      lessonTitle: lesson.value.title,
      prompt: s ? ('prompt' in s ? s.prompt : s.title) : '',
      word: s && 'word' in s ? s.word : s && 'frenchFocus' in s ? s.frenchFocus : '',
      userAnswer: stepResult.value?.userAnswer || typedValue.value || '',
      expected: stepResult.value?.expected || (s && 'correctAnswer' in s ? s.correctAnswer : ''),
    },
  });
}

function toggleSuggestedCard(idx: number) {
  const next = new Set(summarySelected.value);
  if (next.has(idx)) next.delete(idx);
  else next.add(idx);
  summarySelected.value = next;
}

async function addSelectedSuggestedCards() {
  if (!lesson.value) return;
  const list = lesson.value.body?.suggestedCards || [];
  let added = 0;
  for (const idx of summarySelected.value) {
    const c = list[idx];
    if (!c) continue;
    const { created } = await db.addCard({
      ...c,
      subskill_id: lesson.value.subskill_id,
      source: 'lesson',
      source_ref: `${lesson.value.slug}:summary:${idx}`,
    });
    if (created) added += 1;
  }
  await refreshSnap();
  showToast(added ? `Добавлено карточек: ${added}` : 'Эти карточки уже есть в колоде');
}

function openLiveDebrief() {
  if (!lesson.value) return;
  cleanupAudio();
  openDebrief(lesson.value.id);
}

function finishToToday() {
  cleanupAudio();
  closeLesson();
  setTab('today');
}

function letterTileClass(idx: number, silentIndices: number[]): string {
  const tapped = tapSet.value.has(idx);
  if (!stepResult.value) return tapped ? 'is-selected' : '';
  const isSilent = silentIndices.includes(idx);
  if (isSilent && tapped) return 'is-right';
  if (isSilent && !tapped) return 'is-missed';
  if (!isSilent && tapped) return 'is-wrong';
  return '';
}

const needsCheckButton = computed(() => {
  if (!step.value || stepResult.value) return false;
  return ['tap_silent', 'type_recall', 'dictation', 'tile_build', 'free_write'].includes(step.value.kind);
});
</script>

<template>
  <div v-if="lesson" class="focus-screen">
    <div class="focus-progress-thread">
      <div class="focus-progress-fill" :style="{ width: `${progressPct}%` }" />
    </div>

    <div class="focus-topbar">
      <button class="icon-btn" type="button" aria-label="Закрыть" @click="handleClose">
        <X :size="17" />
      </button>
      <span class="subtle" style="font-size: 0.84rem">
        {{ isSummary ? 'Итог урока' : `${stepIdx + 1} / ${steps.length}` }}
      </span>
      <button v-if="!isSummary" class="btn btn-sm" type="button" @click="handleOpenAsk">? Тутору</button>
      <span v-else style="width: 36px" />
    </div>

    <div class="focus-body">
      <!-- LESSON SUMMARY -->
      <div v-if="isSummary" class="stack">
        <div>
          <p class="meta-line" style="margin: 0 0 6px">Урок пройден</p>
          <h2 class="display-h2">{{ lesson.title }}</h2>
          <p class="muted" style="margin-top: 8px">
            <template v-if="snap?.mode === 'cloud'">
              Все попытки, свободные фразы и вопросы сохранены. Можно сразу открыть живой разбор на полях с тьютором.
            </template>
            <template v-else>Прогресс сохранён локально в IndexedDB.</template>
          </p>
        </div>

        <section v-if="lesson.body?.suggestedCards?.length" class="stack" style="gap: 0">
          <div class="catalogue-head">
            <strong style="font-size: 0.95rem">Карточки из урока ({{ lesson.body.suggestedCards.length }})</strong>
            <button class="btn btn-sm" type="button" @click="addSelectedSuggestedCards">Добавить выбранные</button>
          </div>
          <div class="catalogue-list">
            <label
              v-for="(c, idx) in lesson.body.suggestedCards"
              :key="idx"
              class="catalogue-entry catalogue-row"
              style="cursor: pointer"
            >
              <div>
                <div class="card-row-fr">{{ c.front.primary }}</div>
                <div class="card-row-sub">{{ c.back.primary }}</div>
              </div>
              <input
                type="checkbox"
                :checked="summarySelected.has(idx)"
                style="width: 18px; height: 18px; accent-color: var(--vermilion)"
                @change="toggleSuggestedCard(idx)"
              />
            </label>
          </div>
        </section>

        <section v-if="lessonQuestions.length" class="stack" style="gap: 8px">
          <strong>Сохранённые вопросы тутору ({{ lessonQuestions.length }})</strong>
          <div v-for="q in lessonQuestions" :key="q.id" class="well" style="font-size: 0.88rem">{{ q.text }}</div>
        </section>
      </div>

      <!-- THEORY STEP -->
      <div v-else-if="step?.kind === 'theory'" class="stack">
        <p class="meta-line" style="margin: 0">Теория</p>
        <h2 class="display-h2">{{ step.title }}</h2>
        <p class="muted" style="margin: 0; font-size: 0.96rem; line-height: 1.55">{{ step.body }}</p>
        <div class="theory-list">
          <div v-for="(ex, i) in step.examples" :key="i" class="theory-item">
            <div>
              <div class="fr" style="font-size: 1.18rem; font-weight: 600">{{ ex.fr }}</div>
              <div v-if="ex.phonetic" class="subtle" style="font-size: 0.82rem; font-family: var(--font-mono); margin-top: 2px">
                {{ ex.phonetic }}
              </div>
              <div v-if="ex.note" class="muted" style="font-size: 0.85rem; margin-top: 2px">{{ ex.note }}</div>
            </div>
            <div v-if="speechSupported" style="display: flex; gap: 6px; flex-shrink: 0">
              <button class="icon-btn" type="button" aria-label="Послушать" @click="playAudio(ex.fr, 0.94)">
                <Play :size="14" />
              </button>
              <button class="icon-btn" type="button" aria-label="Медленно" @click="playAudio(ex.fr, 0.7)">
                <Turtle :size="15" />
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- STORY STEP (Comprehensible Input) -->
      <div v-else-if="step?.kind === 'story'" class="stack">
        <div>
          <p class="page-meta">Мини-история · Comprehensible Input</p>
          <h2 class="fr-hero" style="font-size: 1.55rem; margin-top: 2px">{{ step.title }}</h2>
          <p v-if="step.subtitle" class="hero-sub" style="margin-top: 4px; font-size: 0.88rem">{{ step.subtitle }}</p>
        </div>

        <div v-if="speechSupported" style="display: flex; gap: 8px; flex-wrap: wrap">
          <button
            v-if="playingStoryIdx === null"
            class="btn btn-audio"
            type="button"
            @click="playFullStory(step.sentences)"
          >
            <Play :size="14" /> Слушать всю историю
          </button>
          <button v-else class="btn btn-sm" type="button" @click="stopStoryAudio">
            <Square :size="13" /> Остановить
          </button>
        </div>

        <div class="story-frame">
          <div
            v-for="(sen, idx) in step.sentences"
            :key="idx"
            class="story-line"
            :class="{ 'is-playing': playingStoryIdx === idx }"
            @click="toggleLine(idx)"
          >
            <div class="row-between" style="align-items: flex-start">
              <div class="fr-dialogue" style="flex: 1">{{ sen.fr }}</div>
              <button
                v-if="speechSupported"
                class="icon-btn"
                type="button"
                style="width: 30px; height: 30px; flex-shrink: 0"
                aria-label="Озвучить фразу"
                @click.stop="playStorySentence(idx, sen.fr)"
              >
                <Volume2 :size="14" />
              </button>
            </div>
            <div v-if="revealedLines.has(idx)" class="story-ru">{{ sen.ru }}</div>
            <div v-else class="subtle" style="font-size: 0.74rem; margin-top: 3px">Тап — перевод</div>
          </div>
        </div>

        <div class="stack" style="gap: 14px; margin-top: 4px">
          <div v-for="(q, qi) in step.questions" :key="qi" class="stack" style="gap: 8px">
            <div style="font-weight: 630; font-size: 0.94rem">{{ qi + 1 }}. {{ q.prompt }}</div>
            <div class="option-list">
              <button
                v-for="(opt, oi) in q.options"
                :key="oi"
                class="option-btn"
                :class="{
                  'is-correct': qi in storyAnswers && oi === q.answerIndex,
                  'is-wrong': qi in storyAnswers && storyAnswers[qi] === oi && oi !== q.answerIndex,
                }"
                type="button"
                :disabled="qi in storyAnswers"
                @click="pickStoryOption(qi, oi)"
              >
                {{ opt }}
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- SHADOWING STEP (Phonological loop + optional self-recording) -->
      <div v-else-if="step?.kind === 'shadowing'" class="stack">
        <p class="meta-line" style="margin: 0">Вслух · Shadowing</p>
        <div style="font-size: 1rem; font-weight: 600">{{ step.prompt }}</div>

        <div class="shadowing-plate">
          <div class="fr-hero" style="font-size: 1.55rem">{{ step.phrase }}</div>
          <div v-if="step.phonetic" class="subtle" style="font-family: var(--font-mono); font-size: 0.86rem">
            {{ step.phonetic }}
          </div>
          <div class="muted" style="font-size: 0.92rem">{{ step.translation }}</div>
          <div v-if="step.tip" class="criterion-note">{{ step.tip }}</div>

          <div style="display: flex; gap: 8px; flex-wrap: wrap; padding-top: 4px">
            <button
              v-if="speechSupported"
              class="btn btn-audio"
              type="button"
              @click="playAudio(step.audio || step.phrase, 0.92, true)"
            >
              <Play :size="14" /> Диктор 1×
            </button>
            <button
              v-if="speechSupported"
              class="btn btn-audio"
              type="button"
              @click="playAudio(step.audio || step.phrase, 0.68, true)"
            >
              <Turtle :size="15" /> 0.7×
            </button>
            <button
              v-if="recordingSupported"
              class="btn btn-sm"
              :class="{ 'btn-rec-active': isRecording }"
              type="button"
              @click="toggleRecording"
            >
              <Square v-if="isRecording" :size="14" />
              <Mic v-else :size="14" />
              {{ isRecording ? 'Стоп запись' : 'Записать себя' }}
            </button>
            <button v-if="recordedUrl" class="btn btn-sm" type="button" @click="playRecordedSelf">
              <Volume2 :size="14" /> Моя запись
            </button>
          </div>
        </div>

        <div v-if="!stepResult" class="row-between" style="gap: 10px">
          <button class="btn" style="flex: 1" type="button" @click="finishShadowing('hard')">
            Было сложно · отметить
          </button>
          <button class="btn btn-primary" style="flex: 1" type="button" @click="finishShadowing('ok')">
            <Check :size="16" /> Получилось вслух
          </button>
        </div>

        <div
          v-if="stepResult"
          class="verdict-card"
          :class="stepResult.verdict === 'correct' ? 'verdict-correct' : 'verdict-near'"
        >
          <strong>{{ stepResult.verdict === 'correct' ? 'Засчитано' : 'Отмечено для разбора' }}</strong>
          <div class="muted" style="font-size: 0.88rem">{{ stepResult.note }}</div>
        </div>
      </div>

      <!-- INTERACTIVE EXERCISE STEPS -->
      <div v-else-if="step" class="stack">
        <p v-if="'interleaved' in step && step.interleaved" class="meta-line" style="margin: 0">
          <span class="ed-tag is-accent">Перемешивание тем</span>
        </p>
        <p v-else-if="step.kind === 'free_write'" class="meta-line" style="margin: 0">
          <span class="ed-tag is-accent">Свободный ответ · для разбора с тутором</span>
        </p>

        <div style="font-size: 1.02rem; font-weight: 640">{{ step.prompt }}</div>

        <!-- Choice / Listen Choice -->
        <template v-if="step.kind === 'choice' || step.kind === 'listen_choice'">
          <div v-if="step.frenchFocus" class="fr-hero">{{ step.frenchFocus }}</div>
          <div v-if="(step.kind === 'listen_choice' || step.audio) && speechSupported" style="display: flex; gap: 8px; flex-wrap: wrap">
            <button class="btn btn-audio" type="button" @click="playAudio(step.audio, 0.94, true)">
              <Play :size="14" /> Послушать
            </button>
            <button class="btn btn-audio" type="button" @click="playAudio(step.audio, 0.7, true)">0.75×</button>
          </div>
          <div class="option-list">
            <button
              v-for="(opt, idx) in step.options"
              :key="idx"
              class="option-btn"
              :class="{
                'is-correct': Boolean(stepResult) && idx === step.answerIndex,
                'is-wrong': Boolean(stepResult) && stepResult?.chosenIdx === idx && idx !== step.answerIndex,
              }"
              type="button"
              :disabled="Boolean(stepResult)"
              @click="pickOption(idx)"
            >
              {{ opt }}
            </button>
          </div>
        </template>

        <!-- Tap Silent -->
        <template v-else-if="step.kind === 'tap_silent'">
          <div v-if="step.translation" class="muted" style="font-size: 0.9rem">{{ step.translation }}</div>
          <div class="word-tiles">
            <button
              v-for="(ch, idx) in Array.from(step.word)"
              :key="idx"
              class="letter-tile"
              :class="letterTileClass(idx, step.silentIndices)"
              type="button"
              :disabled="Boolean(stepResult)"
              @click="toggleTapChar(idx)"
            >
              {{ ch }}
            </button>
          </div>
        </template>

        <!-- Type Recall / Dictation -->
        <template v-else-if="step.kind === 'type_recall' || step.kind === 'dictation'">
          <div v-if="step.kind === 'dictation' && step.audio && speechSupported" class="dictation-bar">
            <button class="btn btn-primary btn-sm" type="button" @click="playAudio(step.audio, 0.94, true)">
              <Play :size="14" /> Послушать фразу
            </button>
            <button class="btn btn-sm" type="button" @click="playAudio(step.audio, 0.68, true)">
              <Turtle :size="15" /> 0.7×
            </button>
            <span v-if="listens" class="subtle" style="font-size: 0.8rem">прослушано: {{ listens }}</span>
          </div>
          <div v-if="step.hintRu" class="muted" style="font-size: 0.86rem">{{ step.hintRu }}</div>
          <input
            ref="recallInputEl"
            :value="typedValue"
            class="fr-input"
            type="text"
            lang="fr"
            autocapitalize="off"
            autocorrect="off"
            spellcheck="false"
            autocomplete="off"
            :placeholder="step.kind === 'dictation' ? 'Запиши услышанное по-французски…' : 'Введи по-французски…'"
            :disabled="Boolean(stepResult)"
            @input="handleTextInput"
            @keydown.enter.prevent="checkCurrentStep"
          />
          <AccentBar v-if="!stepResult" @insert="insertAccent" />
        </template>

        <!-- Tile Build -->
        <template v-else-if="step.kind === 'tile_build'">
          <div class="tile-tray">
            <template v-if="builtTiles.length">
              <button
                v-for="(ti, pos) in builtTiles"
                :key="`${ti}-${pos}`"
                class="word-chip"
                type="button"
                :disabled="Boolean(stepResult)"
                @click="removeTile(pos)"
              >
                {{ pos === 0 ? step.tiles[ti].charAt(0).toUpperCase() + step.tiles[ti].slice(1) : step.tiles[ti] }}
              </button>
            </template>
            <span v-else class="subtle" style="font-size: 0.88rem">Нажимай на слова ниже, чтобы собрать фразу…</span>
          </div>
          <div class="tile-bank">
            <button
              v-for="(w, ti) in step.tiles"
              :key="ti"
              class="word-chip"
              :class="{ 'is-used': builtTiles.includes(ti) }"
              type="button"
              :disabled="Boolean(stepResult)"
              @click="addTile(ti)"
            >
              {{ w }}
            </button>
          </div>
        </template>

        <!-- Dialogue -->
        <template v-else-if="step.kind === 'dialogue'">
          <div class="dialogue-list">
            <div
              v-for="(ln, idx) in step.lines"
              :key="idx"
              class="bubble"
              :class="{ 'is-me': ln.speaker.toLowerCase() === CONFIG.LEARNER_NAME.toLowerCase() }"
              @click="toggleLine(idx)"
            >
              <div class="row-between">
                <span class="bubble-speaker">{{ ln.speaker }}</span>
                <button
                  v-if="speechSupported"
                  class="btn-ghost btn-sm"
                  type="button"
                  style="padding: 2px 6px; min-height: 26px"
                  @click.stop="playAudio(ln.fr, 0.9)"
                >
                  <Volume2 :size="14" />
                </button>
              </div>
              <div class="fr-dialogue">{{ ln.fr }}</div>
              <div v-if="revealedLines.has(idx)" class="bubble-ru">{{ ln.ru }}</div>
              <div v-else class="subtle" style="font-size: 0.74rem; margin-top: 4px">Тап — показать перевод</div>
            </div>
          </div>
          <div style="font-weight: 640; margin-top: 6px">{{ step.yourTurnPrompt }}</div>
          <div class="option-list">
            <button
              v-for="(opt, idx) in step.options"
              :key="idx"
              class="option-btn fr"
              :class="{
                'is-correct': Boolean(stepResult) && idx === step.answerIndex,
                'is-wrong': Boolean(stepResult) && stepResult?.chosenIdx === idx && idx !== step.answerIndex,
              }"
              type="button"
              :disabled="Boolean(stepResult)"
              @click="pickOption(idx)"
            >
              {{ opt }}
            </button>
          </div>
        </template>

        <!-- Free Write (Forced Output for Socratic Debrief) -->
        <template v-else-if="step.kind === 'free_write'">
          <div v-if="step.hintRu" class="muted" style="font-size: 0.88rem">{{ step.hintRu }}</div>
          <ul v-if="step.checklist?.length" class="point-list is-ochre" style="margin: 2px 0">
            <li v-for="(item, i) in step.checklist" :key="i">{{ item }}</li>
          </ul>
          <textarea
            ref="recallInputEl"
            :value="typedValue"
            class="fr-input"
            rows="3"
            lang="fr"
            autocapitalize="off"
            autocorrect="off"
            spellcheck="false"
            placeholder="Напиши свои 1–3 предложения по-французски…"
            :disabled="Boolean(stepResult)"
            @input="handleTextInput"
          />
          <AccentBar v-if="!stepResult" @insert="insertAccent" />
        </template>

        <!-- Verdict Card -->
        <div
          v-if="stepResult"
          class="verdict-card"
          :class="
            stepResult.verdict === 'correct'
              ? 'verdict-correct'
              : stepResult.verdict === 'near'
                ? 'verdict-near'
                : 'verdict-wrong'
          "
        >
          <div class="row-between">
            <strong>
              {{
                step.kind === 'free_write'
                  ? 'Сохранено для тутора · примерный ориентир'
                  : stepResult.verdict === 'correct'
                    ? 'Верно'
                    : stepResult.verdict === 'near'
                      ? 'Почти — обрати внимание на акцент'
                      : 'Верный вариант'
              }}
            </strong>
            <button
              v-if="speechSupported && (('audio' in step && step.audio) || step.kind === 'free_write')"
              class="btn btn-audio btn-sm"
              type="button"
              @click="playAudio(step.kind === 'free_write' ? step.sampleModel : 'audio' in step ? step.audio : '')"
            >
              <Play :size="13" />
            </button>
          </div>
          <!-- eslint-disable-next-line vue/no-v-html -->
          <div v-if="stepResult.diffHtml" class="fr" style="font-size: 1.15rem; font-weight: 600" v-html="stepResult.diffHtml" />
          <div v-else class="fr" style="font-size: 1.15rem; font-weight: 600">{{ stepResult.expected }}</div>
          <div v-if="step.kind === 'free_write' && step.sampleRu" class="muted" style="font-size: 0.86rem">
            {{ step.sampleRu }}
          </div>
          <div v-if="stepResult.note" class="muted" style="font-size: 0.85rem">{{ stepResult.note }}</div>
          <div v-if="stepResult.verdict !== 'correct' && step.kind !== 'free_write'">
            <button class="btn btn-sm" type="button" @click="handleOpenAsk">? Спросить тутора</button>
          </div>
        </div>
      </div>
    </div>

    <div v-if="isSummary || step?.kind === 'theory' || stepResult || needsCheckButton" class="focus-footer">
      <div v-if="isSummary" class="stack" style="gap: 8px">
        <button
          v-if="snap?.mode === 'cloud'"
          class="btn btn-primary btn-full"
          type="button"
          @click="openLiveDebrief"
        >
          Разобрать урок с тьютором
        </button>
        <button
          class="btn btn-full"
          :class="{ 'btn-primary': snap?.mode !== 'cloud' }"
          type="button"
          @click="finishToToday"
        >
          На главный экран
        </button>
      </div>
      <button v-else-if="step?.kind === 'theory' || stepResult" class="btn btn-primary btn-full" type="button" @click="nextStep">
        Дальше
      </button>
      <button v-else-if="needsCheckButton" class="btn btn-primary btn-full" type="button" @click="checkCurrentStep">
        {{ step?.kind === 'free_write' ? 'Сохранить ответ для разбора' : 'Проверить' }}
      </button>
    </div>
  </div>
</template>
