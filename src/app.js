import { CONFIG } from './config.js';
import { db } from './db.js';
import {
  ACCENT_KEYS,
  applyDesktopPostfixShortcut,
  gradeFrenchInput,
  insertCharAtCursor,
  speakFrench,
  speechSupported,
} from './french.js';
import { LEVEL_WORDS, PHRASES_OF_DAY } from './seed.js';
import {
  buildDailyQueue,
  buildForecast7Days,
  buildWeekActivity,
  initFsrs,
  makeCardKey,
  previewRatings,
} from './srs.js';

const root = document.getElementById('root');
const sheetRoot = document.getElementById('sheet-root');
const toastEl = document.getElementById('toast');

let snap = null;
let tab = localStorage.getItem('fr-v2-tab') || 'today';
let cardFilterTag = 'all';
let cardSearch = '';
let selectedBranch = localStorage.getItem('fr-v2-branch') || 'A1';
let selectedSkillId = localStorage.getItem('fr-v2-skill') || 'a1-reading';
let mobileSkillOpen = true;
const openDebriefIds = new Set();

// Focus mode: null | { mode: 'lesson', ... } | { mode: 'review', ... }
let focus = null;
// Bottom sheet: null | { type: 'ask', ... } | { type: 'add_card' } | { type: 'settings' }
let sheet = null;
// Auth form state
let authState = { email: '', method: 'link', sent: false, busy: false, error: '' };
// Undo state for FSRS review
let lastReviewUndo = null;
let toastTimer = null;

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function initTheme() {
  const saved = localStorage.getItem('fr-v2-theme');
  const dark = saved ? saved === 'dark' : window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

function toggleTheme() {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  localStorage.setItem('fr-v2-theme', next);
  render();
}

function showToast(text, actionLabel = null, onAction = null, durationMs = 2600) {
  clearTimeout(toastTimer);
  toastEl.innerHTML =
    `<span>${esc(text)}</span>` +
    (actionLabel ? `<button class="toast-action" type="button" id="toast-act">${esc(actionLabel)}</button>` : '');
  toastEl.classList.add('is-visible');
  if (actionLabel && onAction) {
    toastEl.querySelector('#toast-act')?.addEventListener('click', () => {
      toastEl.classList.remove('is-visible');
      onAction();
    });
  }
  toastTimer = setTimeout(() => toastEl.classList.remove('is-visible'), durationMs);
}

// Track iOS virtual keyboard height so accent bar & submit button stay above keyboard
if (window.visualViewport) {
  const updateKb = () => {
    const diff = Math.max(0, window.innerHeight - window.visualViewport.height - window.visualViewport.offsetTop);
    document.documentElement.style.setProperty('--kb-offset', `${Math.round(diff)}px`);
  };
  window.visualViewport.addEventListener('resize', updateKb);
  window.visualViewport.addEventListener('scroll', updateKb);
}

// Register PWA service worker (works on HTTPS / localhost, skipped gracefully on file://)
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

// ---------------- HELPERS ----------------

function getLimits() {
  return {
    newPerDay: snap?.meta?.newPerDay ?? CONFIG.DEFAULT_DAILY_NEW_LIMIT,
    reviewsPerDay: snap?.meta?.reviewsPerDay ?? CONFIG.DEFAULT_DAILY_REVIEW_LIMIT,
  };
}

function getPhraseOfDay() {
  const dayIndex = Math.floor(Date.now() / 86400000) % PHRASES_OF_DAY.length;
  return PHRASES_OF_DAY[dayIndex];
}

function formatDateShort(iso) {
  if (!iso) return '';
  try {
    return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' }).format(new Date(iso));
  } catch {
    return '';
  }
}

function getLessonProgress(lesson) {
  const totalSteps = lesson?.body?.steps?.length || 0;
  const saved = snap?.meta?.lessonProgress?.[lesson.id];
  const stepIdx = Number(saved?.stepIdx || 0);
  const inProgress = stepIdx > 0 && stepIdx < totalSteps && lesson.status !== 'completed';
  const pct = totalSteps ? Math.round((stepIdx / totalSteps) * 100) : 0;
  return { stepIdx, totalSteps, inProgress, pct };
}

function getLessonStatusMeta(lesson) {
  const prog = getLessonProgress(lesson);
  if (prog.inProgress) {
    return { cls: 'is-cobalt', label: `Шаг ${prog.stepIdx + 1} из ${prog.totalSteps}`, action: 'Продолжить' };
  }
  if (lesson.debriefed_at) {
    return { cls: 'is-sage', label: `Разобран${lesson.debriefed_at ? ` · ${formatDateShort(lesson.debriefed_at)}` : ''}`, action: 'Повторить' };
  }
  if (lesson.status === 'completed') {
    return { cls: 'is-ochre', label: 'Ждёт разбора', action: 'Открыть' };
  }
  if (lesson.status === 'recommended' || lesson.status === 'active') {
    return { cls: 'is-cobalt', label: 'Следующий', action: 'Начать' };
  }
  return { cls: '', label: 'Доступен', action: 'Начать' };
}

function renderMasteryMeter(level, target, size = 'sm', emphasis = '') {
  const segs = [];
  for (let i = 1; i <= 5; i += 1) {
    const filled = i <= level;
    const cls = ['meter-seg', filled ? 'is-filled' : '', i === target ? 'is-target' : ''].filter(Boolean).join(' ');
    segs.push(`<span class="${cls}"></span>`);
  }
  const meterCls = ['meter', size === 'lg' ? 'meter-lg' : '', emphasis].filter(Boolean).join(' ');
  return `<span class="${meterCls}" aria-label="Уровень ${level} из ${target}">${segs.join('')}</span>`;
}

function iconSvg(name) {
  if (name === 'today') {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 15"/></svg>';
  }
  if (name === 'cards') {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="6" width="16" height="14" rx="2.5"/><path d="M8 3h8"/></svg>';
  }
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="18" r="2.2"/><circle cx="12" cy="12" r="2.2"/><circle cx="18" cy="6" r="2.2"/><path d="M7.6 16.4l2.8-2.8M13.6 10.4l2.8-2.8"/></svg>';
}

function syncStatusMeta() {
  if (!snap) return { cls: 'is-local', label: 'Загрузка…' };
  if (snap.mode === 'local') return { cls: 'is-local', label: 'Локально (IndexedDB)' };
  if (snap.syncState === 'syncing') return { cls: 'is-syncing', label: 'Синхронизация…' };
  if (snap.syncState === 'offline') return { cls: 'is-offline', label: `Офлайн${snap.pendingOutbox ? ` · ${snap.pendingOutbox}` : ''}` };
  return { cls: '', label: snap.pendingOutbox ? `Очередь: ${snap.pendingOutbox}` : 'Синхронизировано' };
}

function accentBarHtml() {
  return `<div class="accent-bar">${ACCENT_KEYS.map(
    ch => `<button class="accent-key" type="button" data-insert-char="${esc(ch)}">${esc(ch)}</button>`,
  ).join('')}</div>`;
}

function pluralCards(n) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} карточка`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} карточки`;
  return `${n} карточек`;
}

function pluralLessons(n) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} урок`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} урока`;
  return `${n} уроков`;
}

// ---------------- AUTH VIEW ----------------

function renderAuthView() {
  const isPass = authState.method === 'password';
  root.innerHTML = `
    <div class="auth-wrap">
      <div class="sheet auth-card stack">
        <div>
          <div class="wordmark-fr">Français</div>
          <p class="hero-sub" style="margin-top:4px;">Личный вход один раз на устройство.</p>
        </div>
        <div class="quick-chips">
          <button class="quick-chip ${!isPass ? 'is-active' : ''}" type="button" data-auth-method="link">Ссылка на почту</button>
          <button class="quick-chip ${isPass ? 'is-active' : ''}" type="button" data-auth-method="password">Пароль (iPhone PWA)</button>
        </div>
        ${
          !isPass
            ? authState.sent
              ? `<div class="verdict-card verdict-correct stack" style="gap:6px;">
                   <strong>Ссылка отправлена</strong>
                   <div style="font-size:0.88rem;">Открой письмо на <strong>${esc(authState.email)}</strong> в этом браузере. Потом в Настройках можно задать пароль для входа через Face ID на iPhone.</div>
                 </div>
                 <button class="btn btn-ghost btn-sm" type="button" id="auth-resend">Отправить ещё раз</button>`
              : `<form id="auth-link-form" class="stack">
                   <input class="ui-input" id="auth-email" type="email" required placeholder="Твой email" value="${esc(authState.email)}" autocomplete="email" />
                   <button class="btn btn-primary btn-full" type="submit" ${authState.busy ? 'disabled' : ''}>
                     ${authState.busy ? 'Отправляю ссылку…' : 'Получить ссылку для входа'}
                   </button>
                 </form>`
            : `<form id="auth-pass-form" class="stack">
                 <input class="ui-input" id="auth-email" type="email" required placeholder="Твой email" value="${esc(authState.email)}" autocomplete="username" />
                 <input class="ui-input" id="auth-password" type="password" required placeholder="Пароль" autocomplete="current-password" />
                 <button class="btn btn-primary btn-full" type="submit" ${authState.busy ? 'disabled' : ''}>
                   ${authState.busy ? 'Вхожу…' : 'Войти'}
                 </button>
                 <p class="subtle" style="margin:0;font-size:0.8rem;">Если пароль ещё не задан — войди по ссылке на почту и задай его в «Путь → Настройки».</p>
               </form>`
        }
        ${authState.error ? `<div class="verdict-card verdict-wrong" style="font-size:0.86rem;">${esc(authState.error)}</div>` : ''}
      </div>
    </div>
  `;

  root.querySelectorAll('[data-auth-method]').forEach(btn => {
    btn.addEventListener('click', () => {
      authState = { ...authState, method: btn.dataset.authMethod, sent: false, error: '' };
      render();
    });
  });

  root.querySelector('#auth-link-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    const email = root.querySelector('#auth-email').value.trim();
    if (!email) return;
    authState = { ...authState, email, busy: true, error: '' };
    render();
    try {
      await db.sendMagicLink(email);
      authState = { ...authState, email, sent: true, busy: false, error: '' };
    } catch (err) {
      authState = { ...authState, email, sent: false, busy: false, error: err?.message || 'Не удалось отправить ссылку' };
    }
    render();
  });

  root.querySelector('#auth-resend')?.addEventListener('click', () => {
    authState = { ...authState, sent: false, error: '' };
    render();
  });

  root.querySelector('#auth-pass-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    const email = root.querySelector('#auth-email').value.trim();
    const password = root.querySelector('#auth-password').value;
    if (!email || !password) return;
    authState = { ...authState, email, busy: true, error: '' };
    render();
    try {
      await db.signInWithPassword(email, password);
      authState.busy = false;
      await refreshAndRender();
    } catch (err) {
      authState = { ...authState, email, busy: false, error: err?.message || 'Неверный email или пароль' };
      render();
    }
  });
}

// ---------------- TODAY TAB ----------------

