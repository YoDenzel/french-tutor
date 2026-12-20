// French pronunciation (Web Speech API), accent bar helpers, and diacritic-aware grading.

export const ACCENT_KEYS = ['é', 'è', 'ê', 'ë', 'à', 'â', 'ç', 'ù', 'û', 'ô', 'î', 'ï', 'œ', '’'];

const POSTFIX_MAP = {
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

export function applyDesktopPostfixShortcut(inputEl) {
  const pos = inputEl.selectionStart;
  if (pos === null || pos < 2) {
    return false;
  }
  const val = inputEl.value;
  const pair = val.slice(pos - 2, pos);
  const lowerPair = pair.toLowerCase();
  const replacement = POSTFIX_MAP[lowerPair];
  if (!replacement) {
    return false;
  }
  const cased = pair[0] === pair[0].toUpperCase() ? replacement.toUpperCase() : replacement;
  inputEl.value = val.slice(0, pos - 2) + cased + val.slice(pos);
  inputEl.setSelectionRange(pos - 1, pos - 1);
  return true;
}

export function insertCharAtCursor(inputEl, ch) {
  const start = inputEl.selectionStart ?? inputEl.value.length;
  const end = inputEl.selectionEnd ?? inputEl.value.length;
  const val = inputEl.value;
  inputEl.value = val.slice(0, start) + ch + val.slice(end);
  const nextPos = start + ch.length;
  inputEl.focus();
  inputEl.setSelectionRange(nextPos, nextPos);
}

export function normalizeBase(text) {
  return String(text ?? '')
    .normalize('NFC')
    .replace(/[\u2018\u2019\u02BC`]/g, "'") // Normalize iOS smart apostrophes to straight '
    .replace(/\s*'\s*/g, "'")
    .replace(/[.,!?;:«»"()—–-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function stripDiacritics(text) {
  return normalizeBase(text)
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC');
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Highlights diacritic / character differences between expected and user input.
 */
export function buildAccentDiffHtml(userRaw, expectedRaw) {
  const u = normalizeBase(userRaw);
  const e = normalizeBase(expectedRaw);
  const uChars = Array.from(u);
  const eChars = Array.from(e);
  const len = Math.max(uChars.length, eChars.length);
  let html = '';
  for (let i = 0; i < len; i += 1) {
    const ec = eChars[i] ?? '';
    const uc = uChars[i] ?? '';
    if (!ec) continue;
    if (ec === uc) {
      html += escapeHtml(ec);
    } else {
      html += `<mark class="diff-mark">${escapeHtml(ec)}</mark>`;
    }
  }
  return html;
}

/**
 * Grades typed French input against an array of accepted variants.
 * Returns { verdict: 'correct' | 'near' | 'wrong', matchedExpected, diffHtml }
 */
export function gradeFrenchInput(userInput, acceptedList) {
  const list = Array.isArray(acceptedList) ? acceptedList : [acceptedList];
  const normUser = normalizeBase(userInput);
  if (!normUser) {
    return { verdict: 'wrong', matchedExpected: list[0] || '', diffHtml: escapeHtml(list[0] || '') };
  }

  for (const candidate of list) {
    if (normalizeBase(candidate) === normUser) {
      return {
        verdict: 'correct',
        matchedExpected: candidate,
        diffHtml: escapeHtml(candidate),
      };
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

  return {
    verdict: 'wrong',
    matchedExpected: list[0] || '',
    diffHtml: escapeHtml(list[0] || ''),
  };
}

// --- Web Speech API (French TTS) ---

export const speechSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;
let cachedVoice = null;

function pickBestFrenchVoice() {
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

export function speakFrench(text, rate = 0.94) {
  if (!speechSupported || !text) return false;
  const clean = String(text).replace(/…/g, '').replace(/\s+/g, ' ').trim();
  if (!clean) return false;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(clean);
    u.lang = 'fr-FR';
    u.rate = rate;
    if (!cachedVoice) {
      cachedVoice = pickBestFrenchVoice();
    }
    if (cachedVoice) {
      u.voice = cachedVoice;
    }
    window.speechSynthesis.speak(u);
    return true;
  } catch {
    return false;
  }
}
