<script setup lang="ts">
import { ref, watch } from 'vue';
import { X } from 'lucide-vue-next';
import type { CardKind } from '../types';
import { db } from '../lib/db';
import { makeCardKey } from '../lib/srs';
import { useTutorStore } from '../composables/useTutorStore';

const { snap, limits, sheet, closeSheet, refreshSnap, showToast, toggleTheme } = useTutorStore();

// Ask Tutor state
const askText = ref('');
const quickChips = [
  { label: 'Почему так?', text: 'Почему именно так?' },
  { label: 'Другой род/число?', text: 'А если поменять число или род?' },
  { label: 'В живой речи?', text: 'Как это звучит в живой речи?' },
];

// Add Card state
const ncKind = ref<CardKind>('fr_ru');
const ncFront = ref('');
const ncBack = ref('');
const ncNote = ref('');
const ncTts = ref('');
const ncTags = ref('A1');

// Settings state
const limNew = ref(8);
const limRev = ref(120);
const newPassword = ref('');

watch(sheet, val => {
  if (!val) return;
  if (val.type === 'ask') askText.value = '';
  if (val.type === 'add_card') {
    ncKind.value = 'fr_ru';
    ncFront.value = '';
    ncBack.value = '';
    ncNote.value = '';
    ncTts.value = '';
    ncTags.value = 'A1';
  }
  if (val.type === 'settings') {
    limNew.value = limits.value.newPerDay;
    limRev.value = limits.value.reviewsPerDay;
    newPassword.value = '';
  }
});

function appendChip(text: string) {
  askText.value = askText.value ? `${askText.value} ${text}` : text;
}

async function submitAsk() {
  if (!sheet.value || sheet.value.type !== 'ask' || !askText.value.trim()) return;
  await db.askTutor({
    lessonId: sheet.value.lessonId,
    stepId: sheet.value.stepId,
    attemptId: sheet.value.attemptId ?? null,
    context: sheet.value.context,
    text: askText.value.trim(),
  });
  closeSheet();
  await refreshSnap();
  showToast('Вопрос сохранён для разбора');
}

async function submitAddCard() {
  if (!ncFront.value.trim() || !ncBack.value.trim()) return;
  const tags = ncTags.value
    .split(',')
    .map(x => x.trim())
    .filter(Boolean);
  const tts = ncTts.value.trim() || (ncKind.value === 'ru_fr' ? ncBack.value.trim() : ncFront.value.trim());
  const { created } = await db.addCard({
    card_key: makeCardKey(ncKind.value, ncFront.value.trim()),
    kind: ncKind.value,
    front: {
      primary: ncFront.value.trim(),
      subtitle: '',
      accepted: ncKind.value === 'ru_fr' || ncKind.value === 'cloze' ? [ncBack.value.trim()] : undefined,
    },
    back: { primary: ncBack.value.trim(), note: ncNote.value.trim() },
    tts_text: tts,
    tags,
    source: 'manual',
  });
  closeSheet();
  await refreshSnap();
  showToast(created ? 'Карточка добавлена' : 'Такая карточка уже есть');
}

async function saveLimits() {
  await db.setMeta('newPerDay', Number(limNew.value) || 8);
  await db.setMeta('reviewsPerDay', Number(limRev.value) || 120);
  closeSheet();
  await refreshSnap();
  showToast('Лимиты обновлены');
}

async function savePassword() {
  if (newPassword.value.length < 8) return;
  try {
    await db.updatePassword(newPassword.value);
    newPassword.value = '';
    showToast('Пароль сохранён — можно входить в iPhone PWA');
  } catch (err: unknown) {
    showToast((err as Error)?.message || 'Ошибка сохранения пароля');
  }
}

async function handleSignOut() {
  closeSheet();
  await db.signOut();
  await refreshSnap();
}
</script>

