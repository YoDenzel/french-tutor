import { CONFIG, isSupabaseConfigured } from './config.js';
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
const openSkillIds = new Set(['a1-reading']);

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

function iconSvg(name) {
  if (name === 'today') {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 15"/></svg>';
  }
  if (name === 'cards') {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="6" width="16" height="14" rx="2.5"/><path d="M8 3h8"/></svg>';
  }
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19h16"/><path d="M7 15l4-5 4 3 4-7"/></svg>';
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
          <button class="quick-chip" type="button" data-auth-method="link" style="${!isPass ? 'background:var(--cobalt-soft);color:var(--cobalt);font-weight:650;' : ''}">Ссылка на почту</button>
          <button class="quick-chip" type="button" data-auth-method="password" style="${isPass ? 'background:var(--cobalt-soft);color:var(--cobalt);font-weight:650;' : ''}">Пароль (iPhone PWA)</button>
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
                 <p class="subtle" style="margin:0;font-size:0.78rem;">Если пароль ещё не задан — войди по ссылке на почту и задай его в «Путь → Настройки».</p>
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

// ---------------- MAIN TABS ----------------

function renderTodayTab() {
  const daily = buildDailyQueue(snap.cards, snap.reviews, getLimits());
  const week = buildWeekActivity(snap.reviews, snap.attempts);
  const pendingDebrief = snap.lessons.find(l => l.status === 'completed' && !l.debriefed_at);
  const latestDebriefed = snap.lessons
    .filter(l => l.debriefed_at)
    .sort((a, b) => new Date(b.debriefed_at) - new Date(a.debriefed_at))[0];
  const recommendedLesson =
    snap.lessons.find(l => l.status === 'recommended') ||
    snap.lessons.find(l => l.status === 'active') ||
    snap.lessons.find(l => l.status === 'available');
  const openQuestions = snap.questions.filter(q => q.status === 'open');

  // Primary CTA: reviews due first if any, otherwise recommended lesson
  let heroHtml = '';
  if (daily.totalPending > 0) {
    const mins = Math.max(2, Math.round(daily.totalPending * 0.35));
    heroHtml = `
      <section class="sheet hero-action">
        <div class="hero-kicker">Главное на сегодня</div>
        <h2 class="hero-title">Повторить ${daily.totalPending} карточек · ~${mins} мин</h2>
        <p class="hero-sub">
          ${daily.dueCount ? `${daily.dueCount} на повторение` : 'Очередь повторения пуста'}${daily.newCount ? ` · ${daily.newCount} новых` : ''}.
        </p>
        <button class="btn btn-primary btn-full" type="button" id="start-review-hero">Начать повторение</button>
      </section>
    `;
  } else if (recommendedLesson) {
    heroHtml = `
      <section class="sheet hero-action">
        <div class="hero-kicker">Главное на сегодня</div>
        <h2 class="hero-title">${esc(recommendedLesson.title)}</h2>
        <p class="hero-sub">${esc(recommendedLesson.subtitle)} · ~${recommendedLesson.duration_min} мин</p>
        <button class="btn btn-primary btn-full" type="button" data-start-lesson="${esc(recommendedLesson.id)}">Начать урок</button>
      </section>
    `;
  } else {
    const phrase = getPhraseOfDay();
    heroHtml = `
      <section class="sheet hero-action">
        <div class="hero-kicker">На сегодня всё</div>
        <div class="fr-hero">${esc(phrase.fr)}</div>
        <p class="hero-sub">${esc(phrase.ru)}</p>
        ${speechSupported ? `<div><button class="btn btn-audio" type="button" data-speak="${esc(phrase.fr)}">▶ Послушать</button></div>` : ''}
      </section>
    `;
  }

  // Tutor debrief status card
  let tutorCardHtml = '';
  if (pendingDebrief) {
    const qNote = openQuestions.length ? ` и ${openQuestions.length} открытых вопроса` : '';
    tutorCardHtml = `
      <section class="sheet stack" style="gap:10px;">
        <div class="row-between">
          <span class="pill pill-ochre">Ждёт разбора у тутора</span>
          ${snap.mode === 'local' ? '<button class="btn btn-sm" type="button" id="copy-local-debrief">Скопировать в чат</button>' : ''}
        </div>
        <div>
          <div style="font-weight:650;">«${esc(pendingDebrief.title)}» завершён</div>
          <p class="hero-sub" style="margin-top:4px;">
            ${
              snap.mode === 'cloud'
                ? `Напиши в чате <strong>«обсудим урок»</strong> — тутор сам увидит твои попытки${qNote}.`
                : `Пока Supabase не подключён, скопируй сводку и вставь в чат (или подключи БД для автосинка).`
            }
          </p>
        </div>
      </section>
    `;
  } else if (latestDebriefed) {
    tutorCardHtml = `
      <section class="sheet stack" style="gap:8px;">
        <span class="pill pill-sage" style="align-self:flex-start;">Тутор разобрал урок</span>
        <div style="font-weight:650;">${esc(latestDebriefed.title)}</div>
        <p class="hero-sub">${esc(latestDebriefed.debrief_md || 'Разбор завершён, прогресс и карточки обновлены.')}</p>
      </section>
    `;
  } else if (openQuestions.length) {
    tutorCardHtml = `
      <section class="sheet stack" style="gap:8px;">
        <span class="pill pill-cobalt" style="align-self:flex-start;">Вопросы тутору · ${openQuestions.length}</span>
        ${openQuestions
          .slice(0, 3)
          .map(q => `<div class="well" style="font-size:0.88rem;">${esc(q.text)}</div>`)
          .join('')}
      </section>
    `;
  }

  // Secondary recommended lesson card (if hero was Reviews)
  const secondaryLessonHtml =
    daily.totalPending > 0 && recommendedLesson
      ? `
        <section class="sheet row-between" style="flex-wrap:wrap;">
          <div style="flex:1;min-width:200px;">
            <div class="subtle" style="font-size:0.78rem;font-weight:600;">Рекомендованный урок</div>
            <div style="font-weight:650;margin-top:2px;">${esc(recommendedLesson.title)}</div>
            <div class="muted" style="font-size:0.84rem;">~${recommendedLesson.duration_min} мин · ${recommendedLesson.body?.steps?.length || 0} шагов</div>
          </div>
          <button class="btn btn-sm" type="button" data-start-lesson="${esc(recommendedLesson.id)}">Открыть →</button>
        </section>
      `
      : '';

  const weekHtml = `
    <section class="sheet stack" style="gap:10px;">
      <div class="row-between">
        <span style="font-size:0.86rem;font-weight:650;">Ритм недели</span>
        <span class="subtle" style="font-size:0.8rem;">Сегодня: ${daily.reviewedToday} карт.</span>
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
    <div>
      <p class="today-greeting">Bonjour, ${esc(CONFIG.LEARNER_NAME)}</p>
      <h1 class="today-h1">Сегодня</h1>
    </div>
    ${heroHtml}
    ${tutorCardHtml}
    ${secondaryLessonHtml}
    ${weekHtml}
  `;
}

function renderCardsTab() {
  const daily = buildDailyQueue(snap.cards, snap.reviews, getLimits());
  const forecast = buildForecast7Days(snap.cards);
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
    <div class="row-between">
      <div>
        <h1 class="today-h1">Карточки</h1>
        <p class="hero-sub">FSRS · целевое удержание ${Math.round(CONFIG.TARGET_RETENTION * 100)}%</p>
      </div>
      <button class="btn btn-sm" type="button" id="open-add-card">+ Карточка</button>
    </div>

    <section class="sheet hero-action">
      <div class="row-between">
        <div>
          <div class="hero-kicker">Очередь сейчас</div>
          <div class="hero-title" style="margin-top:2px;">
            ${daily.totalPending ? `${daily.totalPending} к повторению` : 'Очередь пуста'}
          </div>
          <div class="hero-sub">
            Повторений: ${daily.dueCount} · Новых: ${daily.newCount} (лимит ${getLimits().newPerDay}/день)
          </div>
        </div>
        ${
          daily.totalPending
            ? '<button class="btn btn-primary" type="button" id="start-review-cards">Повторить</button>'
            : '<span class="pill pill-sage">Готово</span>'
        }
      </div>
    </section>

    <section class="sheet">
      <div class="row-between">
        <span style="font-weight:650;font-size:0.92rem;">Прогноз на 7 дней</span>
        <span class="subtle" style="font-size:0.8rem;">Всего карточек: ${snap.cards.length}</span>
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
    </section>

    <section class="sheet stack">
      <input class="ui-input" id="card-search" type="search" placeholder="Поиск по карточкам…" value="${esc(cardSearch)}" />
      <div class="quick-chips">
        <button class="quick-chip" type="button" data-card-tag="all" style="${cardFilterTag === 'all' ? 'background:var(--cobalt-soft);color:var(--cobalt);font-weight:650;' : ''}">Все (${snap.cards.length})</button>
        ${allTags
          .map(
            t =>
              `<button class="quick-chip" type="button" data-card-tag="${esc(t)}" style="${cardFilterTag === t ? 'background:var(--cobalt-soft);color:var(--cobalt);font-weight:650;' : ''}">${esc(t)}</button>`,
          )
          .join('')}
      </div>
      <div class="stack" style="gap:8px;">
        ${
          filtered.length
            ? filtered
                .map(c => {
                  const isDue = Number(c.state) === 0 || new Date(c.due) <= new Date();
                  return `
                    <div class="card-row">
                      <div style="min-width:0;">
                        <div class="card-row-fr">${esc(c.front?.primary || c.tts_text)}</div>
                        <div class="card-row-sub">${esc(kindNames[c.kind] || c.kind)} · ${c.reps ? `повторений: ${c.reps}` : 'новая'}</div>
                      </div>
                      <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                        ${c.tts_text && speechSupported ? `<button class="icon-btn" type="button" data-speak="${esc(c.tts_text)}" aria-label="Послушать">▶</button>` : ''}
                        <span class="pill ${isDue ? 'pill-cobalt' : ''}">${isDue ? 'пора' : 'позже'}</span>
                      </div>
                    </div>
                  `;
                })
                .join('')
            : '<p class="muted" style="margin:6px 0;">Ничего не найдено.</p>'
        }
      </div>
    </section>
  `;
}

function renderPathTab() {
  const byBranch = new Map();
  for (const s of snap.skills) {
    if (!byBranch.has(s.branch)) {
      byBranch.set(s.branch, { code: s.branch, title: s.branch_title, items: [] });
    }
    byBranch.get(s.branch).items.push(s);
  }

  const branchesHtml = Array.from(byBranch.values())
    .map(b => {
      const doneCount = b.items.filter(s => s.level >= s.target).length;
      return `
        <section class="sheet">
          <div class="path-branch-head">
            <h2 style="margin:0;font-size:1.08rem;font-weight:700;">${esc(b.title)}</h2>
            <span class="subtle" style="font-size:0.82rem;">${doneCount}/${b.items.length} закрыто</span>
          </div>
          <div class="path-timeline">
            ${b.items
              .map(s => {
                const isOpen = openSkillIds.has(s.id);
                const levelText = LEVEL_WORDS[s.level] || '';
                const pillCls = s.level >= s.target ? 'pill-sage' : s.level >= 2 ? 'pill-cobalt' : '';
                return `
                  <div class="skill-node ${isOpen ? 'is-open' : ''}">
                    <button class="skill-node-btn" type="button" data-toggle-skill="${esc(s.id)}">
                      <span style="font-weight:600;">${s.sort_order}. ${esc(s.title)}</span>
                      <span class="pill ${pillCls}">${esc(levelText)}</span>
                    </button>
                    <div class="skill-node-body">
                      ${
                        s.gaps?.length
                          ? `<div style="margin-bottom:8px;"><strong>Над чем работаем:</strong><ul>${s.gaps.map(g => `<li>${esc(g)}</li>`).join('')}</ul></div>`
                          : ''
                      }
                      <div><strong>Программа темы:</strong><ul>${(s.syllabus || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>
        </section>
      `;
    })
    .join('');

  const lessonsListHtml = `
    <section class="sheet stack" style="gap:10px;">
      <h2 style="margin:0;font-size:1.05rem;font-weight:700;">Уроки и разборы</h2>
      ${snap.lessons
        .map(l => {
          const badge =
            l.debriefed_at
              ? '<span class="pill pill-sage">Разобран</span>'
              : l.status === 'completed'
                ? '<span class="pill pill-ochre">Ждёт разбора</span>'
                : l.status === 'recommended'
                  ? '<span class="pill pill-cobalt">Следующий</span>'
                  : '<span class="pill">Доступен</span>';
          return `
            <div class="card-row">
              <div style="min-width:0;">
                <div style="font-weight:600;">${l.sort_order}. ${esc(l.title)}</div>
                <div class="card-row-sub">${esc(l.subtitle)}</div>
              </div>
              <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
                ${badge}
                <button class="btn btn-sm" type="button" data-start-lesson="${esc(l.id)}">Открыть</button>
              </div>
            </div>
          `;
        })
        .join('')}
    </section>
  `;

  const answeredQs = snap.questions.filter(q => q.status === 'answered');
  const qaHtml = answeredQs.length
    ? `
      <section class="sheet stack" style="gap:10px;">
        <h2 style="margin:0;font-size:1.05rem;font-weight:700;">Ответы тутора на твои вопросы</h2>
        ${answeredQs
          .map(
            q => `
              <div class="well stack" style="gap:4px;">
                <div style="font-weight:600;font-size:0.9rem;">${esc(q.text)}</div>
                <div class="muted" style="font-size:0.86rem;">${esc(q.answer_md || '')}</div>
              </div>
            `,
          )
          .join('')}
      </section>
    `
    : '';

  return `
    <div class="row-between">
      <div>
        <h1 class="today-h1">Путь</h1>
        <p class="hero-sub">Программа A1 → A2 → B1+, уроки и разборы</p>
      </div>
      <button class="btn btn-sm" type="button" id="open-settings">Настройки</button>
    </div>
    ${lessonsListHtml}
    ${qaHtml}
    ${branchesHtml}
  `;
}

// ---------------- LESSON FOCUS MODE ----------------

function startLesson(lessonId) {
  const lesson = snap.lessons.find(l => l.id === lessonId);
  if (!lesson) return;
  focus = {
    mode: 'lesson',
    lessonId: lesson.id,
    stepIdx: 0,
    startedAt: Date.now(),
    listens: 0,
    tapSet: new Set(),
    builtTiles: [],
    revealedLines: new Set(),
    stepResult: null, // { verdict, userAnswer, diffHtml, expected, attemptId }
    summarySelectedCards: new Set((lesson.body?.suggestedCards || []).map((_, i) => i)),
    sessionMisses: [],
  };
  render();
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
          <div class="hero-kicker">Урок пройден</div>
          <h2 class="today-h1" style="margin-top:4px;">${esc(lesson.title)}</h2>
          <p class="hero-sub" style="margin-top:6px;">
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
              <section class="sheet stack" style="gap:10px;">
                <div class="row-between">
                  <strong>Карточки из урока (${suggested.length})</strong>
                  <button class="btn btn-sm" type="button" id="add-selected-cards">Добавить выбранные</button>
                </div>
                ${suggested
                  .map(
                    (c, idx) => `
                      <label class="card-row" style="cursor:pointer;">
                        <div>
                          <div class="card-row-fr">${esc(c.front?.primary)}</div>
                          <div class="card-row-sub">${esc(c.back?.primary)}</div>
                        </div>
                        <input type="checkbox" data-toggle-sugg="${idx}" ${focus.summarySelectedCards.has(idx) ? 'checked' : ''} style="width:20px;height:20px;accent-color:var(--cobalt);" />
                      </label>
                    `,
                  )
                  .join('')}
              </section>
            `
            : ''
        }

        ${
          lessonQuestions.length
            ? `
              <section class="sheet stack" style="gap:8px;">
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
        <div class="hero-kicker">Теория</div>
        <h2 class="hero-title">${esc(step.title)}</h2>
        <p class="muted" style="margin:0;font-size:0.95rem;">${esc(step.body)}</p>
        <div class="stack" style="gap:10px;">
          ${(step.examples || [])
            .map(
              ex => `
                <div class="sheet row-between" style="padding:14px 16px;">
                  <div>
                    <div class="fr" style="font-size:1.18rem;font-weight:600;">${esc(ex.fr)}</div>
                    <div class="subtle" style="font-size:0.82rem;font-family:var(--font-mono);margin-top:2px;">${esc(ex.phonetic || '')}</div>
                    <div class="muted" style="font-size:0.84rem;margin-top:2px;">${esc(ex.note || '')}</div>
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
    // Interactive exercise step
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
        <div class="muted" style="font-size:0.88rem;">${esc(step.translation || '')}</div>
        <div class="word-tiles">
          ${chars
            .map((ch, idx) => {
              let cls = 'letter-tile';
              if (solved && silentSet.has(idx)) cls += ' is-right';
              else if (!solved && focus.tapSet.has(idx)) cls += ' is-selected';
              return `<button class="${cls}" type="button" data-tap-ch="${idx}" ${solved ? 'disabled' : ''}>${esc(ch)}</button>`;
            })
            .join('')}
        </div>
      `;
    } else if (step.kind === 'type_recall') {
      innerHtml = `
        <div class="stack" style="gap:10px;">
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
            placeholder="Введи по-французски…"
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
                    ${speechSupported ? `<button class="btn-ghost btn-sm" type="button" data-speak="${esc(ln.fr)}" data-rate="0.9" style="padding:2px 6px;">▶</button>` : ''}
                  </div>
                  <div class="fr-dialogue">${esc(ln.fr)}</div>
                  ${showRu ? `<div class="bubble-ru">${esc(ln.ru)}</div>` : '<div class="subtle" style="font-size:0.74rem;margin-top:4px;">Тап — показать перевод</div>'}
                </div>
              `;
            })
            .join('')}
        </div>
        <div style="font-weight:650;margin-top:6px;">${esc(step.yourTurnPrompt)}</div>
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

    // Socratic verdict card: show correct answer (needed for SRS), leave "why" to Ask Tutor!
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
        <div style="font-size:1rem;font-weight:650;">${esc(step.prompt)}</div>
        ${innerHtml}
        ${verdictHtml}
      </div>
    `;

    if (solved) {
      footerHtml = '<button class="btn btn-primary btn-full" type="button" id="lesson-next">Дальше</button>';
    } else if (step.kind === 'tap_silent' || step.kind === 'type_recall' || step.kind === 'tile_build') {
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
        ${!isSummary ? '<button class="btn btn-sm" type="button" id="ask-tutor-btn">? Тутору</button>' : '<span style="width:38px;"></span>'}
      </div>
      <div class="focus-body">${bodyHtml}</div>
      ${footerHtml ? `<div class="focus-footer">${footerHtml}</div>` : ''}
    </div>
  `;

  bindLessonFocusEvents(lesson, step, isSummary);
}

function bindLessonFocusEvents(lesson, step, isSummary) {
  root.querySelector('#close-focus')?.addEventListener('click', () => {
    focus = null;
    render();
  });

  root.querySelectorAll('[data-speak]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      if (btn.dataset.countListen) focus.listens += 1;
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

  // Advance step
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
      await refreshSnap();
    }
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

  // Typed input & accent keypad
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

  // Check button (tap_silent, type_recall, tile_build)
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
    } else if (step.kind === 'type_recall') {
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
          <button class="icon-btn" type="button" id="close-focus">✕</button>
          <span class="subtle" style="font-size:0.84rem;">Готово</span>
          <span style="width:38px;"></span>
        </div>
        <div class="focus-body" style="justify-content:center;">
          <section class="sheet stack" style="text-align:center;padding:28px 22px;">
            <div class="hero-kicker">Сессия завершена</div>
            <h2 class="today-h1">Сегодня: ${daily.reviewedToday} карточек, удержание ${ret}%</h2>
            <p class="hero-sub">Завтра ждут ${tomorrow} карточек.</p>
            <div class="well stack" style="gap:6px;margin-top:8px;">
              <div class="subtle" style="font-size:0.74rem;text-transform:uppercase;letter-spacing:0.05em;">Фраза дня</div>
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
      <div class="subtle" style="font-size:0.82rem;">Только аудио</div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin:6px 0;">
        <button class="btn btn-primary" type="button" data-speak="${esc(card.tts_text)}" data-rate="0.94">▶ Прослушать</button>
        <button class="btn" type="button" data-speak="${esc(card.tts_text)}" data-rate="0.7">0.75×</button>
      </div>
    `;
  } else if (isTapCard) {
    const chars = Array.from(card.front.word);
    const silentSet = new Set(card.front.silentIndices);
    frontHtml = `
      <div class="subtle" style="font-size:0.82rem;">${esc(card.front.subtitle || 'Отметь немые буквы')}</div>
      <div class="word-tiles" style="justify-content:flex-start;padding:4px 0;">
        ${chars
          .map((ch, idx) => {
            let cls = 'letter-tile';
            if (focus.revealed && silentSet.has(idx)) cls += ' is-right';
            else if (!focus.revealed && focus.tapSet.has(idx)) cls += ' is-selected';
            return `<button class="${cls}" type="button" data-srs-tap="${idx}" ${focus.revealed ? 'disabled' : ''}>${esc(ch)}</button>`;
          })
          .join('')}
      </div>
    `;
  } else {
    const isFrenchFront = card.kind === 'fr_ru' || card.kind === 'cloze' || card.kind === 'pronunciation';
    frontHtml = `
      <div class="subtle" style="font-size:0.82rem;">${esc(card.front?.subtitle || '')}</div>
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
        // Re-queue failed card within session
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
            <button class="icon-btn" type="button" id="sheet-close">✕</button>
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
            <button class="quick-chip" type="button" data-qchip="А если поменять число или род?">А если другой род/число?</button>
            <button class="quick-chip" type="button" data-qchip="Как это звучит в живой речи?">Как в живой речи?</button>
          </div>
          <form id="ask-sheet-form" class="stack" style="gap:10px;">
            <textarea class="ui-input" id="ask-text" rows="3" placeholder="Напиши вопрос — разберём на созвоне в чате…" required></textarea>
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
            <button class="icon-btn" type="button" id="sheet-close">✕</button>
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
            <button class="icon-btn" type="button" id="sheet-close">✕</button>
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
              ? `<form id="password-form" class="stack" style="gap:8px;padding-top:10px;border-top:1px solid var(--hairline);">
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
          <div class="subtle" style="font-size:0.78rem;padding:0 8px;">${esc(sync.label)}</div>
          <button class="btn btn-ghost btn-sm" type="button" id="sidebar-theme" style="justify-content:flex-start;">Тема: ${document.documentElement.dataset.theme === 'dark' ? 'Тёмная' : 'Светлая'}</button>
        </div>
      </aside>

      <main class="main-col">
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

  root.querySelector('#copy-local-debrief')?.addEventListener('click', () => {
    const pending = snap.lessons.find(l => l.status === 'completed' && !l.debriefed_at);
    if (!pending) return;
    navigator.clipboard?.writeText(buildLocalDebriefText(pending)).then(() => showToast('Отчёт скопирован'));
  });

  root.querySelectorAll('[data-speak]').forEach(btn => {
    btn.addEventListener('click', () => speakFrench(btn.dataset.speak, parseFloat(btn.dataset.rate || '0.94')));
  });

  root.querySelectorAll('[data-toggle-skill]').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.toggleSkill;
      if (openSkillIds.has(id)) openSkillIds.delete(id);
      else openSkillIds.add(id);
      render();
    });
  });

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
  await initFsrs();
  await db.init();
  db.onChange(() => {
    // Avoid disrupting active typing inside focus modes on background sync
    refreshSnap().then(() => {
      if (!focus) render();
    });
  });
  await refreshAndRender();
}

boot();
