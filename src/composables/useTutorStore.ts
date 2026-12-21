import { computed, ref } from 'vue';
import type { BranchCode, Lesson, Snapshot, TabId } from '../types';
import { CONFIG } from '../lib/config';
import { db } from '../lib/db';

export interface AskSheetState {
  type: 'ask';
  lessonId: string | null;
  stepId: string | null;
  attemptId?: string | null;
  context: Record<string, unknown>;
}

export type SheetState = AskSheetState | { type: 'add_card' } | { type: 'settings' } | null;

export interface ToastState {
  visible: boolean;
  text: string;
  actionLabel: string | null;
  onAction: (() => void) | null;
}

const win = typeof window !== 'undefined' ? (window as unknown as Record<string, string | undefined>) : {};

const snap = ref<Snapshot | null>(null);
const tab = ref<TabId>((win.__PREVIEW_TAB as TabId) || (localStorage.getItem('fr-v2-tab') as TabId) || 'today');
const theme = ref<'light' | 'dark'>('light');
const selectedBranch = ref<BranchCode>((localStorage.getItem('fr-v2-branch') as BranchCode) || 'A1');
const selectedSkillId = ref<string>(localStorage.getItem('fr-v2-skill') || 'a1-reading');

const activeLesson = ref<{ lessonId: string; initialStep: number } | null>(null);
const reviewActive = ref(false);
const sheet = ref<SheetState>(null);

const toast = ref<ToastState>({ visible: false, text: '', actionLabel: null, onAction: null });
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let booted = false;

export function formatDateShort(iso: string | null | undefined): string {
  if (!iso) return '';
  try {
    return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' }).format(new Date(iso));
  } catch {
    return '';
  }
}

export function pluralCards(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} карточка`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} карточки`;
  return `${n} карточек`;
}

export function pluralLessons(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} урок`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} урока`;
  return `${n} уроков`;
}

export function useTutorStore() {
  const limits = computed(() => ({
    newPerDay: snap.value?.meta?.newPerDay ?? CONFIG.DEFAULT_DAILY_NEW_LIMIT,
    reviewsPerDay: snap.value?.meta?.reviewsPerDay ?? CONFIG.DEFAULT_DAILY_REVIEW_LIMIT,
  }));

  function applyTheme(next: 'light' | 'dark') {
    theme.value = next;
    document.documentElement.dataset.theme = next;
  }

  function initTheme() {
    const saved = (win.__PREVIEW_THEME as 'light' | 'dark' | undefined) || localStorage.getItem('fr-v2-theme');
    const dark = saved ? saved === 'dark' : window.matchMedia?.('(prefers-color-scheme: dark)').matches;
    applyTheme(dark ? 'dark' : 'light');
  }

  function toggleTheme() {
    const next = theme.value === 'dark' ? 'light' : 'dark';
    localStorage.setItem('fr-v2-theme', next);
    applyTheme(next);
  }

  function setTab(next: TabId) {
    tab.value = next;
    localStorage.setItem('fr-v2-tab', next);
    window.scrollTo({ top: 0 });
  }

  function setBranch(code: BranchCode) {
    selectedBranch.value = code;
    localStorage.setItem('fr-v2-branch', code);
    const first = snap.value?.skills.find(s => s.branch === code);
    if (first) setSkill(first.id);
  }

  function setSkill(skillId: string) {
    selectedSkillId.value = skillId;
    localStorage.setItem('fr-v2-skill', skillId);
  }

  function showToast(text: string, actionLabel: string | null = null, onAction: (() => void) | null = null, durationMs = 2600) {
    if (toastTimer) clearTimeout(toastTimer);
    toast.value = { visible: true, text, actionLabel, onAction };
    toastTimer = setTimeout(() => {
      toast.value = { ...toast.value, visible: false };
    }, durationMs);
  }

  function triggerToastAction() {
    const fn = toast.value.onAction;
    toast.value = { ...toast.value, visible: false };
    if (fn) fn();
  }

  async function refreshSnap() {
    snap.value = await db.getSnapshot();
  }

  function getLessonProgress(lesson: Lesson) {
    const totalSteps = lesson?.body?.steps?.length || 0;
    const saved = snap.value?.meta?.lessonProgress?.[lesson.id];
    const stepIdx = Number(saved?.stepIdx || 0);
    const inProgress = stepIdx > 0 && stepIdx < totalSteps && lesson.status !== 'completed';
    const pct = totalSteps ? Math.round((stepIdx / totalSteps) * 100) : 0;
    return { stepIdx, totalSteps, inProgress, pct };
  }

  function getLessonStatusMeta(lesson: Lesson) {
    const prog = getLessonProgress(lesson);
    if (prog.inProgress) {
      return { cls: 'is-cobalt', label: `Шаг ${prog.stepIdx + 1} из ${prog.totalSteps}`, action: 'Продолжить' };
    }
    if (lesson.debriefed_at) {
      return {
        cls: 'is-sage',
        label: `Разобран · ${formatDateShort(lesson.debriefed_at)}`,
        action: 'Повторить',
      };
    }
    if (lesson.status === 'completed') {
      return { cls: 'is-ochre', label: 'Ждёт разбора', action: 'Открыть' };
    }
    if (lesson.status === 'recommended' || lesson.status === 'active') {
      return { cls: 'is-cobalt', label: 'Следующий', action: 'Начать' };
    }
    return { cls: '', label: 'Доступен', action: 'Начать' };
  }

  async function startLesson(lessonId: string, opts: { restart?: boolean } = {}) {
    const lesson = snap.value?.lessons.find(l => l.id === lessonId);
    if (!lesson) return;
    const steps = lesson.body?.steps || [];
    let initialStep = 0;

    if (opts.restart) {
      await db.clearLessonProgress(lesson.id);
      await refreshSnap();
    } else {
      const prog = getLessonProgress(lesson);
      if (prog.inProgress && prog.stepIdx < steps.length) {
        initialStep = prog.stepIdx;
      }
    }
    reviewActive.value = false;
    activeLesson.value = { lessonId: lesson.id, initialStep };
    if (initialStep > 0) {
      showToast(`Продолжаем с шага ${initialStep + 1} из ${steps.length}`);
    }
  }

  function closeLesson() {
    activeLesson.value = null;
  }

  function startReview() {
    activeLesson.value = null;
    reviewActive.value = true;
  }

  function closeReview() {
    reviewActive.value = false;
  }

  function openAsk(params: Omit<AskSheetState, 'type'>) {
    sheet.value = { type: 'ask', ...params };
  }

  function openAddCard() {
    sheet.value = { type: 'add_card' };
  }

  function openSettings() {
    sheet.value = { type: 'settings' };
  }

  function closeSheet() {
    sheet.value = null;
  }

  async function boot() {
    if (booted) return;
    booted = true;
    initTheme();
    await db.init();
    await refreshSnap();
    db.onChange(() => {
      refreshSnap();
    });
  }

  return {
    snap,
    tab,
    theme,
    limits,
    selectedBranch,
    selectedSkillId,
    activeLesson,
    reviewActive,
    sheet,
    toast,
    boot,
    refreshSnap,
    toggleTheme,
    setTab,
    setBranch,
    setSkill,
    showToast,
    triggerToastAction,
    getLessonProgress,
    getLessonStatusMeta,
    startLesson,
    closeLesson,
    startReview,
    closeReview,
    openAsk,
    openAddCard,
    openSettings,
    closeSheet,
  };
}
