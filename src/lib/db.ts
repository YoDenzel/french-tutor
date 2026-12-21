import { createClient, type RealtimeChannel, type Session, type SupabaseClient } from '@supabase/supabase-js';
import type {
  AppMeta,
  Attempt,
  Card,
  CardKind,
  Lesson,
  ReviewRecord,
  Skill,
  Snapshot,
  TutorQuestion,
  Verdict,
} from '../types';
import { CONFIG, isSupabaseConfigured } from './config';
import { SEED_CARDS, SEED_LESSONS, SEED_SKILLS } from './seed';
import { makeCardKey, type RatingOutcome } from './srs';

const IDB_NAME = 'francais-tutor-v2-db';
const IDB_VERSION = 1;
const STORES = ['skills', 'lessons', 'attempts', 'questions', 'cards', 'reviews', 'outbox', 'meta'] as const;

interface OutboxItem {
  id: string;
  table: string;
  op: 'upsert' | 'update' | 'delete';
  payload: Record<string, unknown>;
  conflictTarget: string;
  created_at: string;
}

function uuid(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function detectDevice(): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  return 'desktop';
}

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of STORES) {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name, { keyPath: name === 'meta' ? 'key' : 'id' });
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbGetAll<T>(db: IDBDatabase, storeName: string): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve((req.result as T[]) || []);
    req.onerror = () => reject(req.error);
  });
}

