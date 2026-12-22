import type { Verdict } from '../types';
import { CONFIG } from './config';

export const ACCENT_KEYS = ['é', 'è', 'ê', 'ë', 'à', 'â', 'ç', 'ù', 'û', 'ô', 'î', 'ï', 'œ', '’'];

const POSTFIX_MAP: Record<string, string> = {
  "e'": 'é',
  'e`': 'è',
  'e^': 'ê',
  'e"': 'ë',
  'a`': 'à',
  'a^': 'â',
  'c,': 'ç',
  'u`': 'ù',
  'u^': 'û',
  'o^': 'ô',
  'i^': 'î',
  'i"': 'ï',
};

export function applyDesktopPostfixShortcut(inputEl: HTMLInputElement | HTMLTextAreaElement): string | null {
  const pos = inputEl.selectionStart;
  if (pos === null || pos < 2) return null;
  const val = inputEl.value;
  const pair = val.slice(pos - 2, pos);
  const replacement = POSTFIX_MAP[pair.toLowerCase()];
  if (!replacement) return null;
  const cased = pair[0] === pair[0].toUpperCase() ? replacement.toUpperCase() : replacement;
  const nextVal = val.slice(0, pos - 2) + cased + val.slice(pos);
  inputEl.value = nextVal;
  inputEl.setSelectionRange(pos - 1, pos - 1);
  return nextVal;
}

export function insertCharAtCursor(inputEl: HTMLInputElement | HTMLTextAreaElement, ch: string): string {
  const start = inputEl.selectionStart ?? inputEl.value.length;
  const end = inputEl.selectionEnd ?? inputEl.value.length;
  const val = inputEl.value;
  const nextVal = val.slice(0, start) + ch + val.slice(end);
  inputEl.value = nextVal;
  const nextPos = start + ch.length;
  inputEl.focus();
  inputEl.setSelectionRange(nextPos, nextPos);
  return nextVal;
}

