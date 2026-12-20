(() => {
  const state = window.FRENCH_STATE;
  if (!state) {
    document.getElementById('app-content').innerHTML =
      '<div class="card"><p>Не удалось загрузить <code>data/state.js</code>.</p></div>';
    return;
  }

  const STORAGE_KEY = 'french-tutor-ui-v1';
  const ui = loadUiPrefs();

  let currentTab = ui.tab || 'progress';
  let curriculumFilter = ui.curriculumFilter || 'all';
  const openSkillIds = new Set([state.meta.currentFocusSubskillId]);
  const revealedSpoilers = new Set();

  function loadUiPrefs() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    } catch {
      return {};
    }
  }

  function saveUiPrefs(patch) {
    Object.assign(ui, patch);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(ui));
    } catch {
      // Ignore storage failures in private browsing.
    }
  }

  function initTheme() {
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const theme = ui.theme || (prefersDark ? 'dark' : 'light');
    applyTheme(theme);

    document.getElementById('theme-toggle').addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      saveUiPrefs({ theme: next });
    });
  }

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getBranchStats(branch) {
    const total = branch.subskills.length * 5;
    const earned = branch.subskills.reduce((sum, s) => sum + s.level, 0);
    const pct = total ? Math.round((earned / total) * 100) : 0;
    const mastered = branch.subskills.filter(s => s.level >= s.targetLevel).length;
    return { total, earned, pct, mastered, count: branch.subskills.length };
  }

  function findSubskill(subskillId) {
    for (const branch of state.branches) {
      const found = branch.subskills.find(s => s.id === subskillId);
      if (found) {
        return { branch, subskill: found };
      }
    }
    return null;
  }

  function getLevelLabel(level) {
    const entry = state.levelLegend.find(l => l.level === level);
    return entry ? entry.short : `${level}/5`;
  }

  function statusBadgeHtml(subskill) {
    if (subskill.level >= subskill.targetLevel) {
      return '<span class="badge badge-done">Закрыто</span>';
    }
    if (subskill.id === state.meta.currentFocusSubskillId || subskill.status === 'focus') {
      return '<span class="badge badge-focus">Текущий фокус</span>';
    }
    if (subskill.level > 0) {
      return '<span class="badge badge-open">В работе</span>';
    }
    return '<span class="badge badge-muted">Впереди</span>';
  }

  function renderSegments(level, targetLevel) {
    const isDone = level >= targetLevel;
    return Array.from({ length: 5 }, (_, idx) => {
      const filled = idx < level;
      const cls = filled ? (isDone ? 'seg is-done' : 'seg is-filled') : 'seg';
      return `<span class="${cls}"></span>`;
    }).join('');
  }

  function buildResumeBlock() {
    const activeBranch = state.branches.find(b => b.id === state.meta.activeBranchId) || state.branches[0];
    const stats = getBranchStats(activeBranch);
    const lines = [
      'resume from:',
      `Topic: ${state.meta.language} — ${activeBranch.title}`,
      `Updated: ${state.meta.updatedAt} (sessions: ${state.meta.sessionCount}, overall: ${stats.pct}%)`,
      `Target level: ${state.meta.targetLevel}/5`,
      'Skill map:',
    ];
    for (const s of activeBranch.subskills) {
      const mark = s.id === state.meta.currentFocusSubskillId ? ' <- current focus' : '';
      lines.push(`- ${s.order}. ${s.shortTitle}: ${s.level}/5${mark}`);
    }
    const openMistakes = state.mistakes.filter(m => m.status === 'open');
    if (openMistakes.length) {
      lines.push('Open misconceptions / weak spots:');
      for (const m of openMistakes) {
        lines.push(`- [${m.subskillId}] ${m.issueSummary} (${m.userAttempt})`);
      }
    }
    lines.push('Tracker file: ~/french-tutor/data/state.js (update levels, mistakes, notes & sessions on progress).');
    return lines.join('\n');
  }

  function showToast(message) {
    const el = document.getElementById('toast');
    el.textContent = message;
    el.classList.add('is-visible');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => el.classList.remove('is-visible'), 2200);
  }

  async function copyResumeBlock() {
    const text = buildResumeBlock();
    try {
      await navigator.clipboard.writeText(text);
      showToast('Блок resume from: скопирован');
    } catch {
      const area = document.createElement('textarea');
      area.value = text;
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      document.body.removeChild(area);
      showToast('Блок resume from: скопирован');
    }
  }

  function renderSkillItem(subskill, showSyllabus) {
    const isOpen = openSkillIds.has(subskill.id);
    const isFocus = subskill.id === state.meta.currentFocusSubskillId;

    const evidenceHtml = subskill.evidence.length
      ? `<ul>${subskill.evidence.map(e => `<li>${escapeHtml(e)}</li>`).join('')}</ul>`
      : '<p class="card-subtitle">Пока не проверялось.</p>';

    const gapsHtml = subskill.gaps.length
      ? `<ul>${subskill.gaps.map(g => `<li>${escapeHtml(g)}</li>`).join('')}</ul>`
      : '<p class="card-subtitle">Откроется после перехода к этой теме.</p>';

    const syllabusHtml = `<ul>${subskill.syllabus.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`;

    const criteriaHtml = Object.entries(subskill.criteria)
      .map(
        ([lvl, desc]) =>
          `<div class="criteria-row"><span class="criteria-lvl">${escapeHtml(lvl)}/5</span><span>${escapeHtml(desc)}</span></div>`,
      )
      .join('');

    return `
      <div class="skill-item ${isOpen ? 'is-open' : ''} ${isFocus ? 'is-focus' : ''}" data-skill-id="${escapeHtml(subskill.id)}">
        <button class="skill-trigger" type="button" aria-expanded="${isOpen ? 'true' : 'false'}">
          <div class="skill-head">
            <span class="skill-name">${subskill.order}. ${escapeHtml(subskill.title)}</span>
            ${statusBadgeHtml(subskill)}
          </div>
          <div class="skill-meter-col">
            <div class="segments" aria-label="Уровень ${subskill.level} из 5 (${escapeHtml(getLevelLabel(subskill.level))})">
              ${renderSegments(subskill.level, subskill.targetLevel)}
            </div>
            <span class="skill-score">${subskill.level}/5</span>
            <svg class="chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polyline points="6 9 12 15 18 9"></polyline>
            </svg>
          </div>
        </button>
        <div class="skill-details">
          <div class="detail-grid">
            ${
              showSyllabus
                ? `<div class="detail-box"><h4>Что входит в тему</h4>${syllabusHtml}</div>
                   <div class="detail-box"><h4>Критерии уровней</h4><div class="criteria-list">${criteriaHtml}</div></div>`
                : `<div class="detail-box"><h4>Подтверждено</h4>${evidenceHtml}</div>
                   <div class="detail-box"><h4>Что подтянуть до ${subskill.targetLevel}/5</h4>${gapsHtml}</div>
                   <div class="detail-box"><h4>Темы внутри</h4>${syllabusHtml}</div>`
            }
          </div>
        </div>
      </div>
    `;
  }

  function renderProgressTab() {
    const activeBranch = state.branches.find(b => b.id === state.meta.activeBranchId) || state.branches[0];
    const stats = getBranchStats(activeBranch);
    const focusFound = findSubskill(state.meta.currentFocusSubskillId);
    const openMistakes = state.mistakes.filter(m => m.status === 'open').length;

    const r = 44;
    const circumference = 2 * Math.PI * r;
    const offset = circumference * (1 - stats.pct / 100);

    const legendHtml = state.levelLegend
      .map(l => `<div class="legend-item"><code>${l.level}</code>${escapeHtml(l.short)}</div>`)
      .join('');

    const otherBranchesHtml = state.branches
      .filter(b => b.id !== activeBranch.id)
      .map(branch => {
        const bStats = getBranchStats(branch);
        return `
          <div class="detail-box">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px;">
              <strong>${escapeHtml(branch.title)}</strong>
              <span class="badge badge-muted">${bStats.pct}%</span>
            </div>
            <p class="card-subtitle">${escapeHtml(branch.subtitle)}</p>
          </div>
        `;
      })
      .join('');

    return `
      <div class="stack">
        <section class="card">
          <div class="hero-grid">
            <div class="ring-wrap" aria-label="Общий прогресс ветки ${stats.pct}%">
              <svg class="ring-svg" viewBox="0 0 108 108">
                <circle class="ring-track" cx="54" cy="54" r="${r}"></circle>
                <circle class="ring-fill" cx="54" cy="54" r="${r}" stroke-dasharray="${circumference.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}"></circle>
              </svg>
              <div class="ring-label">
                <span class="ring-pct">${stats.pct}%</span>
                <span class="ring-cap">${escapeHtml(activeBranch.code)}</span>
              </div>
            </div>

            <div class="hero-meta">
              <h2 class="hero-heading">${escapeHtml(activeBranch.title)}</h2>
              <p class="hero-desc">${escapeHtml(activeBranch.goal)}</p>
              <div class="stats-row">
                ${
                  focusFound
                    ? `<span class="stat-chip is-focus">Фокус: <strong>${focusFound.subskill.order}. ${escapeHtml(focusFound.subskill.shortTitle)}</strong></span>`
                    : ''
                }
                <span class="stat-chip">Закрыто: <strong>${stats.mastered}/${stats.count}</strong> (цель ${state.meta.targetLevel}/5)</span>
                <span class="stat-chip">Сессий: <strong>${state.meta.sessionCount}</strong></span>
                <span class="stat-chip">Открытых пробелов: <strong>${openMistakes}</strong></span>
              </div>
            </div>
          </div>
        </section>

        <section class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">Карта навыков · ${escapeHtml(activeBranch.code)}</h3>
              <p class="card-subtitle">Нажми на поднавык, чтобы увидеть подтверждения, пробелы и список тем.</p>
            </div>
          </div>
          <div class="skill-list">
            ${activeBranch.subskills.map(s => renderSkillItem(s, false)).join('')}
          </div>
          <div class="legend">${legendHtml}</div>
        </section>

        <section class="card">
          <div class="card-header">
            <div>
              <h3 class="card-title">Дальше по маршруту</h3>
              <p class="card-subtitle">Откроются после закрытия Ветки 1 до ${state.meta.targetLevel}/5 и финальной проверки.</p>
            </div>
            <button class="btn btn-sm" type="button" data-goto-tab="curriculum">Вся программа →</button>
          </div>
          <div class="detail-grid">${otherBranchesHtml}</div>
        </section>
      </div>
    `;
  }

  function renderCurriculumTab() {
    const filters = [
      { id: 'all', label: 'Все ветки (A1–B1+)' },
      ...state.branches.map(b => ({ id: b.id, label: b.code })),
    ];

    const visibleBranches =
      curriculumFilter === 'all'
        ? state.branches
        : state.branches.filter(b => b.id === curriculumFilter);

    const branchesHtml = visibleBranches
      .map(branch => {
        const stats = getBranchStats(branch);
        const statusLabel =
          branch.status === 'active'
            ? '<span class="badge badge-focus">Активная ветка</span>'
            : '<span class="badge badge-muted">Запланирована</span>';

        return `
          <section class="card branch-card">
            <div class="card-header">
              <div>
                <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;">
                  <h2 class="card-title">${escapeHtml(branch.title)}</h2>
                  ${statusLabel}
                </div>
                <p class="card-subtitle">${escapeHtml(branch.goal)}</p>
              </div>
              <span class="skill-score">${stats.pct}%</span>
            </div>
            <div class="branch-progress-bar">
              <div class="branch-progress-fill" style="width:${stats.pct}%"></div>
            </div>
            <div class="skill-list">
              ${branch.subskills.map(s => renderSkillItem(s, true)).join('')}
            </div>
          </section>
        `;
      })
      .join('');

    return `
      <div>
        <div class="branch-filter" role="group" aria-label="Фильтр по уровням">
          ${filters
            .map(
              f =>
                `<button class="pill ${curriculumFilter === f.id ? 'is-active' : ''}" type="button" data-filter="${escapeHtml(f.id)}">${escapeHtml(f.label)}</button>`,
            )
            .join('')}
        </div>
        ${branchesHtml}
      </div>
    `;
  }

  function renderReviewTab() {
    const mistakesHtml = state.mistakes.length
      ? state.mistakes
          .map(m => {
            const sub = findSubskill(m.subskillId);
            const subLabel = sub ? `${sub.branch.code} · ${sub.subskill.shortTitle}` : m.subskillId;
            const isRevealed = !m.spoilerLocked || revealedSpoilers.has(m.id);

            return `
              <article class="mistake-card">
                <div class="mistake-top">
                  <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;">
                    <span class="badge ${m.status === 'open' ? 'badge-red' : 'badge-done'}">${m.status === 'open' ? 'В работе' : 'Закрыто'}</span>
                    <span class="badge badge-muted">${escapeHtml(subLabel)}</span>
                  </div>
                  <span class="card-subtitle">${escapeHtml(m.context)}</span>
                </div>
                <div class="attempt-quote">${escapeHtml(m.userAttempt)}</div>
                <div style="font-size:0.86rem;color:var(--text-secondary);">${escapeHtml(m.issueSummary)}</div>
                ${
                  isRevealed
                    ? `<div class="spoiler-box">
                         <div>${escapeHtml(m.spoilerNote)}</div>
                         ${
                           m.spoilerLocked
                             ? `<div style="margin-top:8px;"><button class="btn btn-sm" type="button" data-toggle-spoiler="${escapeHtml(m.id)}">Скрыть разбор</button></div>`
                             : ''
                         }
                       </div>`
                    : `<div class="spoiler-hidden">
                         <span>Разбор скрыт, чтобы не портить сократическую сессию.</span>
                         <button class="btn btn-sm" type="button" data-toggle-spoiler="${escapeHtml(m.id)}">Показать</button>
                       </div>`
                }
              </article>
            `;
          })
          .join('')
      : '<p class="card-subtitle">Открытых пробелов нет.</p>';

    const notesHtml = state.notes
      .map(
        note => `
          <div class="card">
            <div class="card-header">
              <div>
                <h3 class="card-title">${escapeHtml(note.title)}</h3>
                <p class="card-subtitle">Пополняется по мере того, как ты сам выводишь и закрепляешь правила в сессиях.</p>
              </div>
            </div>
            <div class="phrase-grid">
              ${note.items
                .map(
                  item => `
                    <div class="phrase-card">
                      <div class="phrase-fr">${escapeHtml(item.fr)}</div>
                      <div class="phrase-ru">${escapeHtml(item.ru)}</div>
                    </div>
                  `,
                )
                .join('')}
            </div>
          </div>
        `,
      )
      .join('');

    return `
      <div class="stack">
        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Точки роста и Spaced Review</h2>
              <p class="card-subtitle">Зафиксированные ошибки из диагностики и сессий. Разборы закрыты спойлером до проработки.</p>
            </div>
          </div>
          <div class="stack">${mistakesHtml}</div>
        </section>
        ${notesHtml}
      </div>
    `;
  }

  function renderHistoryTab() {
    const sessionsHtml = state.sessions
      .slice()
      .reverse()
      .map(session => {
        const deltas = session.levelChanges
          .map(ch => {
            const sub = findSubskill(ch.subskillId);
            const name = sub ? sub.subskill.shortTitle : ch.subskillId;
            const deltaText = ch.from === null ? `старт ${ch.to}/5` : `${ch.from}→${ch.to}/5`;
            return `<span class="stat-chip">${escapeHtml(name)}: <strong>${escapeHtml(deltaText)}</strong></span>`;
          })
          .join('');

        const qaHtml = session.qa && session.qa.length
          ? `<div class="qa-list">
              ${session.qa
                .map(
                  item => `
                    <div class="qa-item">
                      <div class="qa-q">${escapeHtml(item.q)}</div>
                      <div class="qa-a">→ ${escapeHtml(item.a)}</div>
                    </div>
                  `,
                )
                .join('')}
            </div>`
          : '';

        return `
          <article class="card">
            <div class="card-header">
              <div>
                <h3 class="card-title">${escapeHtml(session.title)}</h3>
                <p class="card-subtitle">${escapeHtml(session.summary)}</p>
              </div>
              <span class="badge badge-muted">${escapeHtml(session.date)}</span>
            </div>
            <div class="stats-row">${deltas}</div>
            ${qaHtml}
          </article>
        `;
      })
      .join('');

    return `
      <div class="stack">
        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Синхронизация с новым чатом</h2>
              <p class="card-subtitle">Вставь этот блок в любой новый тред с Socratic Tutor, чтобы продолжить ровно с того же места.</p>
            </div>
            <button class="btn btn-primary btn-sm" type="button" id="copy-resume-inline">Скопировать</button>
          </div>
          <pre class="resume-pre">${escapeHtml(buildResumeBlock())}</pre>
        </section>
        ${sessionsHtml}
      </div>
    `;
  }

  function render() {
    const openMistakes = state.mistakes.filter(m => m.status === 'open').length;
    document.getElementById('open-mistakes-count').textContent = String(openMistakes);
    document.getElementById('meta-subtitle').textContent =
      `${state.meta.learner} · цель ${state.meta.targetLevel}/5 · обновлено ${state.meta.updatedAt}`;
    document.getElementById('footer-updated').textContent = `Последнее обновление: ${state.meta.updatedAt}`;

    document.querySelectorAll('.tab').forEach(btn => {
      const active = btn.dataset.tab === currentTab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });

    const container = document.getElementById('app-content');
    if (currentTab === 'progress') {
      container.innerHTML = renderProgressTab();
    } else if (currentTab === 'curriculum') {
      container.innerHTML = renderCurriculumTab();
    } else if (currentTab === 'review') {
      container.innerHTML = renderReviewTab();
    } else {
      container.innerHTML = renderHistoryTab();
    }

    bindDynamicEvents(container);
  }

  function bindDynamicEvents(container) {
    container.querySelectorAll('.skill-trigger').forEach(btn => {
      btn.addEventListener('click', () => {
        const item = btn.closest('.skill-item');
        const id = item.dataset.skillId;
        if (openSkillIds.has(id)) {
          openSkillIds.delete(id);
        } else {
          openSkillIds.add(id);
        }
        render();
      });
    });

    container.querySelectorAll('[data-filter]').forEach(btn => {
      btn.addEventListener('click', () => {
        curriculumFilter = btn.dataset.filter;
        saveUiPrefs({ curriculumFilter });
        render();
      });
    });

    container.querySelectorAll('[data-goto-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        currentTab = btn.dataset.gotoTab;
        saveUiPrefs({ tab: currentTab });
        render();
      });
    });

    container.querySelectorAll('[data-toggle-spoiler]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.toggleSpoiler;
        if (revealedSpoilers.has(id)) {
          revealedSpoilers.delete(id);
        } else {
          revealedSpoilers.add(id);
        }
        render();
      });
    });

    const inlineCopy = container.querySelector('#copy-resume-inline');
    if (inlineCopy) {
      inlineCopy.addEventListener('click', copyResumeBlock);
    }
  }

  document.querySelectorAll('.tab').forEach(btn => {
    btn.addEventListener('click', () => {
      currentTab = btn.dataset.tab;
      saveUiPrefs({ tab: currentTab });
      render();
    });
  });

  document.getElementById('copy-state-btn').addEventListener('click', copyResumeBlock);

  initTheme();
  render();
})();
