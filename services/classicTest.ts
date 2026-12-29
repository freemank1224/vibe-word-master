import { WORD_LEARNING_CONFIG } from '../config/wordLearningConfig.ts';
import { isEligibleClassicAnswer, type ClassicAnswerOutcome } from '../utils/classicResults.ts';
import { isHomophonePair, normalizeSpelling } from '../utils/classicSpelling.ts';
import type { CompletedTestSummary, CompletedTestWordResult, WordEntry } from '../types.ts';
import type { LearningResult } from './learningRecordStore.ts';

// Only count failed submissions made AFTER opening a spelling hint for its penalty.
// The recall scheduler separately needs to know about any earlier mistake.
export function classicLearningResult(
  wordId: string, correct: boolean, hintUsed: boolean, mistakes: number, hintMistakes: number, durationMs: number,
): LearningResult & { score: number } {
  const { scoring, errorTracking } = WORD_LEARNING_CONFIG;
  const { zeroErrors, oneError, twoErrors, threePlusErrors } = errorTracking.hintPenalties;
  const penalty = [zeroErrors, oneError, twoErrors][hintMistakes] ?? threePlusErrors;
  return {
    wordId,
    status: correct ? 'correct' : 'incorrect',
    hintUsed,
    hadMistake: mistakes > 0 || !correct,
    // The journal and server reject durations above an hour (e.g. a sleeping laptop).
    // Omit only the best-time candidate. The test still uses the whole duration.
    durationMs: durationMs > 3_600_000 ? null : durationMs,
    score: !correct ? scoring.zeroScore : hintUsed ? scoring.hintModeScore : scoring.fullScore,
    errorDelta: !correct ? errorTracking.completeFailurePenalty : hintUsed ? penalty : 0,
  };
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const calculateTimeEfficiencyRatio = (totalChars: number, totalWords: number, totalTimeMs: number) => {
    const timingConfig = WORD_LEARNING_CONFIG.scoring.timing;
    const totalSeconds = totalTimeMs / 1000;

    if (totalChars <= 0 || totalWords <= 0 || totalSeconds <= 0) return 0;

    const idealSeconds = (totalChars / timingConfig.idealCharsPerSecond) + (totalWords * timingConfig.perWordOverheadSeconds);
    const minimumSeconds = (totalChars / timingConfig.minimumCharsPerSecond) + (totalWords * timingConfig.perWordOverheadSeconds);

    if (totalSeconds <= idealSeconds) return 1;
    if (totalSeconds >= minimumSeconds) return 0;

    return clamp((minimumSeconds - totalSeconds) / Math.max(minimumSeconds - idealSeconds, 1), 0, 1);
};

// Freeze once at the last formal answer. Reading feedback, retrying a save
// and optional practice must never change the original time, ID or points.
export function buildClassicSummary(
  roundId: string, occurredAt: number, queue: WordEntry[], resultList: (CompletedTestWordResult & ClassicAnswerOutcome)[],
): CompletedTestSummary {
  // Keep the complete answer history for accuracy and elapsed time. Only words
  // spelled before a reveal contribute points, speed, coins or ranking credit.
  const results = resultList.map(answer => {
    const { id, score, timeSpentMs, averageCharsPerMinute } = answer;
    const correct = isEligibleClassicAnswer(answer);
    return { id, correct, score: correct ? score : 0, timeSpentMs, averageCharsPerMinute };
  });
  const totalTimeMs = results.reduce((sum, result) => sum + result.timeSpentMs, 0);
  const rawPoints = results.reduce((sum, result) => sum + result.score, 0);
  const byId = new Map(results.map(result => [result.id, result]));
  const eligibleWordIds: string[] = [];
  const eligibleErrorCounts: number[] = [];
  let eligibleChars = 0;
  let eligibleTimeMs = 0;
  for (const word of queue) {
    const answer = byId.get(word.id);
    if (!answer?.correct) continue;
    eligibleWordIds.push(word.id);
    // Freeze the word's difficulty before this test. Later mistakes cannot raise it.
    eligibleErrorCounts.push(Number.isFinite(word.error_count) ? clamp(word.error_count, 0, 1_000_000) : 0);
    eligibleChars += word.text.length;
    eligibleTimeMs += answer.timeSpentMs;
  }
  const maxPoints = eligibleWordIds.length * WORD_LEARNING_CONFIG.scoring.fullScore;
  const timeEfficiencyRatio = calculateTimeEfficiencyRatio(eligibleChars, eligibleWordIds.length, eligibleTimeMs);
  const timeBonusPoints = maxPoints * WORD_LEARNING_CONFIG.scoring.timeBonusWeight * timeEfficiencyRatio;
  const totalScore = (rawPoints * (1 - WORD_LEARNING_CONFIG.scoring.timeBonusWeight)) + timeBonusPoints;
  const durations = resultList.map(result => result.timeSpentMs).filter(duration => duration > 0);
  const averageWordTimeMs = durations.length > 0
    ? Math.round(durations.reduce((sum, duration) => sum + duration, 0) / durations.length)
    : 0;

  return {
    roundId,
    occurredAt,
    results,
    eligibleWordIds,
    eligibleErrorCounts,
    totalTimeMs,
    rawPoints: Number(rawPoints.toFixed(2)),
    timeBonusPoints: Number(timeBonusPoints.toFixed(2)),
    totalScore: Number(totalScore.toFixed(2)),
    timeEfficiencyRatio: Number(timeEfficiencyRatio.toFixed(4)),
    averageWordTimeMs,
    fastestWordTimeMs: durations.length > 0 ? Math.min(...durations) : null,
    slowestWordTimeMs: durations.length > 0 ? Math.max(...durations) : null,
  };
}

/** Validate only explicit submissions. A first ambiguous homophone is free
 * when no meaning was available to disambiguate the recording. */
export function assessClassicInput(
  word: WordEntry, input: string,
  state: { previous?: string; hasContext: boolean; freeTry: boolean; misses: number },
) {
  const answer = normalizeSpelling(input);
  const english = /^en(?:-|$)/i.test(word.language || 'en');
  if (!answer) return 'empty';
  if (english && /\p{Script=Han}/u.test(answer)) return 'ime';
  if (answer === state.previous) return 'unchanged';
  if (answer === normalizeSpelling(word.text)) return 'correct';
  if (english && !state.hasContext && !state.freeTry && isHomophonePair(word.text, answer)) return 'ambiguous';
  // A clue helps with spelling but does not reset or remove the attempt limit.
  if (state.misses + 1 >= WORD_LEARNING_CONFIG.ui.maxStandardAttempts) return 'copy';
  return 'retry';
}