function renderTodayTab() {
  const daily = buildDailyQueue(snap.cards, snap.reviews, getLimits());
  const week = buildWeekActivity(snap.reviews, snap.attempts);
  const pendingDebrief = snap.lessons.find(l => l.status === 'completed' && !l.debriefed_at);
  const latestDebriefed = snap.lessons
    .filter(l => l.debriefed_at)
    .sort((a, b) => new Date(b.debriefed_at) - new Date(a.debriefed_at))[0];

  const inProgressLesson = snap.lessons.find(l => getLessonProgress(l).inProgress);
  const recommendedLesson =
    inProgressLesson ||
    snap.lessons.find(l => l.status === 'active') ||
    snap.lessons.find(l => l.status === 'recommended') ||
    snap.lessons.find(l => l.status === 'available');
  const recProg = recommendedLesson ? getLessonProgress(recommendedLesson) : null;
  const openQuestions = snap.questions.filter(q => q.status === 'open');
  const skillById = new Map(snap.skills.map(s => [s.id, s]));

  // Primary action folio
  let heroHtml = '';
  if (daily.totalPending > 0) {
    const mins = Math.max(2, Math.round(daily.totalPending * 0.35));
    const parts = [];
    if (daily.dueCount) parts.push(`${daily.dueCount} на повторение`);
    if (daily.newCount) parts.push(`${daily.newCount} новых`);
    heroHtml = `
      <section class="folio hero-folio">
        <div class="meta-line">
          <span class="status-label is-cobalt"><span class="status-dot"></span>Очередь FSRS</span>
          <span>~${mins} мин</span>
        </div>
        <div>
          <h2 class="hero-title">Повторить ${pluralCards(daily.totalPending)}</h2>
          <p class="hero-sub" style="margin-top:6px;">${parts.join(' · ')}. Лимит новых на день — ${getLimits().newPerDay}.</p>
        </div>
        <div class="hero-actions">
          <button class="btn btn-primary" type="button" id="start-review-hero">Начать повторение</button>
        </div>
      </section>
    `;
  } else if (recommendedLesson) {
    const sk = skillById.get(recommendedLesson.subskill_id);
    heroHtml = `
      <section class="folio hero-folio">
        <div class="meta-line">
          <span class="status-label is-cobalt"><span class="status-dot"></span>${recProg.inProgress ? `Урок в процессе · шаг ${recProg.stepIdx + 1} из ${recProg.totalSteps}` : `Урок ${recommendedLesson.sort_order}`}</span>
          ${sk ? `<span>${esc(sk.short_title || sk.title)}</span>` : ''}
          <span>~${recommendedLesson.duration_min} мин</span>
        </div>
        <div>
          <h2 class="hero-title">${esc(recommendedLesson.title)}</h2>
          <p class="hero-sub" style="margin-top:6px;">${esc(recommendedLesson.subtitle)}</p>
        </div>
        ${recProg.inProgress ? `<div class="progress-strip"><div class="progress-strip-fill" style="width:${recProg.pct}%"></div></div>` : ''}
        <div class="hero-actions">
          <button class="btn btn-primary" type="button" data-start-lesson="${esc(recommendedLesson.id)}">${recProg.inProgress ? 'Продолжить урок' : 'Начать урок'}</button>
          ${recProg.inProgress ? `<button class="btn btn-ghost btn-sm" type="button" data-restart-lesson="${esc(recommendedLesson.id)}">Начать заново</button>` : ''}
        </div>
      </section>
    `;
  } else {
    const phrase = getPhraseOfDay();
    heroHtml = `
      <section class="folio hero-folio">
        <div class="meta-line">
          <span class="status-label is-sage"><span class="status-dot"></span>План на сегодня закрыт</span>
        </div>
        <div>
          <div class="fr-hero">${esc(phrase.fr)}</div>
          <p class="hero-sub" style="margin-top:8px;">${esc(phrase.ru)}</p>
        </div>
        ${speechSupported ? `<div class="hero-actions"><button class="btn btn-audio" type="button" data-speak="${esc(phrase.fr)}">▶ Послушать</button></div>` : ''}
      </section>
    `;
  }

  // Secondary lesson folio when hero was FSRS reviews
  let secondaryLessonHtml = '';
  if (daily.totalPending > 0 && recommendedLesson) {
    const sk = skillById.get(recommendedLesson.subskill_id);
    secondaryLessonHtml = `
      <section class="folio folio-pad stack" style="gap:12px;">
        <div class="meta-line">
          <span class="status-label ${recProg.inProgress ? 'is-cobalt' : ''}"><span class="status-dot"></span>${recProg.inProgress ? `Продолжить · шаг ${recProg.stepIdx + 1} из ${recProg.totalSteps}` : `Следующий урок · №${recommendedLesson.sort_order}`}</span>
          ${sk ? `<span>${esc(sk.short_title || sk.title)}</span>` : ''}
        </div>
        <div class="row-between" style="align-items:flex-start;flex-wrap:wrap;">
          <div style="flex:1;min-width:210px;">
            <div style="font-weight:640;font-size:1.02rem;line-height:1.3;">${esc(recommendedLesson.title)}</div>
            <div class="hero-sub" style="margin-top:4px;font-size:0.88rem;">${esc(recommendedLesson.subtitle)} · ~${recommendedLesson.duration_min} мин</div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            ${recProg.inProgress ? `<button class="btn btn-ghost btn-sm" type="button" data-restart-lesson="${esc(recommendedLesson.id)}">Сначала</button>` : ''}
            <button class="btn btn-sm" type="button" data-start-lesson="${esc(recommendedLesson.id)}">${recProg.inProgress ? 'Продолжить' : 'Открыть урок'}</button>
          </div>
        </div>
        ${recProg.inProgress ? `<div class="progress-strip"><div class="progress-strip-fill" style="width:${recProg.pct}%"></div></div>` : ''}
      </section>
    `;
  }

  // Tutor debrief status folio (right column on desktop)
  let tutorCardHtml = '';
  if (pendingDebrief) {
    const qNote = openQuestions.length ? ` и ${openQuestions.length} открытых вопроса` : '';
    tutorCardHtml = `
      <section class="folio folio-pad stack" style="gap:10px;">
        <div class="row-between">
          <span class="status-label is-ochre"><span class="status-dot"></span>Ждёт разбора у тутора</span>
          ${snap.mode === 'local' ? '<button class="btn btn-sm" type="button" id="copy-local-debrief">Скопировать</button>' : ''}
        </div>
        <div style="font-weight:630;">«${esc(pendingDebrief.title)}»</div>
        <p class="hero-sub" style="font-size:0.88rem;">
          ${
            snap.mode === 'cloud'
              ? `Напиши в чате <strong>«обсудим урок»</strong> — тутор сам увидит твои попытки${qNote}.`
              : 'Скопируй сводку и вставь в чат с тутором.'
          }
        </p>
      </section>
    `;
  } else if (latestDebriefed) {
    tutorCardHtml = `
      <section class="folio folio-pad stack" style="gap:8px;">
        <div class="row-between">
          <span class="status-label is-sage"><span class="status-dot"></span>Последний разбор</span>
          <span class="subtle" style="font-size:0.78rem;">${esc(formatDateShort(latestDebriefed.debriefed_at))}</span>
        </div>
        <div style="font-weight:630;">${esc(latestDebriefed.title)}</div>
        <p class="hero-sub" style="font-size:0.88rem;white-space:pre-line;">${esc(latestDebriefed.debrief_md || 'Прогресс и карточки обновлены.')}</p>
      </section>
    `;
  } else if (openQuestions.length) {
    tutorCardHtml = `
      <section class="folio folio-pad stack" style="gap:8px;">
        <span class="status-label is-cobalt"><span class="status-dot"></span>Вопросы тутору · ${openQuestions.length}</span>
        ${openQuestions
          .slice(0, 3)
          .map(q => `<div class="well" style="font-size:0.86rem;">${esc(q.text)}</div>`)
          .join('')}
      </section>
    `;
  } else {
    const a1Skills = snap.skills.filter(s => s.branch === 'A1');
    const a1Pct = Math.round(
      (a1Skills.reduce((acc, s) => acc + Math.min(s.level, s.target), 0) /
        Math.max(1, a1Skills.reduce((acc, s) => acc + s.target, 0))) *
        100,
    );
    tutorCardHtml = `
      <section class="folio folio-pad stack" style="gap:8px;">
        <div class="row-between">
          <span class="section-title">Трек A1</span>
          <span class="subtle" style="font-size:0.84rem;">${a1Pct}% до цели</span>
        </div>
        <div class="progress-strip"><div class="progress-strip-fill" style="width:${a1Pct}%"></div></div>
        <p class="hero-sub" style="font-size:0.86rem;">После урока пиши в чате «обсудим урок» — тутор разберёт ошибки и откроет следующую тему.</p>
      </section>
    `;
  }

  const weekHtml = `
    <section class="folio folio-pad stack" style="gap:10px;">
      <div class="row-between">
        <span class="section-title">Ритм недели</span>
        <span class="subtle" style="font-size:0.82rem;">Сегодня: ${daily.reviewedToday}</span>
      </div>
      <div class="week-dots">
        ${week
          .map(
            d => `
              <div class="day-col">
                <span class="day-dot ${d.active ? 'is-active' : ''} ${d.isToday ? 'is-today' : ''}" title="${d.count} действий"></span>
                <span>${d.label}</span>
              </div>
            `,
          )
          .join('')}
      </div>
    </section>
  `;

  return `
    <div class="page-head">
      <div>
        <p class="page-meta">Bonjour, ${esc(CONFIG.LEARNER_NAME)}</p>
        <h1 class="page-title">Сегодня</h1>
      </div>
    </div>
    <div class="today-grid">
      <div class="today-main">
        ${heroHtml}
        ${secondaryLessonHtml}
      </div>
      <div class="today-side">
        ${tutorCardHtml}
        ${weekHtml}
      </div>
    </div>
  `;
}

// ---------------- CARDS TAB ----------------

