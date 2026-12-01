import React from 'react';
import { RewardDialog } from '../Coin/RewardDialog';
import type { Achievement } from '../../services/achievementService';
import { ACHIEVEMENT_ICONS } from './AchievementIcons';
import { DailyCompanion } from '../DailyCompanion';
import { CoinIcon } from '../Coin/CoinIcon';
import { useLanguage } from '../../contexts/LanguageContext';
import { achievementLocale } from '../../utils/achievementLocale';

interface AchievementUnlockModalProps {
  achievement: Achievement;
  coinsAwarded: number;
  onClose: () => void;
}

export const AchievementUnlockModal: React.FC<AchievementUnlockModalProps> = ({ achievement, coinsAwarded, onClose }) => {
  const { isZh } = useLanguage();
  const copy = achievementLocale(achievement, isZh);
  const Icon = ACHIEVEMENT_ICONS[achievement.id] || achievement.emoji;

  return (
    <RewardDialog label={copy.title} onClose={onClose} cue={achievement.id}>
      {/* Modal Card */}
      <div className="relative bg-dark-charcoal border-2 border-electric-blue rounded-3xl p-8 max-w-sm w-full text-center shadow-[0_0_50px_rgba(0,240,255,0.3)] motion-safe:animate-bounce-in">
        <DailyCompanion pose="celebrate" size={144} className="daily-companion--corner" cue={achievement.id} />
        
        {/* Glowing Background Effect */}
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-48 h-48 bg-electric-blue/20 rounded-full blur-3xl -z-10"></div>

        <div className="mb-2 text-electric-blue font-headline uppercase tracking-widest text-sm">
          {isZh ? '成就已解锁！' : 'Achievement Unlocked!'}
        </div>

        <h2 className="text-3xl font-bold text-white mb-6 font-headline tracking-wide">
          {copy.title}
        </h2>
        
        <div className="mb-6 flex items-center justify-center gap-4">
          <div className="w-24 h-24 rounded-3xl bg-black/30 border-2 border-electric-blue flex items-center justify-center p-4 shadow-[0_0_30px_rgba(0,240,255,0.4)] relative">
             <div className="w-full h-full text-white">
                {Icon}
             </div>
          </div>
        </div>

        <p className="text-text-light text-lg mb-4 leading-relaxed">
          {copy.description}
        </p>

        <div className="mb-4 min-h-9" aria-live="polite">
          {coinsAwarded > 0 && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-electric-green/40 bg-electric-green/10 px-4 py-1.5 font-mono text-sm text-electric-green">
              +{coinsAwarded} <CoinIcon fontSize="16px" />
            </span>
          )}
        </div>

        <button
          onClick={onClose}
          className="w-full bg-electric-blue text-dark-charcoal font-bold py-3 px-8 rounded-xl hover:bg-white transition-colors uppercase tracking-wider shadow-lg hover:shadow-electric-blue/50"
        >
          {isZh ? '太棒了！' : 'Awesome!'}
        </button>
      </div>
    </RewardDialog>
  );
};
