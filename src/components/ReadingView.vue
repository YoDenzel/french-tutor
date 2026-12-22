<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { ArrowLeft, Check, Play, Plus, Sparkles, Square, Turtle, Volume2 } from 'lucide-vue-next';
import type { BranchCode, ReadingGlossEntry, ReadingStory } from '../types';
import { aiGenerateReading, aiLookupWord, isAiAvailable } from '../lib/ai';
import { db } from '../lib/db';
import { speakFrench, speechSupported, stopSpeaking } from '../lib/french';
import { formatDateShort, useTutorStore } from '../composables/useTutorStore';

const { snap, refreshSnap, showToast } = useTutorStore();

const readings = computed(() => snap.value?.readings || []);
const selectedId = ref<string>('');
const mobileDetailOpen = ref(false);

watch(
  readings,
  list => {
    if (!list.length) return;
    if (!selectedId.value || !list.some(r => r.id === selectedId.value)) {
      selectedId.value = list[0].id;
    }
  },
  { immediate: true },
);

const activeReading = computed<ReadingStory | null>(
  () => readings.value.find(r => r.id === selectedId.value) || readings.value[0] || null,
);

// Audio & translation state
const playingIdx = ref<number | null>(null);
const showAllRu = ref(false);
const revealedSentences = ref<Set<number>>(new Set());

// Word tap gloss state
interface ActiveGloss {
  sentenceIdx: number;
  surface: string;
  lookupKey: string;
  entry: ReadingGlossEntry | null;
  loading: boolean;
  error: string;
  added: boolean;
}
const activeGloss = ref<ActiveGloss | null>(null);
const localGlossCache = reactive<Record<string, ReadingGlossEntry>>({});

// Comprehension questions state
const qAnswers = ref<Record<number, number>>({});

// New story generator state
const composerOpen = ref(false);
const genLevel = ref<BranchCode>('A1');
const genTopic = ref('Утро в кофейне');
const genCustom = ref('');
const generating = ref(false);

const topicPresets = [
  'Утро в кофейне',
  'Прогулка по городу',
  'Встреча с другом',
  'Поездка на поезде',
  'Книжный магазин',
  'Ужин дома',
];

function resetReaderState() {
  stopSpeaking();
  playingIdx.value = null;
  showAllRu.value = false;
  revealedSentences.value = new Set();
  activeGloss.value = null;
  qAnswers.value = {};
}

watch(selectedId, () => {
  resetReaderState();
});

onBeforeUnmount(() => {
  stopSpeaking();
});

function selectReading(id: string) {
  selectedId.value = id;
  mobileDetailOpen.value = true;
}

interface TextToken {
  raw: string;
  word: string | null;
}

function tokenizeSentence(sentence: string): TextToken[] {
  const parts = sentence.match(/[\p{L}\u2019'-]+|[^\p{L}\u2019'-]+/gu) || [sentence];
  return parts.map(raw => {
    const hasLetter = /\p{L}/u.test(raw);
    if (!hasLetter) return { raw, word: null };
    return { raw, word: raw };
  });
}

