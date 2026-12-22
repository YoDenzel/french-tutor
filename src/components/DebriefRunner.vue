<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Check, Play, RotateCcw, Sparkles, X } from 'lucide-vue-next';
import type { DebriefReplyCheck, DebriefReport } from '../types';
import { aiCheckDebriefReply, aiDebriefLesson, aiGenerateLesson, isAiAvailable } from '../lib/ai';
import { db } from '../lib/db';
import { applyDesktopPostfixShortcut, insertCharAtCursor, speakFrench, speechSupported } from '../lib/french';
import { useTutorStore } from '../composables/useTutorStore';
import AccentBar from './AccentBar.vue';

const props = defineProps<{
  lessonId: string;
}>();

const { snap, closeDebrief, refreshSnap, showToast, startLesson, setTab } = useTutorStore();

const lesson = computed(() => snap.value?.lessons.find(l => l.id === props.lessonId) ?? null);
const skill = computed(() =>
  lesson.value ? snap.value?.skills.find(s => s.id === lesson.value!.subskill_id) ?? null : null,
);

const loading = ref(true);
const error = ref('');
const report = ref<DebriefReport | null>(null);
const selectedCards = ref<Set<number>>(new Set());

// Interactive Socratic prompt state
const socraticInput = ref('');
const socraticEl = ref<HTMLInputElement | null>(null);
const checkingReply = ref(false);
const replyCheck = ref<DebriefReplyCheck | null>(null);

// Applying & next lesson state
const applying = ref(false);
const applied = ref(false);
const generatingNext = ref(false);

async function loadDebrief() {
  if (!lesson.value) return;
  if (!isAiAvailable()) {
    loading.value = false;
    error.value = 'Для живого разбора нужен вход в облачный аккаунт Supabase и подключение к сети.';
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const res = await aiDebriefLesson(lesson.value.id);
    report.value = res;
    selectedCards.value = new Set((res.suggestedCards || []).map((_, i) => i));
  } catch (err: unknown) {
    error.value = (err as Error)?.message || 'Не удалось получить разбор от тьютора';
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  loadDebrief();
});

function handleSocraticInput(e: Event) {
  const el = e.target as HTMLInputElement;
  const converted = applyDesktopPostfixShortcut(el);
  socraticInput.value = converted ?? el.value;
}

function insertAccent(ch: string) {
  if (!socraticEl.value) {
    socraticInput.value += ch;
    return;
  }
  socraticInput.value = insertCharAtCursor(socraticEl.value, ch);
}

async function submitSocraticReply() {
  if (!lesson.value || !report.value?.socraticPrompt || !socraticInput.value.trim()) return;
  checkingReply.value = true;
  try {
    replyCheck.value = await aiCheckDebriefReply({
      lessonTitle: lesson.value.title,
      socraticQuestion: report.value.socraticPrompt.questionRu,
      expectedConcept: report.value.socraticPrompt.expectedConcept,
      userReply: socraticInput.value.trim(),
    });
    if (replyCheck.value.modelFr) speakFrench(replyCheck.value.modelFr);
  } catch (err: unknown) {
    showToast((err as Error)?.message || 'Не удалось проверить ответ');
  } finally {
    checkingReply.value = false;
  }
}

function toggleCard(idx: number) {
  const next = new Set(selectedCards.value);
  if (next.has(idx)) next.delete(idx);
  else next.add(idx);
  selectedCards.value = next;
}

async function applyDebrief() {
  if (!lesson.value || !report.value || applying.value) return;
  applying.value = true;
  try {
    const { addedCards } = await db.applyAiDebrief(lesson.value, report.value, [...selectedCards.value]);
    await refreshSnap();
    applied.value = true;
    showToast(
      addedCards ? `Разбор сохранён · добавлено карточек: ${addedCards}` : 'Разбор сохранён и карта обновлена',
    );
  } catch (err: unknown) {
    showToast((err as Error)?.message || 'Ошибка сохранения разбора');
  } finally {
    applying.value = false;
  }
}

async function generateAndStartNext() {
  if (generatingNext.value) return;
  generatingNext.value = true;
  try {
    const { lesson: nextLesson } = await aiGenerateLesson();
    await db.upsertLessonLocal(nextLesson);
    await refreshSnap();
    showToast(`Собран новый урок: «${nextLesson.title}»`);
    startLesson(nextLesson.id);
  } catch (err: unknown) {
    showToast((err as Error)?.message || 'Не удалось собрать следующий урок');
  } finally {
    generatingNext.value = false;
  }
}

function finishToToday() {
  closeDebrief();
  setTab('today');
}
</script>

