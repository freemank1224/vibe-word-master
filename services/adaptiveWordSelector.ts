/** Deterministic, explainable selection: overdue reviews never lose to random sampling. */
import type { WordEntry, InputSession } from '../types.ts';
import { WORD_LEARNING_CONFIG } from '../config/wordLearningConfig.ts';
import { DAY_MS, getReviewSchedule, type ReviewSchedule } from './reviewScheduler.ts';

export type ReviewSelectionCategory = 'due_relearning' | 'due_review' | 'new' | 'upcoming';
export interface RankedReviewWord {
  word: WordEntry;
  category: ReviewSelectionCategory;
  reason: string;
  dueAt: number | null;
  overdueDays: number;
  estimatedRetention: number | null;
  priority: number;
  schedule: ReviewSchedule;
}

export interface ReviewQueueSummary {
  candidateCount: number;
  selectedCount: number;
  dueRelearningCount: number;
  dueReviewCount: number;
  newCount: number;
  upcomingCount: number;
  remainingDueCount: number;
  nextDueAt: number | null;
}

export interface ReviewQueueResult {
  words: WordEntry[];
  selected: RankedReviewWord[];
  summary: ReviewQueueSummary;
}

export interface SmartTestQueueSummary {
  newCount: number;
  mistakeCount: number;
  hardCount: number;
  dueCount: number;
}

interface SmartTestQueuePlan {
  words: WordEntry[];
  summary: SmartTestQueueSummary;
}

const bands: Record<ReviewSelectionCategory, number> = { due_relearning: 0, due_review: 1, new: 2, upcoming: 3 };
const finiteOrZero = (value: number) => Number.isFinite(value) ? Math.max(0, value) : 0;
const textKey = (word: WordEntry) => `${(word.language || 'en').trim().toLowerCase()}:${word.text.normalize('NFKC').trim().toLowerCase()}`;
const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const reviewConfig = WORD_LEARNING_CONFIG.reviewScheduler;

function smartReviewPriority({ word, schedule }: RankedReviewWord): number {
  const loss = 1 - (schedule.estimatedRetention ?? 1);
  const errors = finiteOrZero(word.error_count);
  const difficulty = ((schedule.state?.difficulty ?? reviewConfig.initialDifficulty) - 1) / 9;
  const lapses = Math.min(4, schedule.state?.lapses ?? 0) / 4;
  // Bound each signal so a very old due date cannot drown out every recent mistake.
  return 60 * (loss / (loss + (1 - reviewConfig.targetRetention))) + 20 * (errors / (errors + 2))
    + 12 * difficulty + 8 * lapses;
}

function isReadyForSmartReview({ word, schedule }: RankedReviewWord, now: number): boolean {
  if (schedule.isDue) return true;
  if (schedule.phase !== 'review' || !schedule.state) return false;
  const minimumSpacing = Math.max(reviewConfig.minimumIndependentSpacingMinutes * 60_000,
    schedule.state.stabilityDays * DAY_MS * reviewConfig.minimumIntervalElapsedRatio);
  // An early attempt can update last_tested without moving the memory anchor.
  return now - Math.max(schedule.state.lastReviewedAt, finiteOrZero(word.last_tested ?? 0)) >= minimumSpacing;
}

const isMistake = ({ word, schedule }: RankedReviewWord) =>
  finiteOrZero(word.error_count) > 0 || schedule.state?.lastOutcome === 'incorrect' || schedule.state?.lastOutcome === 'assisted';
const isDifficult = ({ schedule }: RankedReviewWord) =>
  (schedule.state?.difficulty ?? 0) >= reviewConfig.smartTestHardDifficulty;

export class AdaptiveWordSelector {
  private now: () => number;

  constructor(options: { now?: () => number } = {}) {
    this.now = options.now ?? Date.now;
  }

