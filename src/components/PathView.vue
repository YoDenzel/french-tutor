<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { Settings } from 'lucide-vue-next';
import type { BranchCode, Lesson, Skill } from '../types';
import { LEVEL_WORDS } from '../lib/seed';
import { formatDateShort, pluralLessons, useTutorStore } from '../composables/useTutorStore';
import MasteryMeter from './MasteryMeter.vue';
import SkillInspector from './SkillInspector.vue';

const {
  snap,
  selectedBranch,
  selectedSkillId,
  setBranch,
  setSkill,
  getLessonProgress,
  getLessonStatusMeta,
  startLesson,
  openSettings,
} = useTutorStore();

const mobileSkillOpen = ref(true);
const openDebriefs = reactive<Record<string, boolean>>({});

const branchesMeta: Array<{ code: BranchCode; label: string }> = [
  { code: 'A1', label: 'База' },
  { code: 'A2', label: 'Общение' },
  { code: 'B1+', label: 'Беглость' },
];

const skillsByBranch = computed(() => {
  const map: Record<BranchCode, Skill[]> = { A1: [], A2: [], 'B1+': [] };
  for (const s of snap.value?.skills || []) {
    if (map[s.branch]) map[s.branch].push(s);
  }
  return map;
});

const branchSkills = computed(() => skillsByBranch.value[selectedBranch.value] || []);

const activeSkill = computed(() => {
  return branchSkills.value.find(s => s.id === selectedSkillId.value) || branchSkills.value[0] || null;
});

const lessonsBySkill = computed(() => {
  const map = new Map<string, Lesson[]>();
  for (const l of snap.value?.lessons || []) {
    if (!map.has(l.subskill_id)) map.set(l.subskill_id, []);
    map.get(l.subskill_id)!.push(l);
  }
  return map;
});

const skillById = computed(() => new Map((snap.value?.skills || []).map(s => [s.id, s])));
const answeredQs = computed(() => (snap.value?.questions || []).filter(q => q.status === 'answered'));

function branchPct(code: BranchCode): number {
  const items = skillsByBranch.value[code] || [];
  const sum = items.reduce((a, s) => a + Math.min(s.level, s.target), 0);
  const max = Math.max(1, items.reduce((a, s) => a + s.target, 0));
  return Math.round((sum / max) * 100);
}

const activeBranchClosed = computed(() => branchSkills.value.filter(s => s.level >= s.target).length);

function pickBranch(code: BranchCode) {
  setBranch(code);
  mobileSkillOpen.value = true;
}

function pickSkill(id: string) {
  if (id === activeSkill.value?.id) {
    mobileSkillOpen.value = !mobileSkillOpen.value;
  } else {
    setSkill(id);
    mobileSkillOpen.value = true;
  }
}

function skillRowMeta(s: Skill): string {
  const sLessons = lessonsBySkill.value.get(s.id) || [];
  const activeProg = sLessons.map(getLessonProgress).find(p => p.inProgress);
  const parts = [LEVEL_WORDS[s.level] || ''];
  if (activeProg) parts.push(`шаг ${activeProg.stepIdx + 1}/${activeProg.totalSteps}`);
  else if (sLessons.length) parts.push(pluralLessons(sLessons.length));
  return parts.join(' · ');
}

function skillNodeClass(s: Skill): string {
  const isSelected = s.id === activeSkill.value?.id;
  const sLessons = lessonsBySkill.value.get(s.id) || [];
  const hasFocus = sLessons.some(l => l.status === 'recommended' || l.status === 'active' || getLessonProgress(l).inProgress);
  if (s.level >= s.target) return 'is-mastered';
  if (hasFocus || isSelected) return 'is-focus';
  if (s.level > 0) return 'is-started';
  return '';
}

function skillMeterEmphasis(s: Skill): '' | 'is-focus' | 'is-mastered' {
  const isSelected = s.id === activeSkill.value?.id;
  const sLessons = lessonsBySkill.value.get(s.id) || [];
  const hasFocus = sLessons.some(l => l.status === 'recommended' || l.status === 'active' || getLessonProgress(l).inProgress);
  if (s.level >= s.target) return 'is-mastered';
  if (hasFocus || isSelected) return 'is-focus';
  return '';
}
</script>

