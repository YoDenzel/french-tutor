import type { Verdict } from '../types';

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

export const speechSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;
let cachedVoice: SpeechSynthesisVoice | null = null;

function pickBestFrenchVoice(): SpeechSynthesisVoice | null {
  if (!speechSupported) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;
  const preferred = ['Thomas', 'Amélie', 'Audrey', 'Aurélie', 'Denise', 'Henri', 'Google français'];
  for (const name of preferred) {
    const hit = voices.find(v => v.lang && v.lang.toLowerCase().startsWith('fr') && v.name.includes(name));
    if (hit) return hit;
  }
  return (
    voices.find(v => v.lang && v.lang.toLowerCase() === 'fr-fr') ||
    voices.find(v => v.lang && v.lang.toLowerCase().startsWith('fr')) ||
    null
  );
}

if (speechSupported) {
  cachedVoice = pickBestFrenchVoice();
  window.speechSynthesis.onvoiceschanged = () => {
    cachedVoice = pickBestFrenchVoice();
  };
}

export function speakFrench(text: string, rate = 0.94, onEnd?: () => void): boolean {
  if (!speechSupported || !text) return false;
  const clean = String(text).replace(/…/g, '').replace(/\s+/g, ' ').trim();
  if (!clean) return false;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(clean);
    u.lang = 'fr-FR';
    u.rate = rate;
    if (!cachedVoice) cachedVoice = pickBestFrenchVoice();
    if (cachedVoice) u.voice = cachedVoice;
    if (onEnd) u.onend = onEnd;
    window.speechSynthesis.speak(u);
    return true;
  } catch {
    return false;
  }
}

export function stopSpeaking(): void {
  if (speechSupported) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}
