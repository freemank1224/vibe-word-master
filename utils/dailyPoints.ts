import type { LeaderboardEntry } from '../types.ts';
import { WORD_LEARNING_CONFIG } from '../config/wordLearningConfig.ts';

export function dictationRankRule(isZh: boolean) {
  const count = WORD_LEARNING_CONFIG.leaderboard.minimumDailyDictationWords;
  return isZh ? `当天累计听写满 ${count} 个词才上榜，未满只计分。`
    : `All tests earn points. Complete ${count} words across tests today to qualify for the board.`;
}

export function dictationProgress(total: number, isZh: boolean) {
  if (!total) return dictationRankRule(isZh);
  const left = WORD_LEARNING_CONFIG.leaderboard.minimumDailyDictationWords - total;
  if (isZh) return `今天累计听写 ${total} 个词，` + (left > 0
    ? `再练 ${left} 个词就达到上榜要求啦。` : '已达到上榜词数。');
  return `Today: ${total} ${total === 1 ? 'word' : 'words'}. ` + (left > 0
    ? `${left} more to reach the leaderboard minimum.` : 'Leaderboard word minimum reached.');
}

const pointsFormat = new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: 2 });
export const formatPoints = (points: number) => pointsFormat.format(points);

/** Only show a complete server breakdown. Counts alone omit the dialogue weights. */
export function dailyScoreBreakdown(entry: LeaderboardEntry, isZh: boolean, legacy: boolean) {
  const values = [entry.test_count_score, entry.new_words_score, entry.accuracy_score, entry.difficulty_score];
  const labels = isZh
    ? ['题量', legacy ? '新词' : '手动添词', '正确率', '难度']
    : ['Questions', legacy ? 'New words' : 'Added words', 'Accuracy', 'Difficulty'];
  const parts: { label: string; points: string }[] = [];
  for (const [index, value] of values.entries()) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return null;
    parts.push({ label: labels[index], points: formatPoints(value) });
  }
  return parts;
}