<template>
  <template v-if="snap">
    <div class="page-head">
      <div>
        <p class="page-meta">
          {{ selectedBranch }} · {{ branchPct(selectedBranch) }}% до цели · закрыто {{ activeBranchClosed }} из
          {{ branchSkills.length }}
        </p>
        <h1 class="page-title">Путь</h1>
      </div>
      <button class="btn btn-sm" type="button" @click="openSettings">
        <Settings :size="15" /> Настройки
      </button>
    </div>

    <!-- 3-Stage CEFR Architectural Rail -->
    <div class="cefr-rail" role="tablist" aria-label="Уровни CEFR">
      <button
        v-for="b in branchesMeta"
        :key="b.code"
        class="cefr-tab"
        :class="{ 'is-active': selectedBranch === b.code }"
        type="button"
        role="tab"
        :aria-selected="selectedBranch === b.code"
        @click="pickBranch(b.code)"
      >
        <div class="cefr-tab-top">
          <span class="cefr-code">{{ b.code }}</span>
          <span class="cefr-stat">{{ branchPct(b.code) }}%</span>
        </div>
        <span class="cefr-name">{{ b.label }}</span>
        <span class="cefr-bar"><span class="cefr-bar-fill" :style="{ width: `${branchPct(b.code)}%` }" /></span>
      </button>
    </div>

    <!-- Master-Detail Curriculum Workbench -->
    <div class="path-workbench">
      <section class="route-pane">
        <div class="route-pane-head">
          <h2 class="section-title">Навыки {{ selectedBranch }}</h2>
          <span class="subtle" style="font-size: 0.82rem">цель: уровень 4</span>
        </div>
        <div class="route-list">
          <div
            v-for="s in branchSkills"
            :key="s.id"
            class="route-entry"
            :class="{ 'is-selected': s.id === activeSkill?.id }"
          >
            <button
              class="route-row"
              type="button"
              :aria-expanded="s.id === activeSkill?.id && mobileSkillOpen"
              @click="pickSkill(s.id)"
            >
              <span class="route-node" :class="skillNodeClass(s)" />
              <div style="min-width: 0; flex: 1">
                <div class="route-row-title">{{ s.title }}</div>
                <div class="route-row-meta">{{ skillRowMeta(s) }}</div>
              </div>
              <MasteryMeter :level="s.level" :target="s.target" size="sm" :emphasis="skillMeterEmphasis(s)" />
            </button>
            <div v-if="s.id === activeSkill?.id && mobileSkillOpen" class="inspector-mobile">
              <SkillInspector :skill="s" :lessons="lessonsBySkill.get(s.id) || []" :inline-mobile="true" />
            </div>
          </div>
        </div>
      </section>

      <aside v-if="activeSkill" class="folio folio-pad inspector-desktop">
        <SkillInspector :skill="activeSkill" :lessons="lessonsBySkill.get(activeSkill.id) || []" />
      </aside>
    </div>

    <!-- All Lessons & Debrief Ledger -->
    <section class="folio">
      <div class="route-pane-head">
        <h2 class="section-title">Все уроки и разборы</h2>
        <span class="subtle" style="font-size: 0.82rem">{{ pluralLessons(snap.lessons.length) }}</span>
      </div>
      <div class="ledger-list">
        <div v-for="l in snap.lessons" :key="l.id" class="ledger-group">
          <div class="ledger-row" style="border-top: 0">
            <div style="min-width: 0; flex: 1">
              <div style="font-weight: 620; font-size: 0.95rem">{{ l.sort_order }}. {{ l.title }}</div>
              <div class="meta-line" style="margin-top: 3px">
                <span class="status-label" :class="getLessonStatusMeta(l).cls">
                  <span class="status-dot" />{{ getLessonStatusMeta(l).label }}
                </span>
                <span v-if="skillById.get(l.subskill_id)">
                  {{ skillById.get(l.subskill_id)!.short_title || skillById.get(l.subskill_id)!.title }}
                </span>
                <span>~{{ l.duration_min }} мин</span>
              </div>
            </div>
            <div style="display: flex; align-items: center; gap: 6px; flex-shrink: 0; flex-wrap: wrap; justify-content: flex-end">
              <button
                v-if="l.debrief_md"
                class="btn btn-ghost btn-sm"
                type="button"
                @click="openDebriefs[l.id] = !openDebriefs[l.id]"
              >
                {{ openDebriefs[l.id] ? 'Скрыть разбор' : 'Разбор' }}
              </button>
              <button
                v-if="getLessonProgress(l).inProgress"
                class="btn btn-ghost btn-sm"
                type="button"
                @click="startLesson(l.id, { restart: true })"
              >
                Сначала
              </button>
              <button class="btn btn-sm" type="button" @click="startLesson(l.id)">
                {{ getLessonStatusMeta(l).action }}
              </button>
            </div>
          </div>
          <div v-if="l.debrief_md && openDebriefs[l.id]" class="ledger-expand-row">
            <div class="debrief-note">{{ l.debrief_md }}</div>
          </div>
        </div>
      </div>
    </section>

    <!-- Answered Tutor Q&A -->
    <section v-if="answeredQs.length" class="folio">
      <div class="route-pane-head">
        <h2 class="section-title">Ответы тутора</h2>
        <span class="subtle" style="font-size: 0.82rem">{{ answeredQs.length }}</span>
      </div>
      <div class="ledger-list">
        <div
          v-for="q in answeredQs"
          :key="q.id"
          class="ledger-row"
          style="flex-direction: column; align-items: flex-start; gap: 5px"
        >
          <div class="row-between" style="width: 100%">
            <span style="font-weight: 620; font-size: 0.93rem">{{ q.text }}</span>
            <span class="subtle" style="font-size: 0.78rem">{{ formatDateShort(q.answered_at) }}</span>
          </div>
          <div class="muted" style="font-size: 0.88rem; white-space: pre-line">{{ q.answer_md || '' }}</div>
        </div>
      </div>
    </section>
  </template>
</template>
