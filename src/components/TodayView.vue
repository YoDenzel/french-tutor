<script setup lang="ts">
import { computed, ref } from 'vue';
import { BookOpen, MessagesSquare, Sparkles, Volume2 } from 'lucide-vue-next';
import { aiGenerateLesson, isAiAvailable } from '../lib/ai';
import { db } from '../lib/db';
import { SCENE_PRESETS } from '../lib/livingSeed';
import { PHRASES_OF_DAY } from '../lib/seed';
import { speakFrench, speechSupported } from '../lib/french';
import { buildDailyQueue, buildWeekActivity } from '../lib/srs';
import { formatDateShort, pluralCards, useTutorStore } from '../composables/useTutorStore';

const {
  snap,
  limits,
  learnerName,
  getLessonProgress,
  startLesson,
  openDebrief,
  openDiagnostic,
  startReview,
  setTab,
  refreshSnap,
  showToast,
} = useTutorStore();

const generatingLesson = ref(false);

const daily = computed(() =>
  snap.value ? buildDailyQueue(snap.value.cards, snap.value.reviews, limits.value) : null,
);
const week = computed(() => (snap.value ? buildWeekActivity(snap.value.reviews, snap.value.attempts) : []));

const pendingDebrief = computed(() => snap.value?.lessons.find(l => l.status === 'completed' && !l.debriefed_at) ?? null);
const latestDebriefed = computed(() => {
  if (!snap.value) return null;
  return (
    [...snap.value.lessons]
      .filter(l => l.debriefed_at)
      .sort((a, b) => new Date(b.debriefed_at!).getTime() - new Date(a.debriefed_at!).getTime())[0] ?? null
  );
});

const recommendedLesson = computed(() => {
  if (!snap.value) return null;
  const lessons = snap.value.lessons;
  return (
    lessons.find(l => getLessonProgress(l).inProgress) ||
    lessons.find(l => l.status === 'active') ||
    lessons.find(l => l.status === 'recommended') ||
    lessons.find(l => l.status === 'available') ||
    null
  );
});

const recProg = computed(() => (recommendedLesson.value ? getLessonProgress(recommendedLesson.value) : null));
const recSkill = computed(() => {
  if (!snap.value || !recommendedLesson.value) return null;
  return snap.value.skills.find(s => s.id === recommendedLesson.value!.subskill_id) ?? null;
});

const nextReading = computed(() => {
  const list = snap.value?.readings || [];
  return list.find(r => !r.completed_at) || list[0] || null;
});

const activeOrNextScene = computed(() => {
  const active = (snap.value?.scenes || []).find(s => s.status === 'active');
  if (active) return { title: active.title, sub: `${active.level} · в процессе`, active: true };
  const preset = SCENE_PRESETS[0];
  return { title: preset.title, sub: `${preset.level} · 5 реплик с ${preset.partner_name}`, active: false };
});

const openQuestions = computed(() => snap.value?.questions.filter(q => q.status === 'open') ?? []);

const a1Pct = computed(() => {
  if (!snap.value) return 0;
  const list = snap.value.skills.filter(s => s.branch === 'A1');
  const sum = list.reduce((a, s) => a + Math.min(s.level, s.target), 0);
  const max = Math.max(1, list.reduce((a, s) => a + s.target, 0));
  return Math.round((sum / max) * 100);
});

const phraseOfDay = computed(() => PHRASES_OF_DAY[Math.floor(Date.now() / 86400000) % PHRASES_OF_DAY.length]);

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

async function generateNextLesson() {
  if (generatingLesson.value) return;
  if (!isAiAvailable()) {
    showToast('Войди в облачный аккаунт, чтобы собирать персональные уроки');
    return;
  }
  generatingLesson.value = true;
  try {
    const { lesson } = await aiGenerateLesson();
    await db.upsertLessonLocal(lesson);
    await refreshSnap();
    showToast(`Собран новый урок: «${lesson.title}»`);
    startLesson(lesson.id);
  } catch (err: unknown) {
    showToast((err as Error)?.message || 'Не удалось собрать урок');
  } finally {
    generatingLesson.value = false;
  }
}
</script>

