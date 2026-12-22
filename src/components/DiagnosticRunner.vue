<script setup lang="ts">
import { computed, ref } from 'vue';
import { Play, Sparkles, Turtle, X } from 'lucide-vue-next';
import type { DiagnosticResult } from '../types';
import { aiFinishDiagnostic, aiGenerateLesson, isAiAvailable } from '../lib/ai';
import { db } from '../lib/db';
import { DIAGNOSTIC_PROBES, INTEREST_PRESETS } from '../lib/livingSeed';
import { applyDesktopPostfixShortcut, insertCharAtCursor, speakFrench, speechSupported } from '../lib/french';
import { useTutorStore } from '../composables/useTutorStore';
import AccentBar from './AccentBar.vue';

const { snap, learnerName, closeDiagnostic, refreshSnap, showToast, startLesson, setTab } = useTutorStore();

// Step 0 = Profile & goals, Steps 1..N = probes, N+1 = Result
const stepIdx = ref(0);
const displayName = ref(snap.value?.profile?.display_name || learnerName.value || 'Denis');
const goal = ref(snap.value?.profile?.goal || 'Уверенно говорить в кафе, поездках и бытовых диалогах (цель A2)');
const contextNote = ref(snap.value?.profile?.context_note || '');
const selectedInterests = ref<Set<string>>(
  new Set(snap.value?.profile?.interests?.length ? snap.value.profile.interests : ['Кафе и еда', 'Путешествия']),
);

const answers = ref<Record<string, string>>({});
const inputEl = ref<HTMLInputElement | HTMLTextAreaElement | null>(null);
const submitting = ref(false);
const error = ref('');
const result = ref<DiagnosticResult | null>(null);
const generatingFirst = ref(false);

const totalSteps = DIAGNOSTIC_PROBES.length + 1;
const currentProbe = computed(() =>
  stepIdx.value >= 1 && stepIdx.value <= DIAGNOSTIC_PROBES.length ? DIAGNOSTIC_PROBES[stepIdx.value - 1] : null,
);
const isResult = computed(() => stepIdx.value > DIAGNOSTIC_PROBES.length);
const progressPct = computed(() => Math.round((Math.min(stepIdx.value + 1, totalSteps + 1) / (totalSteps + 1)) * 100));

function toggleInterest(label: string) {
  const next = new Set(selectedInterests.value);
  if (next.has(label)) next.delete(label);
  else next.add(label);
  selectedInterests.value = next;
}

function handleProbeInput(probeId: string, e: Event) {
  const el = e.target as HTMLInputElement | HTMLTextAreaElement;
  const converted = applyDesktopPostfixShortcut(el);
  answers.value = { ...answers.value, [probeId]: converted ?? el.value };
}

function insertAccent(ch: string) {
  if (!currentProbe.value) return;
  const pid = currentProbe.value.id;
  if (!inputEl.value) {
    answers.value = { ...answers.value, [pid]: (answers.value[pid] || '') + ch };
    return;
  }
  answers.value = { ...answers.value, [pid]: insertCharAtCursor(inputEl.value, ch) };
}

function pickChoice(probeId: string, option: string) {
  answers.value = { ...answers.value, [probeId]: option };
}

async function finishDiagnostic() {
  submitting.value = true;
  error.value = '';
  const payload = {
    displayName: displayName.value.trim() || 'Denis',
    goal: goal.value.trim(),
    contextNote: contextNote.value.trim(),
    interests: [...selectedInterests.value],
    answers: DIAGNOSTIC_PROBES.map(p => ({
      id: p.id,
      prompt: p.prompt,
      kind: p.kind,
      answer: (answers.value[p.id] || '').trim() || '(пропущено)',
    })),
  };

  if (!isAiAvailable()) {
    await db.saveProfile({
      display_name: payload.displayName,
      goal: payload.goal,
      context_note: payload.contextNote,
      interests: payload.interests,
      diagnostic_completed_at: new Date().toISOString(),
      diagnostic_summary: 'Профиль и цель сохранены локально. Войди в облачный аккаунт для полной AI-калибровки.',
    });
    await refreshSnap();
    result.value = {
      cefrLevel: snap.value?.profile?.cefr_level || 'A1',
      summaryRu: 'Профиль, цели и интересы сохранены локально. Когда подключишь облако, AI-тьютор откалибрует всю карту навыков.',
      strengths: ['Заданы личная цель и темы интересов'],
      focusAreas: ['Базовая практика чтения, карточек и коротких сцен'],
      skillUpdates: [],
      starterCards: [],
    };
    stepIdx.value = DIAGNOSTIC_PROBES.length + 1;
    submitting.value = false;
    return;
  }

  try {
    const res = await aiFinishDiagnostic(payload);
    result.value = res;
    await db.syncNow();
    await refreshSnap();
    stepIdx.value = DIAGNOSTIC_PROBES.length + 1;
    showToast(`Диагностика завершена · уровень ${res.cefrLevel}`);
  } catch (err: unknown) {
    error.value = (err as Error)?.message || 'Не удалось завершить диагностику';
  } finally {
    submitting.value = false;
  }
}