function normalizeWordKey(raw: string): string {
  const clean = raw
    .normalize('NFC')
    .replace(/[\u2018\u2019`]/g, "'")
    .replace(/^[ldjnmstcqu]+'|^qu'/i, '')
    .replace(/^[^a-zA-Z\u00C0-\u024F]+|[^a-zA-Z\u00C0-\u024F]+$/g, '')
    .toLowerCase();
  return clean || raw.normalize('NFC').toLowerCase();
}

function findGlossaryEntry(story: ReadingStory, rawWord: string): ReadingGlossEntry | null {
  const gloss = story.body?.glossary || {};
  const exact = rawWord.normalize('NFC').toLowerCase();
  const stripped = normalizeWordKey(rawWord);
  const cacheKey = `${story.id}:${stripped}`;
  return gloss[exact] || gloss[stripped] || localGlossCache[cacheKey] || null;
}

function hasKnownGloss(story: ReadingStory, rawWord: string): boolean {
  return Boolean(findGlossaryEntry(story, rawWord));
}

async function tapWord(sentenceIdx: number, rawWord: string, sentenceFr: string) {
  if (!activeReading.value) return;
  const story = activeReading.value;
  const key = normalizeWordKey(rawWord);

  if (activeGloss.value?.sentenceIdx === sentenceIdx && activeGloss.value?.lookupKey === key) {
    activeGloss.value = null;
    return;
  }

  const found = findGlossaryEntry(story, rawWord);
  if (found) {
    activeGloss.value = {
      sentenceIdx,
      surface: rawWord,
      lookupKey: key,
      entry: found,
      loading: false,
      error: '',
      added: false,
    };
    return;
  }

  activeGloss.value = {
    sentenceIdx,
    surface: rawWord,
    lookupKey: key,
    entry: null,
    loading: true,
    error: '',
    added: false,
  };

  if (!isAiAvailable()) {
    activeGloss.value.loading = false;
    activeGloss.value.error = 'Слово не в базовом глоссарии — войди в облачный аккаунт для мгновенного словаря.';
    return;
  }

  try {
    const { entry } = await aiLookupWord({ word: rawWord, sentenceFr, level: story.level });
    localGlossCache[`${story.id}:${key}`] = entry;
    if (activeGloss.value && activeGloss.value.lookupKey === key) {
      activeGloss.value.entry = entry;
      activeGloss.value.loading = false;
    }
  } catch (err: unknown) {
    if (activeGloss.value && activeGloss.value.lookupKey === key) {
      activeGloss.value.loading = false;
      activeGloss.value.error = (err as Error)?.message || 'Не удалось посмотреть слово';
    }
  }
}

async function saveGlossToCards() {
  const g = activeGloss.value;
  if (!g?.entry || g.added || !activeReading.value) return;
  const { created } = await db.addCard({
    kind: 'fr_ru',
    front: { primary: g.entry.lemma || g.surface, subtitle: g.entry.pos || 'Из чтения' },
    back: { primary: g.entry.ru, note: g.entry.note || '' },
    tts_text: g.entry.lemma || g.surface,
    tags: [activeReading.value.level || 'A1', 'чтение'],
    source: 'reading',
    source_ref: activeReading.value.id,
  });
  g.added = true;
  await refreshSnap();
  showToast(created ? `«${g.entry.lemma || g.surface}» добавлено в колоду` : 'Такая карточка уже есть');
}

function toggleSentenceRu(idx: number) {
  const next = new Set(revealedSentences.value);
  if (next.has(idx)) next.delete(idx);
  else next.add(idx);
  revealedSentences.value = next;
}

function playSentence(idx: number, text: string, rate = 0.92) {
  playingIdx.value = idx;
  speakFrench(text, rate, () => {
    if (playingIdx.value === idx) playingIdx.value = null;
  });
}

function playAllSentences(startAt = 0, rate = 0.92) {
  const list = activeReading.value?.body?.sentences || [];
  if (startAt >= list.length) {
    playingIdx.value = null;
    return;
  }
  playingIdx.value = startAt;
  speakFrench(list[startAt].fr, rate, () => {
    if (playingIdx.value === startAt) playAllSentences(startAt + 1, rate);
  });
}

function stopReadingAudio() {
  stopSpeaking();
  playingIdx.value = null;
}

async function pickQuestion(qIdx: number, optIdx: number) {
  if (!activeReading.value || qIdx in qAnswers.value) return;
  qAnswers.value = { ...qAnswers.value, [qIdx]: optIdx };

  const qs = activeReading.value.body?.questions || [];
  const allDone = qs.every((_, i) => i in qAnswers.value);
  if (allDone) {
    const correct = qs.filter((q, i) => qAnswers.value[i] === q.answerIndex).length;
    await db.completeReading(activeReading.value, correct, qs.length);
    await refreshSnap();
    showToast(`Текст прочитан · ${correct} из ${qs.length}`);
  }
}

async function generateStory() {
  if (generating.value) return;
  if (!isAiAvailable()) {
    showToast('Войди в облачный аккаунт, чтобы создавать тексты i+1');
    return;
  }
  generating.value = true;
  try {
    const { reading } = await aiGenerateReading({
      level: genLevel.value,
      topic: genTopic.value,
      customPrompt: genCustom.value.trim(),
    });
    await db.saveReadingLocal(reading);
    await refreshSnap();
    selectedId.value = reading.id;
    mobileDetailOpen.value = true;
    composerOpen.value = false;
    genCustom.value = '';
    showToast(`Готов новый текст: «${reading.title}»`);
  } catch (err: unknown) {
    showToast((err as Error)?.message || 'Не удалось создать текст');
  } finally {
    generating.value = false;
  }
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}
</script>

<template>
  <template v-if="snap">
    <!-- Header -->
    <div class="stack" style="gap: 18px">
      <div class="path-header">
        <div>
          <p class="meta-line" style="margin: 0 0 6px">
            <span>Lecture · Comprehensible Input (i+1)</span>
            <span>·</span>
            <span>тап по слову — перевод и в колоду</span>
          </p>
          <h1 class="display-title">Чтение</h1>
        </div>
        <button class="btn btn-sm" type="button" @click="composerOpen = !composerOpen">
          <Sparkles :size="14" />
          {{ composerOpen ? 'Скрыть форму' : 'Новый текст под меня' }}
        </button>
      </div>

      <!-- Inline Story Generator -->
      <section v-if="composerOpen" class="composer-strip stack" style="gap: 14px">
        <div class="row-between" style="flex-wrap: wrap">
          <strong>Сгенерировать микро-историю i+1</strong>
          <div class="quick-chips">
            <button
              v-for="lv in (['A1', 'A2', 'B1+'] as BranchCode[])"
              :key="lv"
              class="quick-chip"
              :class="{ 'is-active': genLevel === lv }"
              type="button"
              @click="genLevel = lv"
            >
              {{ lv }}
            </button>
          </div>
        </div>

        <div class="quick-chips">
          <button
            v-for="t in topicPresets"
            :key="t"
            class="quick-chip"
            :class="{ 'is-active': genTopic === t && !genCustom }"
            type="button"
            @click="genTopic = t; genCustom = ''"
          >
            {{ t }}
          </button>
        </div>

        <div class="composer-row">
          <input
            v-model="genCustom"
            class="ui-input"
            type="text"
            aria-label="Своя тема для текста"
            placeholder="Или своя тема (например: «первый день в офисе в Париже»)"
            :disabled="generating"
            @keydown.enter.prevent="generateStory"
          />
          <button class="btn btn-primary" type="button" :disabled="generating" @click="generateStory">
            {{ generating ? 'Пишу текст…' : 'Создать' }}
          </button>
        </div>
      </section>
    </div>

    <!-- Master / Folio Reading Spread -->
    <div class="reading-spread" :class="{ 'is-mobile-reading': mobileDetailOpen }">
      <!-- Left: Index of Readings -->
      <section class="reading-index" aria-label="Список текстов">
        <div
          v-for="(r, idx) in readings"
          :key="r.id"
          class="sommaire-entry"
          :class="{ 'is-selected': r.id === activeReading?.id }"
        >
          <button class="sommaire-row" type="button" @click="selectReading(r.id)">
            <span class="roman-num">{{ pad2(idx + 1) }}</span>
            <div style="min-width: 0">
              <div class="fr" style="font-size: 1.04rem; font-weight: 500; line-height: 1.3">{{ r.title }}</div>
              <div class="sommaire-meta">
                {{ r.level }} · {{ r.topic || 'Очерк' }}
                <template v-if="r.completed_at">
                  · <span class="ink-sage">прочитан {{ formatDateShort(r.completed_at) }}</span>
                </template>
              </div>
            </div>
            <span class="ed-tag" :class="r.completed_at ? 'is-sage' : ''">
              {{ r.completed_at && r.score_total ? `${r.score_correct}/${r.score_total}` : `${r.body.sentences.length} фр.` }}
            </span>
          </button>
        </div>
      </section>

      <!-- Right: Open Editorial Folio -->
      <article v-if="activeReading" class="reading-folio">
        <button class="text-action mobile-back-btn" type="button" @click="mobileDetailOpen = false">
          <ArrowLeft :size="15" /> Все тексты
        </button>

        <header class="stack" style="gap: 8px; padding-bottom: 18px; border-bottom: 1px solid var(--rule)">
          <div class="meta-line">
            <span class="ed-tag is-accent">{{ activeReading.level }}</span>
            <span v-if="activeReading.topic">{{ activeReading.topic }}</span>
            <span>·</span>
            <span>{{ activeReading.body.sentences.length }} предложений</span>
          </div>
          <h2 class="display-h2 fr" style="font-weight: 500">{{ activeReading.title }}</h2>
          <p v-if="activeReading.subtitle" class="muted" style="margin: 0; font-size: 0.92rem">
            {{ activeReading.subtitle }}
          </p>

          <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding-top: 6px">
            <template v-if="speechSupported">
              <button
                v-if="playingIdx === null"
                class="btn btn-audio btn-sm"
                type="button"
                @click="playAllSentences(0, 0.92)"
              >
                <Play :size="14" /> Слушать текст
              </button>
              <button v-else class="btn btn-sm" type="button" @click="stopReadingAudio">
                <Square :size="13" /> Стоп
              </button>
              <button
                v-if="playingIdx === null"
                class="btn btn-audio btn-sm"
                type="button"
                @click="playAllSentences(0, 0.7)"
              >
                <Turtle :size="15" /> 0.7×
              </button>
            </template>
            <button class="text-action" type="button" @click="showAllRu = !showAllRu">
              {{ showAllRu ? 'Скрыть перевод' : 'Показать перевод' }}
            </button>
          </div>
        </header>

        <!-- Sentences with clickable words -->
        <div class="reader-prose">
          <div
            v-for="(sen, sIdx) in activeReading.body.sentences"
            :key="sIdx"
            class="reader-sentence"
            :class="{ 'is-playing': playingIdx === sIdx }"
          >
            <div class="reader-sentence-row">
              <p class="reader-fr">
                <template v-for="(tok, tIdx) in tokenizeSentence(sen.fr)" :key="tIdx">
                  <button
                    v-if="tok.word"
                    type="button"
                    class="word-tap"
                    :class="{
                      'is-glossed': hasKnownGloss(activeReading, tok.word),
                      'is-active': activeGloss?.sentenceIdx === sIdx && activeGloss?.lookupKey === normalizeWordKey(tok.word),
                    }"
                    @click="tapWord(sIdx, tok.word, sen.fr)"
                  >
                    {{ tok.raw }}
                  </button>
                  <span v-else>{{ tok.raw }}</span>
                </template>
              </p>

              <div class="reader-sen-controls">
                <button
                  v-if="speechSupported"
                  class="icon-btn"
                  type="button"
                  style="width: 28px; height: 28px"
                  aria-label="Озвучить предложение"
                  @click="playSentence(sIdx, sen.fr)"
                >
                  <Volume2 :size="13" />
                </button>
                <button
                  class="text-action"
                  type="button"
                  style="font-size: 0.76rem"
                  @click="toggleSentenceRu(sIdx)"
                >
                  {{ showAllRu || revealedSentences.has(sIdx) ? 'скрыть' : 'RU' }}
                </button>
              </div>
            </div>

            <!-- Inline translation -->
            <div v-if="showAllRu || revealedSentences.has(sIdx)" class="reader-ru">
              {{ sen.ru }}
            </div>

            <!-- Inline Margin Gloss Drawer when a word in this sentence is tapped -->
            <div v-if="activeGloss && activeGloss.sentenceIdx === sIdx" class="gloss-drawer">
              <div v-if="activeGloss.loading" class="subtle" style="font-size: 0.86rem">
                Смотрю значение «{{ activeGloss.surface }}»…
              </div>
              <div v-else-if="activeGloss.error" class="muted" style="font-size: 0.86rem">
                {{ activeGloss.error }}
              </div>
              <template v-else-if="activeGloss.entry">
                <div class="row-between" style="align-items: flex-start; gap: 10px">
                  <div class="stack" style="gap: 2px">
                    <div style="display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap">
                      <span class="fr" style="font-size: 1.15rem; font-weight: 600">
                        {{ activeGloss.entry.lemma || activeGloss.surface }}
                      </span>
                      <span v-if="activeGloss.entry.pos" class="subtle" style="font-size: 0.78rem">
                        {{ activeGloss.entry.pos }}
                      </span>
                    </div>
                    <div style="font-size: 0.94rem; font-weight: 500">{{ activeGloss.entry.ru }}</div>
                    <div v-if="activeGloss.entry.note" class="muted" style="font-size: 0.84rem; margin-top: 2px">
                      {{ activeGloss.entry.note }}
                    </div>
                  </div>
                  <div style="display: flex; align-items: center; gap: 6px; flex-shrink: 0">
                    <button
                      v-if="speechSupported"
                      class="icon-btn"
                      type="button"
                      style="width: 30px; height: 30px"
                      aria-label="Озвучить слово"
                      @click="speakFrench(activeGloss.entry.lemma || activeGloss.surface)"
                    >
                      <Volume2 :size="14" />
                    </button>
                    <button
                      class="btn btn-sm"
                      type="button"
                      :disabled="activeGloss.added"
                      @click="saveGlossToCards"
                    >
                      <Check v-if="activeGloss.added" :size="13" />
                      <Plus v-else :size="13" />
                      {{ activeGloss.added ? 'В колоде' : 'В колоду' }}
                    </button>
                  </div>
                </div>
              </template>
            </div>
          </div>
        </div>

        <!-- Comprehension Questions -->
        <section
          v-if="activeReading.body.questions?.length"
          class="stack"
          style="gap: 16px; padding-top: 22px; border-top: 1.5px solid var(--rule-heavy)"
        >
          <div class="row-between">
            <h3 class="section-heading">Проверка понимания</h3>
            <span v-if="activeReading.completed_at" class="ed-tag is-sage">Прочитано</span>
          </div>
          <div v-for="(q, qi) in activeReading.body.questions" :key="qi" class="stack" style="gap: 8px">
            <div style="font-weight: 600; font-size: 0.94rem">{{ qi + 1 }}. {{ q.prompt }}</div>
            <div class="option-list">
              <button
                v-for="(opt, oi) in q.options"
                :key="oi"
                class="option-btn"
                :class="{
                  'is-correct': qi in qAnswers && oi === q.answerIndex,
                  'is-wrong': qi in qAnswers && qAnswers[qi] === oi && oi !== q.answerIndex,
                }"
                type="button"
                :disabled="qi in qAnswers"
                @click="pickQuestion(qi, oi)"
              >
                {{ opt }}
              </button>
            </div>
          </div>
        </section>
      </article>
    </div>
  </template>
</template>