<template>
  <div v-if="lesson" class="focus-screen">
    <div class="focus-progress-thread">
      <div class="focus-progress-fill" :style="{ width: loading ? '45%' : applied ? '100%' : '80%' }" />
    </div>

    <div class="focus-topbar">
      <button class="icon-btn" type="button" aria-label="Закрыть" @click="closeDebrief">
        <X :size="17" />
      </button>
      <span class="subtle" style="font-size: 0.84rem">Разбор на полях</span>
      <button v-if="!loading && !report" class="btn btn-sm" type="button" @click="loadDebrief">
        <RotateCcw :size="13" /> Повторить
      </button>
      <span v-else style="width: 34px" />
    </div>

    <div class="focus-body">
      <div class="stack" style="gap: 6px">
        <p class="meta-line" style="margin: 0">
          <span>{{ skill?.short_title || 'Французский' }}</span>
          <span>·</span>
          <span>Урок №{{ String(lesson.sort_order).padStart(2, '0') }}</span>
        </p>
        <h1 class="display-h2">{{ lesson.title }}</h1>
      </div>

      <!-- Loading state -->
      <div v-if="loading" class="editorial-note stack" style="gap: 8px; padding-top: 6px; padding-bottom: 6px">
        <span class="ed-tag is-accent">Тьютор читает твои попытки…</span>
        <p class="muted" style="margin: 0; font-size: 0.92rem">
          Смотрю ошибки, свободный ответ и открытые вопросы по уроку, чтобы оставить короткие пометки на полях.
        </p>
      </div>

      <!-- Error state -->
      <div v-else-if="error" class="verdict-card verdict-wrong stack" style="gap: 10px">
        <strong>Не удалось загрузить разбор</strong>
        <div class="muted" style="font-size: 0.9rem">{{ error }}</div>
        <div>
          <button class="btn btn-sm" type="button" @click="loadDebrief">Попробовать ещё раз</button>
        </div>
      </div>

      <!-- Report -->
      <template v-else-if="report">
        <!-- Editorial summary -->
        <section class="editorial-note">
          <span class="ed-tag is-accent">Заметка тьютора</span>
          <p style="margin: 0; font-size: 0.96rem; line-height: 1.56; white-space: pre-line">
            {{ report.summaryMd }}
          </p>
          <div v-if="report.skillPatch && skill" class="meta-line" style="margin-top: 4px">
            <span>{{ skill.short_title }}: уровень {{ skill.level }} → {{ Math.max(skill.level, report.skillPatch.level) }} из {{ skill.target }}</span>
          </div>
        </section>

        <!-- Free write red-pencil reviews -->
        <section v-if="report.freeWriteReviews?.length" class="stack" style="gap: 12px">
          <div class="catalogue-head">
            <h2 class="section-heading">Правка свободного ответа</h2>
          </div>
          <div v-for="(fw, i) in report.freeWriteReviews" :key="i" class="margin-edit-block">
            <div class="subtle" style="font-size: 0.82rem">{{ fw.prompt }}</div>
            <div class="margin-edit-user">
              <span class="subtle" style="font-size: 0.78rem">Твой вариант</span>
              <div class="fr" style="font-size: 1.06rem">{{ fw.userAnswer }}</div>
            </div>
            <div class="margin-edit-natural">
              <div class="row-between">
                <span class="ed-tag is-accent">Как скажет носитель</span>
                <button
                  v-if="speechSupported && fw.naturalFr"
                  class="icon-btn"
                  type="button"
                  style="width: 30px; height: 30px"
                  aria-label="Послушать"
                  @click="speakFrench(fw.naturalFr)"
                >
                  <Play :size="13" />
                </button>
              </div>
              <div class="fr" style="font-size: 1.14rem; font-weight: 500">{{ fw.naturalFr }}</div>
            </div>
            <p v-if="fw.praiseRu" class="muted" style="margin: 0; font-size: 0.88rem">
              <strong class="ink-sage">Хорошо:</strong> {{ fw.praiseRu }}
            </p>
            <p v-if="fw.noteRu" class="muted" style="margin: 0; font-size: 0.88rem">
              {{ fw.noteRu }}
            </p>
          </div>
        </section>

        <!-- Mistake notes -->
        <section v-if="report.mistakeNotes?.length" class="stack" style="gap: 0">
          <div class="catalogue-head">
            <h2 class="section-heading">Где запнулся</h2>
            <span class="subtle" style="font-size: 0.82rem">{{ report.mistakeNotes.length }}</span>
          </div>
          <div class="catalogue-list">
            <div v-for="(m, i) in report.mistakeNotes" :key="i" class="catalogue-entry" style="padding: 13px 2px">
              <div class="stack" style="gap: 5px">
                <div style="font-size: 0.9rem; font-weight: 500">{{ m.prompt }}</div>
                <div class="meta-line">
                  <span style="text-decoration: line-through; color: var(--vermilion)">{{ m.userAnswer || '—' }}</span>
                  <span>→</span>
                  <span class="fr" style="font-weight: 600; color: var(--ink)">{{ m.expected }}</span>
                </div>
                <div class="muted" style="font-size: 0.87rem">{{ m.tipRu }}</div>
              </div>
            </div>
          </div>
        </section>

        <!-- Answered questions -->
        <section v-if="report.questionReplies?.length" class="stack" style="gap: 10px">
          <div class="catalogue-head">
            <h2 class="section-heading">Ответы на твои вопросы</h2>
          </div>
          <div v-for="qr in report.questionReplies" :key="qr.questionId" class="well stack" style="gap: 6px">
            <strong style="font-size: 0.92rem">{{ qr.questionText }}</strong>
            <div class="muted" style="font-size: 0.89rem; white-space: pre-line">{{ qr.answerMd }}</div>
          </div>
        </section>

        <!-- Interactive Socratic micro-check -->
        <section v-if="report.socraticPrompt?.questionRu" class="socratic-box stack" style="gap: 12px">
          <div class="meta-line">
            <span class="ed-tag is-accent">Короткая проверка в диалоге</span>
          </div>
          <div style="font-size: 0.98rem; font-weight: 500; line-height: 1.48">
            {{ report.socraticPrompt.questionRu }}
          </div>
          <div v-if="report.socraticPrompt.hintRu" class="subtle" style="font-size: 0.84rem">
            Подсказка: {{ report.socraticPrompt.hintRu }}
          </div>

          <div class="stack" style="gap: 8px">
            <input
              ref="socraticEl"
              :value="socraticInput"
              class="fr-input"
              type="text"
              lang="fr"
              autocapitalize="off"
              autocorrect="off"
              spellcheck="false"
              placeholder="Ответь по-французски…"
              :disabled="checkingReply"
              @input="handleSocraticInput"
              @keydown.enter.prevent="submitSocraticReply"
            />
            <AccentBar @insert="insertAccent" />
            <div>
              <button
                class="btn btn-sm"
                type="button"
                :disabled="checkingReply || !socraticInput.trim()"
                @click="submitSocraticReply"
              >
                {{ checkingReply ? 'Проверяю…' : 'Проверить ответ' }}
              </button>
            </div>
          </div>

          <div
            v-if="replyCheck"
            class="verdict-card"
            :class="
              replyCheck.verdict === 'strong'
                ? 'verdict-correct'
                : replyCheck.verdict === 'close'
                  ? 'verdict-near'
                  : 'verdict-wrong'
            "
          >
            <div class="row-between">
              <strong>
                {{
                  replyCheck.verdict === 'strong'
                    ? 'Точно в цель'
                    : replyCheck.verdict === 'close'
                      ? 'Почти идеально'
                      : 'Попробуй чуть иначе'
                }}
              </strong>
              <button
                v-if="speechSupported && replyCheck.modelFr"
                class="icon-btn"
                type="button"
                style="width: 30px; height: 30px"
                aria-label="Послушать"
                @click="speakFrench(replyCheck.modelFr)"
              >
                <Play :size="13" />
              </button>
            </div>
            <div class="muted" style="font-size: 0.89rem">{{ replyCheck.feedbackRu }}</div>
            <div v-if="replyCheck.modelFr" class="fr" style="font-size: 1.08rem; font-weight: 500">
              {{ replyCheck.modelFr }}
            </div>
          </div>
        </section>

        <!-- Suggested FSRS cards -->
        <section v-if="report.suggestedCards?.length" class="stack" style="gap: 0">
          <div class="catalogue-head">
            <h2 class="section-heading">Карточки в Fichier ({{ selectedCards.size }}/{{ report.suggestedCards.length }})</h2>
          </div>
          <div class="catalogue-list">
            <label
              v-for="(c, idx) in report.suggestedCards"
              :key="idx"
              class="catalogue-entry catalogue-row"
              style="cursor: pointer"
            >
              <div style="min-width: 0; flex: 1">
                <div class="card-row-fr">{{ c.kind === 'ru_fr' ? c.back.primary : c.front.primary }}</div>
                <div class="card-row-sub">
                  {{ c.kind === 'ru_fr' ? c.front.primary : c.back.primary }}
                  <template v-if="c.back.note"> · {{ c.back.note }}</template>
                </div>
              </div>
              <div style="display: flex; align-items: center; gap: 10px">
                <button
                  v-if="speechSupported && c.tts_text"
                  class="icon-btn"
                  type="button"
                  style="width: 30px; height: 30px"
                  aria-label="Послушать"
                  @click.prevent.stop="speakFrench(c.tts_text)"
                >
                  <Play :size="13" />
                </button>
                <input
                  type="checkbox"
                  :checked="selectedCards.has(idx)"
                  style="width: 18px; height: 18px; accent-color: var(--vermilion)"
                  @change="toggleCard(idx)"
                />
              </div>
            </label>
          </div>
        </section>
      </template>
    </div>

    <div class="focus-footer">
      <div v-if="applied" class="stack" style="gap: 8px">
        <button
          class="btn btn-primary btn-full"
          type="button"
          :disabled="generatingNext"
          @click="generateAndStartNext"
        >
          <Sparkles :size="15" />
          {{ generatingNext ? 'Собираю персональный урок…' : 'Собрать следующий урок по моим пробелам' }}
        </button>
        <button class="btn btn-full" type="button" @click="finishToToday">Вернуться на главную</button>
      </div>
      <button
        v-else-if="report"
        class="btn btn-primary btn-full"
        type="button"
        :disabled="applying"
        @click="applyDebrief"
      >
        <Check :size="16" />
        {{ applying ? 'Сохраняю разбор…' : 'Применить разбор и обновить карту' }}
      </button>
      <button v-else class="btn btn-full" type="button" @click="closeDebrief">Закрыть</button>
    </div>
  </div>
</template>
