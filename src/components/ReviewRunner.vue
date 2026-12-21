<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { Play, Volume2, X } from 'lucide-vue-next';
import type { Card } from '../types';
import { PHRASES_OF_DAY } from '../lib/seed';
import { db } from '../lib/db';
import {
  applyDesktopPostfixShortcut,
  gradeFrenchInput,
  insertCharAtCursor,
  speakFrench,
  speechSupported,
  type GradeResult,
} from '../lib/french';
import { buildDailyQueue, buildForecast7Days, previewRatings } from '../lib/srs';
import { pluralCards, useTutorStore } from '../composables/useTutorStore';
import AccentBar from './AccentBar.vue';

const { snap, limits, closeReview, refreshSnap, openAsk, showToast, sheet } = useTutorStore();

const initialQueue = snap.value ? buildDailyQueue(snap.value.cards, snap.value.reviews, limits.value).queue : [];
const queueIds = ref<string[]>(initialQueue.map(c => c.id));
const doneCount = ref(0);
const passedCount = ref(0);
const revealed = ref(false);
const suggestedRating = ref<1 | 2 | 3 | 4 | null>(null);
const typedInput = ref('');
const typedGraded = ref<GradeResult | null>(null);
const tapSet = ref<Set<number>>(new Set());
const cardStartedAt = ref(Date.now());
const srsInputEl = ref<HTMLInputElement | null>(null);

let lastReviewUndo: { cardBefore: Card; reviewId: string; cardId: string; wasAgain: boolean } | null = null;

const currentCard = computed<Card | null>(() => {
  const id = queueIds.value[0];
  if (!id || !snap.value) return null;
  return snap.value.cards.find(c => c.id === id) ?? null;
});

const totalCount = computed(() => queueIds.value.length + doneCount.value);
const progressPct = computed(() => (totalCount.value ? Math.round((doneCount.value / totalCount.value) * 100) : 100));

const previews = computed(() => (currentCard.value ? previewRatings(currentCard.value) : null));
const needsTyping = computed(() =>
  Boolean(currentCard.value && (currentCard.value.kind === 'ru_fr' || currentCard.value.kind === 'cloze') && !revealed.value),
);
const isTapCard = computed(() =>
  Boolean(
    currentCard.value &&
      currentCard.value.kind === 'pronunciation' &&
      currentCard.value.front?.word &&
      Array.isArray(currentCard.value.front?.silentIndices),
  ),
);

const dailyStats = computed(() =>
  snap.value ? buildDailyQueue(snap.value.cards, snap.value.reviews, limits.value) : null,
);
const tomorrowCount = computed(() => (snap.value ? buildForecast7Days(snap.value.cards)[1]?.count || 0 : 0));
const phraseOfDay = computed(() => PHRASES_OF_DAY[Math.floor(Date.now() / 86400000) % PHRASES_OF_DAY.length]);
const retentionPct = computed(() =>
  doneCount.value ? Math.round((passedCount.value / doneCount.value) * 100) : dailyStats.value?.retentionPct ?? 100,
);

const ratingButtons: Array<{ r: 1 | 2 | 3 | 4; label: string }> = [
  { r: 1, label: 'Снова' },
  { r: 2, label: 'Трудно' },
  { r: 3, label: 'Хорошо' },
  { r: 4, label: 'Легко' },
];

function handleInput(e: Event) {
  const el = e.target as HTMLInputElement;
  const converted = applyDesktopPostfixShortcut(el);
  typedInput.value = converted ?? el.value;
}

function insertAccent(ch: string) {
  if (!srsInputEl.value) {
    typedInput.value += ch;
    return;
  }
  typedInput.value = insertCharAtCursor(srsInputEl.value, ch);
}

function toggleTap(idx: number) {
  const next = new Set(tapSet.value);
  if (next.has(idx)) next.delete(idx);
  else next.add(idx);
  tapSet.value = next;
}

function tapClass(idx: number, silentIndices: number[]): string {
  const tapped = tapSet.value.has(idx);
  if (!revealed.value) return tapped ? 'is-selected' : '';
  const isSilent = silentIndices.includes(idx);
  if (isSilent && tapped) return 'is-right';
  if (isSilent && !tapped) return 'is-missed';
  if (!isSilent && tapped) return 'is-wrong';
  return '';
}

function reveal() {
  if (revealed.value || !currentCard.value) return;
  revealed.value = true;
  if (currentCard.value.kind === 'ru_fr' || currentCard.value.kind === 'cloze') {
    const accepted = currentCard.value.front?.accepted || [currentCard.value.back?.primary || ''];
    const graded = gradeFrenchInput(typedInput.value, accepted);
    typedGraded.value = graded;
    suggestedRating.value = graded.verdict === 'correct' ? 3 : graded.verdict === 'near' ? 2 : 1;
  } else if (isTapCard.value && currentCard.value.front.silentIndices) {
    const exp = new Set(currentCard.value.front.silentIndices);
    const exact = tapSet.value.size === exp.size && [...exp].every(i => tapSet.value.has(i));
    suggestedRating.value = exact ? 3 : 1;
  }
  if (currentCard.value.tts_text) speakFrench(currentCard.value.tts_text);
}

