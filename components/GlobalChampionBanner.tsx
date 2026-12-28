import React, { useEffect, useRef, useState } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import { leaderboardCategoryLabel, leaderboardScoreLabel } from '../utils/leaderboardLocale';
import {
  ChampionInfo,
  fetchGlobalChampions,
  fetchGlobalLeaderboard,
  withCoinChampion,
  type LeaderboardRow,
} from '../services/globalLeaderboard';
import { subscribeToWalletChanges } from '../services/walletUpdates';

interface GlobalChampionBannerProps {
  onOpen: () => void;
}

const ROTATION_INTERVAL_MS = 5000;

// Per-category accent colors — rotates the icon + score color for visual variety.
const CATEGORY_ACCENT: Record<string, string> = {
  daily_total: 'text-electric-blue',
  achievements: 'text-electric-purple',
  game_total: 'text-electric-green',
  word_mastery: 'text-electric-blue',
  coins: 'text-amber-400',
};

/**
 * Global leaderboard row in the dashboard rankings panel. Cycles through up to 5
 * all-time champion slides every 5s using a vertical flip animation.
 *
 * - The global leaderboard remains accessible even with no champions.
 * - Pauses on hover; click anywhere → onOpen.
 */
const GlobalChampionBanner: React.FC<GlobalChampionBannerProps> = ({ onOpen }) => {
  const { isZh } = useLanguage();
  const [champions, setChampions] = useState<ChampionInfo[]>([]);
  const [index, setIndex] = useState(0);
  const pausedRef = useRef(false);

  // Initial fetch (uses 5-min cache).
  useEffect(() => {
    let disposed = false;
    let coinRows: LeaderboardRow[] | null = null;
    let refreshingCoins = false;
    let coinsChangedAgain = false;
    const refreshCoins = async () => {
      if (refreshingCoins) { coinsChangedAgain = true; return; }
      refreshingCoins = true;
      try {
        const rows = await fetchGlobalLeaderboard('coins', 10);
        if (disposed) return;
        coinRows = rows;
        setChampions(current => withCoinChampion(current, rows));
      } catch { /* Keep the last confirmed wealth score on temporary failure. */ }
      finally {
        refreshingCoins = false;
        if (coinsChangedAgain && !disposed) { coinsChangedAgain = false; void refreshCoins(); }
      }
    };
    const unsubscribe = subscribeToWalletChanges(() => { void refreshCoins(); });
    fetchGlobalChampions()
      .then((rows) => {
        if (disposed) return;
        // Drop any slides that have no champion (empty DB category).
        const valid = rows.filter(
          (c) => c.championUserId && c.championName,
        );
        setChampions(coinRows ? withCoinChampion(valid, coinRows) : valid);
        setIndex(0);
      })
      .catch(() => {
        if (disposed) return;
        // The global leaderboard button remains available.
      });
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, []);

  // Rotation ticker — pauses on hover.
  useEffect(() => {
    if (champions.length <= 1) return;
    const id = window.setInterval(() => {
      if (pausedRef.current) return;
      setIndex((i) => (i + 1) % champions.length);
    }, ROTATION_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [champions.length]);

  const current = champions.length ? champions[index % champions.length] : null;
  const title = isZh ? '全球排行榜' : 'Global leaderboard';
  const detail = current ? [
    leaderboardCategoryLabel(current.category, isZh),
    current.championName,
    leaderboardScoreLabel(current.category, current.scoreValue, isZh),
  ].join(' · ') : '';

  return (
    <button type="button" onClick={onOpen} aria-haspopup="dialog"
      onMouseEnter={() => { pausedRef.current = true; }}
      onMouseLeave={() => { pausedRef.current = false; }}
      onFocus={() => { pausedRef.current = true; }}
      onBlur={() => { pausedRef.current = false; }}
      title={detail || title} aria-label={title}
      className="group flex w-full h-14 items-center gap-2.5 rounded-t-3xl border-b border-mid-charcoal px-6 hover:bg-mid-charcoal/60 focus-visible:outline-electric-blue"
    >
      <span className={`material-symbols-outlined text-xl ${current ? CATEGORY_ACCENT[current.category] : 'text-amber-400'}`} aria-hidden="true">
        {current?.categoryIcon || 'emoji_events'}
      </span>
      <span className="shrink-0 font-body text-sm text-white group-hover:text-electric-blue">{title}</span>
      {current && <span key={current.category} className="ml-auto min-w-0 truncate text-right text-sm text-text-dark motion-safe:animate-[champion-flip-in_0.5s_ease]">
        <span className="text-xs">{leaderboardCategoryLabel(current.category, isZh)}</span>
        <span className="ml-2 text-electric-blue">{current.championName}</span>
      </span>}
      <span aria-hidden="true" className={`material-symbols-outlined text-lg text-text-dark group-hover:text-electric-blue ${!current ? 'ml-auto' : ''}`}>chevron_right</span>
    </button>
  );
};

export default GlobalChampionBanner;