function renderCardsTab() {
  const daily = buildDailyQueue(snap.cards, snap.reviews, getLimits());
  const forecast = buildForecast7Days(snap.cards);
  if (forecast[0]) {
    forecast[0] = { ...forecast[0], count: Math.max(forecast[0].count, daily.totalPending) };
  }
  const maxBar = Math.max(1, ...forecast.map(f => f.count));

  const allTags = Array.from(new Set(snap.cards.flatMap(c => c.tags || []))).sort();
  const filtered = snap.cards.filter(c => {
    if (cardFilterTag !== 'all' && !(c.tags || []).includes(cardFilterTag)) return false;
    if (cardSearch) {
      const q = cardSearch.toLowerCase();
      const hay = `${c.front?.primary || ''} ${c.back?.primary || ''} ${c.back?.note || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const kindNames = {
    fr_ru: 'FR → RU',
    ru_fr: 'RU → FR',
    audio: 'Аудио',
    cloze: 'Пропуск',
    pronunciation: 'Произношение',
  };

  return `
    <div class="page-head">
      <div>
        <p class="page-meta">FSRS · целевое удержание ${Math.round(CONFIG.TARGET_RETENTION * 100)}%</p>
        <h1 class="page-title">Карточки</h1>
      </div>
      <button class="btn btn-sm" type="button" id="open-add-card" style="white-space:nowrap;">+ Карточка</button>
    </div>

    <section class="folio cards-overview">
      <div class="cards-overview-pane">
        <div class="stack" style="gap:6px;">
          <span class="status-label ${daily.totalPending ? 'is-cobalt' : 'is-sage'}"><span class="status-dot"></span>${daily.totalPending ? 'Очередь на сегодня' : 'Очередь закрыта'}</span>
          <div class="hero-title">${daily.totalPending ? `${pluralCards(daily.totalPending)} к повторению` : 'На сегодня всё повторено'}</div>
          <div class="hero-sub" style="font-size:0.88rem;">Повторений: ${daily.dueCount} · Новых: ${daily.newCount} (лимит ${getLimits().newPerDay}/день)</div>
        </div>
        ${
          daily.totalPending
            ? '<div><button class="btn btn-primary" type="button" id="start-review-cards">Начать повторение</button></div>'
            : ''
        }
      </div>

      <div class="cards-overview-pane">
        <div class="row-between">
          <span class="section-title">Прогноз на 7 дней</span>
          <span class="subtle" style="font-size:0.82rem;">В колоде: ${snap.cards.length}</span>
        </div>
        <div class="forecast">
          ${forecast
            .map(
              f => `
                <div class="forecast-col">
                  <span class="forecast-count">${f.count || ''}</span>
                  <div class="forecast-bar ${f.offset === 0 ? 'is-today' : ''}" style="height:${Math.max(6, Math.round((f.count / maxBar) * 52))}px;"></div>
                  <span class="forecast-label">${f.label}</span>
                </div>
              `,
            )
            .join('')}
        </div>
      </div>
    </section>

    <section class="folio">
      <div class="ledger-head">
        <input class="ui-input" id="card-search" type="search" aria-label="Поиск по карточкам" placeholder="Поиск по фразе, переводу или заметке…" value="${esc(cardSearch)}" />
        <div class="filter-strip">
          <button class="filter-chip ${cardFilterTag === 'all' ? 'is-active' : ''}" type="button" data-card-tag="all">Все (${snap.cards.length})</button>
          ${allTags
            .map(
              t =>
                `<button class="filter-chip ${cardFilterTag === t ? 'is-active' : ''}" type="button" data-card-tag="${esc(t)}">${esc(t)}</button>`,
            )
            .join('')}
        </div>
      </div>
      <div class="ledger-list">
        ${
          filtered.length
            ? filtered
                .map(c => {
                  const isDue = Number(c.state) === 0 || new Date(c.due) <= new Date();
                  return `
                    <div class="ledger-row">
                      <div style="min-width:0;flex:1;">
                        <div class="card-row-fr">${esc(c.front?.primary || c.tts_text)}</div>
                        <div class="card-row-sub">${esc(kindNames[c.kind] || c.kind)} · ${c.reps ? `повторений: ${c.reps}` : 'новая'}${c.back?.primary ? ` · ${esc(c.back.primary)}` : ''}</div>
                      </div>
                      <div style="display:flex;align-items:center;gap:12px;flex-shrink:0;">
                        <span class="status-label ${isDue ? 'is-cobalt' : ''}"><span class="status-dot"></span>${isDue ? 'пора' : 'позже'}</span>
                        ${c.tts_text && speechSupported ? `<button class="icon-btn" type="button" data-speak="${esc(c.tts_text)}" aria-label="Послушать">▶</button>` : ''}
                      </div>
                    </div>
                  `;
                })
                .join('')
            : '<div class="ledger-row"><span class="muted">Ничего не найдено по текущему фильтру.</span></div>'
        }
      </div>
    </section>
  `;
}

// ---------------- PATH TAB (CURRICULUM WORKBENCH) ----------------

function renderSkillInspectorHtml(skill, lessonsForSkill, { inlineMobile = false } = {}) {
  if (!skill) return '';
  const levelWord = LEVEL_WORDS[skill.level] || '';
  const nextLevel = Math.min(5, skill.level + 1);
  const nextCriterion = skill.criteria?.[nextLevel] || skill.criteria?.[skill.target] || '';
  const meterEmphasis = skill.level >= skill.target ? 'is-mastered' : skill.level > 0 ? 'is-focus' : '';

  const lessonsHtml = lessonsForSkill.length
    ? `
      <div class="inspector-section">
        <div class="inspector-label">Уроки по теме</div>
        <div>
          ${lessonsForSkill
            .map(l => {
              const st = getLessonStatusMeta(l);
              const prog = getLessonProgress(l);
              return `
                <div class="lesson-inline-row" style="flex-direction:column;align-items:stretch;gap:8px;">
                  <div class="row-between" style="align-items:flex-start;">
                    <div style="min-width:0;flex:1;">
                      <div style="font-weight:620;font-size:0.94rem;">${l.sort_order}. ${esc(l.title)}</div>
                      <div class="meta-line" style="margin-top:3px;">
                        <span class="status-label ${st.cls}"><span class="status-dot"></span>${esc(st.label)}</span>
                        <span>~${l.duration_min} мин · ${l.body?.steps?.length || 0} шагов</span>
                      </div>
                    </div>
                    <div style="display:flex;gap:6px;flex-shrink:0;">
                      ${prog.inProgress ? `<button class="btn btn-ghost btn-sm" type="button" data-restart-lesson="${esc(l.id)}">Сначала</button>` : ''}
                      <button class="btn ${l.status === 'recommended' || prog.inProgress ? 'btn-primary' : ''} btn-sm" type="button" data-start-lesson="${esc(l.id)}">${esc(st.action)}</button>
                    </div>
                  </div>
                  ${prog.inProgress ? `<div class="progress-strip"><div class="progress-strip-fill" style="width:${prog.pct}%"></div></div>` : ''}
                  ${l.debrief_md ? `<div class="debrief-note"><strong>Разбор тутора:</strong>\n${esc(l.debrief_md)}</div>` : ''}
                </div>
              `;
            })
            .join('')}
        </div>
      </div>
    `
    : `
      <div class="inspector-section">
        <div class="inspector-label">Уроки по теме</div>
        <p class="hero-sub" style="font-size:0.88rem;">Урок по этому навыку тутор соберёт адаптивно после разбора текущих тем — или попроси в чате открыть его раньше.</p>
      </div>
    `;

  const evidenceHtml = skill.evidence?.length
    ? `
      <div class="inspector-section">
        <div class="inspector-label">Уже получается</div>
        <ul class="point-list is-sage">${skill.evidence.map(e => `<li>${esc(e)}</li>`).join('')}</ul>
      </div>
    `
    : '';

  const gapsHtml = skill.gaps?.length
    ? `
      <div class="inspector-section">
        <div class="inspector-label">Над чем работаем</div>
        <ul class="point-list is-ochre">${skill.gaps.map(g => `<li>${esc(g)}</li>`).join('')}</ul>
      </div>
    `
    : '';

  const syllabusHtml = skill.syllabus?.length
    ? `
      <div class="inspector-section">
        <div class="inspector-label">Программа темы</div>
        <ol class="syllabus-list">${skill.syllabus.map(item => `<li><span>${esc(item)}</span></li>`).join('')}</ol>
      </div>
    `
    : '';

  const headerHtml = inlineMobile
    ? `
      <div class="stack" style="gap:10px;">
        <div class="meta-line">
          <span>Уровень ${skill.level} из ${skill.target} · ${esc(levelWord)}</span>
        </div>
        ${nextCriterion ? `<div class="criterion-note"><strong>Следующая ступень (${nextLevel}):</strong> ${esc(nextCriterion)}</div>` : ''}
      </div>
    `
    : `
      <div class="stack" style="gap:10px;">
        <div class="meta-line">
          <span>${esc(skill.branch)} · навык ${skill.sort_order} · уровень ${skill.level} из ${skill.target} (${esc(levelWord)})</span>
        </div>
        <h2 class="hero-title">${esc(skill.title)}</h2>
        <div style="display:flex;align-items:center;gap:12px;">
          ${renderMasteryMeter(skill.level, skill.target, 'lg', meterEmphasis)}
        </div>
        ${nextCriterion ? `<div class="criterion-note"><strong>Следующая ступень (${nextLevel}):</strong> ${esc(nextCriterion)}</div>` : ''}
      </div>
    `;

  return `
    <div class="inspector-folio">
      ${headerHtml}
      ${lessonsHtml}
      ${gapsHtml}
      ${evidenceHtml}
      ${syllabusHtml}
    </div>
  `;
}

function renderPathTab() {
  const branchesMeta = [
    { code: 'A1', label: 'База' },
    { code: 'A2', label: 'Общение' },
    { code: 'B1+', label: 'Беглость' },
  ];

  const byBranch = new Map();
  for (const s of snap.skills) {
    if (!byBranch.has(s.branch)) byBranch.set(s.branch, []);
    byBranch.get(s.branch).push(s);
  }

  if (!byBranch.has(selectedBranch)) {
    selectedBranch = 'A1';
  }
  const branchSkills = byBranch.get(selectedBranch) || [];
  let activeSkill = branchSkills.find(s => s.id === selectedSkillId);
  if (!activeSkill && branchSkills.length) {
    activeSkill = branchSkills[0];
    selectedSkillId = activeSkill.id;
  }

  const lessonsBySkill = new Map();
  for (const l of snap.lessons) {
    if (!lessonsBySkill.has(l.subskill_id)) lessonsBySkill.set(l.subskill_id, []);
    lessonsBySkill.get(l.subskill_id).push(l);
  }
  const skillById = new Map(snap.skills.map(s => [s.id, s]));

  // Overall CEFR progress summary for page subtitle
  const activeBranchClosed = branchSkills.filter(s => s.level >= s.target).length;
  const activeBranchPct = Math.round(
    (branchSkills.reduce((acc, s) => acc + Math.min(s.level, s.target), 0) /
      Math.max(1, branchSkills.reduce((acc, s) => acc + s.target, 0))) *
      100,
  );

  const cefrRailHtml = `
    <div class="cefr-rail" role="tablist" aria-label="Уровни CEFR">
      ${branchesMeta
        .map(b => {
          const items = byBranch.get(b.code) || [];
          const pct = Math.round(
            (items.reduce((acc, s) => acc + Math.min(s.level, s.target), 0) /
              Math.max(1, items.reduce((acc, s) => acc + s.target, 0))) *
              100,
          );
          const isActive = selectedBranch === b.code;
          return `
            <button class="cefr-tab ${isActive ? 'is-active' : ''}" type="button" role="tab" aria-selected="${isActive}" data-select-branch="${esc(b.code)}">
              <div class="cefr-tab-top">
                <span class="cefr-code">${esc(b.code)}</span>
                <span class="cefr-stat">${pct}%</span>
              </div>
              <span class="cefr-name">${esc(b.label)}</span>
              <span class="cefr-bar"><span class="cefr-bar-fill" style="width:${pct}%"></span></span>
            </button>
          `;
        })
        .join('')}
    </div>
  `;

  const routeRowsHtml = branchSkills
    .map(s => {
      const isSelected = s.id === activeSkill?.id;
      const sLessons = lessonsBySkill.get(s.id) || [];
      const hasFocusLesson = sLessons.some(l => l.status === 'recommended' || l.status === 'active' || getLessonProgress(l).inProgress);
      const isMastered = s.level >= s.target;
      const nodeCls = isMastered
        ? 'is-mastered'
        : hasFocusLesson || isSelected
          ? 'is-focus'
          : s.level > 0
            ? 'is-started'
            : '';
      const meterCls = isMastered ? 'is-mastered' : hasFocusLesson || isSelected ? 'is-focus' : '';
      const levelWord = LEVEL_WORDS[s.level] || '';
      const activeProg = sLessons.map(getLessonProgress).find(p => p.inProgress);
      const metaParts = [levelWord];
      if (activeProg) metaParts.push(`шаг ${activeProg.stepIdx + 1}/${activeProg.totalSteps}`);
      else if (sLessons.length) metaParts.push(pluralLessons(sLessons.length));

      return `
        <div class="route-entry ${isSelected ? 'is-selected' : ''}">
          <button class="route-row" type="button" data-select-skill="${esc(s.id)}" aria-expanded="${isSelected && mobileSkillOpen}">
            <span class="route-node ${nodeCls}"></span>
            <div style="min-width:0;flex:1;">
              <div class="route-row-title">${esc(s.title)}</div>
              <div class="route-row-meta">${esc(metaParts.join(' · '))}</div>
            </div>
            ${renderMasteryMeter(s.level, s.target, 'sm', meterCls)}
          </button>
          ${
            isSelected && mobileSkillOpen
              ? `<div class="inspector-mobile">${renderSkillInspectorHtml(s, sLessons, { inlineMobile: true })}</div>`
              : ''
          }
        </div>
      `;
    })
    .join('');

  const allLessonsLedgerHtml = `
    <section class="folio">
      <div class="route-pane-head">
        <h2 class="section-title">Все уроки и разборы</h2>
        <span class="subtle" style="font-size:0.82rem;">${pluralLessons(snap.lessons.length)}</span>
      </div>
      <div class="ledger-list">
        ${snap.lessons
          .map(l => {
            const st = getLessonStatusMeta(l);
            const prog = getLessonProgress(l);
            const sk = skillById.get(l.subskill_id);
            const hasDebrief = Boolean(l.debrief_md);
            const debriefOpen = openDebriefIds.has(l.id);
            return `
              <div style="border-top:1px solid var(--hairline);" class="ledger-group">
                <div class="ledger-row" style="border-top:0;">
                  <div style="min-width:0;flex:1;">
                    <div style="font-weight:620;font-size:0.95rem;">${l.sort_order}. ${esc(l.title)}</div>
                    <div class="meta-line" style="margin-top:3px;">
                      <span class="status-label ${st.cls}"><span class="status-dot"></span>${esc(st.label)}</span>
                      ${sk ? `<span>${esc(sk.short_title || sk.title)}</span>` : ''}
                      <span>~${l.duration_min} мин</span>
                    </div>
                  </div>
                  <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;flex-wrap:wrap;justify-content:flex-end;">
                    ${hasDebrief ? `<button class="btn btn-ghost btn-sm" type="button" data-toggle-debrief="${esc(l.id)}">${debriefOpen ? 'Скрыть разбор' : 'Разбор'}</button>` : ''}
                    ${prog.inProgress ? `<button class="btn btn-ghost btn-sm" type="button" data-restart-lesson="${esc(l.id)}">Сначала</button>` : ''}
                    <button class="btn btn-sm" type="button" data-start-lesson="${esc(l.id)}">${esc(st.action)}</button>
                  </div>
                </div>
                ${
                  hasDebrief && debriefOpen
                    ? `<div class="ledger-expand-row"><div class="debrief-note">${esc(l.debrief_md)}</div></div>`
                    : ''
                }
              </div>
            `;
          })
          .join('')}
      </div>
    </section>
  `;

  const answeredQs = snap.questions.filter(q => q.status === 'answered');
  const qaHtml = answeredQs.length
    ? `
      <section class="folio">
        <div class="route-pane-head">
          <h2 class="section-title">Ответы тутора</h2>
          <span class="subtle" style="font-size:0.82rem;">${answeredQs.length}</span>
        </div>
        <div class="ledger-list">
          ${answeredQs
            .map(
              q => `
                <div class="ledger-row" style="flex-direction:column;align-items:flex-start;gap:5px;">
                  <div class="row-between" style="width:100%;">
                    <span style="font-weight:620;font-size:0.93rem;">${esc(q.text)}</span>
                    <span class="subtle" style="font-size:0.78rem;">${esc(formatDateShort(q.answered_at))}</span>
                  </div>
                  <div class="muted" style="font-size:0.88rem;white-space:pre-line;">${esc(q.answer_md || '')}</div>
                </div>
              `,
            )
            .join('')}
        </div>
      </section>
    `
    : '';

  return `
    <div class="page-head">
      <div>
        <p class="page-meta">${esc(selectedBranch)} · ${activeBranchPct}% до цели · закрыто ${activeBranchClosed} из ${branchSkills.length}</p>
        <h1 class="page-title">Путь</h1>
      </div>
      <button class="btn btn-sm" type="button" id="open-settings">Настройки</button>
    </div>

    ${cefrRailHtml}

    <div class="path-workbench">
      <section class="route-pane">
        <div class="route-pane-head">
          <h2 class="section-title">Навыки ${esc(selectedBranch)}</h2>
          <span class="subtle" style="font-size:0.82rem;">цель: уровень 4</span>
        </div>
        <div class="route-list">${routeRowsHtml}</div>
      </section>

      <aside class="folio folio-pad inspector-desktop">
        ${renderSkillInspectorHtml(activeSkill, activeSkill ? lessonsBySkill.get(activeSkill.id) || [] : [])}
      </aside>
    </div>

    ${allLessonsLedgerHtml}
    ${qaHtml}
  `;
}

// ---------------- LESSON FOCUS MODE ----------------

async function startLesson(lessonId, { restart = false } = {}) {
  const lesson = snap.lessons.find(l => l.id === lessonId);
  if (!lesson) return;
  const steps = lesson.body?.steps || [];
  let initialStep = 0;

  if (restart) {
    await db.clearLessonProgress(lesson.id);
    await refreshSnap();
  } else {
    const prog = getLessonProgress(lesson);
    if (prog.inProgress && prog.stepIdx < steps.length) {
      initialStep = prog.stepIdx;
    }
  }

  focus = {
    mode: 'lesson',
    lessonId: lesson.id,
    stepIdx: initialStep,
    startedAt: Date.now(),
    listens: 0,
    tapSet: new Set(),
    builtTiles: [],
    revealedLines: new Set(),
    stepResult: null,
    summarySelectedCards: new Set((lesson.body?.suggestedCards || []).map((_, i) => i)),
  };
  render();
  if (initialStep > 0) {
    showToast(`Продолжаем с шага ${initialStep + 1} из ${steps.length}`);
  }
}

async function autoCreateCardFromMistake(lesson, step) {
  let cardInput = null;
  if (step.kind === 'tap_silent') {
    cardInput = {
      kind: 'pronunciation',
      front: { primary: step.word, subtitle: 'Отметь немые буквы', word: step.word, silentIndices: step.silentIndices },
      back: { primary: step.translation || step.word, note: `Немые буквы: ${step.correctAnswer}` },
      tts_text: step.audio || step.word,
      tags: [lesson.branch_id || 'A1', 'из урока'],
      subskill_id: lesson.subskill_id,
      source: 'lesson',
      source_ref: `${lesson.slug}:${step.id}`,
    };
  } else if (step.kind === 'dictation') {
    cardInput = {
      kind: 'audio',
      front: { primary: 'Послушай и запиши фразу', subtitle: 'Аудио-диктант из урока' },
      back: { primary: step.accepted[0], note: step.hintRu || '' },
      tts_text: step.audio || step.accepted[0],
      tags: [lesson.branch_id || 'A1', 'аудио', 'из урока'],
      subskill_id: lesson.subskill_id,
      source: 'lesson',
      source_ref: `${lesson.slug}:${step.id}`,
    };
  } else if (step.kind === 'type_recall' || step.kind === 'tile_build') {
    cardInput = {
      kind: 'ru_fr',
      front: { primary: step.prompt.replace(/^[^:]+:\s*/, ''), subtitle: 'Активное вспоминание', accepted: step.accepted },
      back: { primary: step.accepted[0], note: '' },
      tts_text: step.audio || step.accepted[0],
      tags: [lesson.branch_id || 'A1', 'из урока'],
      subskill_id: lesson.subskill_id,
      source: 'lesson',
      source_ref: `${lesson.slug}:${step.id}`,
    };
  } else if (step.kind === 'choice' || step.kind === 'listen_choice') {
    cardInput = {
      kind: 'fr_ru',
      front: { primary: step.frenchFocus || step.audio || step.prompt, subtitle: step.prompt },
      back: { primary: step.correctAnswer, note: '' },
      tts_text: step.audio || step.frenchFocus || '',
      tags: [lesson.branch_id || 'A1', 'из урока'],
      subskill_id: lesson.subskill_id,
      source: 'lesson',
      source_ref: `${lesson.slug}:${step.id}`,
    };
  }
  if (cardInput) {
    await db.addCard(cardInput);
  }
}

function renderLessonFocus() {
  const lesson = snap.lessons.find(l => l.id === focus.lessonId);
  if (!lesson) {
    focus = null;
    render();
    return;
  }
  const steps = lesson.body?.steps || [];
  const isSummary = focus.stepIdx >= steps.length;
  const pct = Math.round((Math.min(focus.stepIdx + 1, steps.length + 1) / (steps.length + 1)) * 100);
  const step = isSummary ? null : steps[focus.stepIdx];

  let bodyHtml = '';
  let footerHtml = '';

  if (isSummary) {
    const suggested = lesson.body?.suggestedCards || [];
    const lessonQuestions = snap.questions.filter(q => q.lesson_id === lesson.id && q.status === 'open');
    bodyHtml = `
      <div class="stack">
        <div>
          <p class="page-meta">Урок пройден</p>
          <h2 class="page-title" style="margin-top:2px;">${esc(lesson.title)}</h2>
          <p class="hero-sub" style="margin-top:8px;">
            ${
              snap.mode === 'cloud'
                ? 'Все попытки и вопросы сохранены в базе. Напиши тутору в чате <strong>«обсудим урок»</strong>.'
                : 'Прогресс сохранён локально. Подключи Supabase для автосинка с чатом, или скопируй отчёт ниже.'
            }
          </p>
        </div>

        ${
          suggested.length
            ? `
              <section class="folio">
                <div class="route-pane-head">
                  <strong style="font-size:0.95rem;">Карточки из урока (${suggested.length})</strong>
                  <button class="btn btn-sm" type="button" id="add-selected-cards">Добавить выбранные</button>
                </div>
                <div class="ledger-list">
                  ${suggested
                    .map(
                      (c, idx) => `
                        <label class="ledger-row" style="cursor:pointer;">
                          <div>
                            <div class="card-row-fr">${esc(c.front?.primary)}</div>
                            <div class="card-row-sub">${esc(c.back?.primary)}</div>
                          </div>
                          <input type="checkbox" data-toggle-sugg="${idx}" ${focus.summarySelectedCards.has(idx) ? 'checked' : ''} style="width:19px;height:19px;accent-color:var(--cobalt);" />
                        </label>
                      `,
                    )
                    .join('')}
                </div>
              </section>
            `
            : ''
        }

        ${
          lessonQuestions.length
            ? `
              <section class="folio folio-pad stack" style="gap:8px;">
                <strong>Сохранённые вопросы тутору (${lessonQuestions.length})</strong>
                ${lessonQuestions.map(q => `<div class="well" style="font-size:0.88rem;">${esc(q.text)}</div>`).join('')}
              </section>
            `
            : ''
        }
      </div>
    `;

    footerHtml = `
      <div class="stack" style="gap:8px;">
        ${snap.mode === 'local' ? '<button class="btn btn-full" type="button" id="copy-debrief-fallback">Скопировать итог для чата</button>' : ''}
        <button class="btn btn-primary btn-full" type="button" id="finish-lesson-close">На главный экран</button>
      </div>
    `;
  } else if (step.kind === 'theory') {
    bodyHtml = `
      <div class="stack">
        <p class="page-meta">Теория</p>
        <h2 class="hero-title">${esc(step.title)}</h2>
        <p class="muted" style="margin:0;font-size:0.96rem;line-height:1.55;">${esc(step.body)}</p>
        <div class="theory-list">
          ${(step.examples || [])
            .map(
              ex => `
                <div class="theory-item">
                  <div>
                    <div class="fr" style="font-size:1.18rem;font-weight:600;">${esc(ex.fr)}</div>
                    <div class="subtle" style="font-size:0.82rem;font-family:var(--font-mono);margin-top:2px;">${esc(ex.phonetic || '')}</div>
                    <div class="muted" style="font-size:0.85rem;margin-top:2px;">${esc(ex.note || '')}</div>
                  </div>
                  ${
                    speechSupported
                      ? `<div style="display:flex;gap:6px;flex-shrink:0;">
                           <button class="icon-btn" type="button" data-speak="${esc(ex.fr)}" data-rate="0.94" aria-label="Послушать">▶</button>
                           <button class="icon-btn" type="button" data-speak="${esc(ex.fr)}" data-rate="0.7" aria-label="Медленно">🐢</button>
                         </div>`
                      : ''
                  }
                </div>
              `,
            )
            .join('')}
        </div>
      </div>
    `;
    footerHtml = '<button class="btn btn-primary btn-full" type="button" id="lesson-next">Дальше</button>';
  } else {
    const res = focus.stepResult;
    const solved = Boolean(res);
    let innerHtml = '';

    if (step.kind === 'choice' || step.kind === 'listen_choice') {
      const listenRow =
        step.kind === 'listen_choice' || step.audio
          ? `<div style="display:flex;gap:8px;flex-wrap:wrap;">
               <button class="btn btn-audio" type="button" data-speak="${esc(step.audio)}" data-rate="0.94" data-count-listen="1">▶ Послушать</button>
               <button class="btn btn-audio" type="button" data-speak="${esc(step.audio)}" data-rate="0.7" data-count-listen="1">0.75×</button>
             </div>`
          : '';
      innerHtml = `
        ${step.frenchFocus ? `<div class="fr-hero">${esc(step.frenchFocus)}</div>` : ''}
        ${listenRow}
        <div class="option-list">
          ${step.options
            .map((opt, idx) => {
              let cls = 'option-btn';
              if (solved && idx === step.answerIndex) cls += ' is-correct';
              else if (solved && res.chosenIdx === idx && idx !== step.answerIndex) cls += ' is-wrong';
              return `<button class="${cls}" type="button" data-pick-opt="${idx}" ${solved ? 'disabled' : ''}>${esc(opt)}</button>`;
            })
            .join('')}
        </div>
      `;
    } else if (step.kind === 'tap_silent') {
      const chars = Array.from(step.word);
      const silentSet = new Set(step.silentIndices);
      innerHtml = `
        <div class="muted" style="font-size:0.9rem;">${esc(step.translation || '')}</div>
        <div class="word-tiles">
          ${chars
            .map((ch, idx) => {
              const tapped = focus.tapSet.has(idx);
              let cls = 'letter-tile';
              if (solved) {
                if (silentSet.has(idx) && tapped) cls += ' is-right';
                else if (silentSet.has(idx) && !tapped) cls += ' is-missed';
                else if (!silentSet.has(idx) && tapped) cls += ' is-wrong';
              } else if (tapped) {
                cls += ' is-selected';
              }
              return `<button class="${cls}" type="button" data-tap-ch="${idx}" ${solved ? 'disabled' : ''}>${esc(ch)}</button>`;
            })
            .join('')}
        </div>
      `;
    } else if (step.kind === 'type_recall' || step.kind === 'dictation') {
      const isDictation = step.kind === 'dictation';
      const audioControls = isDictation && step.audio && speechSupported
        ? `
          <div class="dictation-bar">
            <button class="btn btn-primary btn-sm" type="button" data-speak="${esc(step.audio)}" data-rate="0.94" data-count-listen="1">▶ Послушать фразу</button>
            <button class="btn btn-sm" type="button" data-speak="${esc(step.audio)}" data-rate="0.68" data-count-listen="1">Медленно 0.7×</button>
            ${focus.listens ? `<span class="subtle" style="font-size:0.8rem;">прослушано: ${focus.listens}</span>` : ''}
          </div>
        `
        : '';
      innerHtml = `
        <div class="stack" style="gap:10px;">
          ${audioControls}
          ${step.hintRu ? `<div class="muted" style="font-size:0.86rem;">${esc(step.hintRu)}</div>` : ''}
          <input
            class="fr-input"
            id="recall-input"
            type="text"
            lang="fr"
            autocapitalize="off"
            autocorrect="off"
            spellcheck="false"
            autocomplete="off"
            placeholder="${isDictation ? 'Запиши услышанное по-французски…' : 'Введи по-французски…'}"
            value="${esc(res?.userAnswer || '')}"
            ${solved ? 'disabled' : ''}
          />
          ${!solved ? accentBarHtml() : ''}
        </div>
      `;
    } else if (step.kind === 'tile_build') {
      const builtText = focus.builtTiles
        .map((ti, pos) => {
          const w = step.tiles[ti];
          return pos === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w;
        })
        .join(' ');
      innerHtml = `
        <div class="tile-tray">
          ${
            focus.builtTiles.length
              ? focus.builtTiles
                  .map((ti, pos) => {
                    const w = step.tiles[ti];
                    const shown = pos === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w;
                    return `<button class="word-chip" type="button" data-remove-tile="${pos}" ${solved ? 'disabled' : ''}>${esc(shown)}</button>`;
                  })
                  .join('')
              : '<span class="subtle" style="font-size:0.88rem;">Нажимай на слова ниже, чтобы собрать фразу…</span>'
          }
        </div>
        <div class="tile-bank">
          ${step.tiles
            .map((w, ti) => {
              const used = focus.builtTiles.includes(ti);
              return `<button class="word-chip ${used ? 'is-used' : ''}" type="button" data-add-tile="${ti}" ${solved ? 'disabled' : ''}>${esc(w)}</button>`;
            })
            .join('')}
        </div>
        ${solved ? `<div class="subtle" style="font-size:0.82rem;">Твоя сборка: ${esc(builtText)}</div>` : ''}
      `;
    } else if (step.kind === 'dialogue') {
      innerHtml = `
        <div class="dialogue-list">
          ${step.lines
            .map((ln, idx) => {
              const isMe = ln.speaker.toLowerCase() === CONFIG.LEARNER_NAME.toLowerCase();
              const showRu = focus.revealedLines.has(idx);
              return `
                <div class="bubble ${isMe ? 'is-me' : ''}" data-toggle-line="${idx}">
                  <div class="row-between">
                    <span class="bubble-speaker">${esc(ln.speaker)}</span>
                    ${speechSupported ? `<button class="btn-ghost btn-sm" type="button" data-speak="${esc(ln.fr)}" data-rate="0.9" style="padding:2px 6px;min-height:26px;">▶</button>` : ''}
                  </div>
                  <div class="fr-dialogue">${esc(ln.fr)}</div>
                  ${showRu ? `<div class="bubble-ru">${esc(ln.ru)}</div>` : '<div class="subtle" style="font-size:0.74rem;margin-top:4px;">Тап — показать перевод</div>'}
                </div>
              `;
            })
            .join('')}
        </div>
        <div style="font-weight:640;margin-top:6px;">${esc(step.yourTurnPrompt)}</div>
        <div class="option-list">
          ${step.options
            .map((opt, idx) => {
              let cls = 'option-btn fr';
              if (solved && idx === step.answerIndex) cls += ' is-correct';
              else if (solved && res.chosenIdx === idx && idx !== step.answerIndex) cls += ' is-wrong';
              return `<button class="${cls}" type="button" data-pick-opt="${idx}" ${solved ? 'disabled' : ''}>${esc(opt)}</button>`;
            })
            .join('')}
        </div>
      `;
    }

    let verdictHtml = '';
    if (res) {
      const cls =
        res.verdict === 'correct' ? 'verdict-correct' : res.verdict === 'near' ? 'verdict-near' : 'verdict-wrong';
      const title =
        res.verdict === 'correct'
          ? 'Верно'
          : res.verdict === 'near'
            ? 'Почти — обрати внимание на акцент'
            : 'Верный вариант';
      verdictHtml = `
        <div class="verdict-card ${cls}">
          <div class="row-between">
            <strong>${title}</strong>
            ${step.audio && speechSupported ? `<button class="btn btn-audio btn-sm" type="button" data-speak="${esc(step.audio)}">▶</button>` : ''}
          </div>
          <div class="fr" style="font-size:1.15rem;font-weight:600;">${res.diffHtml || esc(res.expected)}</div>
          ${
            res.verdict !== 'correct'
              ? `<div><button class="btn btn-sm" type="button" id="ask-from-verdict">? Спросить тутора</button></div>`
              : ''
          }
        </div>
      `;
    }

    bodyHtml = `
      <div class="stack">
        <div style="font-size:1.02rem;font-weight:640;">${esc(step.prompt)}</div>
        ${innerHtml}
        ${verdictHtml}
      </div>
    `;

    if (solved) {
      footerHtml = '<button class="btn btn-primary btn-full" type="button" id="lesson-next">Дальше</button>';
    } else if (
      step.kind === 'tap_silent' ||
      step.kind === 'type_recall' ||
      step.kind === 'dictation' ||
      step.kind === 'tile_build'
    ) {
      footerHtml = '<button class="btn btn-primary btn-full" type="button" id="lesson-check">Проверить</button>';
    } else {
      footerHtml = '';
    }
  }

  root.innerHTML = `
    <div class="focus-screen">
      <div class="focus-progress-thread"><div class="focus-progress-fill" style="width:${pct}%"></div></div>
      <div class="focus-topbar">
        <button class="icon-btn" type="button" id="close-focus" aria-label="Закрыть">✕</button>
        <span class="subtle" style="font-size:0.84rem;">${isSummary ? 'Итог урока' : `${focus.stepIdx + 1} / ${steps.length}`}</span>
        ${!isSummary ? '<button class="btn btn-sm" type="button" id="ask-tutor-btn">? Тутору</button>' : '<span style="width:36px;"></span>'}
      </div>
      <div class="focus-body">${bodyHtml}</div>
      ${footerHtml ? `<div class="focus-footer">${footerHtml}</div>` : ''}
    </div>
  `;

  bindLessonFocusEvents(lesson, step, isSummary);
}

function bindLessonFocusEvents(lesson, step, isSummary) {
  root.querySelector('#close-focus')?.addEventListener('click', async () => {
    const steps = lesson.body?.steps || [];
    const savedStep = !isSummary && focus.stepIdx > 0 ? focus.stepIdx : 0;
    if (savedStep > 0) {
      await db.saveLessonProgress(lesson, savedStep);
      await refreshSnap();
    }
    focus = null;
    render();
    if (savedStep > 0) {
      showToast(`Прогресс сохранён · шаг ${savedStep + 1} из ${steps.length}`);
    }
  });

  root.querySelectorAll('[data-speak]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      if (btn.dataset.countListen) {
        focus.listens += 1;
        const counter = root.querySelector('.dictation-bar .subtle');
        if (counter) counter.textContent = `прослушано: ${focus.listens}`;
      }
      speakFrench(btn.dataset.speak, parseFloat(btn.dataset.rate || '0.94'));
    });
  });

  const openAsk = () => {
    sheet = {
      type: 'ask',
      lessonId: lesson.id,
      stepId: step?.id || null,
      attemptId: focus.stepResult?.attemptId || null,
      context: {
        lessonTitle: lesson.title,
        prompt: step?.prompt || step?.title || '',
        word: step?.word || step?.frenchFocus || '',
        userAnswer: focus.stepResult?.userAnswer || '',
        expected: focus.stepResult?.expected || step?.correctAnswer || (step?.accepted?.[0] ?? ''),
      },
    };
    renderSheet();
  };

  root.querySelector('#ask-tutor-btn')?.addEventListener('click', openAsk);
  root.querySelector('#ask-from-verdict')?.addEventListener('click', openAsk);

  if (isSummary) {
    root.querySelectorAll('[data-toggle-sugg]').forEach(chk => {
      chk.addEventListener('change', () => {
        const idx = Number(chk.dataset.toggleSugg);
        if (chk.checked) focus.summarySelectedCards.add(idx);
        else focus.summarySelectedCards.delete(idx);
      });
    });

    root.querySelector('#add-selected-cards')?.addEventListener('click', async () => {
      const list = lesson.body?.suggestedCards || [];
      let added = 0;
      for (const idx of focus.summarySelectedCards) {
        const c = list[idx];
        if (!c) continue;
        const { created } = await db.addCard({
          ...c,
          subskill_id: lesson.subskill_id,
          source: 'lesson',
          source_ref: `${lesson.slug}:summary:${idx}`,
        });
        if (created) added += 1;
      }
      await refreshSnap();
      showToast(added ? `Добавлено карточек: ${added}` : 'Эти карточки уже есть в колоде');
    });

    root.querySelector('#copy-debrief-fallback')?.addEventListener('click', () => {
      const text = buildLocalDebriefText(lesson);
      navigator.clipboard?.writeText(text).then(() => showToast('Отчёт скопирован — вставляй в чат'));
    });

    root.querySelector('#finish-lesson-close')?.addEventListener('click', () => {
      focus = null;
      tab = 'today';
      render();
    });
    return;
  }

  // Advance step + persist progress
  root.querySelector('#lesson-next')?.addEventListener('click', async () => {
    const steps = lesson.body?.steps || [];
    focus.stepIdx += 1;
    focus.startedAt = Date.now();
    focus.listens = 0;
    focus.tapSet = new Set();
    focus.builtTiles = [];
    focus.revealedLines = new Set();
    focus.stepResult = null;
    if (focus.stepIdx >= steps.length) {
      await db.completeLesson(lesson);
    } else {
      await db.saveLessonProgress(lesson, focus.stepIdx);
    }
    await refreshSnap();
    render();
  });

  // Dialogue bubbles
  root.querySelectorAll('[data-toggle-line]').forEach(el => {
    el.addEventListener('click', () => {
      const idx = Number(el.dataset.toggleLine);
      if (focus.revealedLines.has(idx)) focus.revealedLines.delete(idx);
      else focus.revealedLines.add(idx);
      render();
    });
  });

  // Choice / listen_choice / dialogue options
  root.querySelectorAll('[data-pick-opt]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const idx = Number(btn.dataset.pickOpt);
      const isRight = idx === step.answerIndex;
      const verdict = isRight ? 'correct' : 'wrong';
      const userAnswer = step.options[idx];
      const expected = step.options[step.answerIndex];
      const rec = await db.recordAttempt({
        lessonId: lesson.id,
        stepId: step.id,
        kind: step.kind,
        promptSnapshot: { prompt: step.prompt, expected },
        answer: userAnswer,
        verdict,
        listens: focus.listens,
        ms: Date.now() - focus.startedAt,
      });
      if (!isRight) {
        await autoCreateCardFromMistake(lesson, step);
      } else if (step.audio) {
        speakFrench(step.audio);
      }
      focus.stepResult = { verdict, chosenIdx: idx, userAnswer, expected, attemptId: rec.id };
      await refreshSnap();
      render();
      root.querySelector('#lesson-next')?.focus();
    });
  });

  // Tap silent letters
  root.querySelectorAll('[data-tap-ch]').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.tapCh);
      if (focus.tapSet.has(idx)) focus.tapSet.delete(idx);
      else focus.tapSet.add(idx);
      render();
    });
  });

  // Tile build
  root.querySelectorAll('[data-add-tile]').forEach(btn => {
    btn.addEventListener('click', () => {
      focus.builtTiles.push(Number(btn.dataset.addTile));
      render();
    });
  });
  root.querySelectorAll('[data-remove-tile]').forEach(btn => {
    btn.addEventListener('click', () => {
      focus.builtTiles.splice(Number(btn.dataset.removeTile), 1);
      render();
    });
  });

  // Typed input & dictation + accent keypad
  const recallInput = root.querySelector('#recall-input');
  if (recallInput && !focus.stepResult) {
    recallInput.addEventListener('input', () => {
      applyDesktopPostfixShortcut(recallInput);
    });
    recallInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        root.querySelector('#lesson-check')?.click();
      }
    });
    root.querySelectorAll('[data-insert-char]').forEach(k => {
      k.addEventListener('click', () => insertCharAtCursor(recallInput, k.dataset.insertChar));
    });
  }

  // Check button (tap_silent, type_recall, dictation, tile_build)
  root.querySelector('#lesson-check')?.addEventListener('click', async () => {
    let verdict = 'wrong';
    let userAnswer = '';
    let expected = '';
    let diffHtml = null;

    if (step.kind === 'tap_silent') {
      const exp = new Set(step.silentIndices);
      const exact = focus.tapSet.size === exp.size && [...exp].every(i => focus.tapSet.has(i));
      verdict = exact ? 'correct' : 'wrong';
      const chars = Array.from(step.word);
      userAnswer = [...focus.tapSet].sort((a, b) => a - b).map(i => chars[i]).join(', ') || '(ничего)';
      expected = `${step.word} · немые: ${step.correctAnswer}`;
    } else if (step.kind === 'type_recall' || step.kind === 'dictation') {
      userAnswer = recallInput?.value || '';
      const graded = gradeFrenchInput(userAnswer, step.accepted);
      verdict = graded.verdict;
      expected = graded.matchedExpected;
      diffHtml = graded.diffHtml;
    } else if (step.kind === 'tile_build') {
      userAnswer = focus.builtTiles
        .map((ti, pos) => {
          const w = step.tiles[ti];
          return pos === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w;
        })
        .join(' ');
      const graded = gradeFrenchInput(userAnswer, step.accepted);
      verdict = graded.verdict;
      expected = graded.matchedExpected;
      diffHtml = graded.diffHtml;
    }

    const rec = await db.recordAttempt({
      lessonId: lesson.id,
      stepId: step.id,
      kind: step.kind,
      promptSnapshot: { prompt: step.prompt, expected },
      answer: userAnswer,
      verdict,
      listens: focus.listens,
      ms: Date.now() - focus.startedAt,
    });

    if (verdict === 'wrong') {
      await autoCreateCardFromMistake(lesson, step);
    }
    if (step.audio) speakFrench(step.audio);

    focus.stepResult = { verdict, userAnswer, expected, diffHtml, attemptId: rec.id };
    await refreshSnap();
    render();
    root.querySelector('#lesson-next')?.focus();
  });
}

// ---------------- FSRS ANKI REVIEW FOCUS MODE ----------------

function startReviewSession() {
  const daily = buildDailyQueue(snap.cards, snap.reviews, getLimits());
  focus = {
    mode: 'review',
    queueIds: daily.queue.map(c => c.id),
    doneCount: 0,
    passedCount: 0,
    revealed: false,
    suggestedRating: null,
    typedInput: '',
    typedGraded: null,
    tapSet: new Set(),
    cardStartedAt: Date.now(),
  };
  render();
}

function renderReviewFocus() {
  const total = focus.queueIds.length + focus.doneCount;
  const currentId = focus.queueIds[0];
  const card = currentId ? snap.cards.find(c => c.id === currentId) : null;

  if (!card) {
    const daily = buildDailyQueue(snap.cards, snap.reviews, getLimits());
    const forecast = buildForecast7Days(snap.cards);
    const tomorrow = forecast[1]?.count || 0;
    const phrase = getPhraseOfDay();
    const ret = focus.doneCount ? Math.round((focus.passedCount / focus.doneCount) * 100) : daily.retentionPct ?? 100;

    root.innerHTML = `
      <div class="focus-screen">
        <div class="focus-progress-thread"><div class="focus-progress-fill" style="width:100%"></div></div>
        <div class="focus-topbar">
          <button class="icon-btn" type="button" id="close-focus" aria-label="Закрыть">✕</button>
          <span class="subtle" style="font-size:0.84rem;">Готово</span>
          <span style="width:36px;"></span>
        </div>
        <div class="focus-body" style="justify-content:center;">
          <section class="folio folio-pad stack" style="text-align:center;padding:28px 24px;">
            <p class="page-meta">Сессия завершена</p>
            <h2 class="page-title">Сегодня: ${pluralCards(daily.reviewedToday)}, удержание ${ret}%</h2>
            <p class="hero-sub">Завтра ждут ${pluralCards(tomorrow)}.</p>
            <div class="well stack" style="gap:6px;margin-top:8px;">
              <div class="subtle" style="font-size:0.78rem;">Фраза дня</div>
              <div class="fr" style="font-size:1.25rem;font-weight:600;">${esc(phrase.fr)}</div>
              <div class="muted" style="font-size:0.86rem;">${esc(phrase.ru)}</div>
              ${speechSupported ? `<div style="margin-top:4px;"><button class="btn btn-audio btn-sm" type="button" data-speak="${esc(phrase.fr)}">▶ Послушать</button></div>` : ''}
            </div>
          </section>
        </div>
        <div class="focus-footer">
          <button class="btn btn-primary btn-full" type="button" id="close-focus-bottom">Вернуться</button>
        </div>
      </div>
    `;
    root.querySelector('#close-focus')?.addEventListener('click', () => { focus = null; render(); });
    root.querySelector('#close-focus-bottom')?.addEventListener('click', () => { focus = null; render(); });
    root.querySelectorAll('[data-speak]').forEach(b => b.addEventListener('click', () => speakFrench(b.dataset.speak)));
    return;
  }

  const pct = total ? Math.round((focus.doneCount / total) * 100) : 0;
  const previews = previewRatings(card);
  const needsTyping = (card.kind === 'ru_fr' || card.kind === 'cloze') && !focus.revealed;
  const isTapCard = card.kind === 'pronunciation' && card.front?.word && Array.isArray(card.front?.silentIndices);

  let frontHtml = '';
  if (card.kind === 'audio') {
    frontHtml = `
      <div class="subtle" style="font-size:0.84rem;">Только аудио</div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin:6px 0;">
        <button class="btn btn-primary" type="button" data-speak="${esc(card.tts_text)}" data-rate="0.94">▶ Прослушать</button>
        <button class="btn" type="button" data-speak="${esc(card.tts_text)}" data-rate="0.7">0.75×</button>
      </div>
    `;
  } else if (isTapCard) {
    const chars = Array.from(card.front.word);
    const silentSet = new Set(card.front.silentIndices);
    frontHtml = `
      <div class="subtle" style="font-size:0.84rem;">${esc(card.front.subtitle || 'Отметь немые буквы')}</div>
      <div class="word-tiles" style="justify-content:flex-start;padding:4px 0;">
        ${chars
          .map((ch, idx) => {
            const tapped = focus.tapSet.has(idx);
            let cls = 'letter-tile';
            if (focus.revealed) {
              if (silentSet.has(idx) && tapped) cls += ' is-right';
              else if (silentSet.has(idx) && !tapped) cls += ' is-missed';
              else if (!silentSet.has(idx) && tapped) cls += ' is-wrong';
            } else if (tapped) {
              cls += ' is-selected';
            }
            return `<button class="${cls}" type="button" data-srs-tap="${idx}" ${focus.revealed ? 'disabled' : ''}>${esc(ch)}</button>`;
          })
          .join('')}
      </div>
    `;
  } else {
    const isFrenchFront = card.kind === 'fr_ru' || card.kind === 'cloze' || card.kind === 'pronunciation';
    frontHtml = `
      <div class="subtle" style="font-size:0.84rem;">${esc(card.front?.subtitle || '')}</div>
      <div class="${isFrenchFront ? 'fr-hero' : 'hero-title'}">${esc(card.front?.primary || '')}</div>
      ${
        card.kind === 'fr_ru' && card.tts_text && speechSupported
          ? `<div><button class="btn btn-audio btn-sm" type="button" data-speak="${esc(card.tts_text)}">▶ Послушать</button></div>`
          : ''
      }
    `;
  }

  const inputAreaHtml = needsTyping
    ? `
      <div class="stack" style="gap:8px;margin-top:4px;">
        <input
          class="fr-input"
          id="srs-input"
          type="text"
          lang="fr"
          autocapitalize="off"
          autocorrect="off"
          spellcheck="false"
          autocomplete="off"
          placeholder="${card.kind === 'cloze' ? 'Введи пропущенное слово…' : 'Введи по-французски…'}"
          value="${esc(focus.typedInput)}"
        />
        ${accentBarHtml()}
      </div>
    `
    : '';

  const answerHtml = focus.revealed
    ? `
      <div class="srs-answer">
        ${
          focus.typedGraded
            ? `<div class="verdict-card ${focus.typedGraded.verdict === 'correct' ? 'verdict-correct' : focus.typedGraded.verdict === 'near' ? 'verdict-near' : 'verdict-wrong'}">
                 <div style="font-size:0.82rem;font-weight:650;">
                   ${focus.typedGraded.verdict === 'correct' ? 'Точно' : focus.typedGraded.verdict === 'near' ? 'Почти (акцент)' : 'Есть расхождение'}
                 </div>
                 ${focus.typedGraded.verdict !== 'correct' && focus.typedInput ? `<div class="muted" style="font-size:0.84rem;">Ты написал: ${esc(focus.typedInput)}</div>` : ''}
                 <div class="fr" style="font-size:1.15rem;font-weight:600;">${focus.typedGraded.diffHtml}</div>
               </div>`
            : ''
        }
        <div class="row-between">
          <div class="${card.kind === 'fr_ru' ? 'hero-title' : 'fr-hero'}" style="font-size:1.45rem;">${esc(card.back?.primary || '')}</div>
          ${card.tts_text && speechSupported ? `<button class="btn btn-audio btn-sm" type="button" data-speak="${esc(card.tts_text)}">▶</button>` : ''}
        </div>
        ${card.back?.note ? `<div class="muted" style="font-size:0.9rem;">${esc(card.back.note)}</div>` : ''}
      </div>
    `
    : '';

  const footerHtml = focus.revealed
    ? `
      <div class="rating-bar">
        ${[
          [1, 'Снова'],
          [2, 'Трудно'],
          [3, 'Хорошо'],
          [4, 'Легко'],
        ]
          .map(
            ([r, lbl]) => `
              <button class="rate-btn ${focus.suggestedRating === r ? 'is-suggested' : ''}" type="button" data-rate="${r}">
                <span class="rate-interval">${esc(previews[r].label)}</span>
                <span class="rate-label">${lbl}</span>
              </button>
            `,
          )
          .join('')}
      </div>
    `
    : `<button class="btn btn-primary btn-full" type="button" id="srs-reveal">${needsTyping || isTapCard ? 'Проверить' : 'Показать ответ'}</button>`;

  root.innerHTML = `
    <div class="focus-screen">
      <div class="focus-progress-thread"><div class="focus-progress-fill" style="width:${pct}%"></div></div>
      <div class="focus-topbar">
        <button class="icon-btn" type="button" id="close-focus" aria-label="Закрыть">✕</button>
        <span class="subtle" style="font-size:0.84rem;">Осталось ${focus.queueIds.length}</span>
        <button class="btn btn-sm" type="button" id="ask-from-srs">? Тутору</button>
      </div>
      <div class="focus-body">
        <div class="srs-card" id="srs-card-surface">
          ${frontHtml}
          ${inputAreaHtml}
          ${answerHtml}
        </div>
      </div>
      <div class="focus-footer">${footerHtml}</div>
    </div>
  `;

  bindReviewFocusEvents(card, previews, needsTyping, isTapCard);
}

function bindReviewFocusEvents(card, previews, needsTyping, isTapCard) {
  root.querySelector('#close-focus')?.addEventListener('click', () => {
    focus = null;
    render();
  });

  root.querySelectorAll('[data-speak]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      speakFrench(btn.dataset.speak, parseFloat(btn.dataset.rate || '0.94'));
    });
  });

  root.querySelector('#ask-from-srs')?.addEventListener('click', () => {
    sheet = {
      type: 'ask',
      lessonId: null,
      stepId: card.id,
      context: {
        cardKind: card.kind,
        prompt: card.front?.primary || '',
        expected: card.back?.primary || '',
        userAnswer: focus.typedInput || '',
      },
    };
    renderSheet();
  });

  const srsInput = root.querySelector('#srs-input');
  if (srsInput) {
    srsInput.addEventListener('input', () => {
      applyDesktopPostfixShortcut(srsInput);
      focus.typedInput = srsInput.value;
    });
    srsInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        root.querySelector('#srs-reveal')?.click();
      }
    });
    root.querySelectorAll('[data-insert-char]').forEach(k => {
      k.addEventListener('click', () => {
        insertCharAtCursor(srsInput, k.dataset.insertChar);
        focus.typedInput = srsInput.value;
      });
    });
  }

  root.querySelectorAll('[data-srs-tap]').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.srsTap);
      if (focus.tapSet.has(idx)) focus.tapSet.delete(idx);
      else focus.tapSet.add(idx);
      render();
    });
  });

  const reveal = () => {
    if (focus.revealed) return;
    focus.revealed = true;
    if (needsTyping) {
      const accepted = card.front?.accepted || [card.back?.primary || ''];
      const graded = gradeFrenchInput(focus.typedInput, accepted);
      focus.typedGraded = graded;
      focus.suggestedRating = graded.verdict === 'correct' ? 3 : graded.verdict === 'near' ? 2 : 1;
    } else if (isTapCard) {
      const exp = new Set(card.front.silentIndices);
      const exact = focus.tapSet.size === exp.size && [...exp].every(i => focus.tapSet.has(i));
      focus.suggestedRating = exact ? 3 : 1;
    }
    if (card.tts_text) speakFrench(card.tts_text);
    render();
  };

  root.querySelector('#srs-reveal')?.addEventListener('click', reveal);

  if (!needsTyping && !isTapCard && !focus.revealed) {
    root.querySelector('#srs-card-surface')?.addEventListener('click', e => {
      if (e.target.closest('button')) return;
      reveal();
    });
  }

  root.querySelectorAll('[data-rate]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const rating = Number(btn.dataset.rate);
      const outcome = previews[rating];
      const ms = Date.now() - focus.cardStartedAt;
      const cardBefore = { ...card };
      const { reviewRecord } = await db.submitReview(card, outcome, ms);

      focus.queueIds.shift();
      if (rating === 1) {
        focus.queueIds.splice(Math.min(2, focus.queueIds.length), 0, card.id);
      } else {
        focus.doneCount += 1;
        focus.passedCount += 1;
      }

      focus.revealed = false;
      focus.suggestedRating = null;
      focus.typedInput = '';
      focus.typedGraded = null;
      focus.tapSet = new Set();
      focus.cardStartedAt = Date.now();

      await refreshSnap();
      render();

      lastReviewUndo = { cardBefore, reviewId: reviewRecord.id, cardId: card.id, wasAgain: rating === 1 };
      showToast(
        `Записано · следующий раз ${outcome.label}`,
        'Отменить',
        async () => {
          if (!lastReviewUndo) return;
          const undo = lastReviewUndo;
          lastReviewUndo = null;
          await db.undoReview(undo.cardBefore, undo.reviewId);
          if (focus && focus.mode === 'review') {
            focus.queueIds = focus.queueIds.filter(id => id !== undo.cardId);
            focus.queueIds.unshift(undo.cardId);
            if (!undo.wasAgain) {
              focus.doneCount = Math.max(0, focus.doneCount - 1);
              focus.passedCount = Math.max(0, focus.passedCount - 1);
            }
          }
          await refreshSnap();
          render();
          showToast('Оценка отменена');
        },
        5000,
      );
    });
  });
}

// ---------------- BOTTOM SHEETS ----------------

function renderSheet() {
  if (!sheet) {
    sheetRoot.innerHTML = '';
    return;
  }

  if (sheet.type === 'ask') {
    const ctx = sheet.context || {};
    sheetRoot.innerHTML = `
      <div class="sheet-backdrop" id="sheet-bg">
        <div class="modal-sheet">
          <div class="row-between">
            <strong>Спросить тутора</strong>
            <button class="icon-btn" type="button" id="sheet-close" aria-label="Закрыть">✕</button>
          </div>
          ${
            ctx.prompt || ctx.expected
              ? `<div class="well" style="font-size:0.84rem;">
                   <div>${esc(ctx.prompt || '')}</div>
                   ${ctx.userAnswer ? `<div class="muted" style="margin-top:4px;">Твой ответ: <strong>${esc(ctx.userAnswer)}</strong></div>` : ''}
                   ${ctx.expected ? `<div class="muted">Верно: <span class="fr">${esc(ctx.expected)}</span></div>` : ''}
                 </div>`
              : ''
          }
          <div class="quick-chips">
            <button class="quick-chip" type="button" data-qchip="Почему именно так?">Почему так?</button>
            <button class="quick-chip" type="button" data-qchip="А если поменять число или род?">Другой род/число?</button>
            <button class="quick-chip" type="button" data-qchip="Как это звучит в живой речи?">В живой речи?</button>
          </div>
          <form id="ask-sheet-form" class="stack" style="gap:10px;">
            <textarea class="ui-input" id="ask-text" rows="3" placeholder="Напиши вопрос — разберём на разборе в чате…" required></textarea>
            <button class="btn btn-primary btn-full" type="submit">Сохранить вопрос</button>
          </form>
        </div>
      </div>
    `;

    sheetRoot.querySelectorAll('[data-qchip]').forEach(btn => {
      btn.addEventListener('click', () => {
        const ta = sheetRoot.querySelector('#ask-text');
        ta.value = ta.value ? `${ta.value} ${btn.dataset.qchip}` : btn.dataset.qchip;
        ta.focus();
      });
    });

    sheetRoot.querySelector('#ask-sheet-form')?.addEventListener('submit', async e => {
      e.preventDefault();
      const text = sheetRoot.querySelector('#ask-text').value.trim();
      if (!text) return;
      await db.askTutor({
        lessonId: sheet.lessonId,
        stepId: sheet.stepId,
        attemptId: sheet.attemptId,
        context: sheet.context,
        text,
      });
      sheet = null;
      await refreshSnap();
      renderSheet();
      showToast('Вопрос сохранён для разбора');
    });
  } else if (sheet.type === 'add_card') {
    sheetRoot.innerHTML = `
      <div class="sheet-backdrop" id="sheet-bg">
        <div class="modal-sheet">
          <div class="row-between">
            <strong>Новая карточка Anki</strong>
            <button class="icon-btn" type="button" id="sheet-close" aria-label="Закрыть">✕</button>
          </div>
          <form id="add-card-form" class="stack" style="gap:10px;">
            <select class="ui-input" id="nc-kind">
              <option value="fr_ru">FR → RU (узнавание)</option>
              <option value="ru_fr">RU → FR (ввод с акцентами)</option>
              <option value="audio">Только аудио</option>
              <option value="cloze">Пропуск (cloze)</option>
            </select>
            <input class="ui-input" id="nc-front" required placeholder="Лицевая сторона (фраза или вопрос)" />
            <input class="ui-input" id="nc-back" required placeholder="Ответ / перевод" />
            <input class="ui-input" id="nc-note" placeholder="Короткая заметка (необязательно)" />
            <input class="ui-input" id="nc-tts" placeholder="Текст для озвучки fr-FR (если отличается)" />
            <input class="ui-input" id="nc-tags" placeholder="Теги через запятую (например: A1, кафе)" value="A1" />
            <button class="btn btn-primary btn-full" type="submit">Добавить в колоду</button>
          </form>
        </div>
      </div>
    `;

    sheetRoot.querySelector('#add-card-form')?.addEventListener('submit', async e => {
      e.preventDefault();
      const kind = sheetRoot.querySelector('#nc-kind').value;
      const frontText = sheetRoot.querySelector('#nc-front').value.trim();
      const backText = sheetRoot.querySelector('#nc-back').value.trim();
      const note = sheetRoot.querySelector('#nc-note').value.trim();
      const ttsRaw = sheetRoot.querySelector('#nc-tts').value.trim();
      const tags = sheetRoot
        .querySelector('#nc-tags')
        .value.split(',')
        .map(x => x.trim())
        .filter(Boolean);
      const tts = ttsRaw || (kind === 'ru_fr' ? backText : frontText);
      const { created } = await db.addCard({
        card_key: makeCardKey(kind, frontText),
        kind,
        front: { primary: frontText, subtitle: '', accepted: kind === 'ru_fr' || kind === 'cloze' ? [backText] : undefined },
        back: { primary: backText, note },
        tts_text: tts,
        tags,
        source: 'manual',
      });
      sheet = null;
      await refreshSnap();
      renderSheet();
      render();
      showToast(created ? 'Карточка добавлена' : 'Такая карточка уже есть');
    });
  } else if (sheet.type === 'settings') {
    const limits = getLimits();
    sheetRoot.innerHTML = `
      <div class="sheet-backdrop" id="sheet-bg">
        <div class="modal-sheet">
          <div class="row-between">
            <strong>Настройки</strong>
            <button class="icon-btn" type="button" id="sheet-close" aria-label="Закрыть">✕</button>
          </div>
          <div class="well stack" style="gap:4px;font-size:0.86rem;">
            <div><strong>Хранилище:</strong> ${snap.mode === 'cloud' ? `Supabase (${esc(snap.userEmail)})` : 'Локально (IndexedDB)'}</div>
            <div class="muted">${snap.mode === 'cloud' ? 'Синхронизируется между телефоном, ноутбуком и тутором.' : 'Укажи SUPABASE_URL и SUPABASE_ANON_KEY в src/config.js для облачной синхронизации.'}</div>
          </div>
          <form id="limits-form" class="stack" style="gap:10px;">
            <label class="stack" style="gap:4px;font-size:0.86rem;">
              <span>Новых карточек в день</span>
              <input class="ui-input" id="lim-new" type="number" min="1" max="50" value="${limits.newPerDay}" />
            </label>
            <label class="stack" style="gap:4px;font-size:0.86rem;">
              <span>Максимум повторений в день</span>
              <input class="ui-input" id="lim-rev" type="number" min="10" max="400" value="${limits.reviewsPerDay}" />
            </label>
            <button class="btn btn-primary btn-full" type="submit">Сохранить лимиты</button>
          </form>
          ${
            snap.mode === 'cloud'
              ? `<form id="password-form" class="stack" style="gap:8px;padding-top:12px;border-top:1px solid var(--hairline);">
                   <span style="font-size:0.86rem;font-weight:600;">Пароль для iPhone PWA / Face ID</span>
                   <input class="ui-input" id="new-pass" type="password" minlength="8" required placeholder="Новый пароль (от 8 символов)" autocomplete="new-password" />
                   <button class="btn btn-sm" type="submit">Сохранить пароль</button>
                 </form>`
              : ''
          }
          <div class="row-between">
            <button class="btn btn-sm" type="button" id="settings-theme">Переключить тему</button>
            ${snap.mode === 'cloud' ? '<button class="btn btn-sm" type="button" id="settings-signout">Выйти</button>' : ''}
          </div>
        </div>
      </div>
    `;

    sheetRoot.querySelector('#password-form')?.addEventListener('submit', async e => {
      e.preventDefault();
      const pw = sheetRoot.querySelector('#new-pass').value;
      if (pw.length < 8) return;
      try {
        await db.updatePassword(pw);
        sheetRoot.querySelector('#new-pass').value = '';
        showToast('Пароль сохранён — можно входить в iPhone PWA');
      } catch (err) {
        showToast(err?.message || 'Ошибка сохранения пароля');
      }
    });

    sheetRoot.querySelector('#limits-form')?.addEventListener('submit', async e => {
      e.preventDefault();
      await db.setMeta('newPerDay', Number(sheetRoot.querySelector('#lim-new').value) || 8);
      await db.setMeta('reviewsPerDay', Number(sheetRoot.querySelector('#lim-rev').value) || 120);
      sheet = null;
      await refreshSnap();
      renderSheet();
      render();
      showToast('Лимиты обновлены');
    });

    sheetRoot.querySelector('#settings-theme')?.addEventListener('click', toggleTheme);
    sheetRoot.querySelector('#settings-signout')?.addEventListener('click', async () => {
      sheet = null;
      renderSheet();
      await db.signOut();
      await refreshAndRender();
    });
  }

  sheetRoot.querySelector('#sheet-close')?.addEventListener('click', () => {
    sheet = null;
    renderSheet();
  });
  sheetRoot.querySelector('#sheet-bg')?.addEventListener('click', e => {
    if (e.target.id === 'sheet-bg') {
      sheet = null;
      renderSheet();
    }
  });
}

function buildLocalDebriefText(lesson) {
  const attempts = snap.attempts.filter(a => a.lesson_id === lesson.id);
  const qs = snap.questions.filter(q => q.lesson_id === lesson.id && q.status === 'open');
  const wrong = attempts.filter(a => a.verdict !== 'correct');
  const lines = [
    `Закончил урок «${lesson.title}» (${lesson.slug}).`,
    `Попыток: ${attempts.length}, с ошибками/акцентами: ${wrong.length}.`,
  ];
  if (wrong.length) {
    lines.push('', 'Где запнулся:');
    wrong.forEach(w => lines.push(`- ${w.prompt_snapshot?.prompt || w.step_id}: ответ «${w.answer}» (${w.verdict})`));
  }
  if (qs.length) {
    lines.push('', 'Вопросы:');
    qs.forEach((q, i) => lines.push(`${i + 1}. ${q.text}`));
  }
  lines.push('', 'Давай обсудим урок по socratic-tutor.');
  return lines.join('\n');
}

// ---------------- MAIN RENDER ----------------

function render() {
  if (!snap) return;

  if (snap.mode === 'auth_required') {
    renderAuthView();
    return;
  }

  if (focus) {
    if (focus.mode === 'lesson') renderLessonFocus();
    else renderReviewFocus();
    renderSheet();
    return;
  }

  const sync = syncStatusMeta();
  const bodyHtml = tab === 'today' ? renderTodayTab() : tab === 'cards' ? renderCardsTab() : renderPathTab();

  const navItems = [
    ['today', 'Сегодня'],
    ['cards', 'Карточки'],
    ['path', 'Путь'],
  ];

  root.innerHTML = `
    <div class="shell">
      <aside class="sidebar">
        <div>
          <div class="wordmark">
            <span class="wordmark-fr">Français</span>
            <span class="sync-dot ${sync.cls}" title="${esc(sync.label)}"></span>
          </div>
          <nav class="sidebar-nav" aria-label="Разделы">
            ${navItems
              .map(
                ([id, label]) => `
                  <button class="nav-item ${tab === id ? 'is-active' : ''}" type="button" data-nav="${id}">
                    ${iconSvg(id)}<span>${label}</span>
                  </button>
                `,
              )
              .join('')}
          </nav>
        </div>
        <div class="stack" style="gap:6px;">
          <div class="subtle" style="font-size:0.78rem;padding:0 10px;">${esc(sync.label)}</div>
          <button class="btn btn-ghost btn-sm" type="button" id="sidebar-theme" style="justify-content:flex-start;">Тема: ${document.documentElement.dataset.theme === 'dark' ? 'Тёмная' : 'Светлая'}</button>
        </div>
      </aside>

      <main class="main-col ${tab === 'path' ? 'is-wide' : ''}">
        <header class="mobile-header">
          <div class="wordmark">
            <span class="wordmark-fr">Français</span>
            <span class="sync-dot ${sync.cls}" title="${esc(sync.label)}"></span>
          </div>
          <button class="icon-btn" type="button" id="mobile-theme" aria-label="Тема">◐</button>
        </header>
        ${bodyHtml}
      </main>

      <nav class="bottom-nav" aria-label="Навигация">
        ${navItems
          .map(
            ([id, label]) => `
              <button class="nav-item ${tab === id ? 'is-active' : ''}" type="button" data-nav="${id}">
                ${iconSvg(id)}<span>${label}</span>
              </button>
            `,
          )
          .join('')}
      </nav>
    </div>
  `;

  bindMainEvents();
  renderSheet();
}

function bindMainEvents() {
  root.querySelectorAll('[data-nav]').forEach(btn => {
    btn.addEventListener('click', () => {
      tab = btn.dataset.nav;
      localStorage.setItem('fr-v2-tab', tab);
      render();
      window.scrollTo({ top: 0 });
    });
  });

  root.querySelector('#mobile-theme')?.addEventListener('click', toggleTheme);
  root.querySelector('#sidebar-theme')?.addEventListener('click', toggleTheme);

  root.querySelector('#start-review-hero')?.addEventListener('click', startReviewSession);
  root.querySelector('#start-review-cards')?.addEventListener('click', startReviewSession);

  root.querySelectorAll('[data-start-lesson]').forEach(btn => {
    btn.addEventListener('click', () => startLesson(btn.dataset.startLesson));
  });

  root.querySelectorAll('[data-restart-lesson]').forEach(btn => {
    btn.addEventListener('click', () => startLesson(btn.dataset.restartLesson, { restart: true }));
  });

  root.querySelector('#copy-local-debrief')?.addEventListener('click', () => {
    const pending = snap.lessons.find(l => l.status === 'completed' && !l.debriefed_at);
    if (!pending) return;
    navigator.clipboard?.writeText(buildLocalDebriefText(pending)).then(() => showToast('Отчёт скопирован'));
  });

  root.querySelectorAll('[data-speak]').forEach(btn => {
    btn.addEventListener('click', () => speakFrench(btn.dataset.speak, parseFloat(btn.dataset.rate || '0.94')));
  });

  // Path tab: CEFR branch switcher, skill route selection & debrief expand
  root.querySelectorAll('[data-select-branch]').forEach(btn => {
    btn.addEventListener('click', () => {
      selectedBranch = btn.dataset.selectBranch;
      localStorage.setItem('fr-v2-branch', selectedBranch);
      const firstInBranch = snap.skills.find(s => s.branch === selectedBranch);
      if (firstInBranch) {
        selectedSkillId = firstInBranch.id;
        localStorage.setItem('fr-v2-skill', selectedSkillId);
        mobileSkillOpen = true;
      }
      render();
    });
  });

  root.querySelectorAll('[data-select-skill]').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.selectSkill;
      if (id === selectedSkillId) {
        mobileSkillOpen = !mobileSkillOpen;
      } else {
        selectedSkillId = id;
        localStorage.setItem('fr-v2-skill', selectedSkillId);
        mobileSkillOpen = true;
      }
      render();
    });
  });

  root.querySelectorAll('[data-toggle-debrief]').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.toggleDebrief;
      if (openDebriefIds.has(id)) openDebriefIds.delete(id);
      else openDebriefIds.add(id);
      render();
    });
  });

  // Cards tab: tag filters & search
  root.querySelectorAll('[data-card-tag]').forEach(btn => {
    btn.addEventListener('click', () => {
      cardFilterTag = btn.dataset.cardTag;
      render();
    });
  });

  root.querySelector('#card-search')?.addEventListener('input', e => {
    cardSearch = e.target.value;
    render();
    const inp = root.querySelector('#card-search');
    if (inp) {
      inp.focus();
      inp.setSelectionRange(cardSearch.length, cardSearch.length);
    }
  });

  root.querySelector('#open-add-card')?.addEventListener('click', () => {
    sheet = { type: 'add_card' };
    renderSheet();
  });

  root.querySelector('#open-settings')?.addEventListener('click', () => {
    sheet = { type: 'settings' };
    renderSheet();
  });
}

// Desktop keyboard shortcuts inside FSRS review
document.addEventListener('keydown', e => {
  if (!focus || focus.mode !== 'review' || sheet) return;
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  if (e.code === 'Space' && !focus.revealed) {
    e.preventDefault();
    root.querySelector('#srs-reveal')?.click();
  } else if (focus.revealed && ['1', '2', '3', '4'].includes(e.key)) {
    root.querySelector(`[data-rate="${e.key}"]`)?.click();
  }
});

async function refreshSnap() {
  snap = await db.getSnapshot();
}

async function refreshAndRender() {
  await refreshSnap();
  render();
}

async function boot() {
  initTheme();
  await db.init();
  await refreshAndRender();
  db.onChange(() => {
    refreshSnap().then(() => {
      if (!focus) render();
    });
  });
  // Load ts-fsrs in the background so first paint is never blocked on external CDN
  initFsrs().catch(() => {});
}

boot();