function onSurfaceClick(e: MouseEvent) {
  if (needsTyping.value || isTapCard.value || revealed.value) return;
  if ((e.target as HTMLElement)?.closest('button')) return;
  reveal();
}

async function rate(r: 1 | 2 | 3 | 4) {
  if (!currentCard.value || !previews.value) return;
  const card = currentCard.value;
  const outcome = previews.value[r];
  const ms = Date.now() - cardStartedAt.value;
  const cardBefore = { ...card };
  const { reviewRecord } = await db.submitReview(card, outcome, ms);

  const nextQueue = queueIds.value.slice(1);
  if (r === 1) {
    nextQueue.splice(Math.min(2, nextQueue.length), 0, card.id);
  } else {
    doneCount.value += 1;
    passedCount.value += 1;
  }
  queueIds.value = nextQueue;
  revealed.value = false;
  suggestedRating.value = null;
  typedInput.value = '';
  typedGraded.value = null;
  tapSet.value = new Set();
  cardStartedAt.value = Date.now();

  await refreshSnap();

  lastReviewUndo = { cardBefore, reviewId: reviewRecord.id, cardId: card.id, wasAgain: r === 1 };
  showToast(
    `Записано · следующий раз ${outcome.label}`,
    'Отменить',
    async () => {
      if (!lastReviewUndo) return;
      const undo = lastReviewUndo;
      lastReviewUndo = null;
      await db.undoReview(undo.cardBefore, undo.reviewId);
      queueIds.value = [undo.cardId, ...queueIds.value.filter(id => id !== undo.cardId)];
      if (!undo.wasAgain) {
        doneCount.value = Math.max(0, doneCount.value - 1);
        passedCount.value = Math.max(0, passedCount.value - 1);
      }
      revealed.value = false;
      await refreshSnap();
      showToast('Оценка отменена');
    },
    5000,
  );
}

function askFromCard() {
  if (!currentCard.value) return;
  openAsk({
    lessonId: null,
    stepId: currentCard.value.id,
    context: {
      cardKind: currentCard.value.kind,
      prompt: currentCard.value.front?.primary || '',
      expected: currentCard.value.back?.primary || '',
      userAnswer: typedInput.value || '',
    },
  });
}

function onKeydown(e: KeyboardEvent) {
  if (sheet.value || !currentCard.value) return;
  const tag = (document.activeElement as HTMLElement | null)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  if (e.code === 'Space' && !revealed.value) {
    e.preventDefault();
    reveal();
  } else if (revealed.value && ['1', '2', '3', '4'].includes(e.key)) {
    rate(Number(e.key) as 1 | 2 | 3 | 4);
  }
}

onMounted(() => document.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown));
</script>

