<script setup lang="ts">
import { computed, onMounted } from 'vue';
import type { TabId } from './types';
import { useTutorStore } from './composables/useTutorStore';
import AuthView from './components/AuthView.vue';
import TodayView from './components/TodayView.vue';
import ReadingView from './components/ReadingView.vue';
import ScenesView from './components/ScenesView.vue';
import CardsView from './components/CardsView.vue';
import PathView from './components/PathView.vue';
import LessonRunner from './components/LessonRunner.vue';
import DebriefRunner from './components/DebriefRunner.vue';
import ReviewRunner from './components/ReviewRunner.vue';
import DiagnosticRunner from './components/DiagnosticRunner.vue';
import ModalsLayer from './components/ModalsLayer.vue';

const {
  snap,
  tab,
  theme,
  activeLesson,
  activeDebriefLessonId,
  reviewActive,
  diagnosticActive,
  toast,
  boot,
  setTab,
  toggleTheme,
  openSettings,
  triggerToastAction,
} = useTutorStore();

onMounted(() => {
  boot();
});

const navItems: Array<{ id: TabId; label: string }> = [
  { id: 'today', label: 'Сегодня' },
  { id: 'reading', label: 'Чтение' },
  { id: 'scenes', label: 'Сцены' },
  { id: 'cards', label: 'Карточки' },
  { id: 'path', label: 'Путь' },
];

const syncLabel = computed(() => {
  if (!snap.value) return '';
  if (snap.value.mode === 'local') return 'локально';
  if (snap.value.syncState === 'syncing') return 'синхронизация…';
  if (snap.value.syncState === 'offline') {
    return `офлайн${snap.value.pendingOutbox ? ` · ${snap.value.pendingOutbox}` : ''}`;
  }
  return snap.value.pendingOutbox ? `в очереди: ${snap.value.pendingOutbox}` : 'синхронизировано';
});
</script>

<template>
  <template v-if="snap">
    <AuthView v-if="snap.mode === 'auth_required'" />

    <LessonRunner
      v-else-if="activeLesson"
      :key="`${activeLesson.lessonId}-${activeLesson.initialStep}`"
      :lesson-id="activeLesson.lessonId"
      :initial-step="activeLesson.initialStep"
    />

    <DebriefRunner
      v-else-if="activeDebriefLessonId"
      :key="activeDebriefLessonId"
      :lesson-id="activeDebriefLessonId"
    />

    <ReviewRunner v-else-if="reviewActive" />

    <DiagnosticRunner v-else-if="diagnosticActive" />

    <div v-else class="page-sheet">
      <header class="masthead">
        <div class="masthead-brand">
          <button class="wordmark-fr" type="button" @click="setTab('today')">Français</button>
          <span class="masthead-sync">{{ syncLabel }}</span>
        </div>

        <nav class="masthead-nav" aria-label="Разделы">
          <button
            v-for="item in navItems"
            :key="item.id"
            class="masthead-link"
            :class="{ 'is-active': tab === item.id }"
            type="button"
            @click="setTab(item.id)"
          >
            {{ item.label }}
          </button>
        </nav>

        <div class="masthead-utils">
          <button class="text-action" type="button" @click="toggleTheme">
            {{ theme === 'dark' ? 'Светлая' : 'Тёмная' }}
          </button>
          <button class="text-action" type="button" @click="openSettings">Настройки</button>
        </div>
      </header>

      <main class="page-body">
        <TodayView v-if="tab === 'today'" />
        <ReadingView v-else-if="tab === 'reading'" />
        <ScenesView v-else-if="tab === 'scenes'" />
        <CardsView v-else-if="tab === 'cards'" />
        <PathView v-else />
      </main>

      <nav class="bottom-nav" aria-label="Навигация">
        <button
          v-for="item in navItems"
          :key="item.id"
          class="bottom-nav-item"
          :class="{ 'is-active': tab === item.id }"
          type="button"
          @click="setTab(item.id)"
        >
          {{ item.label }}
        </button>
      </nav>
    </div>

    <ModalsLayer />
  </template>

  <div class="toast" :class="{ 'is-visible': toast.visible }" role="status" aria-live="polite">
    <span>{{ toast.text }}</span>
    <button v-if="toast.actionLabel" class="toast-action" type="button" @click="triggerToastAction">
      {{ toast.actionLabel }}
    </button>
  </div>
</template>