<template>
  <div v-if="sheet" class="sheet-backdrop" @click.self="closeSheet">
    <!-- ASK TUTOR -->
    <div v-if="sheet.type === 'ask'" class="modal-sheet">
      <div class="row-between">
        <strong>Спросить тутора</strong>
        <button class="icon-btn" type="button" aria-label="Закрыть" @click="closeSheet">
          <X :size="16" />
        </button>
      </div>
      <div v-if="sheet.context.prompt || sheet.context.expected" class="well" style="font-size: 0.84rem">
        <div>{{ sheet.context.prompt || '' }}</div>
        <div v-if="sheet.context.userAnswer" class="muted" style="margin-top: 4px">
          Твой ответ: <strong>{{ sheet.context.userAnswer }}</strong>
        </div>
        <div v-if="sheet.context.expected" class="muted">
          Верно: <span class="fr">{{ sheet.context.expected }}</span>
        </div>
      </div>
      <div class="quick-chips">
        <button v-for="c in quickChips" :key="c.label" class="quick-chip" type="button" @click="appendChip(c.text)">
          {{ c.label }}
        </button>
      </div>
      <form class="stack" style="gap: 10px" @submit.prevent="submitAsk">
        <textarea
          v-model="askText"
          class="ui-input"
          rows="3"
          placeholder="Напиши вопрос — разберём на разборе в чате…"
          required
        />
        <button class="btn btn-primary btn-full" type="submit">Сохранить вопрос</button>
      </form>
    </div>

    <!-- ADD CARD -->
    <div v-else-if="sheet.type === 'add_card'" class="modal-sheet">
      <div class="row-between">
        <strong>Новая карточка Anki</strong>
        <button class="icon-btn" type="button" aria-label="Закрыть" @click="closeSheet">
          <X :size="16" />
        </button>
      </div>
      <form class="stack" style="gap: 10px" @submit.prevent="submitAddCard">
        <select v-model="ncKind" class="ui-input">
          <option value="fr_ru">FR → RU (узнавание)</option>
          <option value="ru_fr">RU → FR (ввод с акцентами)</option>
          <option value="audio">Только аудио</option>
          <option value="cloze">Пропуск (cloze)</option>
        </select>
        <input v-model="ncFront" class="ui-input" required placeholder="Лицевая сторона (фраза или вопрос)" />
        <input v-model="ncBack" class="ui-input" required placeholder="Ответ / перевод" />
        <input v-model="ncNote" class="ui-input" placeholder="Короткая заметка (необязательно)" />
        <input v-model="ncTts" class="ui-input" placeholder="Текст для озвучки fr-FR (если отличается)" />
        <input v-model="ncTags" class="ui-input" placeholder="Теги через запятую (например: A1, кафе)" />
        <button class="btn btn-primary btn-full" type="submit">Добавить в колоду</button>
      </form>
    </div>

    <!-- SETTINGS -->
    <div v-else-if="sheet.type === 'settings' && snap" class="modal-sheet">
      <div class="row-between">
        <strong>Настройки</strong>
        <button class="icon-btn" type="button" aria-label="Закрыть" @click="closeSheet">
          <X :size="16" />
        </button>
      </div>
      <div class="well stack" style="gap: 4px; font-size: 0.86rem">
        <div>
          <strong>Хранилище:</strong>
          {{ snap.mode === 'cloud' ? `Supabase (${snap.userEmail})` : 'Локально (IndexedDB)' }}
        </div>
        <div class="muted">
          {{
            snap.mode === 'cloud'
              ? 'Синхронизируется между телефоном, ноутбуком и тутором.'
              : 'Локальный режим без облачной синхронизации.'
          }}
        </div>
      </div>

      <form class="stack" style="gap: 10px" @submit.prevent="saveLimits">
        <label class="stack" style="gap: 4px; font-size: 0.86rem">
          <span>Новых карточек в день</span>
          <input v-model.number="limNew" class="ui-input" type="number" min="1" max="50" />
        </label>
        <label class="stack" style="gap: 4px; font-size: 0.86rem">
          <span>Максимум повторений в день</span>
          <input v-model.number="limRev" class="ui-input" type="number" min="10" max="400" />
        </label>
        <button class="btn btn-primary btn-full" type="submit">Сохранить лимиты</button>
      </form>

      <form
        v-if="snap.mode === 'cloud'"
        class="stack"
        style="gap: 8px; padding-top: 12px; border-top: 1px solid var(--hairline)"
        @submit.prevent="savePassword"
      >
        <span style="font-size: 0.86rem; font-weight: 600">Пароль для iPhone PWA / Face ID</span>
        <input
          v-model="newPassword"
          class="ui-input"
          type="password"
          minlength="8"
          required
          placeholder="Новый пароль (от 8 символов)"
          autocomplete="new-password"
        />
        <button class="btn btn-sm" type="submit">Сохранить пароль</button>
      </form>

      <div class="row-between">
        <button class="btn btn-sm" type="button" @click="toggleTheme">Переключить тему</button>
        <button v-if="snap.mode === 'cloud'" class="btn btn-sm" type="button" @click="handleSignOut">Выйти</button>
      </div>
    </div>
  </div>
</template>
