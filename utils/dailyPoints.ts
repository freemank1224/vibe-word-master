import type { LeaderboardEntry } from '../types.ts';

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
