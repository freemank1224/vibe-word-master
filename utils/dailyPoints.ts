import type { LeaderboardEntry } from '../types.ts';
import { WORD_LEARNING_CONFIG } from '../config/wordLearningConfig.ts';

export function dictationRankRule(isZh: boolean) {
  const count = WORD_LEARNING_CONFIG.leaderboard.minimumDailyDictationWords;
  return isZh ? `当天累计拼对 ${count} 个词才上榜，看过答案的词不算。`
    : `Spell ${count} words correctly across tests today to qualify. Words with the answer shown don’t count.`;
}

export function dictationProgress(total: number, isZh: boolean) {
  const left = WORD_LEARNING_CONFIG.leaderboard.minimumDailyDictationWords - total;
  if (isZh) return `今日有效听写 ${total} 个词，` + (left > 0
    ? `再拼对 ${left} 个词就达到上榜要求啦。` : '已达到上榜词数。');
  return `${total} ${total === 1 ? 'word' : 'words'} counted today. ` + (left > 0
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
