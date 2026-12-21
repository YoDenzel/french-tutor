<script setup lang="ts">
import { computed, ref } from 'vue';
import { Volume2 } from 'lucide-vue-next';
import { CONFIG } from '../lib/config';
import { speakFrench, speechSupported } from '../lib/french';
import { buildDailyQueue, buildForecast7Days } from '../lib/srs';
import { pluralCards, useTutorStore } from '../composables/useTutorStore';

const { snap, limits, startReview, openAddCard } = useTutorStore();

const search = ref('');
const filterTag = ref('all');

const kindNames: Record<string, string> = {
  fr_ru: 'FR → RU',
  ru_fr: 'RU → FR',
  audio: 'Аудио',
  cloze: 'Пропуск',
  pronunciation: 'Произношение',
};

const daily = computed(() =>
  snap.value ? buildDailyQueue(snap.value.cards, snap.value.reviews, limits.value) : null,
);

const forecast = computed(() =>
  snap.value && daily.value ? buildForecast7Days(snap.value.cards, daily.value.totalPending) : [],
);

const maxBar = computed(() => Math.max(1, ...forecast.value.map(f => f.count)));

const allTags = computed(() => {
  if (!snap.value) return [];
  return Array.from(new Set(snap.value.cards.flatMap(c => c.tags || []))).sort();
});

const filteredCards = computed(() => {
  if (!snap.value) return [];
  const q = search.value.trim().toLowerCase();
  return snap.value.cards.filter(c => {
    if (filterTag.value !== 'all' && !(c.tags || []).includes(filterTag.value)) return false;
    if (q) {
      const hay = `${c.front?.primary || ''} ${c.back?.primary || ''} ${c.back?.note || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
});

function isCardDue(due: string, state: number): boolean {
  return Number(state) === 0 || new Date(due) <= new Date();
}

function cardCatalogueTitle(c: (typeof filteredCards.value)[number]): string {
  if (c.kind === 'audio' || c.kind === 'ru_fr') {
    return c.back?.primary || c.tts_text || c.front?.primary || '';
  }
  return c.front?.primary || c.tts_text || '';
}

function cardCatalogueSub(c: (typeof filteredCards.value)[number]): string {
  const parts = [kindNames[c.kind] || c.kind, c.reps ? `повторений: ${c.reps}` : 'новая'];
  if (c.kind === 'ru_fr' && c.front?.primary) {
    parts.push(c.front.primary);
  } else if (c.kind === 'audio' && c.back?.note) {
    parts.push(c.back.note);
  } else if (c.back?.primary) {
    parts.push(c.back.primary);
  }
  return parts.join(' · ');
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}
</script>

<template>
  <template v-if="snap && daily">
    <!-- Top Fichier Spread -->
    <section class="fichier-top">
      <div class="fichier-lead">
        <div class="meta-line">
          <span>Fichier · Anki FSRS</span>
          <span>·</span>
          <span>удержание {{ Math.round(CONFIG.TARGET_RETENTION * 100) }}%</span>
        </div>

        <div class="lead-metric-row">
          <span class="display-num" :class="{ 'is-accent': daily.totalPending > 0 }">
            {{ pad2(daily.totalPending) }}
          </span>
          <div style="flex: 1; min-width: 190px">
            <h1 class="display-title">
              {{
                daily.totalPending
                  ? `${pluralCards(daily.totalPending).replace(/^\d+\s+/, '')} в очереди`
                  : 'Очередь пуста'
              }}
            </h1>
          </div>
        </div>

        <p class="muted" style="margin: 0; font-size: 0.9rem">
          Повторений: {{ daily.dueCount }} · Новых: {{ daily.newCount }} (лимит {{ limits.newPerDay }}/день) · Всего в
          колоде: {{ snap.cards.length }}
        </p>

        <div style="display: flex; align-items: center; gap: 14px; flex-wrap: wrap">
          <button
            v-if="daily.totalPending"
            id="start-review-cards"
            class="btn btn-primary"
            type="button"
            @click="startReview"
          >
            Начать повторение
          </button>
          <button class="btn" type="button" @click="openAddCard">+ Новая карточка</button>
        </div>
      </div>

      <div class="fichier-chart">
        <div class="row-between">
          <h2 class="section-heading">Прогноз на 7 дней</h2>
          <span class="subtle" style="font-size: 0.82rem">сегодня и далее</span>
        </div>
        <div class="forecast">
          <div v-for="f in forecast" :key="f.offset" class="forecast-col">
            <span class="forecast-count">{{ f.count || '' }}</span>
            <div
              class="forecast-bar"
              :class="{ 'is-today': f.offset === 0 }"
              :style="{ height: `${Math.max(4, Math.round((f.count / maxBar) * 56))}px` }"
            />
            <span class="forecast-label">{{ f.label }}</span>
          </div>
        </div>
      </div>
    </section>

    <!-- Search & Catalogue -->
    <section class="stack" style="gap: 0">
      <div class="search-controls">
        <input
          id="card-search"
          v-model="search"
          class="search-line-input"
          type="search"
          aria-label="Поиск по карточкам"
          placeholder="Поиск по фразе, переводу или заметке…"
        />
        <div class="filter-strip">
          <button
            class="filter-link"
            :class="{ 'is-active': filterTag === 'all' }"
            type="button"
            @click="filterTag = 'all'"
          >
            Все ({{ snap.cards.length }})
          </button>
          <button
            v-for="t in allTags"
            :key="t"
            class="filter-link"
            :class="{ 'is-active': filterTag === t }"
            type="button"
            @click="filterTag = t"
          >
            {{ t }}
          </button>
        </div>
      </div>

      <div class="catalogue-list">
        <div v-for="c in filteredCards" :key="c.id" class="catalogue-entry">
          <div class="catalogue-row">
            <div style="min-width: 0; flex: 1">
              <div class="card-row-fr">{{ cardCatalogueTitle(c) }}</div>
              <div class="card-row-sub">{{ cardCatalogueSub(c) }}</div>
            </div>
            <div style="display: flex; align-items: center; gap: 14px; flex-shrink: 0">
              <span class="ed-tag" :class="{ 'is-accent': isCardDue(c.due, c.state) }">
                {{ isCardDue(c.due, c.state) ? 'пора' : 'позже' }}
              </span>
              <button
                v-if="c.tts_text && speechSupported"
                class="icon-btn"
                type="button"
                aria-label="Послушать"
                @click="speakFrench(c.tts_text)"
              >
                <Volume2 :size="15" />
              </button>
            </div>
          </div>
        </div>
        <div v-if="!filteredCards.length" style="padding: 20px 4px" class="muted">
          Ничего не найдено по текущему фильтру.
        </div>
      </div>
    </section>
  </template>
</template>
