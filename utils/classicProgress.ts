import type { WordEntry } from '../types.ts';
import { normalizeSpelling } from './classicSpelling.ts';
import { getShanghaiDateString } from './timezone.ts';
import { chineseWordMeaning } from './wordMeaningLocale.ts';

const outcomes = ['revealed', 'hint', 'corrected', 'independent'] as const;
type Outcome = typeof outcomes[number];
type Entry = { id: string; sense: string; at: number; outcome: Outcome };
const limit = 200;
const storageKey = (userId: string) => `classic.progress.v1:${userId}`;
const validTime = (at: number) => Number.isSafeInteger(at) && at > 0 && Number.isFinite(new Date(at).getTime());

// A word can be edited in place. Compare its spelling and active meaning as well as its row ID.
function senseOf(word: WordEntry) {
  const selected = word.meaning_options?.find(option => option.key === word.selected_meaning_key);
  return JSON.stringify([
    (word.language || 'en').toLowerCase(), normalizeSpelling(word.text),
    word.selected_meaning_key || '', selected?.partOfSpeech || '',
    chineseWordMeaning(word) || selected?.definitionEn || word.definition_en || '',
  ]);
}

function read(userId: string): Entry[] {
  const raw = localStorage.getItem(storageKey(userId));
  if (!raw) return [];
  let entries: unknown;
  try { entries = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(entries) || entries.length > limit) return [];
  return entries.filter(row => typeof row?.id === 'string' && typeof row.sense === 'string'
    && validTime(row.at) && outcomes.includes(row.outcome));
}

/** Keep one outcome per word, including independent attempts that supersede older hints. */
export function rememberClassicProgress(userId: string, word: WordEntry, occurredAt: number, outcome: Outcome): void {
  if (!userId?.trim() || !word.id || !word.text.trim() || word.deleted || !validTime(occurredAt)
    || (word.last_tested ?? 0) > occurredAt || !outcomes.includes(outcome)) return;
  try {
    const entries = read(userId);
    if (entries.some(row => row.id === word.id && row.at >= occurredAt)) return;
    const recent = entries.filter(row => row.id !== word.id);
    recent.push({ id: word.id, sense: senseOf(word), at: occurredAt, outcome });
    recent.sort((a, b) => b.at - a.at);
    localStorage.setItem(storageKey(userId), JSON.stringify(recent.slice(0, limit)));
  } catch {
    // This optional comparison must never block an answer or a learning record.
  }
}

/** Called for a first-try independent answer, before replacing the previous attempt. */
export function previousClassicProgress(userId: string, word: WordEntry, now: number, isZh: boolean): string | undefined {
  if (!userId?.trim() || !word.id || !word.text.trim() || word.deleted || !validTime(now)
    || !word.last_tested || word.last_tested >= now) return;
  try {
    const entry = read(userId).find(row => row.id === word.id);
    if (!entry || entry.outcome === 'independent' || entry.at !== word.last_tested || entry.sense !== senseOf(word)) return;
    const day = getShanghaiDateString(entry.at);
    if (day === getShanghaiDateString(now)) return;
    const yesterday = day === getShanghaiDateString(now - 86_400_000);
    const text = word.text.trim();
    if (isZh) {
      const before = { revealed: `看过“${text}”的答案`, hint: `拼“${text}”时用过提示`, corrected: `改过才拼对“${text}”` };
      return `${yesterday ? '昨天' : '上次'}你${before[entry.outcome]}，今天自己一次就拼对了！`;
    }
    const before = { revealed: 'saw the answer for', hint: 'used a hint for', corrected: 'corrected' };
    return `${yesterday ? 'Yesterday' : 'Last time'} you ${before[entry.outcome]} “${text}”. Today you got it on your first try, all by yourself!`;
  } catch {
    return undefined;
  }
}
