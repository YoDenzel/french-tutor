import { fsrs, generatorParameters, Rating, type Card as FsrsCard, type Grade } from 'ts-fsrs';
import type { Attempt, Card, ReviewRecord } from '../types';
import { CONFIG } from './config';
import { stripDiacritics } from './french';

const scheduler = fsrs(
  generatorParameters({
    request_retention: CONFIG.TARGET_RETENTION,
    enable_fuzz: true,
  }),
);

export function makeCardKey(kind: string, frontKeyText: string): string {
  return `${kind}:${stripDiacritics(frontKeyText).slice(0, 120)}`;
}

function toFsrsCard(card: Card, now: Date): FsrsCard {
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

export function formatIntervalRu(dueIso: string, now = new Date()): string {
  const diffMs = Math.max(0, new Date(dueIso).getTime() - now.getTime());
  const mins = Math.round(diffMs / 60000);
  if (mins < 2) return '< 1 мин';
  if (mins < 60) return `${mins} мин`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} ч`;
  const days = Math.round(diffMs / 86400000);
  if (days < 30) return `${days} д`;
  const months = Math.round(days / 30);
  if (months < 12) return `${months} мес`;
  const years = (days / 365).toFixed(1).replace(/\.0$/, '');
  return `${years} г`;
}

export interface RatingOutcome {
  rating: 1 | 2 | 3 | 4;
  label: string;
  scheduled_days: number;
  patch: {
    due: string;
    stability: number;
    difficulty: number;
    elapsed_days: number;
    scheduled_days: number;
    reps: number;
    lapses: number;
    state: number;
    last_review: string;
  };
}

export function previewRatings(card: Card, now = new Date()): Record<1 | 2 | 3 | 4, RatingOutcome> {
  const out = scheduler.repeat(toFsrsCard(card, now), now);
  const ratings: Array<1 | 2 | 3 | 4> = [1, 2, 3, 4];
  const mapGrade: Record<1 | 2 | 3 | 4, Grade> = {
    1: Rating.Again,
    2: Rating.Hard,
    3: Rating.Good,
    4: Rating.Easy,
  };
  const result = {} as Record<1 | 2 | 3 | 4, RatingOutcome>;
  for (const r of ratings) {
    const next = out[mapGrade[r]].card;
    const dueIso = next.due.toISOString();
    result[r] = {
      rating: r,
      label: formatIntervalRu(dueIso, now),
      scheduled_days: Math.round(next.scheduled_days || 0),
      patch: {
        due: dueIso,
        stability: Number(next.stability.toFixed(4)),
        difficulty: Number(next.difficulty.toFixed(4)),
        elapsed_days: Math.round(next.elapsed_days || 0),
        scheduled_days: Math.round(next.scheduled_days || 0),
        reps: next.reps,
        lapses: next.lapses,
        state: next.state,
        last_review: now.toISOString(),
      },
    };
  }
  return result;
}

export interface DailyQueue {
  queue: Card[];
  dueCount: number;
  newCount: number;
  totalPending: number;
  reviewedToday: number;
  newToday: number;
  retentionPct: number | null;
}

export function buildDailyQueue(
  cards: Card[],
  reviews: ReviewRecord[],
  limits: { newPerDay?: number; reviewsPerDay?: number } = {},
  now = new Date(),
): DailyQueue {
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
    .sort((a, b) => new Date(a.due).getTime() - new Date(b.due).getTime());

  const remainingReviewBudget = Math.max(0, reviewLimit - reviewedToday);
  const dueSlice = dueReviews.slice(0, remainingReviewBudget);

  const allowNew = dueReviews.length < reviewLimit;
  const remainingNewBudget = allowNew ? Math.max(0, newLimit - newToday) : 0;
  const newCards = activeCards
    .filter(c => Number(c.state) === 0)
    .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
    .slice(0, remainingNewBudget);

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

export function buildForecast7Days(cards: Card[], todayPending = 0, now = new Date()) {
  const days: Array<{ offset: number; label: string; count: number }> = [];
  const base = new Date(now);
  base.setHours(0, 0, 0, 0);

  const dayNames = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
  const active = cards.filter(c => !c.suspended && Number(c.state) !== 0);

  for (let i = 0; i < 7; i += 1) {
    const start = new Date(base.getTime() + i * 86400000);
    const end = new Date(start.getTime() + 86400000);
    let count = active.filter(c => {
      const d = new Date(c.due);
      if (i === 0) return d < end;
      return d >= start && d < end;
    }).length;
    if (i === 0) count = Math.max(count, todayPending);
    const label = i === 0 ? 'Сег' : i === 1 ? 'Зав' : dayNames[start.getDay()];
    days.push({ offset: i, label, count });
  }
  return days;
}

export function buildWeekActivity(reviews: ReviewRecord[], attempts: Attempt[], now = new Date()) {
  const base = new Date(now);
  base.setHours(0, 0, 0, 0);
  const dayNames = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
  const result: Array<{ label: string; isToday: boolean; count: number; active: boolean }> = [];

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
