import React, { useEffect, useRef, useState } from 'react';
import { useLanguage } from '../../contexts/LanguageContext';
import { RewardDialog } from './RewardDialog';
import { DailyCompanion } from '../DailyCompanion';
import { CoinIcon } from './CoinIcon';
import { playCoinReward } from '../../utils/audioFeedback';

interface CoinRewardPopupProps {
  amount: number;
  source: 'quiz' | 'puzzle' | 'word_strike' | 'achievement_bonus';
  onClose: () => void;
}

/**
 * Compact gold coin reward popup. Shown after any coin-earning action
 * (quiz completion, puzzle completion, all-achievements bonus).
 *
 * Shows the daily companion with the earned amount,
 * then auto-dismisses after 3s. User can also tap to dismiss early.
 */
export const CoinRewardPopup: React.FC<CoinRewardPopupProps> = ({ amount, source, onClose }) => {
  const { isZh } = useLanguage();
  const [exiting, setExiting] = useState(false);

  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; }, [onClose]);

  useEffect(() => {
    setExiting(false);
    // Coin jingle
    playCoinReward();

    // Auto-dismiss after 3s with fade-out
    const dismissTimer = window.setTimeout(() => setExiting(true), 2500);
    const closeTimer = window.setTimeout(() => closeRef.current(), 3000);
    return () => {
      window.clearTimeout(dismissTimer);
      window.clearTimeout(closeTimer);
    };
  }, [amount, source]);

  const sourceLabel = source === 'quiz'
    ? (isZh ? '测试奖励' : 'Quiz Reward')
    : source === 'puzzle'
    ? (isZh ? '九宫格奖励' : 'Puzzle Reward')
    : source === 'word_strike'
    ? (isZh ? '单词射击奖励' : 'Word Strike Reward')
    : (isZh ? '全部成就奖励！' : 'All Achievements Bonus!');

  return (
    <RewardDialog label={sourceLabel} onClose={onClose} cue={source + amount} compact>
      <button type="button" onClick={onClose} aria-label={isZh ? `获得 ${amount} 枚金币，关闭奖励` : `${amount} coins earned. Dismiss reward`}
        className={`relative mt-14 flex flex-col items-center gap-3 rounded-3xl border-2 border-amber-400/60 bg-dark-charcoal px-12 pb-6 pt-[4.5rem] shadow-[0_0_50px_rgba(251,191,36,0.35)] transition-all duration-500 motion-reduce:transition-none ${
          exiting ? 'scale-90 opacity-0' : 'scale-100 opacity-100'
        }`}
      >
        {/* Glow */}
        <span className="absolute inset-0 rounded-3xl bg-amber-400/10 blur-2xl -z-10" />

        <DailyCompanion pose="reward" cue={source + amount} size={144} className="absolute -top-20 left-1/2 -translate-x-1/2 drop-shadow-lg" />

        {/* +N amount */}
        <span className="flex items-center gap-2 text-4xl font-bold font-headline tracking-wide text-amber-300">
          +{amount} <CoinIcon fontSize="28px" />
        </span>

        {/* Label */}
        <span className="font-mono text-xs uppercase tracking-[0.2em] text-amber-200/60">
          {sourceLabel}
        </span>
      </button>
    </RewardDialog>
  );
};