async function goNext() {
  if (stepIdx.value < DIAGNOSTIC_PROBES.length) {
    stepIdx.value += 1;
  } else {
    await finishDiagnostic();
  }
}

function goBack() {
  if (stepIdx.value > 0 && !isResult.value) {
    stepIdx.value -= 1;
  }
}

async function generateFirstLesson() {
  if (generatingFirst.value) return;
  generatingFirst.value = true;
  try {
    const { lesson } = await aiGenerateLesson();
    await db.upsertLessonLocal(lesson);
    await refreshSnap();
    closeDiagnostic();
    startLesson(lesson.id);
  } catch (err: unknown) {
    showToast((err as Error)?.message || 'Не удалось собрать урок');
  } finally {
    generatingFirst.value = false;
  }
}

function finishToCahier() {
  closeDiagnostic();
  setTab('today');
}
</script>

<template>
  <div class="focus-screen">
    <div class="focus-progress-thread">
      <div class="focus-progress-fill" :style="{ width: `${progressPct}%` }" />
    </div>

    <div class="focus-topbar">
      <button class="icon-btn" type="button" aria-label="Закрыть" @click="closeDiagnostic">
        <X :size="17" />
      </button>
      <span class="subtle" style="font-size: 0.84rem">
        {{ isResult ? 'Итог диагностики' : `Калибровка · ${stepIdx + 1} / ${totalSteps}` }}
      </span>
      <button v-if="stepIdx > 0 && !isResult" class="text-action" type="button" @click="goBack">Назад</button>
      <span v-else style="width: 34px" />
    </div>

    <div class="focus-body">
      <!-- STEP 0: Profile & Goals -->
      <div v-if="stepIdx === 0" class="stack" style="gap: 18px">
        <div>
          <p class="meta-line" style="margin: 0 0 6px">3-минутная калибровка Cahier</p>
          <h1 class="display-h2">Настроим тетрадь под тебя</h1>
          <p class="muted" style="margin: 8px 0 0; font-size: 0.92rem">
            Тьютор использует твой контекст и 4 короткие пробы, чтобы выставить реальный уровень на карте и подбирать
            темы уроков, текстов и сцен.
          </p>
        </div>

        <label class="stack" style="gap: 5px; font-size: 0.88rem">
          <span>Как к тебе обращаться</span>
          <input v-model="displayName" class="ui-input" type="text" placeholder="Например: Денис" />
        </label>

        <label class="stack" style="gap: 5px; font-size: 0.88rem">
          <span>Главная цель на ближайшие 2–3 месяца</span>
          <input
            v-model="goal"
            class="ui-input"
            type="text"
            placeholder="Например: спокойно говорить в кафе и поездках, закрыть базу A1–A2"
          />
        </label>

        <label class="stack" style="gap: 5px; font-size: 0.88rem">
          <span>Пара слов о себе (необязательно — для живых примеров)</span>
          <textarea
            v-model="contextNote"
            class="ui-input"
            rows="2"
            placeholder="Например: живу в Тбилиси, работаю в IT, два кота, люблю кофе и кино"
          />
        </label>

        <div class="stack" style="gap: 8px">
          <span style="font-size: 0.88rem">Интересные темы для чтения и сцен</span>
          <div class="quick-chips">
            <button
              v-for="item in INTEREST_PRESETS"
              :key="item"
              class="quick-chip"
              :class="{ 'is-active': selectedInterests.has(item) }"
              type="button"
              @click="toggleInterest(item)"
            >
              {{ item }}
            </button>
          </div>
        </div>
      </div>

      <!-- STEPS 1..4: Language Probes -->
      <div v-else-if="currentProbe" class="stack" style="gap: 16px">
        <p class="meta-line" style="margin: 0">Проба {{ stepIdx }} из {{ DIAGNOSTIC_PROBES.length }} · {{ currentProbe.title }}</p>
        <h2 class="display-h2" style="font-size: 1.55rem">{{ currentProbe.prompt }}</h2>
        <p v-if="currentProbe.hintRu" class="muted" style="margin: 0; font-size: 0.88rem">{{ currentProbe.hintRu }}</p>

        <!-- Choice probe -->
        <div v-if="currentProbe.kind === 'choice' && currentProbe.options" class="option-list">
          <button
            v-for="opt in currentProbe.options"
            :key="opt"
            class="option-btn"
            :class="{ 'is-correct': answers[currentProbe.id] === opt }"
            type="button"
            @click="pickChoice(currentProbe.id, opt)"
          >
            {{ opt }}
          </button>
        </div>

        <!-- Audio + type probe -->
        <template v-else-if="currentProbe.kind === 'listen_type'">
          <div v-if="currentProbe.audio && speechSupported" class="dictation-bar">
            <button class="btn btn-primary btn-sm" type="button" @click="speakFrench(currentProbe.audio, 0.94)">
              <Play :size="14" /> Послушать
            </button>
            <button class="btn btn-sm" type="button" @click="speakFrench(currentProbe.audio, 0.7)">
              <Turtle :size="15" /> 0.7×
            </button>
          </div>
          <input
            ref="inputEl"
            :value="answers[currentProbe.id] || ''"
            class="fr-input"
            type="text"
            lang="fr"
            autocapitalize="off"
            autocorrect="off"
            spellcheck="false"
            placeholder="Запиши услышанное или перевод…"
            @input="handleProbeInput(currentProbe.id, $event)"
          />
          <AccentBar @insert="insertAccent" />
        </template>

        <!-- Translate / Free probe -->
        <template v-else>
          <textarea
            ref="inputEl"
            :value="answers[currentProbe.id] || ''"
            class="fr-input"
            rows="3"
            lang="fr"
            autocapitalize="off"
            autocorrect="off"
            spellcheck="false"
            placeholder="Напиши свой вариант…"
            @input="handleProbeInput(currentProbe.id, $event)"
          />
          <AccentBar @insert="insertAccent" />
        </template>

        <div v-if="error" class="verdict-card verdict-wrong" style="font-size: 0.88rem">
          {{ error }}
        </div>
      </div>

      <!-- RESULT -->
      <div v-else-if="isResult && result" class="stack" style="gap: 20px">
        <div>
          <p class="meta-line" style="margin: 0 0 6px">
            <span class="ed-tag is-accent">Точка старта · {{ result.cefrLevel }}</span>
          </p>
          <h1 class="display-h2">Твоя тетрадь настроена</h1>
        </div>

        <div class="editorial-note">
          <p style="margin: 0; font-size: 0.96rem; line-height: 1.56">{{ result.summaryRu }}</p>
        </div>

        <div class="two-col-notes">
          <div v-if="result.strengths?.length" class="stack" style="gap: 8px">
            <div class="inspector-label">Сильные опоры</div>
            <ul class="point-list is-sage">
              <li v-for="(s, i) in result.strengths" :key="i">{{ s }}</li>
            </ul>
          </div>
          <div v-if="result.focusAreas?.length" class="stack" style="gap: 8px">
            <div class="inspector-label">Фокус на первые 2 недели</div>
            <ul class="point-list is-ochre">
              <li v-for="(f, i) in result.focusAreas" :key="i">{{ f }}</li>
            </ul>
          </div>
        </div>

        <div v-if="result.starterCards?.length" class="well" style="font-size: 0.88rem">
          В колоду Fichier добавлено стартовых карточек по итогам диагностики: <strong>{{ result.starterCards.length }}</strong>.
        </div>
      </div>
    </div>

    <div class="focus-footer">
      <div v-if="isResult" class="stack" style="gap: 8px">
        <button
          v-if="snap?.mode === 'cloud'"
          class="btn btn-primary btn-full"
          type="button"
          :disabled="generatingFirst"
          @click="generateFirstLesson"
        >
          <Sparkles :size="15" />
          {{ generatingFirst ? 'Собираю персональный урок…' : 'Собрать мой персональный урок' }}
        </button>
        <button class="btn btn-full" :class="{ 'btn-primary': snap?.mode !== 'cloud' }" type="button" @click="finishToCahier">
          Открыть тетрадь
        </button>
      </div>
      <button v-else class="btn btn-primary btn-full" type="button" :disabled="submitting" @click="goNext">
        {{
          submitting
            ? 'Тьютор оценивает ответы и калибрует карту…'
            : stepIdx === DIAGNOSTIC_PROBES.length
              ? 'Завершить диагностику'
              : 'Дальше'
        }}
      </button>
    </div>
  </div>
</template>
