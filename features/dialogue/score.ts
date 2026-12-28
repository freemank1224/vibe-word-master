import { WORD_LEARNING_CONFIG } from '../../config/wordLearningConfig.ts';
import type { DialogueMode, DialogueOutcome, DialogueRoundScore } from './types.ts';

const { scoring, ui } = WORD_LEARNING_CONFIG;
export const dialogueMultiplier = { cloze: 1.2, dictation: 1.6 } satisfies Record<DialogueMode, number>;
export const maxUnaidedAttempts = ui.maxStandardAttempts;

export type DialogueAttempt = DialogueOutcome & { unhintedMisses: number };
export type DialogueResult = DialogueAttempt & { repeat: boolean; correct: boolean; points: number };

// TestModeV2's typing curve, applied to the text expected for this question.
// Generation, feedback and time spent reviewing earlier answers are excluded.
function timeEfficiency({ question, mode, durationMs }: DialogueOutcome) {
  const seconds = durationMs / 1000;
  if (!(seconds > 0)) return 0;
  const text = mode === 'dictation' ? question.reply : question.answer;
  const words = text.trim().split(/\s+/);
  const chars = words.join('').replace(/[,.?!]/g, '').length;
  if (!chars) return 0;
  const timing = scoring.timing;
  const overhead = words.length * timing.perWordOverheadSeconds;
  const ideal = chars / timing.idealCharsPerSecond + overhead;
  const slow = chars / timing.minimumCharsPerSecond + overhead;
  if (seconds <= ideal) return 1;
  if (seconds >= slow) return 0;
  return (slow - seconds) / Math.max(slow - ideal, 1);
}

export function scoreDialogueQuestion(event: DialogueAttempt, repeat: boolean): DialogueResult {
  const correct = !event.revealed && event.attempts > 0;
  // A learner can still correct the sentence after the three unaided guesses.
  // A late hint must not restart scoring, and no speed bonus is paid on zero credit.
  if (repeat || !correct || event.unhintedMisses >= maxUnaidedAttempts) {
    return { ...event, repeat, correct, points: scoring.zeroScore };
  }
  const base = event.hintLevel ? scoring.hintModeScore : scoring.fullScore;
  const weighted = base * (1 - scoring.timeBonusWeight)
    + scoring.fullScore * scoring.timeBonusWeight * timeEfficiency(event);
  const points = Number((weighted * dialogueMultiplier[event.mode]).toFixed(2));
  return { ...event, repeat, correct, points };
}

export function completeDialogueRound(
  results: DialogueResult[],
  onScore: (score: DialogueRoundScore) => Promise<void>,
) {
  const fresh = results.filter(result => !result.repeat);
  if (!fresh.length) return null;
  const score: DialogueRoundScore = Object.freeze({
    id: crypto.randomUUID(),
    occurredAt: Date.now(),
    mode: fresh[0].mode,
    testCount: fresh.length,
    correctCount: fresh.filter(result => result.correct).length,
    points: Number(fresh.reduce((sum, result) => sum + result.points, 0).toFixed(2)),
  });
  // Keep a single request and reuse the same ID and timestamp on a failed write.
  let pending: Promise<void> | undefined;
  return {
    score,
    save() {
      return pending ??= onScore(score).catch(error => {
        pending = undefined;
        throw error;
      });
    },
  };
}
