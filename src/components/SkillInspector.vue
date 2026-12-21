<script setup lang="ts">
import { computed } from 'vue';
import type { Lesson, Skill } from '../types';
import { LEVEL_WORDS } from '../lib/seed';
import { useTutorStore } from '../composables/useTutorStore';
import MasteryMeter from './MasteryMeter.vue';

const props = defineProps<{
  skill: Skill;
  lessons: Lesson[];
  inlineMobile?: boolean;
}>();

const { getLessonProgress, getLessonStatusMeta, startLesson } = useTutorStore();

const levelWord = computed(() => LEVEL_WORDS[props.skill.level] || '');
const nextLevel = computed(() => Math.min(5, props.skill.level + 1));
const nextCriterion = computed(
  () => props.skill.criteria?.[nextLevel.value] || props.skill.criteria?.[props.skill.target] || '',
);
const meterEmphasis = computed(() =>
  props.skill.level >= props.skill.target ? 'is-mastered' : props.skill.level > 0 ? 'is-focus' : '',
);
</script>

<template>
  <div class="inspector-folio">
    <!-- Header (compact on mobile inline to avoid repeating the selected row title) -->
    <div v-if="inlineMobile" class="stack" style="gap: 10px">
      <div class="meta-line">
        <span>Уровень {{ skill.level }} из {{ skill.target }} · {{ levelWord }}</span>
      </div>
      <div v-if="nextCriterion" class="criterion-note">
        <strong>Следующая ступень ({{ nextLevel }}):</strong> {{ nextCriterion }}
      </div>
    </div>

    <div v-else class="stack" style="gap: 10px">
      <div class="meta-line">
        <span>{{ skill.branch }} · навык {{ skill.sort_order }} · уровень {{ skill.level }} из {{ skill.target }} ({{ levelWord }})</span>
      </div>
      <h2 class="hero-title">{{ skill.title }}</h2>
      <div style="display: flex; align-items: center; gap: 12px">
        <MasteryMeter :level="skill.level" :target="skill.target" size="lg" :emphasis="meterEmphasis" />
      </div>
      <div v-if="nextCriterion" class="criterion-note">
        <strong>Следующая ступень ({{ nextLevel }}):</strong> {{ nextCriterion }}
      </div>
    </div>

    <!-- Linked Lessons -->
    <div class="inspector-section">
      <div class="inspector-label">Уроки по теме</div>
      <div v-if="lessons.length">
        <div
          v-for="l in lessons"
          :key="l.id"
          class="lesson-inline-row"
          style="flex-direction: column; align-items: stretch; gap: 8px"
        >
          <div class="row-between" style="align-items: flex-start">
            <div style="min-width: 0; flex: 1">
              <div style="font-weight: 620; font-size: 0.94rem">{{ l.sort_order }}. {{ l.title }}</div>
              <div class="meta-line" style="margin-top: 3px">
                <span class="status-label" :class="getLessonStatusMeta(l).cls">
                  <span class="status-dot" />{{ getLessonStatusMeta(l).label }}
                </span>
                <span>~{{ l.duration_min }} мин · {{ l.body?.steps?.length || 0 }} шагов</span>
              </div>
            </div>
            <div style="display: flex; gap: 6px; flex-shrink: 0">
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
          <div v-if="getLessonProgress(l).inProgress" class="progress-strip">
            <div class="progress-strip-fill" :style="{ width: `${getLessonProgress(l).pct}%` }" />
          </div>
          <div v-if="l.debrief_md" class="debrief-note">
            <strong>Разбор тутора:</strong>{{ '\n' }}{{ l.debrief_md }}
          </div>
        </div>
      </div>
      <p v-else class="hero-sub" style="font-size: 0.88rem">
        Урок по этому навыку тутор соберёт адаптивно после разбора текущих тем — или попроси в чате открыть его раньше.
      </p>
    </div>

    <div v-if="skill.gaps?.length" class="inspector-section">
      <div class="inspector-label">Над чем работаем</div>
      <ul class="point-list is-ochre">
        <li v-for="(g, i) in skill.gaps" :key="i">{{ g }}</li>
      </ul>
    </div>

    <div v-if="skill.evidence?.length" class="inspector-section">
      <div class="inspector-label">Уже получается</div>
      <ul class="point-list is-sage">
        <li v-for="(e, i) in skill.evidence" :key="i">{{ e }}</li>
      </ul>
    </div>

    <div v-if="skill.syllabus?.length" class="inspector-section">
      <div class="inspector-label">Программа темы</div>
      <ol class="syllabus-list">
        <li v-for="(item, i) in skill.syllabus" :key="i">
          <span>{{ item }}</span>
        </li>
      </ol>
    </div>
  </div>
</template>
