// FSRS Spaced Repetition Scheduler (ts-fsrs via ESM CDN + offline pure-JS fallback)
import { CONFIG } from './config.js';
import { stripDiacritics } from './french.js';

let fsrsEngine = null;
let RatingEnum = { Again: 1, Hard: 2, Good: 3, Easy: 4 };

export async function initFsrs() {
  if (fsrsEngine) return fsrsEngine;
  try {
    const mod = await import('https://esm.sh/ts-fsrs@4.7.0');
    const params = mod.generatorParameters({
      request_retention: CONFIG.TARGET_RETENTION,
      enable_fuzz: true,
    });
    fsrsEngine = mod.fsrs(params);
    RatingEnum = mod.Rating;
    return fsrsEngine;
  } catch {
    // Offline or restricted environment fallback — clean FSRS-like intervals
    fsrsEngine = null;
    return null;
  }
}

export function makeCardKey(kind, frontKeyText) {
  return `${kind}:${stripDiacritics(frontKeyText).slice(0, 120)}`;
}

function toFsrsCard(card, now) {
  return {
    due: card.due ? new Date(card.due) : now,
    stability: Number(card.stability) || 0,
    difficulty: Number(card.difficulty) || 0,
    elapsed_days: Number(card.elapsed_days) || 0,
    scheduled_days: Number(card.scheduled_days) || 0,
    reps: Number(card.reps) || 0,
    lapses: Number(card.lapses) || 0,
    state: Number(card.state) || 0,
    last_review: card.last_review ? new Date(card.last_review) : undefined,
  };
}

function fallbackSchedule(card, rating, now) {
  const s = Number(card.stability) || 0;
  const reps = Number(card.reps) || 0;
  const lapses = Number(card.lapses) || 0;
  const d = Number(card.difficulty) || 5.0;

  let minutes = 1;
  let scheduledDays = 0;
  let nextState = 2;
  let nextS = s;
  let nextD = d;
  let nextLapses = lapses;

  if (rating === 1) {
    minutes = 1;
    scheduledDays = 0;
    nextState = reps > 0 ? 3 : 1;
    nextS = Math.max(0.4, s * 0.45);
    nextD = Math.min(10, d + 0.8);
    nextLapses = reps > 0 ? lapses + 1 : lapses;
  } else if (rating === 2) {
    if (reps === 0) {
      minutes = 8;
      scheduledDays = 0;
      nextState = 1;
      nextS = 0.8;
    } else {
      scheduledDays = Math.max(1, Math.round(Math.max(1, s) * 1.2));
      minutes = scheduledDays * 1440;
      nextS = scheduledDays;
    }
    nextD = Math.min(10, d + 0.25);
  } else if (rating === 3) {
    if (reps === 0) {
      scheduledDays = 1;
      nextS = 1.5;
    } else {
      scheduledDays = Math.max(2, Math.round(Math.max(1.5, s) * 2.2));
      nextS = scheduledDays;
    }
    minutes = scheduledDays * 1440;
    nextD = Math.max(1, d - 0.1);
  } else {
    if (reps === 0) {
      scheduledDays = 4;
      nextS = 4.0;
    } else {
      scheduledDays = Math.max(4, Math.round(Math.max(2, s) * 3.1));
      nextS = scheduledDays;
    }
    minutes = scheduledDays * 1440;
    nextD = Math.max(1, d - 0.4);
  }

  const due = new Date(now.getTime() + minutes * 60 * 1000);
  return {
    due: due.toISOString(),
    stability: Number(nextS.toFixed(3)),
    difficulty: Number(nextD.toFixed(3)),
    elapsed_days: card.last_review ? Math.max(0, Math.round((now - new Date(card.last_review)) / 86400000)) : 0,
    scheduled_days: scheduledDays,
    reps: reps + 1,
    lapses: nextLapses,
    state: nextState,
    last_review: now.toISOString(),
  };
}