export function normalizeBase(text: string): string {
  return String(text ?? '')
    .normalize('NFC')
    .replace(/[\u2018\u2019\u02BC`]/g, "'")
    .replace(/\s*'\s*/g, "'")
    .replace(/[.,!?;:«»"()—–-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function stripDiacritics(text: string): string {
  return normalizeBase(text)
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC');
}

function escapeHtml(s: string): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildAccentDiffHtml(userRaw: string, expectedRaw: string): string {
  const uChars = Array.from(normalizeBase(userRaw));
  const eChars = Array.from(normalizeBase(expectedRaw));
  const len = Math.max(uChars.length, eChars.length);
  let html = '';
  for (let i = 0; i < len; i += 1) {
    const ec = eChars[i] ?? '';
    const uc = uChars[i] ?? '';
    if (!ec) continue;
    html += ec === uc ? escapeHtml(ec) : `<mark class="diff-mark">${escapeHtml(ec)}</mark>`;
  }
  return html;
}

export interface GradeResult {
  verdict: Verdict;
  matchedExpected: string;
  diffHtml: string;
}

export function gradeFrenchInput(userInput: string, acceptedList: string[] | string): GradeResult {
  const list = Array.isArray(acceptedList) ? acceptedList : [acceptedList];
  const normUser = normalizeBase(userInput);
  if (!normUser) {
    return { verdict: 'wrong', matchedExpected: list[0] || '', diffHtml: escapeHtml(list[0] || '') };
  }

  for (const candidate of list) {
    if (normalizeBase(candidate) === normUser) {
      return { verdict: 'correct', matchedExpected: candidate, diffHtml: escapeHtml(candidate) };
    }
  }

  const strippedUser = stripDiacritics(userInput);
  for (const candidate of list) {
    if (stripDiacritics(candidate) === strippedUser) {
      return {
        verdict: 'near',
        matchedExpected: candidate,
        diffHtml: buildAccentDiffHtml(userInput, candidate),
      };
    }
  }

  return { verdict: 'wrong', matchedExpected: list[0] || '', diffHtml: escapeHtml(list[0] || '') };
}

// --- Native French Neural TTS (Supabase Storage MP3/WAV + on-demand Gemini TTS + Web Speech fallback) ---

export const speechSupported = typeof window !== 'undefined' && (typeof Audio !== 'undefined' || 'speechSynthesis' in window);

type TtsResolver = (text: string) => Promise<{ url: string }>;
let remoteTtsResolver: TtsResolver | null = null;

export function registerRemoteTtsResolver(fn: TtsResolver): void {
  remoteTtsResolver = fn;
}

// MUST STAY BYTE-FOR-BYTE IDENTICAL WITH scripts/generate-tts.mjs & supabase/functions/tutor-ai/index.ts
export function cleanTtsText(text: string): string {
  return String(text ?? '')
    .replace(/\s*\(\d+\)/g, '')
    .replace(/\s*[·/]\s*/g, ', ')
    .replace(/…/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function ttsClipKey(rawText: string): string {
  const s = cleanTtsText(rawText).normalize('NFC').toLowerCase();
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

function getNeuralClipUrl(rawText: string, ext: 'mp3' | 'wav' = 'mp3'): string | null {
  if (!CONFIG.SUPABASE_URL) return null;
  const key = ttsClipKey(rawText);
  return `${CONFIG.SUPABASE_URL}/storage/v1/object/public/tts/${key}.${ext}`;
}

let activeAudio: HTMLAudioElement | null = null;
let speakSeq = 0;
const missingMp3Keys = new Set<string>();
const missingWavKeys = new Set<string>();
const resolvedUrls = new Map<string, string>();
const failedRemoteKeys = new Set<string>();
let cachedVoice: SpeechSynthesisVoice | null = null;

function normLang(lang: string | undefined): string {
  return String(lang || '').replace('_', '-').toLowerCase();
}

function pickBestFrenchVoice(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;

  const frFrance = voices.filter(v => normLang(v.lang) === 'fr-fr');
  const frAny = voices.filter(v => normLang(v.lang).startsWith('fr'));

  const preferred = ['Google français', 'Denise', 'Henri', 'Audrey', 'Aurélie', 'Thomas', 'Amélie'];
  for (const name of preferred) {
    const hit = frFrance.find(v => v.name.includes(name)) || frAny.find(v => v.name.includes(name));
    if (hit) return hit;
  }
  return frFrance[0] || frAny[0] || null;
}

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  cachedVoice = pickBestFrenchVoice();
  window.speechSynthesis.onvoiceschanged = () => {
    cachedVoice = pickBestFrenchVoice();
  };
}

function speakWithWebSpeech(clean: string, rate: number, onEnd?: () => void): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return false;
  try {
    const synth = window.speechSynthesis;
    const wasBusy = synth.speaking || synth.pending;
    if (wasBusy) synth.cancel();

    const run = () => {
      const voice = cachedVoice || pickBestFrenchVoice();
      if (voice) cachedVoice = voice;
      const u = new SpeechSynthesisUtterance(clean);
      u.lang = voice ? voice.lang : 'fr-FR';
      u.rate = rate;
      if (voice) u.voice = voice;
      if (onEnd) u.onend = onEnd;
      synth.speak(u);
    };

    if (wasBusy) setTimeout(run, 25);
    else run();
    return true;
  } catch {
    return false;
  }
}

export function stopSpeaking(): void {
  speakSeq += 1;
  if (activeAudio) {
    try {
      activeAudio.pause();
      activeAudio.currentTime = 0;
    } catch {
      // ignore
    }
    activeAudio = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

function playAudioUrl(url: string, rate: number, seq: number, onFail: () => void, onEnd?: () => void): void {
  if (seq !== speakSeq || typeof Audio === 'undefined') return;
  const audio = new Audio(url);
  audio.preload = 'auto';
  audio.playbackRate = rate < 0.85 ? Math.max(0.65, rate) : 1.0;
  if ('preservesPitch' in audio) {
    (audio as HTMLAudioElement & { preservesPitch: boolean }).preservesPitch = true;
  }
  activeAudio = audio;

  let failed = false;
  const failOnce = () => {
    if (failed) return;
    failed = true;
    if (activeAudio === audio) activeAudio = null;
    if (seq === speakSeq) onFail();
  };

  audio.onerror = failOnce;
  if (onEnd) {
    audio.onended = () => {
      if (activeAudio === audio) activeAudio = null;
      if (seq === speakSeq) onEnd();
    };
  }

  const p = audio.play();
  if (p && typeof p.catch === 'function') {
    p.catch(() => failOnce());
  }
}

export function speakFrench(text: string, rate = 0.94, onEnd?: () => void): boolean {
  const clean = cleanTtsText(text);
  if (!clean) return false;

  stopSpeaking();
  const seq = speakSeq;
  const key = ttsClipKey(text);

  const tryRemoteOrFallback = () => {
    if (remoteTtsResolver && !failedRemoteKeys.has(key) && typeof navigator !== 'undefined' && navigator.onLine) {
      remoteTtsResolver(clean)
        .then(({ url }) => {
          if (!url) throw new Error('No TTS url');
          resolvedUrls.set(key, url);
          missingWavKeys.delete(key);
          playAudioUrl(url, rate, seq, () => speakWithWebSpeech(clean, rate, onEnd), onEnd);
        })
        .catch(() => {
          failedRemoteKeys.add(key);
          if (seq === speakSeq) speakWithWebSpeech(clean, rate, onEnd);
        });
    } else {
      speakWithWebSpeech(clean, rate, onEnd);
    }
  };

  const tryWav = () => {
    const wavUrl = !missingWavKeys.has(key) ? getNeuralClipUrl(text, 'wav') : null;
    if (wavUrl && typeof Audio !== 'undefined') {
      playAudioUrl(
        wavUrl,
        rate,
        seq,
        () => {
          missingWavKeys.add(key);
          tryRemoteOrFallback();
        },
        onEnd,
      );
    } else {
      tryRemoteOrFallback();
    }
  };

  // 1. Known resolved URL in memory
  const known = resolvedUrls.get(key);
  if (known && typeof Audio !== 'undefined') {
    playAudioUrl(known, rate, seq, () => {
      resolvedUrls.delete(key);
      speakWithWebSpeech(clean, rate, onEnd);
    }, onEnd);
    return true;
  }

  // 2. Try pre-generated studio MP3 synchronously (preserves iOS Safari tap gesture)
  const mp3Url = !missingMp3Keys.has(key) ? getNeuralClipUrl(text, 'mp3') : null;
  if (mp3Url && typeof Audio !== 'undefined') {
    playAudioUrl(
      mp3Url,
      rate,
      seq,
      () => {
        missingMp3Keys.add(key);
        tryWav();
      },
      onEnd,
    );
    return true;
  }

  // 3. Try cached Gemini WAV -> on-demand Gemini TTS -> Web Speech
  tryWav();
  return true;
}
