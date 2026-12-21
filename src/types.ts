export type TabId = 'today' | 'cards' | 'path';
export type BranchCode = 'A1' | 'A2' | 'B1+';
export type Verdict = 'correct' | 'near' | 'wrong';
export type CardKind = 'fr_ru' | 'ru_fr' | 'audio' | 'cloze' | 'pronunciation';
export type LessonStatus = 'draft' | 'recommended' | 'active' | 'available' | 'completed' | 'archived';

export interface Skill {
  id: string;
  branch: BranchCode;
  branch_title: string;
  branch_order: number;
  sort_order: number;
  title: string;
  short_title: string;
  level: number;
  target: number;
  evidence: string[];
  gaps: string[];
  syllabus: string[];
  criteria: Record<number, string>;
  next_check_at: string | null;
  updated_at: string;
}

export interface TheoryExample {
  fr: string;
  phonetic?: string;
  note?: string;
}

export interface DialogueLine {
  speaker: string;
  fr: string;
  ru: string;
}

export interface StorySentence {
  fr: string;
  ru: string;
}

export interface StoryQuestion {
  prompt: string;
  options: string[];
  answerIndex: number;
}

export interface TheoryStep {
  id: string;
  kind: 'theory';
  title: string;
  body: string;
  examples: TheoryExample[];
}

export interface TapSilentStep {
  id: string;
  kind: 'tap_silent';
  prompt: string;
  word: string;
  translation?: string;
  audio?: string;
  silentIndices: number[];
  correctAnswer: string;
  interleaved?: boolean;
}

export interface ChoiceStep {
  id: string;
  kind: 'choice' | 'listen_choice';
  prompt: string;
  frenchFocus?: string;
  audio?: string;
  options: string[];
  answerIndex: number;
  correctAnswer: string;
  interleaved?: boolean;
}

export interface TileBuildStep {
  id: string;
  kind: 'tile_build';
  prompt: string;
  tiles: string[];
  accepted: string[];
  audio?: string;
  interleaved?: boolean;
}

export interface TypeRecallStep {
  id: string;
  kind: 'type_recall' | 'dictation';
  prompt: string;
  hintRu?: string;
  accepted: string[];
  audio?: string;
  interleaved?: boolean;
}

export interface DialogueStep {
  id: string;
  kind: 'dialogue';
  title?: string;
  prompt: string;
  lines: DialogueLine[];
  yourTurnPrompt: string;
  options: string[];
  answerIndex: number;
  correctAnswer: string;
}

export interface StoryStep {
  id: string;
  kind: 'story';
  title: string;
  subtitle?: string;
  sentences: StorySentence[];
  questions: StoryQuestion[];
}

export interface ShadowingStep {
  id: string;
  kind: 'shadowing';
  prompt: string;
  phrase: string;
  phonetic?: string;
  translation: string;
  tip?: string;
  audio?: string;
}

export interface FreeWriteStep {
  id: string;
  kind: 'free_write';
  prompt: string;
  hintRu?: string;
  checklist?: string[];
  sampleModel: string;
  sampleRu?: string;
}

export type LessonStep =
  | TheoryStep
  | TapSilentStep
  | ChoiceStep
  | TileBuildStep
  | TypeRecallStep
  | DialogueStep
  | StoryStep
  | ShadowingStep
  | FreeWriteStep;

export interface SuggestedCard {
  kind: CardKind;
  front: {
    primary: string;
    subtitle?: string;
    word?: string;
    silentIndices?: number[];
    accepted?: string[];
  };
  back: {
    primary: string;
    note?: string;
  };
  tts_text: string;
  tags: string[];
}

export interface Lesson {
  id: string;
  slug: string;
  sort_order: number;
  branch_id: string;
  subskill_id: string;
  title: string;
  subtitle: string;
  duration_min: number;
  status: LessonStatus;
  origin: 'seed' | 'agent';
  completed_at: string | null;
  debriefed_at: string | null;
  debrief_md: string | null;
  created_at: string;
  updated_at: string;
  body: {
    steps: LessonStep[];
    suggestedCards?: SuggestedCard[];
  };
}

export interface Attempt {
  id: string;
  lesson_id: string;
  step_id: string;
  kind: string;
  prompt_snapshot: Record<string, unknown>;
  answer: string;
  verdict: Verdict;
  listens: number;
  ms: number;
  device: string;
  created_at: string;
}

export interface TutorQuestion {
  id: string;
  lesson_id: string | null;
  step_id: string | null;
  attempt_id: string | null;
  context: Record<string, unknown>;
  text: string;
  status: 'open' | 'answered';
  answer_md: string | null;
  created_at: string;
  answered_at: string | null;
}

export interface Card {
  id: string;
  card_key: string;
  kind: CardKind;
  front: {
    primary: string;
    subtitle?: string;
    word?: string;
    silentIndices?: number[];
    accepted?: string[];
  };
  back: {
    primary: string;
    note?: string;
  };
  tts_text: string;
  tags: string[];
  subskill_id: string | null;
  source: 'lesson' | 'debrief' | 'manual';
  source_ref: string | null;
  due: string;
  stability: number;
  difficulty: number;
  elapsed_days: number;
  scheduled_days: number;
  reps: number;
  lapses: number;
  state: number;
  last_review: string | null;
  suspended: boolean;
  created_at: string;
  updated_at: string;
}

export interface ReviewRecord {
  id: string;
  card_id: string;
  rating: 1 | 2 | 3 | 4;
  state_before: {
    due: string;
    stability: number;
    difficulty: number;
    elapsed_days: number;
    scheduled_days: number;
    reps: number;
    lapses: number;
    state: number;
    last_review: string | null;
  };
  scheduled_days: number;
  ms: number;
  device: string;
  created_at: string;
}

export interface LessonProgressEntry {
  stepIdx: number;
  updatedAt: string;
}

export interface AppMeta {
  newPerDay?: number;
  reviewsPerDay?: number;
  lessonProgress?: Record<string, LessonProgressEntry>;
}

export interface Snapshot {
  skills: Skill[];
  lessons: Lesson[];
  attempts: Attempt[];
  questions: TutorQuestion[];
  cards: Card[];
  reviews: ReviewRecord[];
  pendingOutbox: number;
  meta: AppMeta;
  mode: 'local' | 'cloud' | 'auth_required';
  syncState: 'idle' | 'syncing' | 'offline' | 'error';
  lastSyncAt: string | null;
  userEmail: string | null;
}
