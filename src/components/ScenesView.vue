<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from 'vue';
import { ArrowLeft, Check, Mic, MicOff, Play, Plus, Send, Sparkles, Turtle } from 'lucide-vue-next';
import type { BranchCode, ScenePreset, SceneSession, SuggestedCard } from '../types';
import { aiSceneTurn, isAiAvailable } from '../lib/ai';
import { db } from '../lib/db';
import { SCENE_PRESETS } from '../lib/livingSeed';
import {
  applyDesktopPostfixShortcut,
  insertCharAtCursor,
  speakFrench,
  speechSupported,
  stopSpeaking,
} from '../lib/french';
import { formatDateShort, useTutorStore } from '../composables/useTutorStore';
import AccentBar from './AccentBar.vue';

const { snap, learnerName, refreshSnap, showToast } = useTutorStore();

const activeSceneId = ref<string | null>(null);
const activeScene = computed<SceneSession | null>(
  () => snap.value?.scenes.find(s => s.id === activeSceneId.value) ?? null,
);

// Custom scene creator
const customTopic = ref('');
const customLevel = ref<BranchCode>('A1');
const creatingScene = ref(false);

// Inside-scene interaction
const draft = ref('');
const inputEl = ref<HTMLTextAreaElement | null>(null);
const sending = ref(false);
const showHints = ref(false);
const revealedRuIds = ref<Set<string>>(new Set());
const addedCardKeys = ref<Set<string>>(new Set());
const scrollBottomEl = ref<HTMLElement | null>(null);

// Browser Speech Recognition (fr-FR voice dictation)
interface SpeechRecLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}
const winAny = typeof window !== 'undefined' ? (window as unknown as Record<string, unknown>) : {};
const SpeechRecCtor = (winAny.SpeechRecognition || winAny.webkitSpeechRecognition) as (new () => SpeechRecLike) | undefined;
const voiceDictationSupported = Boolean(SpeechRecCtor);
const isListening = ref(false);
let activeRec: SpeechRecLike | null = null;

onBeforeUnmount(() => {
  stopSpeaking();
  if (activeRec) {
    try {
      activeRec.stop();
    } catch {
      // ignore
    }
  }
});

const userTurnCount = computed(() => (activeScene.value?.messages || []).filter(m => m.role === 'user').length);
const latestPartnerHints = computed(() => {
  const msgs = activeScene.value?.messages || [];
  for (let i = msgs.length - 1; i >= 0; i -= 1) {
    if (msgs[i].role === 'partner' && msgs[i].hints?.length) {
      return msgs[i].hints!;
    }
  }
  return [];
});

