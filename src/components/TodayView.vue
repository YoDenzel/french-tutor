<script setup lang="ts">
import { computed } from 'vue';
import { Volume2 } from 'lucide-vue-next';
import { CONFIG } from '../lib/config';
import { PHRASES_OF_DAY } from '../lib/seed';
import { speakFrench, speechSupported } from '../lib/french';
import { buildDailyQueue, buildWeekActivity } from '../lib/srs';
import { formatDateShort, pluralCards, useTutorStore } from '../composables/useTutorStore';

const { snap, limits, getLessonProgress, startLesson, startReview, setTab, showToast } = useTutorStore();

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

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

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
    <!-- TOP BROADSHEET SPREAD -->
    <section class="broadsheet-top">
      <!-- Lead Column -->
      <div class="broadsheet-lead">
        <div class="meta-line">
          <span>Bonjour, {{ CONFIG.LEARNER_NAME }}</span>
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
            Все карточки повторены, активных уроков нет. Можно заглянуть в «Путь» или повторить сложные фразы в чате.
          </p>
        </template>
      </div>

      <!-- Right Editorial Margin: Tutor Dispatch OR Phrase du jour -->
      <aside class="broadsheet-margin">
        <div v-if="pendingDebrief" class="editorial-note">
          <span class="ed-tag is-ochre">Ждёт разбора у тутора</span>
          <div class="section-heading">«{{ pendingDebrief.title }}»</div>
          <p class="muted" style="margin: 0; font-size: 0.9rem">
            <template v-if="snap.mode === 'cloud'">
              Напиши в чате <strong>«обсудим урок»</strong> — тутор сам заберёт попытки{{
                openQuestions.length ? ` и ${openQuestions.length} вопроса` : ''
              }}.
            </template>
            <template v-else>Скопируй сводку и вставь в чат с тутором.</template>
          </p>
          <div v-if="snap.mode === 'local'">
            <button class="btn btn-sm" type="button" @click="copyLocalDebrief">Скопировать отчёт</button>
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
          <span class="ed-tag is-accent">Открытые вопросы тутору ({{ openQuestions.length }})</span>
          <div v-for="q in openQuestions.slice(0, 2)" :key="q.id" style="font-size: 0.86rem">{{ q.text }}</div>
        </div>
      </aside>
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
            <button class="text-action" type="button" @click="setTab('path')">
              Все уроки ({{ snap.lessons.length }})
            </button>
          </div>
        </template>
      </div>

      <!-- Week Rhythm + A1 Track Summary -->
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
            <span class="section-heading">Трек A1</span>
            <span class="subtle" style="font-size: 0.86rem">{{ a1Pct }}% до цели</span>
          </div>
          <div class="rule-bar">
            <div class="rule-bar-fill" :style="{ width: `${a1Pct}%` }" />
          </div>
          <p class="subtle" style="margin: 0; font-size: 0.84rem">
            После прохождения урока напиши в чате «обсудим урок» — тутор разберёт ошибки, свободные фразы и обновит карту.
          </p>
        </div>
      </div>
    </section>
  </template>
</template>
