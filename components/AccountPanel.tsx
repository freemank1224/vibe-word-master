import React, { useMemo, useEffect, useState, useRef } from 'react';
import { DayStats, WordEntry, InputSession } from '../types';
import { calculateAchievements } from '../services/achievementService';
import { useLanguage } from '../contexts/LanguageContext';
import { useT } from '../hooks/useT';
import { AccountPanelHeader } from './AccountPanel/AccountPanelHeader';
import { LearningAnalyticsSection } from './AccountPanel/LearningAnalyticsSection';
import { StatsOverviewSection } from './AccountPanel/StatsOverviewSection';
import { SmartSelectionSection } from './AccountPanel/SmartSelectionSection';
import { LocalTtsSection } from './AccountPanel/LocalTtsSection';
import { AchievementsSection } from './AccountPanel/AchievementsSection';
import { AccountChartTab } from './AccountPanel/types';
import { ProfileEditModal } from './ProfileEditModal';
import { ReviewBadge } from './DailyReviewReminder';
import type { DialogueMemorySyncStatus } from '../features/dialogue/memorySync';
import {
  getCachedAvatarDataUrl,
  cacheAvatarFromUrl,
} from '../services/profileService';
import type { UserProfile } from '../services/profileService';

interface AccountPanelProps {
  user: any;
  profile: UserProfile | null;
  accountName: string;
  onProfileSaved: (profile: UserProfile) => void;
  words: WordEntry[];
  sessions: InputSession[];
  dailyStats: Record<string, DayStats>;
  persistedUnlocks?: Set<string>;
  dueCount: number;
  onReview: () => void;
  apiDialogOpen: boolean;
  apiConfigured: boolean;
  apiRemembered: boolean;
  onConfigureApi: () => void;
  memoryStatus: DialogueMemorySyncStatus;
  onClose: () => void;
  onLogout: () => void;
}

