<script setup lang="ts">
import { computed } from 'vue';
import { Volume2 } from 'lucide-vue-next';
import { CONFIG } from '../lib/config';
import { PHRASES_OF_DAY } from '../lib/seed';
import { speakFrench, speechSupported } from '../lib/french';
import { buildDailyQueue, buildWeekActivity } from '../lib/srs';
import { formatDateShort, pluralCards, useTutorStore } from '../composables/useTutorStore';

const { snap, limits, getLessonProgress, startLesson, startReview, showToast } = useTutorStore();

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

const openQuestions = computed(() => snap.value?.questions.filter(q => q.status === 'open') ?? []);

const a1Pct = computed(() => {
  if (!snap.value) return 0;
  const list = snap.value.skills.filter(s => s.branch === 'A1');
  const sum = list.reduce((a, s) => a + Math.min(s.level, s.target), 0);
  const max = Math.max(1, list.reduce((a, s) => a + s.target, 0));
  return Math.round((sum / max) * 100);
});

const phraseOfDay = computed(() => PHRASES_OF_DAY[Math.floor(Date.now() / 86400000) % PHRASES_OF_DAY.length]);

function copyLocalDebrief() {
  if (!snap.value || !pendingDebrief.value) return;
  const lesson = pendingDebrief.value;
  const attempts = snap.value.attempts.filter(a => a.lesson_id === lesson.id);
  const qs = snap.value.questions.filter(q => q.lesson_id === lesson.id && q.status === 'open');
  const wrong = attempts.filter(a => a.verdict !== 'correct');
  const lines = [
    `Закончил урок «${lesson.title}» (${lesson.slug}).`,
    `Попыток: ${attempts.length}, с ошибками/акцентами/разбором: ${wrong.length}.`,
  ];
  if (wrong.length) {
    lines.push('', 'Где запнулся / свободный ответ:');
    wrong.forEach(w => lines.push(`- ${String(w.prompt_snapshot?.prompt || w.step_id)}: «${w.answer}» (${w.kind})`));
  }
  if (qs.length) {
    lines.push('', 'Вопросы:');
    qs.forEach((q, i) => lines.push(`${i + 1}. ${q.text}`));
  }
  lines.push('', 'Давай обсудим урок по socratic-tutor.');
  navigator.clipboard?.writeText(lines.join('\n')).then(() => showToast('Отчёт скопирован'));
}
</script>

