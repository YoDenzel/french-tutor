<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { Sparkles } from 'lucide-vue-next';
import type { BranchCode, Lesson, Skill } from '../types';
import { aiGenerateLesson, isAiAvailable } from '../lib/ai';
import { db } from '../lib/db';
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
  openDebrief,
  refreshSnap,
  showToast,
} = useTutorStore();

const mobileSkillOpen = ref(true);
const openDebriefs = reactive<Record<string, boolean>>({});
const generatingNext = ref(false);

const romans = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'];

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
const activeSkill = computed(() => branchSkills.value.find(s => s.id === selectedSkillId.value) || branchSkills.value[0] || null);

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

function skillMeterEmphasis(s: Skill): '' | 'is-focus' | 'is-mastered' {
  const isSelected = s.id === activeSkill.value?.id;
  const sLessons = lessonsBySkill.value.get(s.id) || [];
  const hasFocus = sLessons.some(l => l.status === 'recommended' || l.status === 'active' || getLessonProgress(l).inProgress);
  if (s.level >= s.target) return 'is-mastered';
  if (hasFocus || isSelected) return 'is-focus';
  return '';
}

function statusTagClass(l: Lesson): string {
  const cls = getLessonStatusMeta(l).cls;
  if (cls === 'is-cobalt') return 'is-accent';
  if (cls === 'is-sage') return 'is-sage';
  if (cls === 'is-ochre') return 'is-ochre';
  return '';
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

async function generateAdaptiveLesson() {
  if (generatingNext.value) return;
  if (!isAiAvailable()) {
    showToast('Войди в облачный аккаунт, чтобы собирать персональные уроки');
    return;
  }
  generatingNext.value = true;
  try {
    const { lesson } = await aiGenerateLesson({ subskillId: activeSkill.value?.id });
    await db.upsertLessonLocal(lesson);
    await refreshSnap();
    showToast(`Собран новый урок: «${lesson.title}»`);
    startLesson(lesson.id);
  } catch (err: unknown) {
    showToast((err as Error)?.message || 'Не удалось собрать урок');
  } finally {
    generatingNext.value = false;
  }
}
</script>

<template>
  <template v-if="snap">
    <!-- Chapter Masthead -->
    <div class="stack" style="gap: 18px">
      <div class="path-header">
        <div>
          <p class="meta-line" style="margin: 0 0 6px">
            <span>Sommaire</span>
            <span>·</span>
            <span>{{ selectedBranch }} — {{ branchPct(selectedBranch) }}% до цели</span>
            <span>·</span>
            <span>закрыто {{ activeBranchClosed }} из {{ branchSkills.length }}</span>
          </p>
          <h1 class="display-title">Путь</h1>
        </div>
        <button class="btn btn-sm" type="button" :disabled="generatingNext" @click="generateAdaptiveLesson">
          <Sparkles :size="14" />
          {{ generatingNext ? 'Собираю урок…' : 'Собрать следующий урок' }}
        </button>
      </div>

      <!-- Editorial Chapter Tabs -->
      <div class="chapter-tabs" role="tablist" aria-label="Уровни CEFR">
        <button
          v-for="b in branchesMeta"
          :key="b.code"
          class="chapter-tab"
          :class="{ 'is-active': selectedBranch === b.code }"
          type="button"
          role="tab"
          :aria-selected="selectedBranch === b.code"
          @click="pickBranch(b.code)"
        >
          <div class="chapter-tab-top">
            <span class="chapter-code">{{ b.code }}</span>
            <span class="chapter-pct">{{ branchPct(b.code) }}%</span>
          </div>
          <span class="chapter-label">{{ b.label }}</span>
        </button>
      </div>
    </div>

    <!-- Book Table of Contents Spread -->
    <div class="sommaire-spread">
      <section class="sommaire-index" aria-label="Разделы уровня">
        <div
          v-for="(s, idx) in branchSkills"
          :key="s.id"
          class="sommaire-entry"
          :class="{ 'is-selected': s.id === activeSkill?.id }"
        >
          <button
            class="sommaire-row"
            type="button"
            :aria-expanded="s.id === activeSkill?.id && mobileSkillOpen"
            @click="pickSkill(s.id)"
          >
            <span class="roman-num">{{ romans[idx] || idx + 1 }}</span>
            <div style="min-width: 0">
              <div class="sommaire-title">{{ s.title }}</div>
              <div class="sommaire-meta">{{ skillRowMeta(s) }}</div>
            </div>
            <MasteryMeter :level="s.level" :target="s.target" size="sm" :emphasis="skillMeterEmphasis(s)" />
          </button>

          <div v-if="s.id === activeSkill?.id && mobileSkillOpen" class="chapter-folio-mobile">
            <SkillInspector :skill="s" :lessons="lessonsBySkill.get(s.id) || []" :inline-mobile="true" />
          </div>
        </div>
      </section>

      <aside v-if="activeSkill" class="chapter-folio-desktop">
        <SkillInspector :skill="activeSkill" :lessons="lessonsBySkill.get(activeSkill.id) || []" />
      </aside>
    </div>

    <!-- All Lessons & Debrief Catalogue -->
    <section>
      <div class="catalogue-head">
        <h2 class="section-heading">Все уроки и разборы</h2>
        <span class="subtle" style="font-size: 0.84rem">{{ pluralLessons(snap.lessons.length) }}</span>
      </div>
      <div class="catalogue-list">
        <div v-for="l in snap.lessons" :key="l.id" class="catalogue-entry">
          <div class="catalogue-row">
            <span class="catalogue-num">{{ pad2(l.sort_order) }}</span>
            <div style="min-width: 0; flex: 1">
              <div style="font-weight: 600; font-size: 0.96rem">{{ l.title }}</div>
              <div class="meta-line" style="margin-top: 2px">
                <span class="ed-tag" :class="statusTagClass(l)">{{ getLessonStatusMeta(l).label }}</span>
                <span v-if="skillById.get(l.subskill_id)">
                  {{ skillById.get(l.subskill_id)!.short_title || skillById.get(l.subskill_id)!.title }}
                </span>
                <span>~{{ l.duration_min }} мин</span>
              </div>
            </div>
            <div style="display: flex; align-items: center; gap: 6px; flex-shrink: 0; flex-wrap: wrap; justify-content: flex-end">
              <button
                v-if="l.status === 'completed' && !l.debriefed_at"
                class="btn btn-sm"
                type="button"
                @click="openDebrief(l.id)"
              >
                Разобрать
              </button>
              <button
                v-if="l.debrief_md"
                class="btn btn-ghost btn-sm"
                type="button"
                @click="openDebriefs[l.id] = !openDebriefs[l.id]"
              >
                {{ openDebriefs[l.id] ? 'Скрыть' : 'Разбор' }}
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
          <div v-if="l.debrief_md && openDebriefs[l.id]" class="catalogue-expand">
            <div class="debrief-note">{{ l.debrief_md }}</div>
          </div>
        </div>
      </div>
    </section>

    <!-- Answered Tutor Q&A -->
    <section v-if="answeredQs.length">
      <div class="catalogue-head">
        <h2 class="section-heading">Ответы тутора</h2>
        <span class="subtle" style="font-size: 0.84rem">{{ answeredQs.length }}</span>
      </div>
      <div class="catalogue-list">
        <div
          v-for="q in answeredQs"
          :key="q.id"
          class="catalogue-entry"
          style="padding: 15px 4px; display: flex; flex-direction: column; gap: 6px"
        >
          <div class="row-between">
            <span style="font-weight: 600; font-size: 0.94rem">{{ q.text }}</span>
            <span class="subtle" style="font-size: 0.8rem">{{ formatDateShort(q.answered_at) }}</span>
          </div>
          <div class="muted" style="font-size: 0.89rem; white-space: pre-line">{{ q.answer_md || '' }}</div>
        </div>
      </div>
    </section>
  </template>
</template>
