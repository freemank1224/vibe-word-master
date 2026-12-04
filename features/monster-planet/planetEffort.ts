import type { LearningResult } from '../../services/learningRecordStore.ts';
import { getShanghaiDateString } from '../../utils/timezone.ts';

export const EFFORT_RULES = {
  newWord: 2,
  dailyNewWordLimit: 12,
  firstReview: 1,
  independentBonus: 2,
  dailyReviewLimit: 20,
  activeDayAdditions: 3,
  activeDayReviews: 5,
  milestoneDays: 3,
  milestoneBonus: 4,
} as const;

type SavedWord = { text: string; language?: string | null; id?: string };
type EffortDay = {
  additions: number;
  reviews: { word: string; eventId: string; independent: boolean }[];
};
export interface PlanetEffort {
  total: number;
  learnedWords: string[];
  days: Record<string, EffortDay>;
}
export interface PlanetReviewAttempt {
  eventId: string;
  occurredAt: number;
  result: Pick<LearningResult, 'wordId' | 'status' | 'hintUsed' | 'hadMistake'>;
  /** A classic test can reveal the solution without submitting any answer. */
  submitted?: boolean;
  usedDefinition?: boolean;
}
export const createPlanetEffort = (): PlanetEffort => ({ total: 0, learnedWords: [], days: {} });
const emptyDay = (): EffortDay => ({ additions: 0, reviews: [] });
export const normalizeStudyWord = (raw: string): string =>
  raw.normalize('NFKC').trim().toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, ' ');
function wordKey(word: SavedWord) {
  const text = normalizeStudyWord(word.text);
  return text ? (word.language?.trim().toLowerCase() || 'en') + ':' + text : '';
}
const calendarKey = /^\d{4}-\d{2}-\d{2}$/;
export const isActiveEffortDay = (d: EffortDay): boolean =>
  d.additions >= EFFORT_RULES.activeDayAdditions || d.reviews.length >= EFFORT_RULES.activeDayReviews;
function awardDay(state: PlanetEffort, date: string, updated: EffortDay, points: number): PlanetEffort {
  const days = { ...state.days, [date]: updated };
  const prior = state.days[date];
  if ((!prior || !isActiveEffortDay(prior)) && isActiveEffortDay(updated)) {
    const activeDays = Object.values(days).filter(isActiveEffortDay).length;
    if (activeDays % EFFORT_RULES.milestoneDays === 0) points += EFFORT_RULES.milestoneBonus;
  }
  return { ...state, total: state.total + points, days };
}

/** Saved editor drafts that omit an id are newly added words; edits and bulk library imports earn no credit. */
export function creditSavedWords(state: PlanetEffort, saved: readonly SavedWord[], library: readonly SavedWord[], date = getShanghaiDateString()): PlanetEffort {
  if (!calendarKey.test(date)) return state;
  const existing = new Set(library.map(wordKey));
  const learned = new Set(state.learnedWords);
  for (const word of saved) {
    const key = wordKey(word);
    if (!word.id && key && !existing.has(key)) learned.add(key);
  }
  const fresh = learned.size - state.learnedWords.length;
  if (!fresh) return state;
  const day = state.days[date] ?? emptyDay();
  const eligible = Math.min(fresh, EFFORT_RULES.dailyNewWordLimit - day.additions);
  const next = { ...state, learnedWords: [...learned] };
  return eligible ? awardDay(next, date, { ...day, additions: day.additions + eligible }, eligible * EFFORT_RULES.newWord) : next;
}

export function creditPlanetReview(state: PlanetEffort, word: SavedWord & { id: string }, attempt: PlanetReviewAttempt): PlanetEffort {
  const { result, eventId, occurredAt } = attempt;
  if (attempt.submitted === false || !eventId || !Number.isFinite(occurredAt) || occurredAt <= 0 ||
      word.id !== result.wordId || (result.status !== 'correct' && result.status !== 'incorrect')) return state;
  const date = getShanghaiDateString(occurredAt);
  const day = state.days[date] ?? emptyDay();
  const key = wordKey(word);
  if (!key || day.reviews.length >= EFFORT_RULES.dailyReviewLimit || day.reviews.some(review => review.word === key)) return state;
  if (Object.values(state.days).some(history => history.reviews.some(review => review.eventId === eventId))) return state;
  const independent = result.status === 'correct' && result.hintUsed === false && result.hadMistake === false && attempt.usedDefinition !== true;
  const review = { word: key, eventId, independent };
  const points = EFFORT_RULES.firstReview + (independent ? EFFORT_RULES.independentBonus : 0);
  return awardDay(state, date, { ...day, reviews: [...day.reviews, review] }, points);
}

const objectLike = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
export function isPlanetEffort(value: unknown): value is PlanetEffort {
  if (!objectLike(value) || !Number.isSafeInteger(value.total) || !Array.isArray(value.learnedWords) ||
      !value.learnedWords.every(key => typeof key === 'string' && key.length > 0) ||
      new Set(value.learnedWords).size !== value.learnedWords.length || !objectLike(value.days)) return false;
  let points = 0, activeDays = 0, additions = 0;
  const events = new Set<string>();
  for (const [date, day] of Object.entries(value.days)) {
    if (!calendarKey.test(date) || !objectLike(day) || typeof day.additions !== 'number' ||
        !Number.isSafeInteger(day.additions) || day.additions < 0 || day.additions > EFFORT_RULES.dailyNewWordLimit ||
        !Array.isArray(day.reviews) || day.reviews.length > EFFORT_RULES.dailyReviewLimit) return false;
    const dailyWords = new Set<string>();
    for (const r of day.reviews) {
      if (!objectLike(r) || typeof r.word !== 'string' || !r.word || dailyWords.has(r.word) ||
          typeof r.eventId !== 'string' || !r.eventId || events.has(r.eventId) || typeof r.independent !== 'boolean') return false;
      dailyWords.add(r.word);
      events.add(r.eventId);
      points += EFFORT_RULES.firstReview + (r.independent ? EFFORT_RULES.independentBonus : 0);
    }
    additions += day.additions;
    if (day.additions >= EFFORT_RULES.activeDayAdditions || dailyWords.size >= EFFORT_RULES.activeDayReviews) activeDays++;
  }
  const total = points + additions * EFFORT_RULES.newWord + Math.floor(activeDays / EFFORT_RULES.milestoneDays) * EFFORT_RULES.milestoneBonus;
  return additions <= value.learnedWords.length && value.total === total;
}