export function formatInterval(dueIso, now = new Date()) {
  const diffMs = Math.max(0, new Date(dueIso).getTime() - now.getTime());
  const mins = Math.round(diffMs / 60000);
  if (mins <= 1) return '<1м';
  if (mins < 60) return `${mins}м`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}ч`;
  const days = Math.round(diffMs / 86400000);
  if (days < 14) return `${days}д`;
  if (days < 45) return `${Math.round(days / 7)}нед`;
  const months = (days / 30).toFixed(1).replace(/\.0$/, '');
  return `${months}мес`;
}

export function previewRatings(card, now = new Date()) {
  const result = {};
  if (fsrsEngine) {
    const scheduling = fsrsEngine.repeat(toFsrsCard(card, now), now);
    for (const r of [1, 2, 3, 4]) {
      const item = scheduling[r];
      const c = item.card;
      const nextPatch = {
        due: c.due.toISOString(),
        stability: Number((c.stability || 0).toFixed(4)),
        difficulty: Number((c.difficulty || 0).toFixed(4)),
        elapsed_days: c.elapsed_days || 0,
        scheduled_days: c.scheduled_days || 0,
        reps: c.reps || 0,
        lapses: c.lapses || 0,
        state: c.state || 0,
        last_review: now.toISOString(),
      };
      result[r] = {
        rating: r,
        label: formatInterval(nextPatch.due, now),
        patch: nextPatch,
        scheduled_days: nextPatch.scheduled_days,
      };
    }
    return result;
  }

  for (const r of [1, 2, 3, 4]) {
    const patch = fallbackSchedule(card, r, now);
    result[r] = {
      rating: r,
      label: formatInterval(patch.due, now),
      patch,
      scheduled_days: patch.scheduled_days,
    };
  }
  return result;
}

export function buildDailyQueue(cards, reviews, limits = {}, now = new Date()) {
  const newLimit = limits.newPerDay ?? CONFIG.DEFAULT_DAILY_NEW_LIMIT;
  const reviewLimit = limits.reviewsPerDay ?? CONFIG.DEFAULT_DAILY_REVIEW_LIMIT;

  const startOfDay = new Date(now);
  startOfDay.setHours(0, 0, 0, 0);

  const todayReviews = reviews.filter(r => new Date(r.created_at) >= startOfDay);
  const reviewedToday = todayReviews.length;
  const newToday = todayReviews.filter(r => r.state_before && Number(r.state_before.state) === 0).length;
  const passedToday = todayReviews.filter(r => Number(r.rating) >= 2).length;
  const retentionPct = reviewedToday ? Math.round((passedToday / reviewedToday) * 100) : null;

  const activeCards = cards.filter(c => !c.suspended);
  const dueReviews = activeCards
    .filter(c => Number(c.state) !== 0 && new Date(c.due) <= now)
    .sort((a, b) => new Date(a.due) - new Date(b.due));

  const remainingReviewBudget = Math.max(0, reviewLimit - reviewedToday);
  const dueSlice = dueReviews.slice(0, remainingReviewBudget);

  // Only show new cards when review backlog doesn't exceed daily cap
  const allowNew = dueReviews.length < reviewLimit;
  const remainingNewBudget = allowNew ? Math.max(0, newLimit - newToday) : 0;
  const newCards = activeCards
    .filter(c => Number(c.state) === 0)
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
    .slice(0, remainingNewBudget);

  // Interleave: due reviews first (especially learning/relearning), then new cards
  const queue = [...dueSlice, ...newCards];

  return {
    queue,
    dueCount: dueSlice.length,
    newCount: newCards.length,
    totalPending: queue.length,
    reviewedToday,
    newToday,
    retentionPct,
  };
}

export function buildForecast7Days(cards, now = new Date()) {
  const days = [];
  const base = new Date(now);
  base.setHours(0, 0, 0, 0);

  const dayNames = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
  const active = cards.filter(c => !c.suspended && Number(c.state) !== 0);

  for (let i = 0; i < 7; i += 1) {
    const start = new Date(base.getTime() + i * 86400000);
    const end = new Date(start.getTime() + 86400000);
    const count = active.filter(c => {
      const d = new Date(c.due);
      if (i === 0) return d < end;
      return d >= start && d < end;
    }).length;
    const label = i === 0 ? 'Сег' : i === 1 ? 'Зав' : dayNames[start.getDay()];
    days.push({ offset: i, label, count });
  }
  return days;
}

export function buildWeekActivity(reviews, attempts, now = new Date()) {
  const base = new Date(now);
  base.setHours(0, 0, 0, 0);
  const dayNames = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
  const result = [];

  for (let i = 6; i >= 0; i -= 1) {
    const start = new Date(base.getTime() - i * 86400000);
    const end = new Date(start.getTime() + 86400000);
    const rev = reviews.filter(r => {
      const d = new Date(r.created_at);
      return d >= start && d < end;
    }).length;
    const att = attempts.filter(a => {
      const d = new Date(a.created_at);
      return d >= start && d < end;
    }).length;
    result.push({
      label: dayNames[start.getDay()],
      isToday: i === 0,
      count: rev + att,
      active: rev + att > 0,
    });
  }
  return result;
}
