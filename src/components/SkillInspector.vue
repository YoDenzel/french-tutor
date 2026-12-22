<script setup lang="ts">
import { computed, ref } from 'vue';
import { Sparkles } from 'lucide-vue-next';
import type { Lesson, Skill } from '../types';
import { aiGenerateLesson, isAiAvailable } from '../lib/ai';
import { db } from '../lib/db';
import { LEVEL_WORDS } from '../lib/seed';
import { useTutorStore } from '../composables/useTutorStore';
import MasteryMeter from './MasteryMeter.vue';

const props = defineProps<{
  skill: Skill;
  lessons: Lesson[];
  inlineMobile?: boolean;
}>();

const { getLessonProgress, getLessonStatusMeta, startLesson, openDebrief, refreshSnap, showToast } = useTutorStore();

const generating = ref(false);

const levelWord = computed(() => LEVEL_WORDS[props.skill.level] || '');
const nextLevel = computed(() => Math.min(5, props.skill.level + 1));
const nextCriterion = computed(
  () => props.skill.criteria?.[nextLevel.value] || props.skill.criteria?.[props.skill.target] || '',
);
const meterEmphasis = computed(() =>
  props.skill.level >= props.skill.target ? 'is-mastered' : props.skill.level > 0 ? 'is-focus' : '',
);

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function statusTagClass(l: Lesson): string {
  const cls = getLessonStatusMeta(l).cls;
  if (cls === 'is-cobalt') return 'is-accent';
  if (cls === 'is-sage') return 'is-sage';
  if (cls === 'is-ochre') return 'is-ochre';
  return '';
}

async function generateForSkill() {
  if (generating.value) return;
  if (!isAiAvailable()) {
    showToast('Войди в облачный аккаунт, чтобы собирать персональные уроки');
    return;
  }
  generating.value = true;
  try {
    const { lesson } = await aiGenerateLesson({ subskillId: props.skill.id });
    await db.upsertLessonLocal(lesson);
    await refreshSnap();
    showToast(`Собран урок: «${lesson.title}»`);
    startLesson(lesson.id);
  } catch (err: unknown) {
    showToast((err as Error)?.message || 'Не удалось собрать урок');
  } finally {
    generating.value = false;
  }
}
</script>

<template>
  <div class="inspector-folio">
    <!-- Chapter Heading -->
    <div v-if="inlineMobile" class="stack" style="gap: 10px">
      <div class="meta-line">
        <span>Уровень {{ skill.level }} из {{ skill.target }} · {{ levelWord }}</span>
      </div>
      <div v-if="nextCriterion" class="criterion-note">
        <strong>Ступень {{ nextLevel }}:</strong> {{ nextCriterion }}
      </div>
    </div>

    <div v-else class="stack" style="gap: 12px">
      <div class="meta-line">
        <span>{{ skill.branch }} · раздел {{ skill.sort_order }}</span>
        <span>·</span>
        <span>уровень {{ skill.level }} из {{ skill.target }} ({{ levelWord }})</span>
      </div>
      <h2 class="display-h2">{{ skill.title }}</h2>
      <div>
        <MasteryMeter :level="skill.level" :target="skill.target" size="lg" :emphasis="meterEmphasis" />
      </div>
      <div v-if="nextCriterion" class="criterion-note">
        <strong>Ступень {{ nextLevel }}:</strong> {{ nextCriterion }}
      </div>
    </div>

    <!-- Linked Lessons -->
    <div class="inspector-section">
      <div class="row-between">
        <div class="inspector-label">Уроки по разделу</div>
        <button class="text-action is-accent" type="button" :disabled="generating" @click="generateForSkill">
          <Sparkles :size="14" />
          {{ generating ? 'Собираю урок…' : 'Собрать урок' }}
        </button>
      </div>
      <div v-if="lessons.length">
        <div v-for="l in lessons" :key="l.id" class="lesson-inline-row">
          <div class="row-between" style="align-items: flex-start">
            <div style="min-width: 0; flex: 1">
              <div style="font-weight: 600; font-size: 0.96rem; line-height: 1.35">
                <span class="fr subtle" style="font-style: italic; margin-right: 6px">{{ pad2(l.sort_order) }}</span>
                {{ l.title }}
              </div>
              <div class="meta-line" style="margin-top: 3px">
                <span class="ed-tag" :class="statusTagClass(l)">{{ getLessonStatusMeta(l).label }}</span>
                <span>~{{ l.duration_min }} мин · {{ l.body?.steps?.length || 0 }} шагов</span>
              </div>
            </div>
            <div style="display: flex; gap: 6px; flex-shrink: 0; flex-wrap: wrap; justify-content: flex-end">
              <button
                v-if="l.status === 'completed' && !l.debriefed_at"
                class="btn btn-sm"
                type="button"
                @click="openDebrief(l.id)"
              >
                Разобрать
              </button>
              <button
                v-if="getLessonProgress(l).inProgress"
                class="btn btn-ghost btn-sm"
                type="button"
                @click="startLesson(l.id, { restart: true })"
              >
                Сначала
              </button>
              <button
                class="btn btn-sm"
                :class="{ 'btn-primary': l.status === 'recommended' || getLessonProgress(l).inProgress }"
                type="button"
                @click="startLesson(l.id)"
              >
                {{ getLessonStatusMeta(l).action }}
              </button>
            </div>
          </div>
          <div v-if="getLessonProgress(l).inProgress" class="rule-bar">
            <div class="rule-bar-fill" :style="{ width: `${getLessonProgress(l).pct}%` }" />
          </div>
          <div v-if="l.debrief_md" class="debrief-note">
            <strong>Разбор тутора:</strong>{{ '\n' }}{{ l.debrief_md }}
          </div>
        </div>
      </div>
      <p v-else class="muted" style="margin: 0; font-size: 0.88rem">
        По этому разделу ещё нет уроков. Нажми «Собрать урок» — тьютор составит его под твой уровень и текущие пробелы.
      </p>
    </div>

    <!-- Gaps & Evidence -->
    <div v-if="skill.gaps?.length || skill.evidence?.length" class="inspector-section">
      <div class="two-col-notes">
        <div v-if="skill.gaps?.length" class="stack" style="gap: 8px">
          <div class="inspector-label">Над чем работаем</div>
          <ul class="point-list is-ochre">
            <li v-for="(g, i) in skill.gaps" :key="i">{{ g }}</li>
          </ul>
        </div>
        <div v-if="skill.evidence?.length" class="stack" style="gap: 8px">
          <div class="inspector-label">Уже получается</div>
          <ul class="point-list is-sage">
            <li v-for="(e, i) in skill.evidence" :key="i">{{ e }}</li>
          </ul>
        </div>
      </div>
    </div>

    <!-- Syllabus -->
    <div v-if="skill.syllabus?.length" class="inspector-section">
      <div class="inspector-label">Программа раздела</div>
      <ol class="syllabus-list">
        <li v-for="(item, i) in skill.syllabus" :key="i">
          <span>{{ item }}</span>
        </li>
      </ol>
    </div>
  </div>
</template>