  /** Sort before deduplication, so the most urgent copy of a word survives. */
  rankCandidates(availablePool: WordEntry[], now = this.now()): RankedReviewWord[] {
    const ranked = availablePool.filter(word => !word.deleted && typeof word.id === 'string' && word.id.trim() && typeof word.text === 'string' && word.text.trim()).map(word => {
      const schedule = getReviewSchedule(word, now);
      const category: ReviewSelectionCategory = schedule.isNew ? 'new' : schedule.isDue ? schedule.phase === 'review' ? 'due_review' : 'due_relearning' : 'upcoming';
      const relativeOverdue = schedule.overdueDays / Math.max(schedule.state?.stabilityDays ?? 1, 0.25);
      const priority = Math.min(1_000_000, relativeOverdue * 100) + (1 - (schedule.estimatedRetention ?? 1)) * 20 + (schedule.state?.difficulty ?? 0) + Math.min(20, schedule.state?.lapses ?? 0);
      const reason = category === 'due_relearning' ? schedule.phase === 'learning' ? '短期学习检查已到期' : '提示或失误后的重学已到期' : category === 'due_review' ? schedule.overdueDays > 0 ? '间隔复习已逾期' : '间隔复习已到期' : category === 'new' ? '本轮新词预算' : '到期词已优先安排，未到期词补位';
      return { word, schedule, category, reason, dueAt: schedule.dueAt, overdueDays: schedule.overdueDays, estimatedRetention: schedule.estimatedRetention, priority };
    });
    ranked.sort((a, b) => bands[a.category] - bands[b.category] ||
      (a.category === 'upcoming' ? (a.dueAt ?? 0) - (b.dueAt ?? 0) : a.category === 'new' ? finiteOrZero(a.word.timestamp) - finiteOrZero(b.word.timestamp) : b.priority - a.priority || (a.dueAt ?? 0) - (b.dueAt ?? 0)) ||
      compareText(textKey(a.word), textKey(b.word)) || compareText(a.word.id, b.word.id));
    const ids = new Set<string>();
    const texts = new Set<string>();
    return ranked.filter(({ word }) => {
      const text = textKey(word);
      if (ids.has(word.id) || texts.has(text)) return false;
      ids.add(word.id);
      texts.add(text);
      return true;
    });
  }

  /** Existing entry point retained for Classic, Puzzle and game callers. */
  calculateQueue(allWords: WordEntry[], availablePool: WordEntry[], targetCount: number, sessions?: InputSession[]): WordEntry[] {
    return this.calculateQueueWithSummary(allWords, availablePool, targetCount, sessions).words;
  }

  /** Classic Smart tests mix practice needs while keeping the checked pool and coverage. */
  calculateSmartTestQueue(availablePool: WordEntry[], targetCount: number, now = this.now()): WordEntry[] {
    return this.planSmartTestQueue(availablePool, targetCount, now).words;
  }