<template>
  <template v-if="snap && daily">
    <!-- TOP BROADSHEET SPREAD -->
    <section class="broadsheet-top">
      <!-- Lead Column -->
      <div class="broadsheet-lead">
        <div class="meta-line">
          <span>Bonjour, {{ learnerName }}</span>
          <span>·</span>
          <span>{{ daily.totalPending ? `Очередь FSRS · ~${Math.max(2, Math.round(daily.totalPending * 0.35))} мин` : 'Повторения закрыты' }}</span>
        </div>

        <template v-if="daily.totalPending > 0">
          <div class="lead-metric-row">
            <span class="display-num is-accent">{{ pad2(daily.totalPending) }}</span>
            <div style="flex: 1; min-width: 200px">
              <h1 class="display-title">
                {{ pluralCards(daily.totalPending).replace(/^\d+\s+/, '') }}<br />к повторению
              </h1>
            </div>
          </div>
          <p class="muted" style="margin: 0; max-width: 48ch">
            {{
              [
                daily.dueCount ? `${daily.dueCount} на повторение` : '',
                daily.newCount ? `${daily.newCount} новых` : '',
              ]
                .filter(Boolean)
                .join(' · ')
            }}. Дневной лимит новых — {{ limits.newPerDay }}.
          </p>
          <div style="display: flex; align-items: center; gap: 14px; flex-wrap: wrap; padding-top: 4px">
            <button id="start-review-hero" class="btn btn-primary" type="button" @click="startReview">
              Начать повторение
            </button>
            <button
              v-if="recommendedLesson"
              class="text-action"
              type="button"
              @click="startLesson(recommendedLesson.id)"
            >
              или сразу к уроку №{{ recommendedLesson.sort_order }}
            </button>
          </div>
        </template>

        <template v-else-if="recommendedLesson && recProg">
          <div class="meta-line">
            <span class="ed-tag is-accent">
              {{
                recProg.inProgress
                  ? `Урок в процессе · шаг ${recProg.stepIdx + 1} из ${recProg.totalSteps}`
                  : `Урок ${pad2(recommendedLesson.sort_order)}`
              }}
            </span>
            <span v-if="recSkill">{{ recSkill.short_title || recSkill.title }}</span>
            <span>~{{ recommendedLesson.duration_min }} мин</span>
          </div>
          <h1 class="display-title">{{ recommendedLesson.title }}</h1>
          <p class="muted" style="margin: 0; max-width: 52ch">{{ recommendedLesson.subtitle }}</p>
          <div v-if="recProg.inProgress" class="rule-bar" style="max-width: 380px">
            <div class="rule-bar-fill" :style="{ width: `${recProg.pct}%` }" />
          </div>
          <div style="display: flex; align-items: center; gap: 14px; flex-wrap: wrap; padding-top: 4px">
            <button class="btn btn-primary" type="button" @click="startLesson(recommendedLesson.id)">
              {{ recProg.inProgress ? 'Продолжить урок' : 'Начать урок' }}
            </button>
            <button
              v-if="recProg.inProgress"
              class="text-action"
              type="button"
              @click="startLesson(recommendedLesson.id, { restart: true })"
            >
              Начать заново
            </button>
          </div>
        </template>

        <template v-else>
          <h1 class="display-title">На сегодня всё закрыто</h1>
          <p class="muted" style="margin: 0; max-width: 48ch">
            Карточки повторены, все текущие уроки пройдены. Можно собрать новый персональный урок или перейти в «Чтение» и «Сцены».
          </p>
          <div style="display: flex; gap: 12px; flex-wrap: wrap">
            <button class="btn btn-primary" type="button" :disabled="generatingLesson" @click="generateNextLesson">
              <Sparkles :size="15" />
              {{ generatingLesson ? 'Собираю урок…' : 'Собрать следующий урок' }}
            </button>
            <button class="btn" type="button" @click="setTab('scenes')">Открыть сцену</button>
          </div>
        </template>
      </div>

      <!-- Right Editorial Margin: Live Debrief Dispatch OR Phrase du jour -->
      <aside class="broadsheet-margin">
        <div v-if="pendingDebrief" class="editorial-note">
          <span class="ed-tag is-ochre">Ждёт разбора на полях</span>
          <div class="section-heading">«{{ pendingDebrief.title }}»</div>
          <p class="muted" style="margin: 0; font-size: 0.9rem">
            Тьютор разберёт ошибки, свободный ответ{{
              openQuestions.length ? ` и ${openQuestions.length} вопроса` : ''
            }}, предложит карточки и обновит карту.
          </p>
          <div style="padding-top: 4px">
            <button class="btn btn-sm" type="button" @click="openDebrief(pendingDebrief.id)">
              Разобрать с тьютором
            </button>
          </div>
        </div>

        <div v-else-if="latestDebriefed" class="editorial-note is-sage">
          <div class="row-between">
            <span class="ed-tag is-sage">Последний разбор</span>
            <span class="subtle" style="font-size: 0.78rem">{{ formatDateShort(latestDebriefed.debriefed_at) }}</span>
          </div>
          <div class="section-heading">{{ latestDebriefed.title }}</div>
          <p class="muted" style="margin: 0; font-size: 0.88rem; white-space: pre-line">
            {{ latestDebriefed.debrief_md || 'Прогресс и карточки обновлены.' }}
          </p>
        </div>

        <div v-else class="stack" style="gap: 12px">
          <span class="subtle" style="font-size: 0.82rem">Phrase du jour</span>
          <div class="fr-epigraph">«{{ phraseOfDay.fr }}»</div>
          <p class="muted" style="margin: 0; font-size: 0.9rem">{{ phraseOfDay.ru }}</p>
          <div v-if="speechSupported">
            <button class="text-action is-accent" type="button" @click="speakFrench(phraseOfDay.fr)">
              <Volume2 :size="15" /> Послушать фразу
            </button>
          </div>
        </div>

        <div v-if="openQuestions.length" class="well stack" style="gap: 6px">
          <span class="ed-tag is-accent">Открытые вопросы ({{ openQuestions.length }})</span>
          <div v-for="q in openQuestions.slice(0, 2)" :key="q.id" style="font-size: 0.86rem">{{ q.text }}</div>
        </div>
      </aside>
    </section>

    <!-- LIVING PRACTICE STRIP (READING i+1 + 5-TURN SCENES) -->
    <section class="today-practice-strip" aria-label="Живая практика">
      <button class="today-practice-item" type="button" @click="setTab('reading')">
        <div class="row-between">
          <span class="meta-line"><BookOpen :size="14" /> Чтение i+1</span>
          <span class="ed-tag is-accent">{{ nextReading?.level || 'A1' }}</span>
        </div>
        <div class="fr" style="font-size: 1.24rem; font-weight: 500; line-height: 1.25">
          {{ nextReading?.title || 'Короткие истории по уровню' }}
        </div>
        <div class="muted" style="font-size: 0.86rem">
          Тап по любому слову — перевод, сноска, озвучка и в колоду.
        </div>
      </button>

      <button class="today-practice-item" type="button" @click="setTab('scenes')">
        <div class="row-between">
          <span class="meta-line"><MessagesSquare :size="14" /> Сцены · 5 реплик</span>
          <span class="ed-tag" :class="activeOrNextScene.active ? 'is-accent' : ''">
            {{ activeOrNextScene.active ? 'продолжить' : 'новая' }}
          </span>
        </div>
        <div style="font-family: var(--font-display); font-size: 1.38rem; font-weight: 600; line-height: 1.18">
          {{ activeOrNextScene.title }}
        </div>
        <div class="muted" style="font-size: 0.86rem">
          {{ activeOrNextScene.sub }} · правки тьютора на полях после каждой реплики.
        </div>
      </button>
    </section>

    <!-- LOWER BROADSHEET BAND -->
    <section class="broadsheet-lower">
      <!-- Next / Active Lesson -->
      <div class="broadsheet-lower-main stack" style="gap: 14px">
        <template v-if="recommendedLesson && recProg">
          <div class="meta-line">
            <span class="ed-tag" :class="{ 'is-accent': recProg.inProgress }">
              {{
                recProg.inProgress
                  ? `Продолжить · шаг ${recProg.stepIdx + 1} из ${recProg.totalSteps}`
                  : `Следующий урок · №${pad2(recommendedLesson.sort_order)}`
              }}
            </span>
            <span v-if="recSkill">{{ recSkill.short_title || recSkill.title }}</span>
            <span>~{{ recommendedLesson.duration_min }} мин · {{ recommendedLesson.body?.steps?.length || 0 }} шагов</span>
          </div>

          <h2 class="display-h2">{{ recommendedLesson.title }}</h2>
          <p class="muted" style="margin: 0; max-width: 54ch">{{ recommendedLesson.subtitle }}</p>

          <div v-if="recProg.inProgress" class="rule-bar" style="max-width: 420px">
            <div class="rule-bar-fill" :style="{ width: `${recProg.pct}%` }" />
          </div>

          <div style="display: flex; align-items: center; gap: 12px; flex-wrap: wrap; padding-top: 4px">
            <button class="btn" type="button" @click="startLesson(recommendedLesson.id)">
              {{ recProg.inProgress ? 'Продолжить урок' : 'Открыть урок' }}
            </button>
            <button
              v-if="recProg.inProgress"
              class="text-action"
              type="button"
              @click="startLesson(recommendedLesson.id, { restart: true })"
            >
              Начать заново
            </button>
            <button class="text-action" type="button" :disabled="generatingLesson" @click="generateNextLesson">
              <Sparkles :size="14" /> {{ generatingLesson ? 'Собираю…' : 'Собрать свой урок' }}
            </button>
            <button class="text-action" type="button" @click="setTab('path')">
              Все уроки ({{ snap.lessons.length }})
            </button>
          </div>
        </template>
      </div>

      <!-- Week Rhythm + A1 Track Summary + Diagnostic Prompt -->
      <div class="broadsheet-lower-side stack" style="gap: 22px">
        <div class="stack" style="gap: 10px">
          <div class="row-between">
            <span class="section-heading">Ритм недели</span>
            <span class="subtle" style="font-size: 0.82rem">Сегодня: {{ daily.reviewedToday }}</span>
          </div>
          <div class="week-ledger">
            <div v-for="d in week" :key="d.label" class="week-cell">
              <span
                class="week-mark"
                :class="{ 'is-active': d.active, 'is-today': d.isToday }"
                :title="`${d.count} действий`"
              />
              <span>{{ d.label }}</span>
            </div>
          </div>
        </div>

        <div class="stack" style="gap: 8px">
          <div class="row-between">
            <span class="section-heading">Трек {{ snap.profile?.cefr_level || 'A1' }}</span>
            <span class="subtle" style="font-size: 0.86rem">{{ a1Pct }}% до цели</span>
          </div>
          <div class="rule-bar">
            <div class="rule-bar-fill" :style="{ width: `${a1Pct}%` }" />
          </div>
          <div class="row-between" style="flex-wrap: wrap; gap: 8px; padding-top: 2px">
            <span class="subtle" style="font-size: 0.84rem">
              {{
                snap.profile?.diagnostic_completed_at
                  ? `Калибровка от ${formatDateShort(snap.profile.diagnostic_completed_at)}`
                  : 'Настрой уровень и личные темы за 3 минуты'
              }}
            </span>
            <button class="text-action is-accent" type="button" @click="openDiagnostic">
              {{ snap.profile?.diagnostic_completed_at ? 'Обновить профиль' : 'Пройти диагностику' }}
            </button>
          </div>
        </div>
      </div>
    </section>
  </template>
</template>