function idbPut(db: IDBDatabase, storeName: string, record: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function idbPutMany(db: IDBDatabase, storeName: string, records: unknown[]): Promise<void> {
  if (!records.length) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    for (const r of records) store.put(r);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function idbDelete(db: IDBDatabase, storeName: string, key: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function idbClear(db: IDBDatabase, storeName: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export interface AddCardInput {
  card_key?: string;
  kind?: CardKind;
  front: Card['front'];
  back: Card['back'];
  tts_text?: string;
  tags?: string[];
  subskill_id?: string | null;
  source?: 'lesson' | 'debrief' | 'manual';
  source_ref?: string | null;
}

class TutorDatabase {
  private idb!: IDBDatabase;
  private supabase: SupabaseClient | null = null;
  private session: Session | null = null;
  public syncState: Snapshot['syncState'] = 'idle';
  public lastSyncAt: string | null = null;
  private listeners = new Set<() => void>();
  private realtimeChannel: RealtimeChannel | null = null;

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(): void {
    for (const fn of this.listeners) {
      try {
        fn();
      } catch {
        // ignore listener errors
      }
    }
  }

  get mode(): Snapshot['mode'] {
    if (!isSupabaseConfigured()) return 'local';
    return this.session ? 'cloud' : 'auth_required';
  }

  async init(): Promise<void> {
    this.idb = await openIdb();

    if (isSupabaseConfigured()) {
      try {
        this.supabase = createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
          auth: {
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: true,
          },
        });
        const { data } = await this.supabase.auth.getSession();
        this.session = data?.session || null;

        this.supabase.auth.onAuthStateChange((_event, nextSession) => {
          const prevUser = this.session?.user?.id;
          this.session = nextSession;
          if (nextSession && nextSession.user?.id !== prevUser) {
            this.syncNow().then(() => this.subscribeRealtime());
          } else if (!nextSession) {
            this.unsubscribeRealtime();
          }
          this.emit();
        });
      } catch {
        this.syncState = 'offline';
      }
    }

    await this.ensureLocalSeed();

    if (this.session) {
      this.subscribeRealtime();
      this.syncNow();
    }

    window.addEventListener('online', () => {
      if (this.session) this.syncNow();
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.session) {
        this.syncNow();
      }
    });
  }

  async ensureLocalSeed(): Promise<void> {
    const existingSkills = await idbGetAll<Skill>(this.idb, 'skills');
    if (!existingSkills.length) {
      await idbPutMany(this.idb, 'skills', SEED_SKILLS);
    }
    const existingLessons = await idbGetAll<Lesson>(this.idb, 'lessons');
    if (!existingLessons.length) {
      await idbPutMany(this.idb, 'lessons', SEED_LESSONS);
    } else if (!isSupabaseConfigured()) {
      const existingSlugs = new Set(existingLessons.map(l => l.slug));
      const missing = SEED_LESSONS.filter(l => !existingSlugs.has(l.slug));
      if (missing.length) await idbPutMany(this.idb, 'lessons', missing);
    }
    const existingCards = await idbGetAll<Card>(this.idb, 'cards');
    if (!existingCards.length) {
      await idbPutMany(this.idb, 'cards', SEED_CARDS);
    }
  }

  async sendMagicLink(email: string): Promise<void> {
    if (!this.supabase) throw new Error('Supabase не настроен');
    const redirectTo = `${window.location.origin}${window.location.pathname}`;
    const { error } = await this.supabase.auth.signInWithOtp({
      email: email.trim(),
      options: { shouldCreateUser: false, emailRedirectTo: redirectTo },
    });
    if (error) throw error;
  }

  async signInWithPassword(email: string, password: string): Promise<Session> {
    if (!this.supabase) throw new Error('Supabase не настроен');
    const { data, error } = await this.supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error || !data.session) throw error || new Error('Ошибка входа');
    this.session = data.session;
    this.subscribeRealtime();
    await this.syncNow();
    this.emit();
    return data.session;
  }

  async updatePassword(newPassword: string): Promise<void> {
    if (!this.supabase || !this.session) throw new Error('Нужен вход в аккаунт');
    const { error } = await this.supabase.auth.updateUser({ password: newPassword });
    if (error) throw error;
  }

  async signOut(): Promise<void> {
    if (this.supabase) await this.supabase.auth.signOut();
    this.session = null;
    this.unsubscribeRealtime();
    this.emit();
  }

  subscribeRealtime(): void {
    if (!this.supabase || !this.session || this.realtimeChannel) return;
    try {
      this.realtimeChannel = this.supabase
        .channel('tutor-sync')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'lessons' }, () => this.pullFromCloud())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'questions' }, () => this.pullFromCloud())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'skills' }, () => this.pullFromCloud())
        .on('postgres_changes', { event: '*', schema: 'public', table: 'cards' }, () => this.pullFromCloud())
        .subscribe();
    } catch {
      // optional
    }
  }

  unsubscribeRealtime(): void {
    if (this.supabase && this.realtimeChannel) {
      this.supabase.removeChannel(this.realtimeChannel);
      this.realtimeChannel = null;
    }
  }

  async enqueueOutbox(
    table: string,
    op: 'upsert' | 'update' | 'delete',
    payload: Record<string, unknown>,
    conflictTarget = 'id',
  ): Promise<void> {
    if (!isSupabaseConfigured()) return;
    const item: OutboxItem = {
      id: uuid(),
      table,
      op,
      payload,
      conflictTarget,
      created_at: new Date().toISOString(),
    };
    await idbPut(this.idb, 'outbox', item);
    if (this.session && navigator.onLine) {
      this.flushOutbox();
    }
  }

  async flushOutbox(): Promise<void> {
    if (!this.supabase || !this.session || !navigator.onLine) return;
    const queue = (await idbGetAll<OutboxItem>(this.idb, 'outbox')).sort(
      (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
    );
    const uid = this.session.user.id;

    for (const item of queue) {
      try {
        const row: Record<string, unknown> = { ...item.payload, user_id: uid };
        if (item.op === 'upsert') {
          const { error } = await this.supabase
            .from(item.table)
            .upsert(row, { onConflict: item.conflictTarget || 'id' });
          if (error) throw error;
        } else if (item.op === 'update') {
          const { id, ...rest } = row;
          const { error } = await this.supabase.from(item.table).update(rest).eq('id', String(id));
          if (error) throw error;
        } else if (item.op === 'delete') {
          const { error } = await this.supabase.from(item.table).delete().eq('id', String(row.id));
          if (error) throw error;
        }
        await idbDelete(this.idb, 'outbox', item.id);
      } catch (err) {
        console.warn('Outbox flush deferred:', item.table, err);
        this.syncState = 'error';
        break;
      }
    }
  }

  async seedCloudIfEmpty(): Promise<void> {
    if (!this.supabase || !this.session) return;
    const uid = this.session.user.id;
    const { data: existingSkills, error } = await this.supabase.from('skills').select('id').limit(1);
    if (error || (existingSkills && existingSkills.length > 0)) return;

    await this.supabase.from('skills').upsert(
      SEED_SKILLS.map(s => ({ ...s, user_id: uid })),
      { onConflict: 'user_id,id' },
    );
    await this.supabase.from('lessons').upsert(
      SEED_LESSONS.map(l => ({ ...l, user_id: uid })),
      { onConflict: 'user_id,slug' },
    );
    await this.supabase.from('cards').upsert(
      SEED_CARDS.map(c => ({ ...c, user_id: uid })),
      { onConflict: 'user_id,card_key' },
    );
  }

  async pullFromCloud(): Promise<void> {
    if (!this.supabase || !this.session || !navigator.onLine) return;
    const tables = ['skills', 'lessons', 'attempts', 'questions', 'cards', 'reviews'] as const;
    const results = await Promise.all(tables.map(t => this.supabase!.from(t).select('*')));

    for (let i = 0; i < tables.length; i += 1) {
      const { data, error } = results[i];
      if (!error && Array.isArray(data)) {
        const table = tables[i];
        await idbClear(this.idb, table);
        await idbPutMany(this.idb, table, data);
      }
    }
    this.lastSyncAt = new Date().toISOString();
    this.emit();
  }

  async syncNow(): Promise<void> {
    if (!this.supabase || !this.session) return;
    if (!navigator.onLine) {
      this.syncState = 'offline';
      this.emit();
      return;
    }
    this.syncState = 'syncing';
    this.emit();
    try {
      await this.seedCloudIfEmpty();
      await this.flushOutbox();
      await this.pullFromCloud();
      this.syncState = 'idle';
    } catch (err) {
      console.warn('Sync error:', err);
      this.syncState = 'error';
    }
    this.emit();
  }

  async getSnapshot(): Promise<Snapshot> {
    const [skills, lessons, attempts, questions, cards, reviews, outbox, metaRows] = await Promise.all([
      idbGetAll<Skill>(this.idb, 'skills'),
      idbGetAll<Lesson>(this.idb, 'lessons'),
      idbGetAll<Attempt>(this.idb, 'attempts'),
      idbGetAll<TutorQuestion>(this.idb, 'questions'),
      idbGetAll<Card>(this.idb, 'cards'),
      idbGetAll<ReviewRecord>(this.idb, 'reviews'),
      idbGetAll<OutboxItem>(this.idb, 'outbox'),
      idbGetAll<{ key: string; value: unknown }>(this.idb, 'meta'),
    ]);

    const meta: AppMeta = {};
    for (const row of metaRows) {
      (meta as Record<string, unknown>)[row.key] = row.value;
    }

    skills.sort((a, b) => a.branch_order - b.branch_order || a.sort_order - b.sort_order);
    lessons.sort((a, b) => a.sort_order - b.sort_order);
    questions.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    reviews.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    attempts.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

    return {
      skills,
      lessons,
      attempts,
      questions,
      cards,
      reviews,
      pendingOutbox: outbox.length,
      meta,
      mode: this.mode,
      syncState: this.syncState,
      lastSyncAt: this.lastSyncAt,
      userEmail: this.session?.user?.email || null,
    };
  }

  async setMeta(key: string, value: unknown): Promise<void> {
    await idbPut(this.idb, 'meta', { key, value });
  }

  async saveLessonProgress(lesson: Lesson, stepIdx: number): Promise<void> {
    const metaRows = await idbGetAll<{ key: string; value: unknown }>(this.idb, 'meta');
    const progRow = metaRows.find(r => r.key === 'lessonProgress');
    const progress = { ...((progRow?.value as AppMeta['lessonProgress']) || {}) };
    if (stepIdx > 0) {
      progress[lesson.id] = { stepIdx, updatedAt: new Date().toISOString() };
    } else {
      delete progress[lesson.id];
    }
    await idbPut(this.idb, 'meta', { key: 'lessonProgress', value: progress });

    if (stepIdx > 0 && (lesson.status === 'recommended' || lesson.status === 'available')) {
      const updated: Lesson = { ...lesson, status: 'active', updated_at: new Date().toISOString() };
      await idbPut(this.idb, 'lessons', updated);
      await this.enqueueOutbox('lessons', 'update', {
        id: updated.id,
        status: updated.status,
        updated_at: updated.updated_at,
      });
    }
    this.emit();
  }

  async clearLessonProgress(lessonId: string): Promise<void> {
    const metaRows = await idbGetAll<{ key: string; value: unknown }>(this.idb, 'meta');
    const progRow = metaRows.find(r => r.key === 'lessonProgress');
    const progress = { ...((progRow?.value as AppMeta['lessonProgress']) || {}) };
    if (lessonId in progress) {
      delete progress[lessonId];
      await idbPut(this.idb, 'meta', { key: 'lessonProgress', value: progress });
    }
  }

  async recordAttempt(params: {
    lessonId: string;
    stepId: string;
    kind: string;
    promptSnapshot?: Record<string, unknown>;
    answer: string;
    verdict: Verdict;
    listens?: number;
    ms?: number;
  }): Promise<Attempt> {
    const record: Attempt = {
      id: uuid(),
      lesson_id: params.lessonId,
      step_id: params.stepId,
      kind: params.kind,
      prompt_snapshot: params.promptSnapshot || {},
      answer: String(params.answer ?? ''),
      verdict: params.verdict,
      listens: params.listens || 0,
      ms: params.ms || 0,
      device: detectDevice(),
      created_at: new Date().toISOString(),
    };
    await idbPut(this.idb, 'attempts', record);
    await this.enqueueOutbox('attempts', 'upsert', record as unknown as Record<string, unknown>, 'id');
    this.emit();
    return record;
  }

  async askTutor(params: {
    lessonId?: string | null;
    stepId?: string | null;
    attemptId?: string | null;
    context?: Record<string, unknown>;
    text: string;
  }): Promise<TutorQuestion | null> {
    const clean = String(params.text || '').trim();
    if (!clean) return null;
    const record: TutorQuestion = {
      id: uuid(),
      lesson_id: params.lessonId ?? null,
      step_id: params.stepId ?? null,
      attempt_id: params.attemptId ?? null,
      context: params.context || {},
      text: clean,
      status: 'open',
      answer_md: null,
      created_at: new Date().toISOString(),
      answered_at: null,
    };
    await idbPut(this.idb, 'questions', record);
    await this.enqueueOutbox('questions', 'upsert', record as unknown as Record<string, unknown>, 'id');
    this.emit();
    return record;
  }

  async completeLesson(lesson: Lesson): Promise<Lesson> {
    await this.clearLessonProgress(lesson.id);
    const updated: Lesson = {
      ...lesson,
      status: 'completed',
      completed_at: lesson.completed_at || new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    await idbPut(this.idb, 'lessons', updated);
    await this.enqueueOutbox('lessons', 'update', {
      id: updated.id,
      status: updated.status,
      completed_at: updated.completed_at,
      updated_at: updated.updated_at,
    });
    this.emit();
    return updated;
  }

  async addCard(cardInput: AddCardInput): Promise<{ card: Card; created: boolean }> {
    const existing = await idbGetAll<Card>(this.idb, 'cards');
    const kind = cardInput.kind || 'fr_ru';
    const cardKey = cardInput.card_key || makeCardKey(kind, cardInput.front?.primary || cardInput.tts_text || '');
    const duplicate = existing.find(c => c.card_key === cardKey);
    if (duplicate) return { card: duplicate, created: false };

    const nowIso = new Date().toISOString();
    const record: Card = {
      id: uuid(),
      card_key: cardKey,
      kind,
      front: cardInput.front || { primary: '' },
      back: cardInput.back || { primary: '' },
      tts_text: cardInput.tts_text || '',
      tags: cardInput.tags || [],
      subskill_id: cardInput.subskill_id ?? null,
      source: cardInput.source || 'manual',
      source_ref: cardInput.source_ref ?? null,
      due: nowIso,
      stability: 0,
      difficulty: 0,
      elapsed_days: 0,
      scheduled_days: 0,
      reps: 0,
      lapses: 0,
      state: 0,
      last_review: null,
      suspended: false,
      created_at: nowIso,
      updated_at: nowIso,
    };
    await idbPut(this.idb, 'cards', record);
    await this.enqueueOutbox('cards', 'upsert', record as unknown as Record<string, unknown>, 'user_id,card_key');
    this.emit();
    return { card: record, created: true };
  }

  async submitReview(card: Card, ratingOutcome: RatingOutcome, ms = 0) {
    const stateBefore: ReviewRecord['state_before'] = {
      due: card.due,
      stability: card.stability,
      difficulty: card.difficulty,
      elapsed_days: card.elapsed_days,
      scheduled_days: card.scheduled_days,
      reps: card.reps,
      lapses: card.lapses,
      state: card.state,
      last_review: card.last_review,
    };

    const updatedCard: Card = {
      ...card,
      ...ratingOutcome.patch,
      updated_at: new Date().toISOString(),
    };

    const reviewRecord: ReviewRecord = {
      id: uuid(),
      card_id: card.id,
      rating: ratingOutcome.rating,
      state_before: stateBefore,
      scheduled_days: ratingOutcome.scheduled_days || 0,
      ms,
      device: detectDevice(),
      created_at: new Date().toISOString(),
    };

    await idbPut(this.idb, 'cards', updatedCard);
    await idbPut(this.idb, 'reviews', reviewRecord);
    await this.enqueueOutbox('cards', 'upsert', updatedCard as unknown as Record<string, unknown>, 'user_id,card_key');
    await this.enqueueOutbox('reviews', 'upsert', reviewRecord as unknown as Record<string, unknown>, 'id');
    this.emit();
    return { updatedCard, reviewRecord, stateBefore };
  }

  async undoReview(cardBefore: Card, reviewId: string): Promise<void> {
    const restored: Card = { ...cardBefore, updated_at: new Date().toISOString() };
    await idbPut(this.idb, 'cards', restored);
    await idbDelete(this.idb, 'reviews', reviewId);
    await this.enqueueOutbox('cards', 'upsert', restored as unknown as Record<string, unknown>, 'user_id,card_key');
    await this.enqueueOutbox('reviews', 'delete', { id: reviewId }, 'id');
    this.emit();
  }
}

export const db = new TutorDatabase();
