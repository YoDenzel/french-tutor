<script setup lang="ts">
import { ref, watch } from 'vue';
import { Check, Play, Plus, X } from 'lucide-vue-next';
import type { AskTutorResponse, CardKind } from '../types';
import { aiAskTutor, isAiAvailable } from '../lib/ai';
import { db } from '../lib/db';
import { speakFrench, speechSupported } from '../lib/french';
import { makeCardKey } from '../lib/srs';
import { useTutorStore } from '../composables/useTutorStore';

const { snap, limits, sheet, closeSheet, refreshSnap, showToast, toggleTheme, openDiagnostic } = useTutorStore();

// Ask Tutor state (live margin reply + offline fallback)
const askText = ref('');
const askBusy = ref(false);
const askError = ref('');
const askReply = ref<AskTutorResponse | null>(null);
const askCardAdded = ref(false);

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
  if (val.type === 'ask') {
    askText.value = '';
    askBusy.value = false;
    askError.value = '';
    askReply.value = null;
    askCardAdded.value = false;
  }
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
  if (!sheet.value || sheet.value.type !== 'ask' || !askText.value.trim() || askBusy.value) return;
  const cleanText = askText.value.trim();
  const saved = await db.askTutor({
    lessonId: sheet.value.lessonId,
    stepId: sheet.value.stepId,
    attemptId: sheet.value.attemptId ?? null,
    context: sheet.value.context,
    text: cleanText,
  });

  if (!isAiAvailable() || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    closeSheet();
    await refreshSnap();
    showToast('Вопрос сохранён для разбора');
    return;
  }

  askBusy.value = true;
  askError.value = '';
  try {
    const res = await aiAskTutor({
      questionId: saved?.id || null,
      lessonId: sheet.value.lessonId,
      stepId: sheet.value.stepId,
      attemptId: sheet.value.attemptId ?? null,
      context: sheet.value.context,
      text: cleanText,
    });
    askReply.value = res;
    if (saved?.id) {
      const fullMd = res.exampleFr
        ? `${res.answerMd}\n\nПример: ${res.exampleFr}${res.exampleRu ? ` — ${res.exampleRu}` : ''}`
        : res.answerMd;
      await db.markQuestionAnsweredLocal(saved.id, fullMd);
    }
    await refreshSnap();
  } catch (err: unknown) {
    askError.value = `${(err as Error)?.message || 'AI недоступен'}. Вопрос сохранён в списке открытых.`;
    await refreshSnap();
  } finally {
    askBusy.value = false;
  }
}

async function addSuggestedAskCard() {
  const sc = askReply.value?.suggestedCard;
  if (!sc || askCardAdded.value) return;
  const { created } = await db.addCard({
    ...sc,
    source: 'ask',
    source_ref: askReply.value?.questionId || 'ask-tutor',
  });
  askCardAdded.value = true;
  await refreshSnap();
  showToast(created ? 'Карточка добавлена в Fichier' : 'Такая карточка уже есть');
}

function askAnother() {
  askText.value = '';
  askReply.value = null;
  askError.value = '';
  askCardAdded.value = false;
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
    <!-- ASK TUTOR (LIVE MARGIN NOTE) -->
    <div v-if="sheet.type === 'ask'" class="modal-sheet">
      <div class="row-between">
        <strong>Сноска тьютора</strong>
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

      <!-- Instant Vermilion Margin Answer -->
      <template v-if="askReply">
        <div class="editorial-note stack" style="gap: 10px">
          <span class="ed-tag is-accent">Ответ на полях</span>
          <p style="margin: 0; font-size: 0.93rem; line-height: 1.54; white-space: pre-line">
            {{ askReply.answerMd }}
          </p>
          <div v-if="askReply.exampleFr" class="well stack" style="gap: 4px">
            <div class="row-between">
              <span class="fr" style="font-size: 1.08rem; font-weight: 500">{{ askReply.exampleFr }}</span>
              <button
                v-if="speechSupported"
                class="icon-btn"
                type="button"
                style="width: 30px; height: 30px; flex-shrink: 0"
                aria-label="Послушать пример"
                @click="speakFrench(askReply.exampleFr)"
              >
                <Play :size="13" />
              </button>
            </div>
            <div v-if="askReply.exampleRu" class="muted" style="font-size: 0.85rem">{{ askReply.exampleRu }}</div>
          </div>
          <div v-if="askReply.suggestedCard" class="row-between" style="flex-wrap: wrap; gap: 8px; padding-top: 2px">
            <span class="subtle" style="font-size: 0.82rem">
              Карточка: <span class="fr">{{ askReply.suggestedCard.tts_text || askReply.suggestedCard.front.primary }}</span>
            </span>
            <button
              class="btn btn-sm"
              type="button"
              :disabled="askCardAdded"
              @click="addSuggestedAskCard"
            >
              <Check v-if="askCardAdded" :size="14" />
              <Plus v-else :size="14" />
              {{ askCardAdded ? 'В колоде' : 'В колоду' }}
            </button>
          </div>
        </div>

        <div class="row-between" style="gap: 10px">
          <button class="btn btn-sm" type="button" @click="askAnother">Ещё вопрос</button>
          <button class="btn btn-primary btn-sm" type="button" @click="closeSheet">Понятно, дальше</button>
        </div>
      </template>

      <!-- Question Form -->
      <template v-else>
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
            placeholder="Спроси про правило, произношение или живой вариант…"
            :disabled="askBusy"
            required
          />
          <div v-if="askError" class="verdict-card verdict-near" style="font-size: 0.84rem">
            {{ askError }}
          </div>
          <button class="btn btn-primary btn-full" type="submit" :disabled="askBusy">
            {{ askBusy ? 'Тьютор отвечает…' : 'Спросить тьютора' }}
          </button>
        </form>
      </template>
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
        <div v-if="snap.profile" class="muted">
          Профиль: {{ snap.profile.display_name }} · {{ snap.profile.cefr_level }}
          <template v-if="snap.profile.goal"> · {{ snap.profile.goal }}</template>
        </div>
        <div v-else class="muted">
          {{
            snap.mode === 'cloud'
              ? 'Синхронизируется между телефоном, ноутбуком и AI-тьютором.'
              : 'Локальный режим без облачной синхронизации.'
          }}
        </div>
      </div>

      <div class="row-between" style="padding: 4px 0">
        <span style="font-size: 0.88rem">Диагностика уровня и цели (3 мин)</span>
        <button class="btn btn-sm" type="button" @click="openDiagnostic">
          {{ snap.profile?.diagnostic_completed_at ? 'Перепройти' : 'Пройти' }}
        </button>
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
        style="gap: 8px; padding-top: 12px; border-top: 1px solid var(--rule)"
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