function toggleRu(id: string) {
  const next = new Set(revealedRuIds.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  revealedRuIds.value = next;
}

function handleInput(e: Event) {
  const el = e.target as HTMLTextAreaElement;
  const converted = applyDesktopPostfixShortcut(el);
  draft.value = converted ?? el.value;
}

function insertAccent(ch: string) {
  if (!inputEl.value) {
    draft.value += ch;
    return;
  }
  draft.value = insertCharAtCursor(inputEl.value, ch);
}

function toggleVoiceDictation() {
  if (!SpeechRecCtor) return;
  if (isListening.value && activeRec) {
    activeRec.stop();
    isListening.value = false;
    return;
  }
  stopSpeaking();
  const rec = new SpeechRecCtor();
  rec.lang = 'fr-FR';
  rec.interimResults = false;
  rec.continuous = false;
  rec.onresult = ev => {
    const transcript = ev.results?.[0]?.[0]?.transcript || '';
    if (transcript) {
      draft.value = draft.value ? `${draft.value.trim()} ${transcript}` : transcript;
    }
  };
  rec.onerror = () => {
    isListening.value = false;
    showToast('Не удалось распознать голос — можно ввести текстом');
  };
  rec.onend = () => {
    isListening.value = false;
    activeRec = null;
  };
  activeRec = rec;
  isListening.value = true;
  rec.start();
}

async function openPreset(preset: ScenePreset) {
  const created = await db.createSceneFromPreset(preset);
  await refreshSnap();
  activeSceneId.value = created.id;
  draft.value = '';
  showHints.value = false;
  revealedRuIds.value = new Set();
  if (created.messages[0]?.fr) {
    speakFrench(created.messages[0].fr);
  }
}

async function createCustomScene() {
  if (!customTopic.value.trim() || creatingScene.value) return;
  if (!isAiAvailable()) {
    showToast('Для своей сцены нужен вход в облачный аккаунт Supabase');
    return;
  }
  creatingScene.value = true;
  try {
    const { scene } = await aiSceneTurn({
      customTopic: customTopic.value.trim(),
      level: customLevel.value,
    });
    await db.saveSceneLocal(scene);
    await refreshSnap();
    activeSceneId.value = scene.id;
    customTopic.value = '';
    showHints.value = false;
    if (scene.messages[0]?.fr) speakFrench(scene.messages[0].fr);
  } catch (err: unknown) {
    showToast((err as Error)?.message || 'Не удалось создать сцену');
  } finally {
    creatingScene.value = false;
  }
}

function openExistingScene(id: string) {
  activeSceneId.value = id;
  draft.value = '';
  showHints.value = false;
  revealedRuIds.value = new Set();
}

function exitScene() {
  stopSpeaking();
  activeSceneId.value = null;
}

async function sendTurn(finishNow = false) {
  if (!activeScene.value || sending.value) return;
  const text = draft.value.trim();
  if (!finishNow && !text) return;
  if (!isAiAvailable()) {
    showToast('Для живого диалога нужен вход в облачный аккаунт Supabase');
    return;
  }
  sending.value = true;
  showHints.value = false;
  try {
    const { scene } = await aiSceneTurn({
      sceneId: activeScene.value.id,
      userMessage: text || undefined,
      finishNow,
    });
    await db.saveSceneLocal(scene);
    await refreshSnap();
    draft.value = '';
    const lastPartner = [...scene.messages].reverse().find(m => m.role === 'partner');
    if (lastPartner?.fr) speakFrench(lastPartner.fr);
    await nextTick();
    scrollBottomEl.value?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  } catch (err: unknown) {
    showToast((err as Error)?.message || 'Тьютор не смог ответить в сцене');
  } finally {
    sending.value = false;
  }
}

async function saveSuggestedCard(card: SuggestedCard, key: string) {
  if (addedCardKeys.value.has(key) || !activeScene.value) return;
  const { created } = await db.addCard({
    ...card,
    source: 'scene',
    source_ref: activeScene.value.id,
  });
  const next = new Set(addedCardKeys.value);
  next.add(key);
  addedCardKeys.value = next;
  await refreshSnap();
  showToast(created ? 'Карточка добавлена в Fichier' : 'Такая карточка уже есть');
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}
</script>

<template>
  <template v-if="snap">
    <!-- ACTIVE SCENE PLAYSCRIPT -->
    <div v-if="activeScene" class="stack" style="gap: 22px">
      <div class="row-between" style="flex-wrap: wrap; gap: 10px">
        <button class="text-action" type="button" @click="exitScene">
          <ArrowLeft :size="15" /> Все сцены
        </button>
        <div class="meta-line">
          <span class="ed-tag is-accent">{{ activeScene.level }}</span>
          <span>Реплика {{ Math.min(userTurnCount, activeScene.max_turns) }} из {{ activeScene.max_turns }}</span>
          <button
            v-if="activeScene.status === 'active' && userTurnCount >= 1"
            class="text-action"
            type="button"
            :disabled="sending"
            @click="sendTurn(true)"
          >
            Завершить и подвести итог
          </button>
        </div>
      </div>

      <!-- Stage Backdrop Header -->
      <header class="stack" style="gap: 8px; padding-bottom: 18px; border-bottom: 1.5px solid var(--rule-heavy)">
        <h1 class="display-h2">{{ activeScene.title }}</h1>
        <p class="muted" style="margin: 0; max-width: 64ch">{{ activeScene.setting }}</p>
        <div class="meta-line">
          <span>Собеседник: <strong>{{ activeScene.partner_name }}</strong> ({{ activeScene.partner_role }})</span>
        </div>
      </header>

      <!-- Playscript Transcript with Vermilion Margin Corrections -->
      <section class="playscript-ledger">
        <div
          v-for="msg in activeScene.messages"
          :key="msg.id"
          class="playscript-turn"
          :class="msg.role === 'user' ? 'is-user' : 'is-partner'"
        >
          <div class="playscript-main">
            <div class="row-between">
              <span class="playscript-speaker">
                {{ msg.role === 'partner' ? activeScene.partner_name : learnerName }}
              </span>
              <div style="display: flex; align-items: center; gap: 8px">
                <button
                  v-if="msg.role === 'partner' && msg.ru"
                  class="text-action"
                  type="button"
                  style="font-size: 0.78rem"
                  @click="toggleRu(msg.id)"
                >
                  {{ revealedRuIds.has(msg.id) ? 'скрыть перевод' : 'перевод' }}
                </button>
                <template v-if="speechSupported && msg.role === 'partner'">
                  <button
                    class="icon-btn"
                    type="button"
                    style="width: 28px; height: 28px"
                    aria-label="Послушать"
                    @click="speakFrench(msg.fr, 0.94)"
                  >
                    <Play :size="13" />
                  </button>
                  <button
                    class="icon-btn"
                    type="button"
                    style="width: 28px; height: 28px"
                    aria-label="Медленно"
                    @click="speakFrench(msg.fr, 0.7)"
                  >
                    <Turtle :size="14" />
                  </button>
                </template>
              </div>
            </div>

            <div class="fr-dialogue" style="margin-top: 4px">{{ msg.fr }}</div>
            <div v-if="msg.ru && revealedRuIds.has(msg.id)" class="reader-ru">
              {{ msg.ru }}
            </div>
          </div>

          <!-- Vermilion Margin Note on User Turn -->
          <aside
            v-if="msg.role === 'user' && msg.marginNote"
            class="scene-margin-note"
            :class="`is-${msg.marginNote.status}`"
          >
            <div class="row-between">
              <span
                class="ed-tag"
                :class="
                  msg.marginNote.status === 'natural'
                    ? 'is-sage'
                    : msg.marginNote.status === 'polish'
                      ? 'is-ochre'
                      : 'is-accent'
                "
              >
                {{
                  msg.marginNote.status === 'natural'
                    ? 'Звучит естественно'
                    : msg.marginNote.status === 'polish'
                      ? 'Естественнее сказать'
                      : 'Поправка на полях'
                }}
              </span>
              <button
                v-if="speechSupported && msg.marginNote.naturalFr"
                class="icon-btn"
                type="button"
                style="width: 26px; height: 26px"
                aria-label="Послушать правку"
                @click="speakFrench(msg.marginNote.naturalFr)"
              >
                <Play :size="12" />
              </button>
            </div>
            <div v-if="msg.marginNote.naturalFr" class="fr" style="font-size: 1.04rem; font-weight: 500">
              {{ msg.marginNote.naturalFr }}
            </div>
            <div class="muted" style="font-size: 0.86rem; line-height: 1.46">
              {{ msg.marginNote.explanationRu }}
            </div>
            <div v-if="msg.marginNote.suggestedCard" style="padding-top: 2px">
              <button
                class="text-action is-accent"
                type="button"
                :disabled="addedCardKeys.has(`msg-${msg.id}`)"
                @click="saveSuggestedCard(msg.marginNote.suggestedCard!, `msg-${msg.id}`)"
              >
                <Check v-if="addedCardKeys.has(`msg-${msg.id}`)" :size="13" />
                <Plus v-else :size="13" />
                {{ addedCardKeys.has(`msg-${msg.id}`) ? 'Добавлено в колоду' : 'Сохранить фразу в колоду' }}
              </button>
            </div>
          </aside>
        </div>
      </section>

      <!-- Active Turn Composer -->
      <section v-if="activeScene.status === 'active'" class="scene-composer stack" style="gap: 10px">
        <div v-if="latestPartnerHints.length" class="stack" style="gap: 8px">
          <div>
            <button class="text-action" type="button" @click="showHints = !showHints">
              {{ showHints ? 'Скрыть подсказки' : 'Застрял? Показать 2 опоры' }}
            </button>
          </div>
          <div v-if="showHints" class="quick-chips">
            <button
              v-for="(h, i) in latestPartnerHints"
              :key="i"
              class="quick-chip fr"
              type="button"
              @click="draft = h"
            >
              {{ h }}
            </button>
          </div>
        </div>

        <textarea
          ref="inputEl"
          :value="draft"
          class="fr-input"
          rows="2"
          lang="fr"
          autocapitalize="off"
          autocorrect="off"
          spellcheck="false"
          :placeholder="`Ответь ${activeScene.partner_name} по-французски…`"
          :disabled="sending"
          @input="handleInput"
          @keydown.meta.enter.prevent="sendTurn(false)"
          @keydown.ctrl.enter.prevent="sendTurn(false)"
        />
        <AccentBar @insert="insertAccent" />

        <div class="row-between" style="flex-wrap: wrap; gap: 10px">
          <button
            v-if="voiceDictationSupported"
            class="btn btn-sm"
            :class="{ 'btn-rec-active': isListening }"
            type="button"
            :disabled="sending"
            @click="toggleVoiceDictation"
          >
            <MicOff v-if="isListening" :size="14" />
            <Mic v-else :size="14" />
            {{ isListening ? 'Слушаю по-французски…' : 'Надиктовать голосом' }}
          </button>
          <span v-else class="subtle" style="font-size: 0.8rem">Ctrl/⌘ + Enter — отправить</span>

          <button
            class="btn btn-primary"
            type="button"
            :disabled="sending || !draft.trim()"
            @click="sendTurn(false)"
          >
            <Send :size="14" />
            {{ sending ? 'Собеседник отвечает…' : 'Ответить' }}
          </button>
        </div>
      </section>

      <!-- Completed Scene Summary -->
      <section v-else-if="activeScene.summary" class="stack" style="gap: 18px; padding-top: 12px">
        <div class="editorial-note is-sage stack" style="gap: 10px">
          <span class="ed-tag is-sage">Сцена завершена · Итог тьютора</span>
          <p style="margin: 0; font-size: 0.96rem; line-height: 1.54">{{ activeScene.summary.verdictRu }}</p>
          <div class="two-col-notes" style="padding-top: 4px">
            <div v-if="activeScene.summary.strengths?.length" class="stack" style="gap: 6px">
              <div class="inspector-label">Получилось уверенно</div>
              <ul class="point-list is-sage">
                <li v-for="(s, i) in activeScene.summary.strengths" :key="i">{{ s }}</li>
              </ul>
            </div>
            <div v-if="activeScene.summary.nextFocus?.length" class="stack" style="gap: 6px">
              <div class="inspector-label">На закрепление</div>
              <ul class="point-list is-ochre">
                <li v-for="(f, i) in activeScene.summary.nextFocus" :key="i">{{ f }}</li>
              </ul>
            </div>
          </div>
        </div>

        <div v-if="activeScene.summary.suggestedCards?.length" class="stack" style="gap: 0">
          <div class="catalogue-head">
            <h2 class="section-heading">Фразы из сцены в Fichier</h2>
          </div>
          <div class="catalogue-list">
            <div v-for="(c, i) in activeScene.summary.suggestedCards" :key="i" class="catalogue-entry catalogue-row">
              <div style="min-width: 0; flex: 1">
                <div class="card-row-fr">{{ c.kind === 'ru_fr' ? c.back.primary : c.front.primary }}</div>
                <div class="card-row-sub">
                  {{ c.kind === 'ru_fr' ? c.front.primary : c.back.primary }}
                  <template v-if="c.back.note"> · {{ c.back.note }}</template>
                </div>
              </div>
              <button
                class="btn btn-sm"
                type="button"
                :disabled="addedCardKeys.has(`sum-${i}`)"
                @click="saveSuggestedCard(c, `sum-${i}`)"
              >
                <Check v-if="addedCardKeys.has(`sum-${i}`)" :size="13" />
                <Plus v-else :size="13" />
                {{ addedCardKeys.has(`sum-${i}`) ? 'В колоде' : 'В колоду' }}
              </button>
            </div>
          </div>
        </div>

        <div>
          <button class="btn" type="button" @click="exitScene">Выбрать следующую сцену</button>
        </div>
      </section>

      <div ref="scrollBottomEl" />
    </div>

    <!-- SCENE CATALOGUE -->
    <template v-else>
      <div class="stack" style="gap: 18px">
        <div class="path-header">
          <div>
            <p class="meta-line" style="margin: 0 0 6px">
              <span>Scènes · 5 реплик</span>
              <span>·</span>
              <span>живой диалог с правками на полях</span>
            </p>
            <h1 class="display-title">Сцены</h1>
          </div>
        </div>

        <!-- Custom Scenario Strip -->
        <section class="composer-strip stack" style="gap: 12px">
          <div class="row-between" style="flex-wrap: wrap">
            <strong>Разыграть свою ситуацию</strong>
            <div class="quick-chips">
              <button
                v-for="lv in (['A1', 'A2', 'B1+'] as BranchCode[])"
                :key="lv"
                class="quick-chip"
                :class="{ 'is-active': customLevel === lv }"
                type="button"
                @click="customLevel = lv"
              >
                {{ lv }}
              </button>
            </div>
          </div>
          <div class="composer-row">
            <input
              v-model="customTopic"
              class="ui-input"
              type="text"
              aria-label="Своя ситуация для сцены"
              placeholder="Например: «Попросить столик у окна в маленьком бистро»"
              :disabled="creatingScene"
              @keydown.enter.prevent="createCustomScene"
            />
            <button
              class="btn btn-primary"
              type="button"
              :disabled="creatingScene || !customTopic.trim()"
              @click="createCustomScene"
            >
              <Sparkles :size="14" />
              {{ creatingScene ? 'Открываю…' : 'Начать сцену' }}
            </button>
          </div>
        </section>
      </div>

      <!-- Recent / Active Sessions -->
      <section v-if="snap.scenes.length">
        <div class="catalogue-head">
          <h2 class="section-heading">Твои диалоги</h2>
          <span class="subtle" style="font-size: 0.84rem">{{ snap.scenes.length }}</span>
        </div>
        <div class="catalogue-list">
          <div v-for="sc in snap.scenes" :key="sc.id" class="catalogue-entry catalogue-row">
            <div style="min-width: 0; flex: 1">
              <div style="font-weight: 600; font-size: 0.96rem">{{ sc.title }}</div>
              <div class="meta-line" style="margin-top: 2px">
                <span class="ed-tag" :class="sc.status === 'completed' ? 'is-sage' : 'is-accent'">
                  {{ sc.status === 'completed' ? 'Завершена' : 'В процессе' }}
                </span>
                <span>{{ sc.level }} · {{ sc.partner_name }}</span>
                <span>{{ formatDateShort(sc.updated_at) }}</span>
              </div>
            </div>
            <button class="btn btn-sm" type="button" @click="openExistingScene(sc.id)">
              {{ sc.status === 'completed' ? 'Открыть разбор' : 'Продолжить' }}
            </button>
          </div>
        </div>
      </section>

      <!-- Curated Presets -->
      <section>
        <div class="catalogue-head">
          <h2 class="section-heading">Бытовые ситуации</h2>
          <span class="subtle" style="font-size: 0.84rem">{{ SCENE_PRESETS.length }} сцен</span>
        </div>
        <div class="catalogue-list">
          <div v-for="(p, idx) in SCENE_PRESETS" :key="p.slug" class="catalogue-entry catalogue-row">
            <span class="catalogue-num">{{ pad2(idx + 1) }}</span>
            <div style="min-width: 0; flex: 1">
              <div style="font-weight: 600; font-size: 0.98rem">{{ p.title }}</div>
              <p class="muted" style="margin: 3px 0 4px; font-size: 0.88rem">{{ p.setting }}</p>
              <div class="meta-line">
                <span class="ed-tag is-accent">{{ p.level }}</span>
                <span>{{ p.partner_name }} · {{ p.partner_role }}</span>
              </div>
            </div>
            <button class="btn btn-sm" type="button" style="flex-shrink: 0" @click="openPreset(p)">
              Войти
            </button>
          </div>
        </div>
      </section>
    </template>
  </template>
</template>