<template>
  <div class="focus-screen">
    <div class="focus-progress-thread">
      <div class="focus-progress-fill" :style="{ width: `${progressPct}%` }" />
    </div>

    <div class="focus-topbar">
      <button class="icon-btn" type="button" aria-label="Закрыть" @click="closeReview">
        <X :size="17" />
      </button>
      <span class="subtle" style="font-size: 0.84rem">
        {{ currentCard ? `Осталось ${queueIds.length}` : 'Готово' }}
      </span>
      <button v-if="currentCard" class="btn btn-sm" type="button" @click="askFromCard">? Тутору</button>
      <span v-else style="width: 36px" />
    </div>

    <!-- Session Complete -->
    <template v-if="!currentCard">
      <div class="focus-body" style="justify-content: center">
        <section class="shadowing-plate" style="text-align: center; padding: 32px 12px">
          <p class="meta-line" style="margin: 0; justify-content: center">Сессия завершена</p>
          <h2 class="display-h2">
            Сегодня: {{ pluralCards(dailyStats?.reviewedToday || doneCount) }}, удержание {{ retentionPct }}%
          </h2>
          <p class="muted" style="margin: 0">Завтра ждут {{ pluralCards(tomorrowCount) }}.</p>
          <div class="stack" style="gap: 8px; margin-top: 12px; padding-top: 16px; border-top: 1px solid var(--rule)">
            <div class="subtle" style="font-size: 0.78rem">Phrase du jour</div>
            <div class="fr-epigraph">«{{ phraseOfDay.fr }}»</div>
            <div class="muted" style="font-size: 0.88rem">{{ phraseOfDay.ru }}</div>
            <div v-if="speechSupported" style="margin-top: 4px">
              <button class="btn btn-audio btn-sm" type="button" @click="speakFrench(phraseOfDay.fr)">
                <Volume2 :size="14" /> Послушать
              </button>
            </div>
          </div>
        </section>
      </div>
      <div class="focus-footer">
        <button class="btn btn-primary btn-full" type="button" @click="closeReview">Вернуться</button>
      </div>
    </template>

    <!-- Active Card -->
    <template v-else>
      <div class="focus-body">
        <div class="srs-card" @click="onSurfaceClick">
          <!-- Audio front -->
          <template v-if="currentCard.kind === 'audio'">
            <div class="subtle" style="font-size: 0.84rem">Только аудио</div>
            <div style="display: flex; gap: 10px; flex-wrap: wrap; margin: 6px 0">
              <button class="btn btn-primary" type="button" @click="speakFrench(currentCard.tts_text, 0.94)">
                <Play :size="15" /> Прослушать
              </button>
              <button class="btn" type="button" @click="speakFrench(currentCard.tts_text, 0.7)">0.75×</button>
            </div>
          </template>

          <!-- Pronunciation tap front -->
          <template v-else-if="isTapCard && currentCard.front.word && currentCard.front.silentIndices">
            <div class="subtle" style="font-size: 0.84rem">
              {{ currentCard.front.subtitle || 'Отметь немые буквы' }}
            </div>
            <div class="word-tiles" style="justify-content: flex-start; padding: 4px 0">
              <button
                v-for="(ch, idx) in Array.from(currentCard.front.word)"
                :key="idx"
                class="letter-tile"
                :class="tapClass(idx, currentCard.front.silentIndices)"
                type="button"
                :disabled="revealed"
                @click="toggleTap(idx)"
              >
                {{ ch }}
              </button>
            </div>
          </template>

          <!-- Standard text front -->
          <template v-else>
            <div v-if="currentCard.front.subtitle" class="subtle" style="font-size: 0.84rem">
              {{ currentCard.front.subtitle }}
            </div>
            <div
              :class="
                currentCard.kind === 'fr_ru' || currentCard.kind === 'cloze' || currentCard.kind === 'pronunciation'
                  ? 'fr-hero'
                  : 'hero-title'
              "
            >
              {{ currentCard.front.primary }}
            </div>
            <div v-if="currentCard.kind === 'fr_ru' && currentCard.tts_text && speechSupported">
              <button class="btn btn-audio btn-sm" type="button" @click="speakFrench(currentCard.tts_text)">
                <Volume2 :size="14" /> Послушать
              </button>
            </div>
          </template>

          <!-- Typed input -->
          <div v-if="needsTyping" class="stack" style="gap: 8px; margin-top: 4px">
            <input
              ref="srsInputEl"
              :value="typedInput"
              class="fr-input"
              type="text"
              lang="fr"
              autocapitalize="off"
              autocorrect="off"
              spellcheck="false"
              autocomplete="off"
              :placeholder="currentCard.kind === 'cloze' ? 'Введи пропущенное слово…' : 'Введи по-французски…'"
              @input="handleInput"
              @keydown.enter.prevent="reveal"
            />
            <AccentBar @insert="insertAccent" />
          </div>

          <!-- Revealed answer -->
          <div v-if="revealed" class="srs-answer">
            <div
              v-if="typedGraded"
              class="verdict-card"
              :class="
                typedGraded.verdict === 'correct'
                  ? 'verdict-correct'
                  : typedGraded.verdict === 'near'
                    ? 'verdict-near'
                    : 'verdict-wrong'
              "
            >
              <div style="font-size: 0.82rem; font-weight: 650">
                {{
                  typedGraded.verdict === 'correct'
                    ? 'Точно'
                    : typedGraded.verdict === 'near'
                      ? 'Почти (акцент)'
                      : 'Есть расхождение'
                }}
              </div>
              <div v-if="typedGraded.verdict !== 'correct' && typedInput" class="muted" style="font-size: 0.84rem">
                Ты написал: {{ typedInput }}
              </div>
              <!-- eslint-disable-next-line vue/no-v-html -->
              <div class="fr" style="font-size: 1.15rem; font-weight: 600" v-html="typedGraded.diffHtml" />
            </div>

            <div class="row-between">
              <div
                :class="currentCard.kind === 'fr_ru' ? 'hero-title' : 'fr-hero'"
                style="font-size: 1.45rem"
              >
                {{ currentCard.back.primary }}
              </div>
              <button
                v-if="currentCard.tts_text && speechSupported"
                class="btn btn-audio btn-sm"
                type="button"
                @click="speakFrench(currentCard.tts_text)"
              >
                <Play :size="13" />
              </button>
            </div>
            <div v-if="currentCard.back.note" class="muted" style="font-size: 0.9rem">
              {{ currentCard.back.note }}
            </div>
          </div>
        </div>
      </div>

      <div class="focus-footer">
        <div v-if="revealed && previews" class="rating-bar">
          <button
            v-for="item in ratingButtons"
            :key="item.r"
            class="rate-btn"
            :class="{ 'is-suggested': suggestedRating === item.r }"
            :data-rate="item.r"
            type="button"
            @click="rate(item.r)"
          >
            <span class="rate-interval">{{ previews[item.r].label }}</span>
            <span class="rate-label">{{ item.label }}</span>
          </button>
        </div>
        <button v-else class="btn btn-primary btn-full" type="button" @click="reveal">
          {{ needsTyping || isTapCard ? 'Проверить' : 'Показать ответ' }}
        </button>
      </div>
    </template>
  </div>
</template>