export const AccountPanel: React.FC<AccountPanelProps> = ({
  user, profile, accountName, onProfileSaved, words, sessions, dailyStats, persistedUnlocks, onClose, onLogout,
  dueCount, onReview, apiDialogOpen, apiConfigured, apiRemembered, onConfigureApi, memoryStatus,
}) => {
  const t = useT();
  const { isZh, toggleLanguage } = useLanguage();
  const panel = useRef<HTMLDivElement>(null);
  const apiTrigger = useRef<HTMLButtonElement>(null);
  const wasConfiguring = useRef(false);
  const apiLabel = apiRemembered ? (isZh ? '已在本机保存' : 'Saved on this device')
    : apiConfigured ? (isZh ? '仅本次使用' : 'This visit only') : (isZh ? '去配置' : 'Set up');
  const syncLabel = memoryStatus === 'synced' ? (isZh ? '已同步' : 'Synced')
    : memoryStatus === 'syncing' ? (isZh ? '同步中' : 'Syncing') : (isZh ? '待同步' : 'Sync pending');
  const [activeChartTab, setActiveChartTab] = useState<AccountChartTab>('progress');
  const [aiSelectionEnabled, setAiSelectionEnabled] = useState(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('vibe_ai_selection') !== 'false';
    }
    return false;
  });
  // Initialise immediately from localStorage so avatar shows without a network round-trip
  const [avatarDataUrl, setAvatarDataUrl] = useState<string | null>(() =>
    user?.id ? getCachedAvatarDataUrl(user.id) : null
  );
  const [showProfileEdit, setShowProfileEdit] = useState(false);

  const toggleAiSelection = () => {
    const newState = !aiSelectionEnabled;
    setAiSelectionEnabled(newState);
    localStorage.setItem('vibe_ai_selection', String(newState));
  };

  useEffect(() => {
    // 锁定主页面滚动
    const originalStyle = window.getComputedStyle(document.body).overflow;
    document.body.style.overflow = 'hidden';
    if (!document.querySelector('dialog[open]')) panel.current?.focus({ preventScroll: true });
    
    return () => {
      // 恢复主页面滚动
      document.body.style.overflow = originalStyle;
    };
  }, []);

  // The test setup can open both panels together without a focused trigger.
  useEffect(() => {
    if (wasConfiguring.current && !apiDialogOpen) apiTrigger.current?.focus({ preventScroll: true });
    wasConfiguring.current = apiDialogOpen;
  }, [apiDialogOpen]);

  // Keep image work deferred until the drawer is actually opened.
  useEffect(() => {
    if (!profile?.avatar_url) return;
    let active = true;
    void cacheAvatarFromUrl(user.id, profile.avatar_url).then(() => {
      if (active) setAvatarDataUrl(getCachedAvatarDataUrl(user.id));
    });
    return () => { active = false; };
  }, [user.id, profile]);

  const stats = useMemo(() => {
    const totalWords = words.length;
    const testedWords = words.filter(w => w.tested);
    const correctWords = words.filter(w => w.correct);
    const coverage = totalWords > 0 ? (testedWords.length / totalWords) * 100 : 0;
    const accuracy = testedWords.length > 0 ? (correctWords.length / testedWords.length) * 100 : 0;
    
    // 获取成就统计（包含 streak 等信息）
    const achievementStatuses = calculateAchievements(words, sessions, Object.values(dailyStats), persistedUnlocks);
    
    // 计算使用时长（天）
    const firstSession = sessions.length > 0 
      ? Math.min(...sessions.map(s => s.timestamp)) 
      : Date.now();
    const daysSinceStart = Math.max(1, Math.ceil((Date.now() - firstSession) / (1000 * 60 * 60 * 24)));

    // 从成就逻辑中获取当前连击数
    const streakStatus = achievementStatuses.find(s => s.id === 'p_consistency');
    const currentStreak = streakStatus ? streakStatus.currentProgress : 0;

    return {
      totalWords,
      testedWords: testedWords.length,
      correctWords: correctWords.length,
      coverage,
      accuracy,
      daysSinceStart,
      currentStreak,
      achievementStatuses
    };
  }, [words, sessions, dailyStats, persistedUnlocks]);

  const unlockedCount = stats.achievementStatuses.filter(s => s.unlocked).length;

  return (
    <>
      <div className="fixed inset-0 z-[100] flex items-center justify-end">
        {/* 遮罩层 */}
        <div data-ui-sound="backdrop" className="absolute inset-0 bg-black/60 backdrop-blur-sm transition-opacity" onClick={onClose}></div>

        {/* 面板主内容 */}
        <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={isZh ? '个人信息' : 'My profile'}
          onKeyDown={event => {
            if (showProfileEdit) return;
            if (event.key === 'Escape') onClose();
            if (event.key !== 'Tab') return;
            const items = [...event.currentTarget.querySelectorAll<HTMLElement>('button:enabled, input:enabled, select:enabled, a[href], [tabindex="0"]')]
              .filter(el => el.getClientRects().length > 0);
            if (event.shiftKey && (event.target === items[0] || event.target === panel.current)) {
              event.preventDefault();
              items.at(-1)?.focus();
            } else if (!event.shiftKey && event.target === items.at(-1)) {
              event.preventDefault();
              items[0]?.focus();
            }
          }}
          data-tour="profile" className="relative h-full w-full max-w-md bg-dark-charcoal border-l border-mid-charcoal shadow-2xl flex flex-col animate-in slide-in-from-right duration-300 outline-none">
          <AccountPanelHeader
            email={user?.email}
            username={accountName}
            avatarUrl={avatarDataUrl || profile?.avatar_url}
            onClose={onClose}
            onEditProfile={() => setShowProfileEdit(true)}
          />

          {/* 滚动内容区 */}
          <div className="flex-1 overflow-y-auto overflow-x-hidden p-7 space-y-8 custom-scrollbar">
            <section className="rounded-2xl bg-light-charcoal/60 border border-mid-charcoal divide-y divide-mid-charcoal text-sm font-body">
              {dueCount > 0 && (
                <div className="flex items-center justify-between px-4 py-3">
                  {isZh ? '今日复习' : 'Daily review'}
                  <ReviewBadge count={dueCount} onClick={onReview} />
                </div>
              )}
              <button type="button" data-tour="language" onClick={toggleLanguage}
                aria-label={isZh ? '切换到英文' : 'Switch to Chinese'}
                className="w-full flex items-center justify-between px-4 py-3.5 hover:bg-mid-charcoal first:rounded-t-2xl focus-visible:outline-electric-blue">
                {isZh ? '界面语言' : 'Language'}
                <span lang={isZh ? 'en' : 'zh-CN'} className="font-body text-electric-blue flex items-center gap-1">
                  {isZh ? 'English' : '中文'}<span className="material-symbols-outlined text-lg" aria-hidden="true">chevron_right</span>
                </span>
              </button>
              <button type="button" ref={apiTrigger} onClick={onConfigureApi} aria-haspopup="dialog"
                className="w-full flex items-center justify-between px-4 py-3.5 hover:bg-mid-charcoal focus-visible:outline-electric-blue">
                <span>{isZh ? '情景对话' : 'Dialogue'} · <span lang="en" className="font-body">LLM API</span></span>
                <span className="text-electric-blue flex items-center gap-1">
                  {apiLabel}<span className="material-symbols-outlined text-lg" aria-hidden="true">chevron_right</span>
                </span>
              </button>
              <div className="flex items-center justify-between px-4 py-3.5">
                {isZh ? '情景对话学习摘要' : 'Dialogue learning summary'}
                <span role="status" className={memoryStatus === 'synced' ? 'text-electric-green' : 'text-text-dark'}>{syncLabel}</span>
              </div>
            </section>
            <LearningAnalyticsSection
              words={words}
              activeChartTab={activeChartTab}
              onTabChange={setActiveChartTab}
            />
            <StatsOverviewSection stats={stats} />
            <SmartSelectionSection enabled={aiSelectionEnabled} onToggle={toggleAiSelection} />
            <LocalTtsSection />
            <AchievementsSection
              unlockedCount={unlockedCount}
              achievementStatuses={stats.achievementStatuses}
            />
          </div>

          {/* 底部操作 */}
          <div className="px-7 py-5 bg-light-charcoal/20 border-t border-mid-charcoal">
            <button
              onClick={onLogout}
              className="w-full h-14 flex items-center justify-center gap-3 bg-red-500/10 hover:bg-red-500/20 text-red-500 border border-red-500/20 rounded-2xl transition-all font-bold uppercase tracking-widest text-sm"
            >
              <span className="material-symbols-outlined">logout</span>
              {t.terminateSession}
            </button>
          </div>
        </div>
      </div>

      {/* Profile edit modal (z-[200] — sits above the panel) */}
      {showProfileEdit && user?.id && (
        <ProfileEditModal
          userId={user.id}
          profile={profile}
          onClose={() => setShowProfileEdit(false)}
          onSaved={updated => {
            onProfileSaved(updated);
            // An uploaded avatar can reuse the previous URL.
            if (updated.avatar_url) localStorage.removeItem(`vibe_avatar_url:${user.id}`);
            setShowProfileEdit(false);
            panel.current?.focus({ preventScroll: true });
          }}
        />
      )}
    </>
  );
};
