<script setup lang="ts">
import { computed, ref } from 'vue';
import { Plus, Volume2 } from 'lucide-vue-next';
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
</script>

<template>
  <template v-if="snap && daily">
    <div class="page-head">
      <div>
        <p class="page-meta">FSRS · целевое удержание {{ Math.round(CONFIG.TARGET_RETENTION * 100) }}%</p>
        <h1 class="page-title">Карточки</h1>
      </div>
      <button class="btn btn-sm" type="button" style="white-space: nowrap" @click="openAddCard">
        <Plus :size="15" /> Карточка
      </button>
    </div>

    <section class="folio cards-overview">
      <div class="cards-overview-pane">
        <div class="stack" style="gap: 6px">
          <span class="status-label" :class="daily.totalPending ? 'is-cobalt' : 'is-sage'">
            <span class="status-dot" />{{ daily.totalPending ? 'Очередь на сегодня' : 'Очередь закрыта' }}
          </span>
          <div class="hero-title">
            {{ daily.totalPending ? `${pluralCards(daily.totalPending)} к повторению` : 'На сегодня всё повторено' }}
          </div>
          <div class="hero-sub" style="font-size: 0.88rem">
            Повторений: {{ daily.dueCount }} · Новых: {{ daily.newCount }} (лимит {{ limits.newPerDay }}/день)
          </div>
        </div>
        <div v-if="daily.totalPending">
          <button id="start-review-cards" class="btn btn-primary" type="button" @click="startReview">
            Начать повторение
          </button>
        </div>
      </div>

      <div class="cards-overview-pane">
        <div class="row-between">
          <span class="section-title">Прогноз на 7 дней</span>
          <span class="subtle" style="font-size: 0.82rem">В колоде: {{ snap.cards.length }}</span>
        </div>
        <div class="forecast">
          <div v-for="f in forecast" :key="f.offset" class="forecast-col">
            <span class="forecast-count">{{ f.count || '' }}</span>
            <div
              class="forecast-bar"
              :class="{ 'is-today': f.offset === 0 }"
              :style="{ height: `${Math.max(6, Math.round((f.count / maxBar) * 52))}px` }"
            />
            <span class="forecast-label">{{ f.label }}</span>
          </div>
        </div>
      </div>
    </section>

    <section class="folio">
      <div class="ledger-head">
        <input
          id="card-search"
          v-model="search"
          class="ui-input"
          type="search"
          aria-label="Поиск по карточкам"
          placeholder="Поиск по фразе, переводу или заметке…"
        />
        <div class="filter-strip">
          <button
            class="filter-chip"
            :class="{ 'is-active': filterTag === 'all' }"
            type="button"
            @click="filterTag = 'all'"
          >
            Все ({{ snap.cards.length }})
          </button>
          <button
            v-for="t in allTags"
            :key="t"
            class="filter-chip"
            :class="{ 'is-active': filterTag === t }"
            type="button"
            @click="filterTag = t"
          >
            {{ t }}
          </button>
        </div>
      </div>

      <div class="ledger-list">
        <div v-for="c in filteredCards" :key="c.id" class="ledger-row">
          <div style="min-width: 0; flex: 1">
            <div class="card-row-fr">{{ c.front?.primary || c.tts_text }}</div>
            <div class="card-row-sub">
              {{ kindNames[c.kind] || c.kind }} · {{ c.reps ? `повторений: ${c.reps}` : 'новая'
              }}{{ c.back?.primary ? ` · ${c.back.primary}` : '' }}
            </div>
          </div>
          <div style="display: flex; align-items: center; gap: 12px; flex-shrink: 0">
            <span class="status-label" :class="{ 'is-cobalt': isCardDue(c.due, c.state) }">
              <span class="status-dot" />{{ isCardDue(c.due, c.state) ? 'пора' : 'позже' }}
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
        <div v-if="!filteredCards.length" class="ledger-row">
          <span class="muted">Ничего не найдено по текущему фильтру.</span>
        </div>
      </div>
    </section>
  </template>
</template>