<template>
  <template v-if="snap && daily">
    <div class="page-head">
      <div>
        <p class="page-meta">Bonjour, {{ CONFIG.LEARNER_NAME }}</p>
        <h1 class="page-title">Сегодня</h1>
      </div>
    </div>

    <div class="today-grid">
      <div class="today-main">
        <!-- Primary Action Folio -->
        <section v-if="daily.totalPending > 0" class="folio hero-folio">
          <div class="meta-line">
            <span class="status-label is-cobalt"><span class="status-dot" />Очередь FSRS</span>
            <span>~{{ Math.max(2, Math.round(daily.totalPending * 0.35)) }} мин</span>
          </div>
          <div>
            <h2 class="hero-title">Повторить {{ pluralCards(daily.totalPending) }}</h2>
            <p class="hero-sub" style="margin-top: 6px">
              {{ [daily.dueCount ? `${daily.dueCount} на повторение` : '', daily.newCount ? `${daily.newCount} новых` : ''].filter(Boolean).join(' · ') }}.
              Лимит новых на день — {{ limits.newPerDay }}.
            </p>
          </div>
          <div class="hero-actions">
            <button id="start-review-hero" class="btn btn-primary" type="button" @click="startReview">
              Начать повторение
            </button>
          </div>
        </section>

        <section v-else-if="recommendedLesson && recProg" class="folio hero-folio">
          <div class="meta-line">
            <span class="status-label is-cobalt">
              <span class="status-dot" />
              {{
                recProg.inProgress
                  ? `Урок в процессе · шаг ${recProg.stepIdx + 1} из ${recProg.totalSteps}`
                  : `Урок ${recommendedLesson.sort_order}`
              }}
            </span>
            <span v-if="recSkill">{{ recSkill.short_title || recSkill.title }}</span>
            <span>~{{ recommendedLesson.duration_min }} мин</span>
          </div>
          <div>
            <h2 class="hero-title">{{ recommendedLesson.title }}</h2>
            <p class="hero-sub" style="margin-top: 6px">{{ recommendedLesson.subtitle }}</p>
          </div>
          <div v-if="recProg.inProgress" class="progress-strip">
            <div class="progress-strip-fill" :style="{ width: `${recProg.pct}%` }" />
          </div>
          <div class="hero-actions">
            <button class="btn btn-primary" type="button" @click="startLesson(recommendedLesson.id)">
              {{ recProg.inProgress ? 'Продолжить урок' : 'Начать урок' }}
            </button>
            <button
              v-if="recProg.inProgress"
              class="btn btn-ghost btn-sm"
              type="button"
              @click="startLesson(recommendedLesson.id, { restart: true })"
            >
              Начать заново
            </button>
          </div>
        </section>

        <section v-else class="folio hero-folio">
          <div class="meta-line">
            <span class="status-label is-sage"><span class="status-dot" />План на сегодня закрыт</span>
          </div>
          <div>
            <div class="fr-hero">{{ phraseOfDay.fr }}</div>
            <p class="hero-sub" style="margin-top: 8px">{{ phraseOfDay.ru }}</p>
          </div>
          <div v-if="speechSupported" class="hero-actions">
            <button class="btn btn-audio" type="button" @click="speakFrench(phraseOfDay.fr)">
              <Volume2 :size="15" /> Послушать
            </button>
          </div>
        </section>

        <!-- Secondary Lesson Folio -->
        <section v-if="daily.totalPending > 0 && recommendedLesson && recProg" class="folio folio-pad stack" style="gap: 12px">
          <div class="meta-line">
            <span class="status-label" :class="{ 'is-cobalt': recProg.inProgress }">
              <span class="status-dot" />
              {{
                recProg.inProgress
                  ? `Продолжить · шаг ${recProg.stepIdx + 1} из ${recProg.totalSteps}`
                  : `Следующий урок · №${recommendedLesson.sort_order}`
              }}
            </span>
            <span v-if="recSkill">{{ recSkill.short_title || recSkill.title }}</span>
          </div>
          <div class="row-between" style="align-items: flex-start; flex-wrap: wrap">
            <div style="flex: 1; min-width: 210px">
              <div style="font-weight: 640; font-size: 1.02rem; line-height: 1.3">{{ recommendedLesson.title }}</div>
              <div class="hero-sub" style="margin-top: 4px; font-size: 0.88rem">
                {{ recommendedLesson.subtitle }} · ~{{ recommendedLesson.duration_min }} мин
              </div>
            </div>
            <div style="display: flex; align-items: center; gap: 6px">
              <button
                v-if="recProg.inProgress"
                class="btn btn-ghost btn-sm"
                type="button"
                @click="startLesson(recommendedLesson.id, { restart: true })"
              >
                Сначала
              </button>
              <button class="btn btn-sm" type="button" @click="startLesson(recommendedLesson.id)">
                {{ recProg.inProgress ? 'Продолжить' : 'Открыть урок' }}
              </button>
            </div>
          </div>
          <div v-if="recProg.inProgress" class="progress-strip">
            <div class="progress-strip-fill" :style="{ width: `${recProg.pct}%` }" />
          </div>
        </section>
      </div>

      <!-- Side Column -->
      <div class="today-side">
        <section v-if="pendingDebrief" class="folio folio-pad stack" style="gap: 10px">
          <div class="row-between">
            <span class="status-label is-ochre"><span class="status-dot" />Ждёт разбора у тутора</span>
            <button v-if="snap.mode === 'local'" class="btn btn-sm" type="button" @click="copyLocalDebrief">
              Скопировать
            </button>
          </div>
          <div style="font-weight: 630">«{{ pendingDebrief.title }}»</div>
          <p class="hero-sub" style="font-size: 0.88rem">
            <template v-if="snap.mode === 'cloud'">
              Напиши в чате <strong>«обсудим урок»</strong> — тутор сам увидит твои попытки{{
                openQuestions.length ? ` и ${openQuestions.length} открытых вопроса` : ''
              }}.
            </template>
            <template v-else>Скопируй сводку и вставь в чат с тутором.</template>
          </p>
        </section>

        <section v-else-if="latestDebriefed" class="folio folio-pad stack" style="gap: 8px">
          <div class="row-between">
            <span class="status-label is-sage"><span class="status-dot" />Последний разбор</span>
            <span class="subtle" style="font-size: 0.78rem">{{ formatDateShort(latestDebriefed.debriefed_at) }}</span>
          </div>
          <div style="font-weight: 630">{{ latestDebriefed.title }}</div>
          <p class="hero-sub" style="font-size: 0.88rem; white-space: pre-line">
            {{ latestDebriefed.debrief_md || 'Прогресс и карточки обновлены.' }}
          </p>
        </section>

        <section v-else-if="openQuestions.length" class="folio folio-pad stack" style="gap: 8px">
          <span class="status-label is-cobalt"><span class="status-dot" />Вопросы тутору · {{ openQuestions.length }}</span>
          <div v-for="q in openQuestions.slice(0, 3)" :key="q.id" class="well" style="font-size: 0.86rem">
            {{ q.text }}
          </div>
        </section>

        <section v-else class="folio folio-pad stack" style="gap: 8px">
          <div class="row-between">
            <span class="section-title">Трек A1</span>
            <span class="subtle" style="font-size: 0.84rem">{{ a1Pct }}% до цели</span>
          </div>
          <div class="progress-strip">
            <div class="progress-strip-fill" :style="{ width: `${a1Pct}%` }" />
          </div>
          <p class="hero-sub" style="font-size: 0.86rem">
            После урока пиши в чате «обсудим урок» — тутор разберёт ошибки, свободные фразы и откроет следующую тему.
          </p>
        </section>

        <section class="folio folio-pad stack" style="gap: 10px">
          <div class="row-between">
            <span class="section-title">Ритм недели</span>
            <span class="subtle" style="font-size: 0.82rem">Сегодня: {{ daily.reviewedToday }}</span>
          </div>
          <div class="week-dots">
            <div v-for="d in week" :key="d.label" class="day-col">
              <span
                class="day-dot"
                :class="{ 'is-active': d.active, 'is-today': d.isToday }"
                :title="`${d.count} действий`"
              />
              <span>{{ d.label }}</span>
            </div>
          </div>
        </section>
      </div>
    </div>
  </template>
</template>
