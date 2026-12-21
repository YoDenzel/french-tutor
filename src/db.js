// Offline-first persistence layer: IndexedDB local cache + outbox queue + Supabase sync & 6-digit OTP Auth.
import { CONFIG, isSupabaseConfigured } from './config.js';
import { SEED_SKILLS, SEED_LESSONS, SEED_CARDS } from './seed.js';
import { makeCardKey } from './srs.js';

const IDB_NAME = 'francais-tutor-v2-db';
const IDB_VERSION = 1;
const STORES = ['skills', 'lessons', 'attempts', 'questions', 'cards', 'reviews', 'outbox', 'meta'];

function uuid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function detectDevice() {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  return 'desktop';
}

function openIdb() {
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

async function idbGetAll(db, storeName) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(db, storeName, record) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbPutMany(db, storeName, records) {
  if (!records.length) return;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    for (const r of records) {
      store.put(r);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbDelete(db, storeName, key) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbClear(db, storeName) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

class TutorDatabase {
  constructor() {
    this.idb = null;
    this.supabase = null;
    this.session = null;
    this.syncState = 'idle'; // idle | syncing | offline | error
    this.lastSyncAt = null;
    this.listeners = new Set();
    this.realtimeChannel = null;
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    for (const fn of this.listeners) {
      try {
        fn();
      } catch {
        // Ignore subscriber errors
      }
    }
  }

  get mode() {
    if (!isSupabaseConfigured()) return 'local';
    return this.session ? 'cloud' : 'auth_required';
  }

  async init() {
    this.idb = await openIdb();

    if (isSupabaseConfigured()) {
      try {
        const mod = await import('https://esm.sh/@supabase/supabase-js@2');
        this.supabase = mod.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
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

  async ensureLocalSeed() {
    const existingSkills = await idbGetAll(this.idb, 'skills');
    if (!existingSkills.length) {
      await idbPutMany(this.idb, 'skills', SEED_SKILLS);
    }
    const existingLessons = await idbGetAll(this.idb, 'lessons');
    if (!existingLessons.length) {
      await idbPutMany(this.idb, 'lessons', SEED_LESSONS);
    }
    const existingCards = await idbGetAll(this.idb, 'cards');
    if (!existingCards.length) {
      await idbPutMany(this.idb, 'cards', SEED_CARDS);
    }
  }

  // --- Auth (Magic Link + Password for iOS PWA / Face ID) ---

  async sendMagicLink(email) {
    if (!this.supabase) throw new Error('Supabase не настроен');
    const redirectTo = `${window.location.origin}${window.location.pathname}`;
    const { error } = await this.supabase.auth.signInWithOtp({
      email: email.trim(),
      options: { shouldCreateUser: false, emailRedirectTo: redirectTo },
    });
    if (error) throw error;
  }

  async signInWithPassword(email, password) {
    if (!this.supabase) throw new Error('Supabase не настроен');
    const { data, error } = await this.supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) throw error;
    this.session = data.session;
    await this.syncNow();
    this.subscribeRealtime();
    this.emit();
    return data.session;
  }

  async updatePassword(newPassword) {
    if (!this.supabase || !this.session) throw new Error('Нужен вход в аккаунт');
    const { error } = await this.supabase.auth.updateUser({ password: newPassword });
    if (error) throw error;
  }

  async signOut() {
    if (this.supabase) {
      await this.supabase.auth.signOut();
    }
    this.session = null;
    this.unsubscribeRealtime();
    this.emit();
  }

  // --- Realtime ---

  subscribeRealtime() {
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
      // Realtime optional
    }
  }

  unsubscribeRealtime() {
    if (this.supabase && this.realtimeChannel) {
      this.supabase.removeChannel(this.realtimeChannel);
      this.realtimeChannel = null;
    }
  }

  // --- Outbox + Cloud Sync ---

  async enqueueOutbox(table, op, payload, conflictTarget = 'id') {
    if (!isSupabaseConfigured()) return;
    await idbPut(this.idb, 'outbox', {
      id: uuid(),
      table,
      op,
      payload,
      conflictTarget,
      created_at: new Date().toISOString(),
    });
    if (this.session && navigator.onLine) {
      this.flushOutbox();
    }
  }

  async flushOutbox() {
    if (!this.supabase || !this.session || !navigator.onLine) return;
    const queue = (await idbGetAll(this.idb, 'outbox')).sort(
      (a, b) => new Date(a.created_at) - new Date(b.created_at),
    );
    const uid = this.session.user.id;

    for (const item of queue) {
      try {
        const row = { ...item.payload, user_id: uid };
        if (item.op === 'upsert') {
          const { error } = await this.supabase
            .from(item.table)
            .upsert(row, { onConflict: item.conflictTarget || 'id' });
          if (error) throw error;
        } else if (item.op === 'update') {
          const { id, ...rest } = row;
          const { error } = await this.supabase.from(item.table).update(rest).eq('id', id);
          if (error) throw error;
        } else if (item.op === 'delete') {
          const { error } = await this.supabase.from(item.table).delete().eq('id', row.id);
          if (error) throw error;
        }
        await idbDelete(this.idb, 'outbox', item.id);
      } catch (err) {
        console.warn('Outbox flush deferred:', item.table, err?.message || err);
        this.syncState = 'error';
        break;
      }
    }
  }

  async seedCloudIfEmpty() {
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

  async pullFromCloud() {
    if (!this.supabase || !this.session || !navigator.onLine) return;
    const tables = ['skills', 'lessons', 'attempts', 'questions', 'cards', 'reviews'];
    const results = await Promise.all(tables.map(t => this.supabase.from(t).select('*')));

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

  async syncNow() {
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

  // --- Read Snapshot ---

  async getSnapshot() {
    const [skills, lessons, attempts, questions, cards, reviews, outbox, metaRows] = await Promise.all([
      idbGetAll(this.idb, 'skills'),
      idbGetAll(this.idb, 'lessons'),
      idbGetAll(this.idb, 'attempts'),
      idbGetAll(this.idb, 'questions'),
      idbGetAll(this.idb, 'cards'),
      idbGetAll(this.idb, 'reviews'),
      idbGetAll(this.idb, 'outbox'),
      idbGetAll(this.idb, 'meta'),
    ]);

    const meta = {};
    for (const row of metaRows) {
      meta[row.key] = row.value;
    }

    skills.sort((a, b) => a.branch_order - b.branch_order || a.sort_order - b.sort_order);
    lessons.sort((a, b) => a.sort_order - b.sort_order);
    questions.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    reviews.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    attempts.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));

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

  async setMeta(key, value) {
    await idbPut(this.idb, 'meta', { key, value });
  }

  async saveLessonProgress(lesson, stepIdx) {
    const metaRows = await idbGetAll(this.idb, 'meta');
    const progRow = metaRows.find(r => r.key === 'lessonProgress');
    const progress = { ...(progRow?.value || {}) };
    if (stepIdx > 0) {
      progress[lesson.id] = { stepIdx, updatedAt: new Date().toISOString() };
    } else {
      delete progress[lesson.id];
    }
    await idbPut(this.idb, 'meta', { key: 'lessonProgress', value: progress });

    if (stepIdx > 0 && (lesson.status === 'recommended' || lesson.status === 'available')) {
      const updated = {
        ...lesson,
        status: 'active',
        updated_at: new Date().toISOString(),
      };
      await idbPut(this.idb, 'lessons', updated);
      await this.enqueueOutbox('lessons', 'update', {
        id: updated.id,
        status: updated.status,
        updated_at: updated.updated_at,
      });
    }
    this.emit();
  }

  async clearLessonProgress(lessonId) {
    const metaRows = await idbGetAll(this.idb, 'meta');
    const progRow = metaRows.find(r => r.key === 'lessonProgress');
    const progress = { ...(progRow?.value || {}) };
    if (lessonId in progress) {
      delete progress[lessonId];
      await idbPut(this.idb, 'meta', { key: 'lessonProgress', value: progress });
    }
  }

  // --- Mutations ---

  async recordAttempt({ lessonId, stepId, kind, promptSnapshot, answer, verdict, listens = 0, ms = 0 }) {
    const record = {
      id: uuid(),
      lesson_id: lessonId,
      step_id: stepId,
      kind,
      prompt_snapshot: promptSnapshot || {},
      answer: String(answer ?? ''),
      verdict,
      listens,
      ms,
      device: detectDevice(),
      created_at: new Date().toISOString(),
    };
    await idbPut(this.idb, 'attempts', record);
    await this.enqueueOutbox('attempts', 'upsert', record, 'id');
    this.emit();
    return record;
  }

  async askTutor({ lessonId = null, stepId = null, attemptId = null, context = {}, text }) {
    const clean = String(text || '').trim();
    if (!clean) return null;
    const record = {
      id: uuid(),
      lesson_id: lessonId,
      step_id: stepId,
      attempt_id: attemptId,
      context,
      text: clean,
      status: 'open',
      answer_md: null,
      created_at: new Date().toISOString(),
      answered_at: null,
    };
    await idbPut(this.idb, 'questions', record);
    await this.enqueueOutbox('questions', 'upsert', record, 'id');
    this.emit();
    return record;
  }

  async completeLesson(lesson) {
    await this.clearLessonProgress(lesson.id);
    const updated = {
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

  async addCard(cardInput) {
    const existing = await idbGetAll(this.idb, 'cards');
    const cardKey = cardInput.card_key || makeCardKey(cardInput.kind, cardInput.front?.primary || cardInput.tts_text || '');
    const duplicate = existing.find(c => c.card_key === cardKey);
    if (duplicate) {
      return { card: duplicate, created: false };
    }

    const nowIso = new Date().toISOString();
    const record = {
      id: uuid(),
      card_key: cardKey,
      kind: cardInput.kind || 'fr_ru',
      front: cardInput.front || {},
      back: cardInput.back || {},
      tts_text: cardInput.tts_text || '',
      tags: cardInput.tags || [],
      subskill_id: cardInput.subskill_id || null,
      source: cardInput.source || 'manual',
      source_ref: cardInput.source_ref || null,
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
    await this.enqueueOutbox('cards', 'upsert', record, 'user_id,card_key');
    this.emit();
    return { card: record, created: true };
  }

  async submitReview(card, ratingOutcome, ms = 0) {
    const stateBefore = {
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

    const updatedCard = {
      ...card,
      ...ratingOutcome.patch,
      updated_at: new Date().toISOString(),
    };

    const reviewRecord = {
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
    await this.enqueueOutbox('cards', 'upsert', updatedCard, 'user_id,card_key');
    await this.enqueueOutbox('reviews', 'upsert', reviewRecord, 'id');
    this.emit();
    return { updatedCard, reviewRecord, stateBefore };
  }

  async undoReview(cardBefore, reviewId) {
    const restored = { ...cardBefore, updated_at: new Date().toISOString() };
    await idbPut(this.idb, 'cards', restored);
    await idbDelete(this.idb, 'reviews', reviewId);
    await this.enqueueOutbox('cards', 'upsert', restored, 'user_id,card_key');
    await this.enqueueOutbox('reviews', 'delete', { id: reviewId }, 'id');
    this.emit();
  }
}

export const db = new TutorDatabase();
