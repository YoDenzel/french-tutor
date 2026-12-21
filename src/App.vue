<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { Clock, GitBranch, Layers, Moon, Sun } from 'lucide-vue-next';
import type { TabId } from './types';
import { useTutorStore } from './composables/useTutorStore';
import AuthView from './components/AuthView.vue';
import TodayView from './components/TodayView.vue';
import CardsView from './components/CardsView.vue';
import PathView from './components/PathView.vue';
import LessonRunner from './components/LessonRunner.vue';
import ReviewRunner from './components/ReviewRunner.vue';
import ModalsLayer from './components/ModalsLayer.vue';

const {
  snap,
  tab,
  theme,
  activeLesson,
  reviewActive,
  toast,
  boot,
  setTab,
  toggleTheme,
  triggerToastAction,
} = useTutorStore();

onMounted(() => {
  boot();
});

const navItems: Array<{ id: TabId; label: string; icon: typeof Clock }> = [
  { id: 'today', label: 'Сегодня', icon: Clock },
  { id: 'cards', label: 'Карточки', icon: Layers },
  { id: 'path', label: 'Путь', icon: GitBranch },
];

const syncMeta = computed(() => {
  if (!snap.value) return { cls: 'is-local', label: 'Загрузка…' };
  if (snap.value.mode === 'local') return { cls: 'is-local', label: 'Локально (IndexedDB)' };
  if (snap.value.syncState === 'syncing') return { cls: 'is-syncing', label: 'Синхронизация…' };
  if (snap.value.syncState === 'offline') {
    return {
      cls: 'is-offline',
      label: `Офлайн${snap.value.pendingOutbox ? ` · ${snap.value.pendingOutbox}` : ''}`,
    };
  }
  return {
    cls: '',
    label: snap.value.pendingOutbox ? `Очередь: ${snap.value.pendingOutbox}` : 'Синхронизировано',
  };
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

    <ReviewRunner v-else-if="reviewActive" />

    <div v-else class="shell">
      <aside class="sidebar">
        <div>
          <div class="wordmark">
            <span class="wordmark-fr">Français</span>
            <span class="sync-dot" :class="syncMeta.cls" :title="syncMeta.label" />
          </div>
          <nav class="sidebar-nav" aria-label="Разделы">
            <button
              v-for="item in navItems"
              :key="item.id"
              class="nav-item"
              :class="{ 'is-active': tab === item.id }"
              type="button"
              @click="setTab(item.id)"
            >
              <component :is="item.icon" :size="19" :stroke-width="1.8" />
              <span>{{ item.label }}</span>
            </button>
          </nav>
        </div>

        <div class="stack" style="gap: 6px">
          <div class="subtle" style="font-size: 0.78rem; padding: 0 10px">{{ syncMeta.label }}</div>
          <button
            class="btn btn-ghost btn-sm"
            type="button"
            style="justify-content: flex-start"
            @click="toggleTheme"
          >
            <Sun v-if="theme === 'dark'" :size="15" />
            <Moon v-else :size="15" />
            <span>Тема: {{ theme === 'dark' ? 'Тёмная' : 'Светлая' }}</span>
          </button>
        </div>
      </aside>

      <main class="main-col" :class="{ 'is-wide': tab === 'path' }">
        <header class="mobile-header">
          <div class="wordmark">
            <span class="wordmark-fr">Français</span>
            <span class="sync-dot" :class="syncMeta.cls" :title="syncMeta.label" />
          </div>
          <button class="icon-btn" type="button" aria-label="Переключить тему" @click="toggleTheme">
            <Sun v-if="theme === 'dark'" :size="16" />
            <Moon v-else :size="16" />
          </button>
        </header>

        <TodayView v-if="tab === 'today'" />
        <CardsView v-else-if="tab === 'cards'" />
        <PathView v-else />
      </main>

      <nav class="bottom-nav" aria-label="Навигация">
        <button
          v-for="item in navItems"
          :key="item.id"
          class="nav-item"
          :class="{ 'is-active': tab === item.id }"
          type="button"
          @click="setTab(item.id)"
        >
          <component :is="item.icon" :size="20" :stroke-width="1.8" />
          <span>{{ item.label }}</span>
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