  planSmartTestQueue(availablePool: WordEntry[], targetCount: number, now = this.now()): SmartTestQueuePlan {
    const ranked = this.rankCandidates(availablePool, now);
    const count = Math.min(ranked.length, Math.floor(finiteOrZero(targetCount)));
    const summary: SmartTestQueueSummary = { newCount: 0, mistakeCount: 0, hardCount: 0, dueCount: 0 };
    if (!count) return { words: [], summary };

    const fresh = ranked.filter(item => item.schedule.isNew);
    const reviewed = ranked.filter(item => !item.schedule.isNew)
      .map(item => ({ item, priority: smartReviewPriority(item) }))
      .sort((a, b) => Number(b.item.category === 'due_relearning') - Number(a.item.category === 'due_relearning')
        || b.priority - a.priority)
      .map(({ item }) => item);
    const due = reviewed.filter(item => item.schedule.isDue);
    const ready = reviewed.filter(item => isReadyForSmartReview(item, now));

    const dueFloor = count <= 2 ? count : Math.ceil(count * reviewConfig.smartTestMinimumDueFraction);
    const coreDue = due.slice(0, dueFloor);
    const newBudget = Math.min(count - coreDue.length, Math.max(1, Math.round(count * reviewConfig.newWordFraction)));
    const coreNew = fresh.slice(0, newBudget);
    const reserved = new Set([...coreDue, ...coreNew]);

    const mistakes: RankedReviewWord[] = [];
    const difficult: RankedReviewWord[] = [];
    for (const item of ready) {
      if (reserved.has(item)) continue;
      if (isMistake(item)) mistakes.push(item);
      else if (isDifficult(item)) difficult.push(item);
    }
    const challengeBudget = count - reserved.size;
    const challenges: RankedReviewWord[] = [];
    for (let index = 0; challenges.length < challengeBudget && index < Math.max(mistakes.length, difficult.length); index++) {
      if (mistakes[index]) challenges.push(mistakes[index]);
      if (difficult[index] && challenges.length < challengeBudget) challenges.push(difficult[index]);
    }

    // Present a mixed start even when the learner requests every checked word.
    const selected: RankedReviewWord[] = [];
    for (let index = 0; index < Math.max(Math.ceil(coreDue.length / 2), coreNew.length, challenges.length); index++) {
      if (coreDue[2 * index]) selected.push(coreDue[2 * index]);
      if (challenges[index]) selected.push(challenges[index]);
      if (coreNew[index]) selected.push(coreNew[index]);
      if (coreDue[2 * index + 1]) selected.push(coreDue[2 * index + 1]);
    }
    const selectedSet = new Set(selected);
    const remaining = [...new Set([...due, ...ready, ...fresh, ...reviewed])].filter(item => !selectedSet.has(item));
    const round = selected.concat(remaining.slice(0, count - selected.length));
    // These are traits of the picked words, so due, difficult, and mistake counts can overlap.
    for (const item of round) {
      if (item.schedule.isNew) {
        summary.newCount++;
        continue;
      }
      if (isMistake(item)) summary.mistakeCount++;
      if (isDifficult(item)) summary.hardCount++;
      if (item.schedule.isDue) summary.dueCount++;
    }
    return { words: round.map(item => item.word), summary };
  }

  calculateQueueWithSummary(
    _allWords: WordEntry[], availablePool: WordEntry[], targetCount: number,
    _sessions?: InputSession[], now = this.now(),
  ): ReviewQueueResult {
    // The user's chosen pool is the boundary; never import unchecked words.
    const ranked = this.rankCandidates(availablePool, now);
    const count = Math.min(ranked.length, Math.floor(finiteOrZero(targetCount)));
    const due = ranked.filter(item => item.category === 'due_relearning' || item.category === 'due_review');
    const fresh = ranked.filter(item => item.category === 'new');
    const upcoming = ranked.filter(item => item.category === 'upcoming');
    const selected = due.slice(0, count);
    const newBudget = Math.min(count - selected.length, Math.ceil(count * WORD_LEARNING_CONFIG.reviewScheduler.newWordFraction));
    selected.push(...fresh.slice(0, newBudget));
    selected.push(...upcoming.slice(0, count - selected.length));
    // A new-only pool can still satisfy an explicitly requested practice size.
    selected.push(...fresh.slice(newBudget, newBudget + count - selected.length));
    return {
      words: selected.map(item => item.word), selected,
      summary: {
        candidateCount: ranked.length, selectedCount: selected.length,
        dueRelearningCount: selected.filter(item => item.category === 'due_relearning').length,
        dueReviewCount: selected.filter(item => item.category === 'due_review').length,
        newCount: selected.filter(item => item.category === 'new').length,
        upcomingCount: selected.filter(item => item.category === 'upcoming').length,
        remainingDueCount: due.length - selected.filter(item => item.schedule.isDue).length,
        nextDueAt: upcoming.length ? upcoming[0].dueAt : null,
      },
    };
  }
}

export const adaptiveWordSelector = new AdaptiveWordSelector();
