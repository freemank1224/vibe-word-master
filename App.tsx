import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { getCachedProfile, getProfile, saveProfileCache, type UserProfile } from './services/profileService';
import { supabase, isSupabaseConfigured } from './lib/supabaseClient';
import { familyPart, familyTitle, forFamilyTest, formKey, groupSavedFamilies, lookupFamilies, rolesOf, savedFamily, type FamilyPlan, type FamilyIndex } from './services/wordFamilyStudy';
import type { WordFamily, WordFamilyRef } from './services/wordFamilyTypes';
import { carouselWindow } from './utils/carouselWindow';
import { createLazyFeature } from './components/LazyFeature';
import type { DialogueRoundScore, DialogueSettings } from './features/dialogue/types';
import { clearDialogueSettings, restoreDialogueSettings, saveDialogueSettings, watchDialogueSettings } from './features/dialogue/localSettings';
import { startDialogueMemorySync, type DialogueMemorySyncStatus } from './features/dialogue/memorySync';
import { fetchUserData, fetchUserLearningProgress, invalidateUserDataReads, fetchUserStats, saveSessionData, modifySession, updateWordStatus, updateWordStatusV2, deleteSessions, deleteWordsByIds, fetchUserAchievements, saveUserAchievement, DeleteProgress, recordPuzzleGameRound } from './services/dataService';
import { createSessionIdentity, type SessionIdentity } from './services/sessionCreation';
import { resolveStatsUpdate, compareVersions, mergeStats } from './utils/versionMerge';
import { processPendingSyncs, getPendingSyncs, getPendingSyncCount, enqueuePendingSync, hasUnattributedLegacySyncs } from './services/offlineSyncQueue';
import {
  loadLocalBackup,
  saveLocalBackup,
  saveSessionToLocal,
  deleteSessionFromLocal,
  syncSessionToCloud,
  resolveConflict,
  syncAllPendingSessions,
  persistSessionSyncResult,
  SessionWithSync,
  SyncStatus,
  SyncResult
} from './services/syncService';
import { AppMode, ClassicTestConfig, CompletedTestSummary, DayStats, InputSession, PuzzleGameSummary, WordEntry, WordMeaningOption } from './types';
import { LargeWordInput } from './components/LargeWordInput';
import { CalendarPlanetCard } from './components/CalendarPlanetCard';
import { creditPlanetReview, creditSavedWords, type PlanetEffort, type PlanetReviewAttempt } from './features/monster-planet/planetEffort';
import type { PlanetPlaySession } from './features/monster-planet/planetGame';
import { accountPlanetProfile } from './features/monster-planet/planetSessionStore';
import { usePlanetSession } from './features/monster-planet/usePlanetSession';
import { Confetti } from './components/Confetti';
import { MeaningFlipCard } from './components/MeaningFlipCard';
import { ManualMeaningDialog } from './components/ManualMeaningDialog';
import { manualMeaningDrafts, resolveManualMeanings, type ManualMeaningDraft } from './services/manualWordMeanings';
import { adaptiveWordSelector } from './services/adaptiveWordSelector';
import { persistLearningAttempt, recordLearningRound, overlayLearningProgress, type LearningResult } from './services/learningRecordStore';
import { createProgressRefresh } from './services/progressRefresh';
import { syncPendingLearningProgress } from './services/learningProgressSync';
import { LeaderboardPanel } from './components/LeaderboardPanel';
import { aiService } from './services/ai';
import { getImageGenerationQueueSnapshot, requestQueuedWordImage } from './services/imageGenerationQueue';
import { imageGenerationNotice } from './services/imageGenerationFeedback';
import { fetchSavedDictionaryData, playWordAudio as playWordAudioService, type DictionaryData } from './services/dictionaryService';
import { DEFINITION_BACKFILL_INTERVAL_MS, DEFINITION_BACKFILL_RETRY_MS, isSupabaseRateLimited, withDefinitionBackfillPermit } from './services/definitionBackfillPacing';
import { dictionaryBackfillFilters, missingDictionaryFields, needsDictionaryEnrichment } from './services/testPreparation';
import { playDing, playBuzzer, playAchievementUnlock } from './utils/audioFeedback';
import { playCompanionSound, playInteractionSound, stopSpellingSounds } from './utils/companionSound';
import { entryDrillCorrection } from './utils/classicSpelling';
import { cacheGeneratedImageForWord, getCachedImageDataUrl, getCachedImageWordIds } from './services/imageCache';
import { AchievementsPanel } from './components/Achievements/AchievementsPanel';
import { calculateAchievements, ACHIEVEMENTS, Achievement } from './services/achievementService';
import { CoinCounter } from './components/Coin/CoinCounter';
import { subscribeToWalletChanges } from './services/walletUpdates';
import {
  claimDailyLoginReward,
  awardPuzzleCoins,
  awardAchievementCoins,
  awardAllAchievementsBonus,
  getCoinBalance,
  type DailyLoginReward,
} from './services/coinService';
import { LandingPage } from './components/LandingPage';
import { HoverTranslationText } from './components/HoverTranslationText';
import { SessionSaveNotice, type SessionSaveOutcome } from './components/SessionSaveNotice';
import { getShanghaiDateString } from './utils/timezone';
import { WORD_LEARNING_CONFIG } from './config/wordLearningConfig';
import { useLanguage } from './contexts/LanguageContext';
import { DailyCompanion } from './components/DailyCompanion';
import { useTypingMusic } from './hooks/useTypingMusic';
import { LetterSpark, TypingCompanion } from './components/TypingCompanion';
import { GuidedWordEntry, HomeTour, type TourAction, type TourPreview } from './components/HomeTour';
import { initialTour, savedTourBatch, type TourState } from './utils/homeWelcome';
import { useLocalMonsterDay } from './hooks/useLocalMonsterDay';
import { DailyReviewReminder } from './components/DailyReviewReminder';
import { QuickTestProgress } from './components/QuickTestProgress';
import { createDailyDictation, dictationForDay } from './services/dailyDictation';
import { useT } from './hooks/useT';
import { wordMeaningForLanguage } from './utils/wordMeaningLocale';
import { normalizeChineseMeaning } from './utils/chineseMeaning';

const WordFamilyDialog = createLazyFeature(() => import('./components/WordFamilyDialog'), '词形对照', true);
const Auth = createLazyFeature(() => import('./components/Auth'), '登录');
const PasswordReset = createLazyFeature(() => import('./components/PasswordReset'), '密码重置');
const PasswordForgotRequest = createLazyFeature(() => import('./components/PasswordForgotRequest'), '找回密码');
const WatchaCallback = createLazyFeature(() => import('./components/WatchaCallback'), '账号授权');
const TestModeV2 = createLazyFeature(() => import('./components/TestModeV2'), '普通测验');
const DialogueTest = createLazyFeature(() => import('./features/dialogue/DialogueTest'), '情景对话');
const DialogueApiSettings = createLazyFeature(() => import('./features/dialogue/ApiSettings'), 'LLM API 设置', true);
const PuzzleGameMode = createLazyFeature(() => import('./components/PuzzleGameMode'), '九宫格游戏');
const AccountPanel = createLazyFeature(() => import('./components/AccountPanel').then(module => ({ default: module.AccountPanel })), '个人中心', true);
const AdminConsole = createLazyFeature(() => import('./components/AdminConsole').then(module => ({ default: module.AdminConsole })), '管理面板', true);
const PronunciationMaintenancePanel = createLazyFeature(() => import('./components/PronunciationMaintenancePanel').then(module => ({ default: module.PronunciationMaintenancePanel })), '发音维护', true);
const LibrarySelector = createLazyFeature(() => import('./components/LibrarySelector').then(module => ({ default: module.LibrarySelector })), '词库选择');
const GlobalLeaderboardModal = createLazyFeature(() => import('./components/GlobalLeaderboardModal'), '全球排行榜', true);
const GameModePickerModal = createLazyFeature(() => import('./components/GameModePickerModal').then(module => ({ default: module.GameModePickerModal })), '游戏模式', true);
const AchievementUnlockModal = createLazyFeature(() => import('./components/Achievements/AchievementUnlockModal').then(module => ({ default: module.AchievementUnlockModal })), '成就奖励', true);
const DailyLoginRewardModal = createLazyFeature(() => import('./components/Coin/DailyLoginRewardModal').then(module => ({ default: module.DailyLoginRewardModal })), '每日奖励', true);
const CoinRewardPopup = createLazyFeature(() => import('./components/Coin/CoinRewardPopup').then(module => ({ default: module.CoinRewardPopup })), '金币奖励', true);

// --- Tooltip Component ---
interface TooltipProps {
    content: React.ReactNode;
    children: React.ReactNode;
    className?: string;
}

const Tooltip: React.FC<TooltipProps> = ({ content, children, className = '' }) => {
    const [isVisible, setIsVisible] = useState(false);
    const [position, setPosition] = useState<'top' | 'bottom'>('top');
    const targetRef = useRef<HTMLDivElement>(null);

    const handleMouseEnter = () => {
        if (targetRef.current) {
            const rect = targetRef.current.getBoundingClientRect();
            const spaceTop = rect.top;
            const spaceBottom = window.innerHeight - rect.bottom;
            setPosition(spaceTop > spaceBottom ? 'bottom' : 'top');
        }
        setIsVisible(true);
    };

    return (
        <div
            ref={targetRef}
            data-ui-hover="on"
            className={`relative inline-block ${className}`}
            onMouseEnter={handleMouseEnter}
            onMouseLeave={() => setIsVisible(false)}
        >
            {children}
            {isVisible && (
                <div
                    className={`absolute left-1/2 -translate-x-1/2 w-64 z-[9999] animate-in fade-in zoom-in-95 duration-200 ${
                        position === 'top'
                            ? 'bottom-full mb-2'
                            : 'top-full mt-2'
                    }`}
                >
                    <div className="bg-dark-charcoal border border-mid-charcoal rounded-lg px-3 py-2 shadow-xl">
                                                        <div className={`absolute left-1/2 -translate-x-1/2 w-2 h-2 bg-dark-charcoal border border-mid-charcoal rotate-45 ${
                                                            position === 'top'
                                                                ? 'bottom-full -translate-y-1/2 border-b-0 border-r-0'
                                                                : 'top-full -translate-y-1/2 border-t-0 border-l-0'
                                                        }`}></div>
                                                        <div className="text-xs text-text-light leading-relaxed">
                                                            {content}
                                                        </div>
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    );
                                };

type TestConfig = ClassicTestConfig | { kind: 'PUZZLE' } | { kind: 'DIALOGUE' };

type EditableWord = {
  tempId: string;
  id?: string;
  text: string;
  audioUrl?: string;
  imageBase64?: string;
  hasImage?: boolean;
  imageUrl?: string;
  imageTask?: ReturnType<typeof requestQueuedWordImage>;
  definition_cn?: string;
  definition_en?: string;
  meaning_options?: WordMeaningOption[];
  selected_meaning_key?: string;
  language?: string;
};

type SavedImageWord = Pick<WordEntry, 'id' | 'text' | 'language' | 'image_url' | 'image_path' | 'image_asset_id'>;

type ResolvedDictionaryDetails = {
  definition_cn?: string;
  definition_en?: string;
  meaning_options: WordMeaningOption[];
  selected_meaning_key?: string;
};

type InputValidationStage =
  | 'IDLE'
  | 'VALIDATING_SPELLING'
  | 'VALIDATING_PHRASE'
  | 'CHECKING_COLLOCATION';

const createEditableWord = (word: Omit<EditableWord, 'tempId'> & { tempId?: string }): EditableWord => ({
  tempId: word.tempId || word.id || globalThis.crypto?.randomUUID?.() || `draft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  id: word.id,
  text: word.text,
  audioUrl: word.audioUrl,
  imageBase64: word.imageBase64,
  hasImage: word.hasImage,
  imageUrl: word.imageUrl,
  definition_cn: word.definition_cn,
  definition_en: word.definition_en,
  meaning_options: word.meaning_options,
  selected_meaning_key: word.selected_meaning_key,
  language: word.language || 'en',
});

type ImageGenDebugEntry = {
  ts: string;
  stage: string;
  payload?: any;
};

const IMAGE_GEN_DEBUG_STORAGE_KEY = 'vibe_word_image_gen_debug_logs_v1';

const normalizeDefinitionBackfillKey = (text: string, language: string = 'en') => {
  return `${language.toLowerCase()}:${text.trim().toLowerCase().replace(/\s+/g, ' ')}`;
};

const activatePanelFromKeyboard = (event: React.KeyboardEvent<HTMLElement>) => {
  if (event.target !== event.currentTarget || event.repeat || (event.key !== 'Enter' && event.key !== ' ')) return;
  event.preventDefault();
  event.currentTarget.click();
};

const App: React.FC<{ skipLanding?: boolean; entryHash?: string }> = ({ skipLanding = false, entryHash }) => {
  const t = useT();
  const { isZh, language, setPreviewLanguage } = useLanguage();
  const localeRef = useRef(isZh);
  localeRef.current = isZh;
  const copy = useCallback((en: string, zh: string) => localeRef.current ? zh : en, []);
  const [session, setSession] = useState<any>(null);
  const [showLanding, setShowLanding] = useState(!skipLanding);
  const [awaitingSession, setAwaitingSession] = useState(!skipLanding);
  const [mode, setMode] = useState<AppMode>('DASHBOARD');
  const planet = usePlanetSession(accountPlanetProfile(session?.user?.id));
  const [, setPlanetGame] = planet;
  const definitionBackfillInFlightRef = useRef<Set<string>>(new Set());
  const definitionBackfillQueueRef = useRef<Map<string, { text: string; language: string; lexemeId?: string | null }>>(new Map());
  const definitionBackfillCompletedRef = useRef<Set<string>>(new Set());
  const definitionBackfillRetryRef = useRef<Map<string, number>>(new Map());
  const definitionBackfillRunningRef = useRef(false);
  const definitionBackfillIdentityRevisionRef = useRef(-1);
  const definitionBackfillEpochRef = useRef(0);
  const definitionBackfillControllerRef = useRef<AbortController | null>(null);
  const latestWordsRef = useRef<WordEntry[]>([]);
  const authUserIdRef = useRef<string | null>(null);
  const refreshRequestRef = useRef(0);

  // 通知系统
  const [notification, setNotification] = useState<{ message: string | { en: string; zh: string }; type: 'success' | 'warning' | 'error' } | null>(null);
  const [saveNotice, setSaveNotice] = useState<{ userId: string; outcome: SessionSaveOutcome } | null>(null);
  const imageGenDebugRef = useRef<ImageGenDebugEntry[]>([]);
  const imageDebugTimer = useRef<number | undefined>(undefined);

  const showNotification = (message: string | { en: string; zh: string }, type: 'success' | 'warning' | 'error' = 'success') => {
    const next = { message, type };
    setNotification(next);
    setTimeout(() => setNotification(current => current === next ? null : current), 5000);
  };

  const showLocalizedNotification = (en: string, zh: string, type: 'success' | 'warning' | 'error' = 'success') => {
    showNotification({ en, zh }, type);
  };

  const showSessionSaveNotice = (outcome: SessionSaveOutcome) => {
    const userId = session?.user?.id;
    if (userId && authUserIdRef.current === userId) setSaveNotice({ userId, outcome });
  };

  useEffect(() => {
    if (!saveNotice) return;
    const timer = window.setTimeout(() => setSaveNotice(current => current === saveNotice ? null : current), 5000);
    return () => window.clearTimeout(timer);
  }, [saveNotice]);

  const showImageNotice = (error: unknown, userId: string) => {
    const notice = imageGenerationNotice(error);
    if (notice && authUserIdRef.current === userId) showNotification(notice, 'warning');
    return !!notice;
  };

  const appendImageGenDebug = useCallback((stage: string, payload?: any) => {
    const entry: ImageGenDebugEntry = {
      ts: new Date().toISOString(),
      stage,
      payload,
    };

    const logs = imageGenDebugRef.current;
    logs.push(entry);
    if (logs.length > 300) logs.shift();
    if (imageDebugTimer.current === undefined) {
      imageDebugTimer.current = window.setTimeout(() => {
        imageDebugTimer.current = undefined;
        try { localStorage.setItem(IMAGE_GEN_DEBUG_STORAGE_KEY, JSON.stringify(imageGenDebugRef.current)); } catch { /* diagnostics only */ }
      }, 1000);
    }
  }, []);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(IMAGE_GEN_DEBUG_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) {
        imageGenDebugRef.current = parsed.slice(-300);
      }
    } catch {
      imageGenDebugRef.current = [];
    }

    (window as any).__vibeImageGenDebug = imageGenDebugRef.current;
    (window as any).dumpImageGenDebug = () => {
      const logs = imageGenDebugRef.current;
      console.table(logs.map(item => ({ ts: item.ts, stage: item.stage })));
      console.log('full_logs', logs);
      return logs;
    };
    (window as any).clearImageGenDebug = () => {
      imageGenDebugRef.current = [];
      localStorage.removeItem(IMAGE_GEN_DEBUG_STORAGE_KEY);
      (window as any).__vibeImageGenDebug = imageGenDebugRef.current;
      console.log('[image-gen-debug] logs cleared');
    };
    return () => {
      window.clearTimeout(imageDebugTimer.current);
      imageDebugTimer.current = undefined;
    };
  }, []);

  useEffect(() => {
    definitionBackfillInFlightRef.current.clear();
    definitionBackfillQueueRef.current.clear();
    definitionBackfillCompletedRef.current.clear();
    definitionBackfillRetryRef.current.clear();
    definitionBackfillRunningRef.current = false;
  }, [session?.user?.id]);

  useEffect(() => () => {
    definitionBackfillEpochRef.current += 1;
    definitionBackfillControllerRef.current?.abort();
  }, []);

  // 同步状态
  const [syncingSessionId, setSyncingSessionId] = useState<string | null>(null);
  const [pendingSyncCount, setPendingSyncCount] = useState<number>(0);  // ✅ NEW (Phase C): Pending sync queue count
  const [conflictModal, setConflictModal] = useState<{
    sessionId: string;
    cloud: InputSession;
    local: InputSession;
  } | null>(null);
  const [conflictChoice, setConflictChoice] = useState<'cloud' | 'local' | null>(null);
  const [words, setWords] = useState<WordEntry[]>([]);
  const [cachedImageWordIds, setCachedImageWordIds] = useState<Set<string>>(new Set());
  const [cachedImageDataUrls, setCachedImageDataUrls] = useState<Record<string, string>>({});
  const [sessions, setSessions] = useState<InputSession[]>([]);
  const [dailyStats, setDailyStats] = useState<Record<string, DayStats>>({});
  const [loadingData, setLoadingData] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);

  useEffect(() => {
    latestWordsRef.current = words;
  }, [words]);

  useEffect(() => {
    setCachedImageWordIds(getCachedImageWordIds());
  }, [session?.user?.id, words.length]);

  useEffect(() => {
    let cancelled = false;

    const loadCachedUrls = async () => {
      if (!cachedImageWordIds.size && !Object.keys(cachedImageDataUrls).length) return;
      const missing = words.filter(w => !w.image_url);
      const targetWords = missing.filter(w => cachedImageWordIds.has(w.id) && !cachedImageDataUrls[w.id]);
      const retained = new Set(missing.map(w => w.id));
      if (Object.keys(cachedImageDataUrls).some(id => !retained.has(id))) {
        setCachedImageDataUrls(prev => Object.fromEntries(Object.entries(prev).filter(([id]) => retained.has(id))));
      }
      if (!targetWords.length) return;

      const pairs = await Promise.all(
        targetWords.map(async (w) => {
          const url = await getCachedImageDataUrl(w.id);
          return [w.id, url] as const;
        })
      );

      if (cancelled) return;

      setCachedImageDataUrls(prev => {
        const next: Record<string, string> = { ...prev };
        for (const [id, url] of pairs) {
          if (url && !prev[id]) next[id] = url;
        }
        return next;
      });
    };

    void loadCachedUrls();
    return () => {
      cancelled = true;
    };
  }, [words, cachedImageWordIds]);

  // Edit Mode State
  const inputExit = useRef<(() => void) | null>(null);
  const classicExit = useRef<(() => void) | null>(null);
  const [plannedFamily, setPlannedFamily] = useState<FamilyPlan | null>(null);
  useEffect(() => { if (mode !== 'INPUT') setPlannedFamily(null); }, [mode]);
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  
  // Test Mode Configuration State
  const [testConfig, setTestConfig] = useState<TestConfig | null>(null);
  const [showQuickTestModal, setShowQuickTestModal] = useState(false);
  // Personal credentials stay in this account's browser. Only learning events are synced.
  const [rememberDialogue, setRememberDialogue] = useState(false);
  const [providerRevision, setProviderRevision] = useState(0);
  const [memoryStatus, setMemoryStatus] = useState<DialogueMemorySyncStatus>('syncing');
  const [dialogueSettings, setDialogueSettings] = useState<DialogueSettings | null>(null);
  const [apiDialog, setApiDialog] = useState<'home' | 'dialogue' | null>(null);
  // Monster Surf and Puzzle use a separate picker from the classic test ranges.
  const [showGamePickerModal, setShowGamePickerModal] = useState(false);
  
  // Multi-Select State for Dashboard Testing
  const [selectedDashboardSessionIds, setSelectedDashboardSessionIds] = useState<Set<string>>(new Set());
  const [highlightRecentSessions, setHighlightRecentSessions] = useState(false);

  // Delete Confirmation State
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [idsToDelete, setIdsToDelete] = useState<string[]>([]);
  const [deleteProgress, setDeleteProgress] = useState<DeleteProgress | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Admin Console State
  const [showAdminConsole, setShowAdminConsole] = useState(false);
  const [showPronunciationMaintenancePanel, setShowPronunciationMaintenancePanel] = useState(false);

  // Password Reset State
  const [resetToken, setResetToken] = useState<string | null>(null);
  const [showPasswordForgot, setShowPasswordForgot] = useState(false);

  // Watcha OAuth Callback State
  const [isWatchaCallback, setIsWatchaCallback] = useState(false);

  // Check for password reset in URL hash
  useEffect(() => {
    const hash = entryHash ?? window.location.hash;
    if (hash && hash.includes('type=recovery')) {
      // Extract access_token from hash
      const params = new URLSearchParams(hash.substring(1));
      const accessToken = params.get('access_token');
      if (accessToken) {
        setResetToken(accessToken);
      } else {
        // Some providers/flows may not include access_token immediately
        // but still indicate a password recovery flow.
        setResetToken('recovery');
      }
    }
  }, []);

  // Check for Watcha OAuth callback in URL
  useEffect(() => {
    const searchParams = new URLSearchParams(window.location.search);
    const code = searchParams.get('code');
    const state = searchParams.get('state');

    // Check if this is a Watcha callback (has code and state params)
    if (code && state) {
      setIsWatchaCallback(true);
    }
  }, []);

  useEffect(() => {
    const superAdminEmail = WORD_LEARNING_CONFIG.pronunciation.superAdminEmail.toLowerCase();
    const isSuperAdmin = (session?.user?.email || '').toLowerCase().trim() === superAdminEmail;

    const handleKeyDown = (e: KeyboardEvent) => {
      const tag = document.activeElement?.tagName.toLowerCase();
      const isEditing = tag === 'input' || tag === 'textarea';

      // Toggle Admin Console with `~` or Backtick
      if ((e.key === '`' || e.key === '~') && !isEditing) {
        if (!isSuperAdmin) {
          showLocalizedNotification(`Only the administrator ${superAdminEmail} can open this panel.`, `仅超级管理员 ${superAdminEmail} 可打开管理面板`, 'warning');
          return;
        }
        if (e.repeat) return;
        playInteractionSound('press');
        setShowAdminConsole(prev => !prev);
      }

      const isPronunciationShortcut = (e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'y';
      if (isPronunciationShortcut && !isEditing) {
        if (!isSuperAdmin) {
          e.preventDefault();
          showLocalizedNotification(`Only the administrator ${superAdminEmail} can open audio maintenance.`, `仅超级管理员 ${superAdminEmail} 可打开音频维护面板`, 'warning');
          return;
        }
        e.preventDefault();
        if (e.repeat) return;
        playInteractionSound('press');
        setShowPronunciationMaintenancePanel(prev => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [session?.user?.email]);
  
  // Achievement State
  const [unlockedAchievements, setUnlockedAchievements] = useState<Set<string>>(new Set());
  const [achievementQueue, setAchievementQueue] = useState<{ achievement: Achievement; coinsAwarded: number }[]>([]);
  const [isReconciled, setIsReconciled] = useState(false);
  const [accountProfile, setAccountProfile] = useState<UserProfile | null>(null);
  const profileRequest = useRef(0);
  const [showAccountPanel, setShowAccountPanel] = useState(false);
  const [tour, setTour] = useState<TourState>(null);
  const tourOpen = tour !== null;
  const [tourPreview, setTourPreview] = useState<TourPreview>();
  // The test buttons should still match the language used in the guide.
  // Restore the saved preference when the learner returns to the dashboard.
  const backOnDashboard = mode === 'DASHBOARD' && !tourOpen && !showQuickTestModal && !showGamePickerModal;
  React.useLayoutEffect(() => {
    if (backOnDashboard) setPreviewLanguage(null);
  }, [backOnDashboard, setPreviewLanguage]);
  const [showGlobalLeaderboard, setShowGlobalLeaderboard] = useState(false);
  const [hasOpenedGlobalLeaderboard, setHasOpenedGlobalLeaderboard] = useState(false);

  // ─── Coin currency state ─────────────────────────────────────
  // A negative balance represents the wallet RPC loading state.
  const [coinBalance, setCoinBalance] = useState(-1);
  const [loginReceipt, setLoginReceipt] = useState<{ day: string; reward: DailyLoginReward } | null>(null);
  const [loginDetailsDay, setLoginDetailsDay] = useState<string | null>(null);
  const [reviewReminderOwner, setReviewReminderOwner] = useState<string | null>(null);
  const accountButtonRef = useRef<HTMLButtonElement>(null);
  const [pendingCoinReward, setPendingCoinReward] = useState<{ amount: number; source: 'quiz' | 'puzzle' | 'word_strike' | 'achievement_bonus'; navigateAfter?: boolean } | null>(null);

  // Monotonic sequence guarding setCoinBalance against stale fetches. Each
  // refreshCoinBalance call increments this and only applies its result if it
  // is still the latest call; the daily-login claim bumps it too, so a slow
  // login-time fetch (started before the award committed) can't clobber the
  // authoritative new_balance returned by claimDailyLoginReward.
  const balanceReqSeqRef = useRef(0);
  const authIdentityRevisionRef = useRef(0);
  const loadedDataIdentityRef = useRef<{ userId: string; revision: number } | null>(null);

  const refreshCoinBalance = useCallback(async () => {
    const userId = authUserIdRef.current;
    if (!userId) return;
    const identityRevision = authIdentityRevisionRef.current;
    const seq = ++balanceReqSeqRef.current;
    const bal = await getCoinBalance();
    if (bal !== null && authUserIdRef.current === userId && authIdentityRevisionRef.current === identityRevision
      && seq === balanceReqSeqRef.current) setCoinBalance(bal);
  }, []);

  useEffect(() => subscribeToWalletChanges(() => { void refreshCoinBalance(); }), [refreshCoinBalance]);
  
  // Filtered Data for View (Soft Delete Logic)
  const visibleSessions = useMemo(() => sessions.filter(s => !s.deleted), [sessions]);
  const visibleWords = useMemo(() => words.filter(w => !w.deleted), [words]);
  const testWords = useMemo(() => {
    if (mode !== 'TEST' || testConfig?.kind !== 'CLASSIC' || !testConfig.family) return visibleWords;
    const { family, wordIds } = testConfig;
    const ids = new Set(wordIds);
    return visibleWords.map(word => ids.has(word.id) ? forFamilyTest(word, family) : word);
  }, [mode, testConfig, visibleWords]);
  const [reviewClock, setReviewClock] = useState(Date.now);
  useEffect(() => {
    // Align the review clock with the start of each minute, including Beijing midnight.
    let timer: number;
    const refresh = () => {
      window.clearTimeout(timer);
      const now = Date.now();
      setReviewClock(now);
      timer = window.setTimeout(refresh, 60000 - (now % 60000));
    };
    refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  useEffect(() => {
    const userId = session?.user?.id;
    if (!userId) return;
    let cancelled = false;
    let busy = false;
    let reconnect = false;
    const refresh = createProgressRefresh();
    const sync = async (reason: 'initial' | 'online' | 'timer' | 'focus') => {
      if (reason === 'online') reconnect = true;
      if (busy || cancelled || authUserIdRef.current !== userId || navigator.onLine === false) return;
      busy = true;
      try {
        const result = await syncPendingLearningProgress(userId);
        // Login already reads every word. If the replay RPC finishes slightly
        // later with no changes, don't immediately download all progress again.
        const hasProjections = Object.keys(result.projections).length > 0;
        if (reason === 'initial' && !hasProjections) return;
        // Initial loading owns the full library read. Until it succeeds, only
        // upload pending answers; never launch a second library/media pipeline.
        if (cancelled || authUserIdRef.current !== userId
          || loadedDataIdentityRef.current?.userId !== userId
          || loadedDataIdentityRef.current?.revision !== authIdentityRevisionRef.current
          || document.visibilityState !== 'visible') return;
        const plan = refresh.plan(Date.now(), reconnect ? 'online' : hasProjections || reason === 'initial' ? 'projection' : reason);
        if (!plan) return;
        const cloudWords = await fetchUserLearningProgress(userId, plan.since);
        if (cancelled || authUserIdRef.current !== userId) return;
        plan.complete();
        if (plan.since === undefined) reconnect = false;
        if (!cloudWords.length && !hasProjections) return;
        const byId = new Map(cloudWords.map(word => [word.id, word]));
        const next = overlayLearningProgress(userId, latestWordsRef.current.map(word => {
          const cloud = byId.get(word.id);
          if (!cloud || (cloud.learning_revision ?? 0) < (word.learning_revision ?? 0)) return word;
          return { ...word, correct: cloud.correct, tested: cloud.tested, score: cloud.score,
            error_count: cloud.error_count, consecutive_correct: cloud.consecutive_correct,
            last_tested: cloud.last_tested, best_time_ms: cloud.best_time_ms,
            review_state: cloud.review_state, learning_revision: cloud.learning_revision };
        }));
        latestWordsRef.current = next; setWords(next);
      } catch (error) { console.warn('[LearningSync] Records retained:', error); }
      finally { busy = false; }
    };
    void sync('initial');
    const syncVisible = () => { if (document.visibilityState === 'visible') void sync('focus'); };
    const syncOnline = () => { void sync('online'); };
    window.addEventListener('online', syncOnline);
    window.addEventListener('focus', syncVisible);
    document.addEventListener('visibilitychange', syncVisible);
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void sync('timer');
    }, 60000);
    return () => {
      cancelled = true;
      window.removeEventListener('online', syncOnline);
      window.removeEventListener('focus', syncVisible);
      document.removeEventListener('visibilitychange', syncVisible);
      window.clearInterval(timer);
    };
  }, [session?.user?.id]);

  // Auth Listener
  useEffect(() => {
    if (!isSupabaseConfigured) return;

    let alive = true;
    let observedAuthEvent = false;
    const authTimers = new Set<number>();
    const clearAuthTimers = () => {
      authTimers.forEach(timer => window.clearTimeout(timer));
      authTimers.clear();
    };
    const applySession = (nextSession: any) => {
      if (!alive) return;
      const nextUserId = nextSession?.user?.id || null;
      const previousId = authUserIdRef.current;
      if (!nextUserId || previousId !== nextUserId) {
        const restored = restoreDialogueSettings(nextUserId, previousId);
        setDialogueSettings(restored);
        setRememberDialogue(!!restored);
        setApiDialog(null);
      }
      if (previousId !== nextUserId) {
        const entryUrl = new URL(window.location.href);
        const directAdd = entryUrl.searchParams.get('mode') === 'add';
        setTour(initialTour(nextSession?.user, directAdd));
        setTourPreview(undefined);
        setPreviewLanguage(null);
        definitionBackfillControllerRef.current?.abort();
        invalidateUserDataReads();
        authUserIdRef.current = nextUserId;
        const cached = nextUserId ? getCachedProfile(nextUserId) : null;
        setAccountProfile(cached && cached.user_id === nextUserId ? cached : null);
        refreshRequestRef.current++;
        authIdentityRevisionRef.current++;
        balanceReqSeqRef.current++;
        clearAuthTimers();
        setCoinBalance(-1); setPendingCoinReward(null); setLoginReceipt(null);
        setLoginDetailsDay(null); setReviewReminderOwner(null); setReviewClock(Date.now());
        setConflictModal(null); setConflictChoice(null); setSyncingSessionId(null); setPendingSyncCount(0);
        setPlannedFamily(null); setEditingSessionId(null); setTestConfig(null); setShowQuickTestModal(false); setShowGamePickerModal(false);
        setMemoryStatus('syncing');
        setShowDeleteConfirm(false); setIdsToDelete([]); setDeleteProgress(null); setIsDeleting(false);
        setSelectedDashboardSessionIds(new Set()); setHighlightRecentSessions(false);
        setUnlockedAchievements(new Set()); setAchievementQueue([]); setIsReconciled(false);
        setShowAccountPanel(false); setShowGlobalLeaderboard(false); setHasOpenedGlobalLeaderboard(false);
        setShowAdminConsole(false); setShowPronunciationMaintenancePanel(false);
        // Set this in the same commit as the identity. Mounting an empty
        // dashboard for one frame starts duplicate leaderboard and planet reads.
        setLoadingData(Boolean(nextUserId));
        setCachedImageWordIds(new Set()); setCachedImageDataUrls({}); setDataError(null);
        latestWordsRef.current = [];
        setWords([]); setSessions([]); setDailyStats({});
        if (nextUserId && directAdd) {
          setMode('INPUT');
          entryUrl.searchParams.delete('mode');
          window.history.replaceState(window.history.state, '', entryUrl);
        } else {
          setMode('DASHBOARD');
        }
      }
      setSession(nextSession);
      setAwaitingSession(false);
    };
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!observedAuthEvent) applySession(session);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!alive) return;
      observedAuthEvent = true;
      applySession(session);

      // Check if user's email is confirmed after login/signup
      if (session?.user && !session.user.email_confirmed_at) {
        // Only show this warning if we haven't already shown it for this user
        const notificationKey = `email-warning-shown-${session.user.id}`;
        if (!localStorage.getItem(notificationKey)) {
          const userId = session.user.id;
          const identityRevision = authIdentityRevisionRef.current;
          const timer = window.setTimeout(() => {
            authTimers.delete(timer);
            if (!alive || authUserIdRef.current !== userId || authIdentityRevisionRef.current !== identityRevision) return;
            showLocalizedNotification("Please confirm your email address. Check your inbox and spam folder to activate your account.", "请验证邮箱以激活账号，并检查收件箱和垃圾邮件文件夹。", 'warning');
          }, 1000);
          authTimers.add(timer);
          localStorage.setItem(notificationKey, 'true');
        }
      }
    });

    return () => { alive = false; clearAuthTimers(); subscription.unsubscribe(); };
  }, []);

  // Only an account identity change initializes data. TOKEN_REFRESHED replaces
  // the session object too, but must not restart requests or interrupt a test.
  const dataUserId = session?.user?.id ?? null;
  const dataIdentityRevision = authIdentityRevisionRef.current;
  const dictation = useMemo(() => createDailyDictation(dataUserId), [dataUserId]);
  const reviewDay = getShanghaiDateString(reviewClock);
  const log = React.useSyncExternalStore(dictation.subscribe, dictation.getSnapshot);
  const today = useMemo(() => dictationForDay(log, reviewDay), [log, reviewDay]);
  const dueWords = useMemo(() => mode === 'DASHBOARD' && dataUserId
    ? adaptiveWordSelector.rankCandidates(visibleWords, reviewClock).filter(item => item.schedule.isDue).map(item => item.word)
    : [], [mode, dataUserId, visibleWords, reviewClock]);

  const refreshDictation = useCallback(async () => {
    if (!dataUserId || authUserIdRef.current !== dataUserId) return;
    try {
      const { data, error } = await supabase.rpc('get_my_daily_dictation_v1');
      if (!error && authUserIdRef.current === dataUserId && dataIdentityRevision === authIdentityRevisionRef.current) {
        dictation.reconcile(data, getShanghaiDateString());
      }
    } catch { /* Offline results remain available from the local test events. */ }
  }, [dataUserId, dataIdentityRevision, dictation]);

  useEffect(() => {
    if (!dataUserId) return;
    void refreshDictation();
    window.addEventListener('online', refreshDictation);
    window.addEventListener('focus', refreshDictation);
    return () => {
      window.removeEventListener('online', refreshDictation);
      window.removeEventListener('focus', refreshDictation);
    };
  }, [dataUserId, reviewDay, refreshDictation]);

  // Keep the banner and the drawer in sync. A save supersedes any pending read.
  useEffect(() => {
    if (!dataUserId) return;
    const request = ++profileRequest.current;
    void getProfile(dataUserId).then(profile => {
      if (!profile || profile.user_id !== dataUserId || request !== profileRequest.current
        || authIdentityRevisionRef.current !== dataIdentityRevision) return;
      setAccountProfile(profile);
      saveProfileCache(profile);
    });
    return () => { profileRequest.current++; };
  }, [dataUserId, dataIdentityRevision]);

  useEffect(() => {
    if (!dataUserId) return;
    const current = () => authUserIdRef.current === dataUserId && authIdentityRevisionRef.current === dataIdentityRevision;
    const unwatch = watchDialogueSettings(dataUserId, saved => {
      if (!current()) return;
      setDialogueSettings(saved);
      setRememberDialogue(!!saved);
      setApiDialog(null);
      // Drop requests bound to a key that another tab just cleared or changed.
      setProviderRevision(n => n + 1);
    });
    const stop = startDialogueMemorySync(dataUserId, supabase, status => {
      if (current()) setMemoryStatus(status);
    });
    return () => { unwatch(); stop(); };
  }, [dataUserId, dataIdentityRevision]);

  useEffect(() => {
    if (!dataUserId) return;
    let cancelled = false;
    let pending = false;
    let nextCheckAt = 0;
    let claimedDay: string | null = null;
    const isCurrent = () => !cancelled && authUserIdRef.current === dataUserId
      && authIdentityRevisionRef.current === dataIdentityRevision;

    const claim = async () => {
      if (!isCurrent() || pending || document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now < nextCheckAt) return;
      nextCheckAt = now + 1000;
      const day = getShanghaiDateString(now);
      if (day === claimedDay) return;
      pending = true;
      try {
        const reward = await claimDailyLoginReward();
        if (!isCurrent() || !reward) return;
        claimedDay = day;
        balanceReqSeqRef.current += 1;
        setCoinBalance(reward.new_balance);
        if (reward.total_awarded > 0) setLoginReceipt({ day, reward });
      } finally {
        pending = false;
      }
    };

    const initialTimer = window.setTimeout(claim, 800);
    // Count an active return after midnight, including a test left open overnight.
    const claimOnActivity = (event: Event) => {
      if (event.isTrusted) void claim();
    };
    window.addEventListener('focus', claim);
    window.addEventListener('online', claim);
    document.addEventListener('visibilitychange', claim);
    window.addEventListener('pointerdown', claimOnActivity, true);
    window.addEventListener('keydown', claimOnActivity, true);
    return () => {
      cancelled = true;
      window.clearTimeout(initialTimer);
      window.removeEventListener('focus', claim);
      window.removeEventListener('online', claim);
      document.removeEventListener('visibilitychange', claim);
      window.removeEventListener('pointerdown', claimOnActivity, true);
      window.removeEventListener('keydown', claimOnActivity, true);
    };
  }, [dataUserId, dataIdentityRevision]);

  const refreshData = useCallback(() => {
    const userId = dataUserId;
    const identityRevision = dataIdentityRevision;
    if (userId && authUserIdRef.current === userId && authIdentityRevisionRef.current === identityRevision) {
      const requestId = ++refreshRequestRef.current;
      const isCurrent = () => authUserIdRef.current === userId
        && authIdentityRevisionRef.current === identityRevision && refreshRequestRef.current === requestId;
      const initialLoad = loadedDataIdentityRef.current?.userId !== userId
        || loadedDataIdentityRef.current?.revision !== identityRevision;
      setLoadingData(true);
      setDataError(null);
      // Coin balance loads in parallel (non-blocking; errors are swallowed
      // inside refreshCoinBalance so a wallet RPC failure can't break data load).
      void refreshCoinBalance();
      return Promise.all([
          fetchUserData(userId),
          fetchUserStats(userId),
          fetchUserAchievements(userId)
      ])
        .then(([{ sessions, words }, stats, achievementIds]) => {
          if (!isCurrent()) return;
          setSessions(sessions);
          const currentWords = overlayLearningProgress(userId, words);
          latestWordsRef.current = currentWords;
          setWords(currentWords);

          // Initialize Achievements (DB Load)
          setUnlockedAchievements(new Set(achievementIds));

          // ─── One-time achievement coin backfill for existing users ────
          // Users who unlocked achievements BEFORE the coin system shipped
          // never received coins for them. The award RPCs are idempotent
          // (reference=achievement_id), so this is safe to run once and
          // never again.
          const backfillKey = `vibe_coin_ach_backfill_${userId}`;
          if (achievementIds.length > 0 && !localStorage.getItem(backfillKey)) {
            localStorage.setItem(backfillKey, '1');
            achievementIds.forEach(id => {
              void awardAchievementCoins(id).then(a => { if (a > 0) void refreshCoinBalance(); });
            });
            if (achievementIds.length >= 10) {
              void awardAllAchievementsBonus().then(b => { if (b > 0) void refreshCoinBalance(); });
            }
          }

          // ✅ Phase E: Version-aware stats merging with conflict detection
          const shanghaiToday = getShanghaiDateString();

          // First, map server stats to basic format
          const serverStatsMap: Record<string, DayStats> = {};
          stats.forEach((s: any) => {
              serverStatsMap[s.date] = {
                  date: s.date,
                  total: s.total_count ?? s.total ?? 0,
                  correct: s.correct_count ?? s.correct ?? 0,
                  revealed_count: s.revealed_count ?? 0,
                  points: s.total_points ?? s.points ?? 0,
                  is_frozen: s.is_frozen || s.date < shanghaiToday,
                  version: s.version,
                  updated_at: s.updated_at
              };
          });

          // Merge with local stats using version-aware logic
          setDailyStats(current => resolveStatsUpdate(current, Object.values(serverStatsMap)));
          loadedDataIdentityRef.current = { userId, revision: identityRevision };
        })
        .catch((err) => {
            if (!isCurrent()) return;
            console.error("Data load error:", err);
            if (initialLoad) setDataError(copy("Failed to fetch data from the cloud. Please check your connection.", "无法读取云端数据，请检查网络连接。"));
            else showLocalizedNotification("Cloud refresh is incomplete. Your current data is safe; please try again later.", "云端刷新暂未完成，当前数据已保留，请稍后重试。", 'warning');
        })
        .finally(() => { if (isCurrent()) setLoadingData(false); });
    }
  }, [dataUserId, dataIdentityRevision, refreshCoinBalance]);

  useEffect(() => {
      refreshData();
  }, [refreshData]);

  // One account-scoped worker for login, reconnection, focus and periodic retries.
  const flushStatsQueue = useCallback(async (userId: string) => {
    try {
      const result = await processPendingSyncs(userId);
      if (authUserIdRef.current !== userId) return;
      setPendingSyncCount(result.pending);
      if (result.success > 0) {
        void refreshDictation();
        const rows = await fetchUserStats(userId);
        if (authUserIdRef.current !== userId) return;
        setDailyStats(prev => resolveStatsUpdate(prev, rows.map(row => ({
          date: row.date, total: row.total_count ?? row.total ?? 0,
          correct: row.correct_count ?? row.correct ?? 0, points: row.total_points ?? row.points ?? 0,
          revealed_count: row.revealed_count ?? 0,
          version: row.version, updated_at: row.updated_at, is_frozen: row.is_frozen,
        }))));
        void refreshCoinBalance();
        const coins = result.receipts.reduce((sum, receipt) => sum + receipt.coins_awarded, 0);
        if (coins > 0) setPendingCoinReward({ amount: coins, source: 'quiz' });
      }
      if (result.failed > 0) showLocalizedNotification("Your test records are saved on this device. Sync will retry automatically.", "测试记录仍保存在本机，将自动重试同步。", 'warning');
    } catch (error) {
      if (authUserIdRef.current !== userId) return;
      console.error('[StatsSync]', error);
      showLocalizedNotification("Statistics sync is incomplete. Your local records are safe.", "统计同步暂未完成，本机记录已保留。", 'warning');
    }
  }, [refreshCoinBalance, refreshDictation]);

  useEffect(() => {
    const userId = session?.user?.id;
    if (!userId) { setPendingSyncCount(0); return; }
    try {
      const pending = getPendingSyncs(userId);
      setPendingSyncCount(pending.length);
      const day = getShanghaiDateString();
      for (const event of pending) if (event.date === day) dictation.complete(event);
      if (hasUnattributedLegacySyncs()) showLocalizedNotification("Older offline records have no account owner. They are retained on this device for now.", "检测到旧版离线记录缺少账号归属，已保留，暂不自动上传。", 'warning');
    } catch (error) {
      console.error('[StatsSync] Local queue could not be read:', error);
      showLocalizedNotification("Offline records could not be read. Please keep your browser data.", "本机离线记录读取异常，请保留浏览器数据。", 'error');
    }
    const sync = () => { void flushStatsQueue(userId); };
    sync();
    window.addEventListener('online', sync);
    window.addEventListener('focus', sync);
    const timer = window.setInterval(sync, 60000);
    return () => { window.removeEventListener('online', sync); window.removeEventListener('focus', sync); window.clearInterval(timer); };
  }, [session?.user?.id, flushStatsQueue, dictation]);

  const handleLogout = async () => {
    if (!clearDialogueSettings() && rememberDialogue) {
      showLocalizedNotification('Clear site data to remove saved API settings.', '浏览器阻止了清理，请清除本站数据以移除 API 配置。', 'warning');
    }
    setDialogueSettings(null);
    setRememberDialogue(false);
    setApiDialog(null);
    const { error } = await supabase.auth.signOut();
    if (error) {
      showLocalizedNotification('Sign out failed. Please retry.', '退出登录失败，请重试。', 'error');
      return;
    }
    setWords([]);
    setSessions([]);
    setDailyStats({});
    setUnlockedAchievements(new Set());
    setAchievementQueue([]);
    setCoinBalance(-1);
    setLoginReceipt(null);
    setLoginDetailsDay(null);
    setPendingCoinReward(null);
  };

  // Achievement Reconciliation (Phase 1: Silent Sync on Load)
  useEffect(() => {
    // Only run this once when data is loaded and we haven't reconciled yet
    if (loadingData || isReconciled || !dataUserId
      || loadedDataIdentityRef.current?.userId !== dataUserId
      || loadedDataIdentityRef.current?.revision !== dataIdentityRevision) return;

    // We also need to make sure we actually have loaded data. 
    // If sessions/words are empty but loadingData is false, it might mean empty account OR failed load.
    // But assuming successful empty load is fine, reconciliation is fast.
    
    // NOTE: This runs even if sessions/words are emptySets, which is correct (clears nothing, adds nothing).

    const currentCalculated = calculateAchievements(words, sessions, Object.values(dailyStats));
    const missingInDb: string[] = [];
    const newUnlockedSet = new Set(unlockedAchievements);

    currentCalculated.forEach(status => {
        // If logic says unlocked, but State/DB doesn't know about it
        if (status.unlocked && !unlockedAchievements.has(status.id)) {
            missingInDb.push(status.id);
            newUnlockedSet.add(status.id);
        }
    });

    if (missingInDb.length > 0) {
        console.log("Phase 1: Reconciling missing achievements (silent sync):", missingInDb);

        // 1. Update local state immediately so Phase 2 doesn't see them as "new" events
        setUnlockedAchievements(newUnlockedSet);

        // 2. Sync to DB silently (fire and forget)
        if (session?.user?.id) {
            console.log("Phase 1: Saving to DB for user:", session.user.id);
            missingInDb.forEach(id => {
                saveUserAchievement(session.user.id, id).then(() => console.log(`Saved achievement ${id}`));
                // Backfill coins for already-unlocked achievements (idempotent RPC).
                void awardAchievementCoins(id).then(a => { if (a > 0) void refreshCoinBalance(); });
            });

            // If reconciliation pushed the count to 10, claim the all-achievements bonus.
            if (newUnlockedSet.size >= 10) {
              void awardAllAchievementsBonus().then(b => { if (b > 0) void refreshCoinBalance(); });
            }
        } else {
            console.error("Phase 1: Cannot save, no user session");
        }
    }

    // Mark as reconciled so we can start listening for REAL new events
    setIsReconciled(true);
    
  }, [loadingData, isReconciled, words, sessions, dailyStats, unlockedAchievements, session]);


  // Achievement Tracking (Phase 2: Live Events)
  useEffect(() => {
    // Block until reconciliation is complete to avoid "double-counting" historical achievements
    const userId = dataUserId;
    const revision = dataIdentityRevision;
    const isCurrent = () => authUserIdRef.current === userId && authIdentityRevisionRef.current === revision;
    if (loadingData || !isReconciled || !userId || !isCurrent()
      || loadedDataIdentityRef.current?.userId !== userId || loadedDataIdentityRef.current.revision !== revision) return;

    const currentStatuses = calculateAchievements(words, sessions, Object.values(dailyStats));

    // Track how many NEW achievements unlock in this pass so we can detect
    // the 9→10 transition for the all-achievements bonus.
    const prevCount = unlockedAchievements.size;
    let newlyUnlocked = 0;

    // Check for NEW unlocks only (compare with what we already have in state)
    // Since we are Reconciled, any difference here is a GENUINE new event.
    currentStatuses.forEach(status => {
        if (status.unlocked && !unlockedAchievements.has(status.id)) {
            const ach = ACHIEVEMENTS.find(a => a.id === status.id);
            if (ach) {
                newlyUnlocked++;
                // 1. Add to queue (Celebration!)
                setAchievementQueue(prev => [...prev, { achievement: ach, coinsAwarded: 0 }]);
                playAchievementUnlock();

                // 2. Update local state
                setUnlockedAchievements(prev => {
                    const next = new Set(prev);
                    next.add(status.id);
                    return next;
                });

                // 3. Persist to DB + award coins
                saveUserAchievement(userId, status.id);
                void awardAchievementCoins(status.id).then(coinsAwarded => {
                  if (coinsAwarded <= 0 || !isCurrent()) return;
                  setAchievementQueue(queue => queue.map(entry => entry.achievement.id === status.id
                    ? { ...entry, coinsAwarded } : entry));
                  void refreshCoinBalance();
                });
            }
        }
    });

    // All-achievements bonus: fire once when the count crosses 10.
    if (newlyUnlocked > 0 && prevCount < 10 && prevCount + newlyUnlocked >= 10) {
      void awardAllAchievementsBonus().then(b => {
        if (b > 0 && isCurrent()) {
          void refreshCoinBalance();
          setPendingCoinReward({ amount: b, source: 'achievement_bonus' });
        }
      });
    }
  }, [words, sessions, dailyStats, loadingData, unlockedAchievements, dataUserId, dataIdentityRevision, isReconciled, refreshCoinBalance]);

  // Derived Stats (Merged: DB History + Live Local Updates)
  // We use the DB loaded stats as base.
  // Note: Since we "fire & forget" sync stats on update, local state might be slightly ahead or behind 
  // until next refresh, but for UX responsiveness we can rely on dailyStats state 
  // which we should update locally when tests finish.
  const getStats = (): Record<string, DayStats> => {
    return dailyStats;
  };
  
  const completedStatsRef = useRef(new Set<string>());
  const updateLocalStats = async (summary: CompletedTestSummary | DialogueRoundScore) => {
    const userId = session?.user?.id;
    if (!userId || authUserIdRef.current !== userId) throw new Error(copy("Please sign in to save test results.", "请登录后保存测试结果。"));
    const { occurredAt } = summary;
    const { id, testCount, correctCount, points } = 'results' in summary ? {
      id: summary.roundId, testCount: summary.results.length,
      correctCount: summary.results.filter(result => result.correct).length, points: summary.totalScore,
    } : { ...summary, id: `dialogue:${summary.mode}:${summary.id}` };
    if (!id || !occurredAt) throw new Error(copy("The original test ID or timestamp is missing.", "测试结果缺少原始编号和时间。"));
    if (!testCount) return;
    const roundKey = `${userId}:${id}`;
    if (completedStatsRef.current.has(roundKey)) return;
    const date = getShanghaiDateString(occurredAt);
    // Persist before any request or optimistic UI. The same ID is used for every retry and reward.
    const event = {
      id, userId, date, timestamp: occurredAt, testCount, correctCount, points,
      expectedVersion: dailyStats[date]?.version ?? 0,
      ...('results' in summary && {
        eligibleWordIds: summary.eligibleWordIds,
        eligibleErrorCounts: summary.eligibleErrorCounts,
      }),
    };
    const added = await enqueuePendingSync(event);
    completedStatsRef.current.add(roundKey);
    if (authUserIdRef.current !== userId) return;
    if ('results' in summary) {
      dictation.complete(event);
      setReviewClock(Date.now());
    }
    if (added) setDailyStats(prev => {
      const current = prev[date] || { date, total: 0, correct: 0, points: 0 };
      return { ...prev, [date]: { ...current, total: current.total + testCount,
        revealed_count: (current.revealed_count ?? 0) + ('results' in summary ? testCount - correctCount : 0),
        correct: current.correct + correctCount, points: (current.points || 0) + points } };
    });
    setPendingSyncCount(getPendingSyncCount(userId));
    void flushStatsQueue(userId);
  };

  // Account-scoped backup status; stale reads cannot update a different account.
  useEffect(() => {
    const userId = session?.user?.id;
    if (!userId || loadingData || sessions.length === 0) return;
    let cancelled = false;
    void loadLocalBackup(userId).then(backup => {
      if (cancelled || authUserIdRef.current !== userId) return;
      const statuses = new Map((backup?.sessions ?? []).map(item => [item.id, item.syncStatus]));
      setSessions(prev => prev.map(item => ({ ...item, syncStatus: statuses.get(item.id) ?? 'synced' })));
    }).catch(error => {
      if (!cancelled && authUserIdRef.current === userId) console.warn('[SyncStatusChecker] Backup unavailable:', error);
    });
    return () => { cancelled = true; };
  }, [loadingData, sessions.length, session?.user?.id]);

  // Only fill fields which are still missing, including a compare-before-write guard on the server.
  const backfillWordDictionaryMetadata = useCallback(async (
    userId: string, identityRevision: number, wordId: string, data: DictionaryData | null,
    source: Pick<WordEntry, 'text' | 'language'>,
    signal?: AbortSignal,
  ): Promise<'updated' | 'retry' | 'skipped'> => {
    const isCurrent = () => authUserIdRef.current === userId
      && authIdentityRevisionRef.current === identityRevision && !signal?.aborted;
    if (!data || !isCurrent() || isSupabaseRateLimited()) return 'retry';
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (!isCurrent() || authError || user?.id !== userId || isSupabaseRateLimited()) return 'retry';
    const current = latestWordsRef.current.find(word => word.id === wordId && !word.deleted);
    const sourceKey = normalizeDefinitionBackfillKey(source.text, source.language || 'en');
    if (!current || !needsDictionaryEnrichment(current)
      || normalizeDefinitionBackfillKey(current.text, current.language || 'en') !== sourceKey) return 'skipped';
    const patch = missingDictionaryFields(current, data);
    if (!Object.keys(patch).length) return 'skipped';

    // A meaning chosen on another tab/device while this request is in flight wins.
    let update = supabase.from('words').update(patch).eq('id', wordId).eq('user_id', userId)
      .eq('text', current.text);
    if (signal) update = update.abortSignal(signal);
    const filters = dictionaryBackfillFilters(current, patch, source.language || 'en');
    for (const filter of filters.or) update = update.or(filter);
    for (const [field, value] of filters.equals) update = update.eq(field, value);
    const { data: updated, error } = await update.select('id');
    if (error) throw error;
    if (!isCurrent() || !updated?.length) return 'retry';
    setWords(previous => {
      if (!isCurrent()) return previous;
      const next = previous.map(word => word.id === wordId && !word.deleted
        && normalizeDefinitionBackfillKey(word.text, word.language || 'en') === sourceKey
        ? { ...word, ...missingDictionaryFields(word, data) }
        : word);
      latestWordsRef.current = next;
      return next;
    });
    return 'updated';
  }, []);

  // Every new word starts one task when its meaning is chosen. A save can
  // race that task, finish after it, or fall back to a local word ID. Consume
  // the same result in all cases. Saving a meaning never starts a paid retry.
  const applyDraftImages = async (userId: string, saved: SavedImageWord[], drafts: EditableWord[]) => {
    const identityRevision = authIdentityRevisionRef.current;
    const isCurrent = () => authUserIdRef.current === userId
      && authIdentityRevisionRef.current === identityRevision;
    const byWord = new Map(drafts.filter(w => !w.id).map(w => [normalizeDefinitionBackfillKey(w.text, w.language), w]));
    for (const word of saved) {
      if (!isCurrent()) return;
      if (word.image_asset_id || word.image_url || word.image_path) continue;
      const draft = byWord.get(normalizeDefinitionBackfillKey(word.text, word.language || 'en'));
      if (!draft || !(draft.imageTask || draft.imageBase64 || draft.imageUrl)) continue;
      try {
        const image = await draft.imageTask;
        if (!isCurrent()) return;
        const url = image?.publicUrl || draft.imageUrl;
        const bytes = image?.dataUrl || draft.imageBase64;
        if (url) {
          setWords(prev => prev.map(item => item.id === word.id
            ? { ...item, image_url: url, image_asset_id: image?.assetId || item.image_asset_id }
            : item));
        } else if (bytes) {
          await cacheGeneratedImageForWord(word, bytes);
          if (!isCurrent()) return;
          setCachedImageWordIds(prev => new Set(prev).add(word.id));
          setCachedImageDataUrls(prev => ({ ...prev, [word.id]: bytes }));
        } else continue;
        appendImageGenDebug('draft_image_applied', { id: word.id, hasPublicUrl: !!url });
        showLocalizedNotification(`Image generated: ${word.text}`, `🖼️ 已生成图片：${word.text}`, 'success');
      } catch (error) {
        if (!isCurrent()) return;
        if (!showImageNotice(error, userId)) {
          showLocalizedNotification(`Image generation failed: ${word.text}`, `⚠️ 图片生成异常：${word.text}`, 'warning');
        }
      }
    }
  };

  const handleGenerateImageForWord = useCallback(async (
    word: { id: string; text: string; language?: string | null; hasExistingImage?: boolean }
  ): Promise<boolean> => {
    if (!session?.user?.id) {
      showLocalizedNotification("Please sign in before generating images.", "请先登录后再生成图片", 'warning');
      return false;
    }

    if (word.hasExistingImage) {
      const confirmed = window.confirm(copy(`"${word.text}" already has an image. Generate a new one and replace it?`, `"${word.text}" 已有图片，是否重新生成并替换当前图片？`));
      if (!confirmed) return false;
    }

    appendImageGenDebug('manual_image_gen_start', {
      id: word.id,
      text: word.text,
      language: word.language || 'en',
      hasExistingImage: !!word.hasExistingImage,
    });
    appendImageGenDebug('manual_image_gen_queue_before_enqueue', getImageGenerationQueueSnapshot());
    showLocalizedNotification(`Image queued: ${word.text}`, `🕒 已加入生图队列：${word.text}`, 'success');

    try {
      const userId = session.user.id;
      const generated = await requestQueuedWordImage(word.text, {
        language: word.language || 'en',
        priority: 'interactive',
        force: !!word.hasExistingImage, // Force regeneration if replacing
        expectedUserId: userId,
      });
      if (authUserIdRef.current !== userId) return false;

      const publicUrl = generated.publicUrl;
      const assetId = generated.assetId;

      if (!publicUrl && !generated.dataUrl) {
        appendImageGenDebug('manual_image_gen_failed', { id: word.id, text: word.text, reason: 'no publicUrl or dataUrl' });
        showLocalizedNotification(`Image generation failed: ${word.text}`, `⚠️ 图片生成失败：${word.text}`, 'warning');
        return false;
      }

      if (!publicUrl && generated.dataUrl) {
        await cacheGeneratedImageForWord({ id: word.id, text: word.text, language: word.language || 'en' }, generated.dataUrl);
        if (authUserIdRef.current !== userId) return false;
        setCachedImageWordIds(prev => new Set(prev).add(word.id));
        setCachedImageDataUrls(prev => ({ ...prev, [word.id]: generated.dataUrl! }));
      }
      setWords(prev => prev.map(item =>
        item.id === word.id ? {
          ...item,
          image_url: publicUrl || item.image_url,
          image_asset_id: assetId || item.image_asset_id,
        } : item
      ));

      appendImageGenDebug('manual_image_gen_success', {
        id: word.id, text: word.text, publicUrl, assetId, provider: generated.providerId, source: generated.source,
      });
      showLocalizedNotification(`Image generated: ${word.text}`, `🖼️ 已${word.hasExistingImage ? '重新生成' : '生成'}图片：${word.text}`, 'success');
      return true;
    } catch (error: any) {
      if (authUserIdRef.current !== session.user.id || showImageNotice(error, session.user.id)) return false;
      appendImageGenDebug('manual_image_gen_exception', { id: word.id, text: word.text, error: error?.message || String(error) });
      showLocalizedNotification(`Image generation failed: ${word.text}`, `⚠️ 手动生图异常：${word.text}`, 'warning');
      return false;
    }
  }, [appendImageGenDebug, session?.user?.id]);

  const awardPlanetEffort = (userId: string, update: (effort: PlanetEffort) => PlanetEffort) => {
    if (authUserIdRef.current !== userId) return;
    setPlanetGame(game => {
      const effort = update(game.effort);
      return effort === game.effort ? game : { ...game, effort };
    });
  };

  // Handle Save (New Session or Update Existing)
  const handleSaveSession = async (
    wordList: EditableWord[],
    deletedIds: string[],
    identity: SessionIdentity,
  ): Promise<'saved' | 'retry' | 'aborted'> => {
    if (!session?.user || identity.userId !== session.user.id || authUserIdRef.current !== identity.userId) return 'aborted';
    const creation = editingSessionId ? null : identity.prepare(wordList);
    const showSaved = (outcome: 'local' | 'cloud') => {
      if (tour === 'adding' && creation) {
        setTour({ sessionId: creation.session.id, outcome });
      } else {
        showSessionSaveNotice(outcome);
      }
    };
    setSaveNotice(null);
    let inserted: SavedImageWord[] = [];
    const creditedDate = getShanghaiDateString();
    const creditAddedWords = (additions: { text: string; language?: string | null }[]) =>
      awardPlanetEffort(session.user.id, effort => creditSavedWords(effort, additions, words, creditedDate));

    try {

      if (editingSessionId) {
        // UPDATE EXISTING SESSION
        // Words without IDs are new additions
        const addedWords = wordList.filter(w => !w.id); 
        
        // Words WITH IDs are existing words, check for updates
        const existingWordsInput = wordList.filter(w => !!w.id);
        const originalSessionWords = new Map(words.filter(w => w.sessionId === editingSessionId).map(w => [w.id, w]));
        
        const updatedWords = existingWordsInput.filter(w => {
             // Find original to compare
             const original = originalSessionWords.get(w.id!);
             if (!original) return false;

             // Check if text changed or if new image provided (imageBase64)
             // Note: client side 'imageBase64' presence indicates a new image upload intention
             const textChanged = w.text.trim() !== original.text.trim();
             const hasNewImage = !!w.imageBase64;
             const selectedMeaningChanged = (w.selected_meaning_key || null) !== (original.selected_meaning_key || null);
             const meaningListChanged = JSON.stringify(w.meaning_options || []) !== JSON.stringify(original.meaning_options || []);
             const definitionChanged = (w.definition_cn || null) !== (original.definition_cn || null)
               || (w.definition_en || null) !== (original.definition_en || null);
             
             return textChanged || hasNewImage || selectedMeaningChanged || meaningListChanged || definitionChanged;
        }).map(w => ({
            id: w.id!,
            text: w.text,
          imageBase64: w.imageBase64,
          definition_cn: w.definition_cn,
          definition_en: w.definition_en,
          meaning_options: w.meaning_options,
          selected_meaning_key: w.selected_meaning_key,
          language: w.language
        }));

        const { newWordsData } = await modifySession(session.user.id, editingSessionId, addedWords, deletedIds, updatedWords);
        appendImageGenDebug('save_session_edit_mode', {
          sessionId: editingSessionId,
          addedWordsCount: addedWords.length,
          updatedWordsCount: updatedWords.length,
          newWordsSavedCount: newWordsData?.length || 0,
        });
        
        creditAddedWords(newWordsData.map(({ text, language }) => ({ text, language })));
        inserted = newWordsData;

      } else {
        // CREATE NEW SESSION
        const { wordsData } = await saveSessionData(session.user.id, creation!);
        appendImageGenDebug('save_session_create_mode', {
          inputWordCount: wordList.length,
          savedWordsCount: wordsData?.length || 0,
          inputWords: wordList.map(w => w.text),
        });
        creditAddedWords(wordsData.map(({ text, language }) => ({ text, language })));
        inserted = wordsData;
      }
    } catch (e) {
      if (authUserIdRef.current !== session.user.id) return 'aborted';
      console.error("❌ Failed to save session to cloud:", e);

      // 💾 保存到本地备份（离线优先模式）
      const sessionId = editingSessionId || creation!.session.id;
      const existingSession = sessions.find(item => item.id === sessionId);
      const sessionData: InputSession & { pendingCreate?: boolean } = creation?.session ?? {
        ...existingSession,
        pendingCreate: false,
        id: sessionId,
        timestamp: Date.now(),
        wordCount: wordList.length,
        targetCount: wordList.length,
        deleted: false,
        syncStatus: 'pending',
        libraryTag: existingSession?.libraryTag || 'Custom'
      };

      // 准备单词数据（不包含 base64 图片，避免 localStorage 超限）
      const existingById = new Map(words.map(word => [word.id, word]));
      const wordsData: WordEntry[] = creation?.words ?? wordList.map(w => {
        const existingWord = w.id ? existingById.get(w.id) : undefined;
        return {
          ...existingWord,
          planetManual: existingWord?.planetManual ?? !w.id,
          id: w.id || crypto.randomUUID(),
          text: w.text,
          timestamp: existingWord?.timestamp || Date.now(),
          sessionId: sessionId,
          correct: existingWord?.correct || false,
          tested: existingWord?.tested || false,
          // Keep stored image references, without backing up any inline image.
          image_url: undefined,
          error_count: existingWord?.error_count || 0,
          best_time_ms: existingWord?.best_time_ms || null,
          last_tested: existingWord?.last_tested || null,
          phonetic: existingWord?.phonetic || null,
          audio_url: existingWord?.audio_url || null,
          language: w.language || existingWord?.language || 'en',
          definition_cn: w.definition_cn || existingWord?.definition_cn || null,
          definition_en: w.definition_en || existingWord?.definition_en || null,
          meaning_options: w.meaning_options || existingWord?.meaning_options || [],
          selected_meaning_key: w.selected_meaning_key || existingWord?.selected_meaning_key || null,
          deleted: false,
          tags: existingWord?.tags ?? [sessionData.libraryTag || 'Custom']
        };
      });

      // 保存到本地
      const savedLocally = await saveSessionToLocal(sessionData, wordsData, 'pending', session.user.id);
      if (authUserIdRef.current !== session.user.id) return 'aborted';
      if (!savedLocally) return 'retry';
      creditAddedWords(creation?.words ?? wordList.filter(word => !word.id));

      // 更新本地状态
      setSessions(prev => {
        const existing = prev.find(s => s.id === sessionId);
        if (existing) {
          return prev.map(s => s.id === sessionId ? sessionData : s);
        } else {
          return [...prev, sessionData];
        }
      });

      setWords(prev => {
        const savedById = new Map(wordsData.map(word => [word.id, word]));
        const existingIds = new Set(prev.filter(w => w.sessionId === sessionId).map(w => w.id));
        const newWords = wordsData.filter(w => !existingIds.has(w.id));
        const previousWords = prev.map(word => {
          const saved = savedById.get(word.id);
          if (!saved || word.sessionId !== sessionId) return word;
          return {
            ...word,
            definition_cn: saved.definition_cn,
            definition_en: saved.definition_en,
            meaning_options: saved.meaning_options,
            selected_meaning_key: saved.selected_meaning_key,
          };
        });
        return [...previousWords, ...newWords];
      });

      setMode('DASHBOARD');
      setEditingSessionId(null);

      void applyDraftImages(session.user.id, wordsData, wordList);
      showSaved('local');
      return 'saved';
    }

    // The write has been acknowledged. A subsequent read or cleanup failure
    // must never queue the already-saved session as a new offline write.
    if (authUserIdRef.current !== session.user.id) return 'aborted';
    try {
      const { sessions: dashboardSessions, words: dashboardWords } = await fetchUserData(session.user.id);
      if (authUserIdRef.current !== session.user.id) return 'aborted';
      setSessions(dashboardSessions);
      setWords(dashboardWords);

      setMode('DASHBOARD');
      setEditingSessionId(null);
      showSaved('cloud');

      if (inserted.length) {
        const ids = new Set(inserted.map(w => w.id));
        const refreshed = dashboardWords.filter(w => ids.has(w.id));
        void applyDraftImages(session.user.id, refreshed, wordList);
      }
    } catch (error) {
      if (authUserIdRef.current !== session.user.id) return 'aborted';
      console.warn('[Session] Saved, but could not refresh the dashboard', error);
      void applyDraftImages(session.user.id, inserted, wordList);
      setMode('DASHBOARD');
      setEditingSessionId(null);
      if (tour === 'adding') setTour(null);
      setDataError(copy('Your session was saved to the cloud. Reconnect to reload your word library.', '本批次已保存到云端。请重新连接以加载词库。'));
    }
    if (editingSessionId) {
      try {
        const backup = await loadLocalBackup(session.user.id);
        if (backup) {
          await saveLocalBackup({ ...backup, sessions: backup.sessions.filter(item => item.id !== editingSessionId) }, session.user.id);
        }
      } catch (error) {
        console.warn('[Session] Could not clear the local backup after saving', error);
      }
    }
    return 'saved';
  };

  const processDefinitionBackfillQueue = useCallback(async () => {
    const userId = session?.user?.id;
    const identityRevision = authIdentityRevisionRef.current;
    const epoch = definitionBackfillEpochRef.current;
    const controller = new AbortController();
    const isCurrent = () => !!userId && authUserIdRef.current === userId
      && authIdentityRevisionRef.current === identityRevision && definitionBackfillEpochRef.current === epoch && !controller.signal.aborted;
    if (definitionBackfillRunningRef.current || !isCurrent()) return;
    definitionBackfillRunningRef.current = true;
    definitionBackfillControllerRef.current = controller;
    let restartAllowed = true;
    const wait = (milliseconds: number) => new Promise<void>(resolve => window.setTimeout(resolve, Math.min(milliseconds, 30_000)));

    try {
      while (isCurrent() && definitionBackfillQueueRef.current.size > 0) {
        const now = Date.now();
        const next = [...definitionBackfillQueueRef.current.entries()]
          .find(([key]) => (definitionBackfillRetryRef.current.get(key) || 0) <= now);
        if (!next) {
          let earliest = Infinity;
          for (const timestamp of definitionBackfillRetryRef.current.values()) earliest = Math.min(earliest, timestamp);
          await wait(Number.isFinite(earliest) ? Math.max(1, earliest - now) : 30_000);
          continue;
        }
        const [queueKey, candidate] = next;
        const matchesCandidate = (word: WordEntry) => !word.deleted && needsDictionaryEnrichment(word)
          && (candidate.lexemeId && word.lexeme_id
            ? word.lexeme_id === candidate.lexemeId
            : normalizeDefinitionBackfillKey(word.text, word.language || 'en')
              === normalizeDefinitionBackfillKey(candidate.text, candidate.language));
        try {
          if (!latestWordsRef.current.some(matchesCandidate)) {
            definitionBackfillQueueRef.current.delete(queueKey);
            definitionBackfillRetryRef.current.delete(queueKey);
            definitionBackfillCompletedRef.current.add(queueKey);
            continue;
          }
          let storage: Storage | undefined;
          let locks: LockManager | undefined;
          try { storage = window.localStorage; locks = navigator.locks; } catch { /* Stop background work when coordination is unavailable. */ }
          const permit = await withDefinitionBackfillPermit(storage, locks, isCurrent, async () => {
            definitionBackfillInFlightRef.current.add(queueKey);
            try {
              if (!isCurrent() || isSupabaseRateLimited()) return 'paused' as const;
              // Read previously saved shared meanings only. Translation is left
              // to the server's globally paced worker; manual input stays immediate.
              const dict = await fetchSavedDictionaryData(candidate.text, candidate.language || 'en', controller.signal);
              if (!isCurrent()) return 'cancelled' as const;
              if (isSupabaseRateLimited()) return 'paused' as const;
              if (!dict?.definition_cn) return 'missing' as const;
              const word = latestWordsRef.current.find(matchesCandidate);
              if (!word) return 'processed' as const;
              const result = await backfillWordDictionaryMetadata(userId, identityRevision, word.id, dict, candidate, controller.signal);
              if (!isCurrent()) return 'cancelled' as const;
              return isSupabaseRateLimited() ? 'paused' as const : result === 'retry' ? 'missing' as const : 'processed' as const;
            } finally {
              if (isCurrent()) definitionBackfillInFlightRef.current.delete(queueKey);
            }
          });
          if (!isCurrent()) return;
          if (permit.kind === 'unavailable') { restartAllowed = false; return; }
          if (permit.kind === 'cancelled') return;
          if (permit.kind === 'wait') { await wait(permit.ms); continue; }
          if (permit.value === 'cancelled') return;
          // Revisit absent shared meanings later instead of marking them done.
          // One personal row per permit also bounds duplicate-word writes.
          const retryDelay = permit.value === 'missing' ? DEFINITION_BACKFILL_RETRY_MS
            : permit.value === 'processed' ? DEFINITION_BACKFILL_INTERVAL_MS : 0;
          definitionBackfillRetryRef.current.set(queueKey, Date.now() + retryDelay);
          definitionBackfillQueueRef.current.delete(queueKey);
          definitionBackfillQueueRef.current.set(queueKey, candidate);
        } catch (error) {
          if (!isCurrent()) return;
          definitionBackfillRetryRef.current.set(queueKey, Date.now() + DEFINITION_BACKFILL_RETRY_MS);
          definitionBackfillQueueRef.current.delete(queueKey);
          definitionBackfillQueueRef.current.set(queueKey, candidate);
          console.warn(`Failed to backfill Chinese definition for ${candidate.text}:`, error);
        }
      }
    } finally {
      if (definitionBackfillControllerRef.current === controller) definitionBackfillControllerRef.current = null;
      // An obsolete A→B→A worker must not clear the newer account's running flag or queue.
      if (isCurrent()) {
        definitionBackfillRunningRef.current = false;
        if (restartAllowed && definitionBackfillQueueRef.current.size > 0) void processDefinitionBackfillQueue();
      }
    }
  }, [session?.user?.id, backfillWordDictionaryMetadata]);

  useEffect(() => {
    const identityRevision = authIdentityRevisionRef.current;
    if (definitionBackfillIdentityRevisionRef.current !== identityRevision) {
      definitionBackfillIdentityRevisionRef.current = identityRevision;
      definitionBackfillInFlightRef.current.clear();
      definitionBackfillQueueRef.current.clear();
      definitionBackfillCompletedRef.current.clear();
      definitionBackfillRetryRef.current.clear();
      definitionBackfillRunningRef.current = false;
    }
    if (!session?.user?.id || words.length === 0) return;

    words.forEach(word => {
      if (word.deleted || !needsDictionaryEnrichment(word)) return;

      const queueKey = word.lexeme_id || normalizeDefinitionBackfillKey(word.text, word.language || 'en');
      if (
        definitionBackfillCompletedRef.current.has(queueKey)
        || definitionBackfillInFlightRef.current.has(queueKey)
        || definitionBackfillQueueRef.current.has(queueKey)
      ) {
        return;
      }

      definitionBackfillQueueRef.current.set(queueKey, {
        text: word.text,
        language: word.language || 'en',
        lexemeId: word.lexeme_id,
      });
    });

    void processDefinitionBackfillQueue();
  }, [session?.user?.id, words, processDefinitionBackfillQueue]);

  const handleExecuteDelete = async () => {
      console.log("🔴 handleExecuteDelete called");
      console.log("📋 Session user:", session?.user?.id);
      console.log("📋 IDs to delete:", idsToDelete);
      
      if (!session?.user || idsToDelete.length === 0) {
          console.error("❌ Early return: no user or no IDs");
          return;
      }
      
      setIsDeleting(true);
      setDeleteProgress({ step: 'fetching', message: 'Starting deletion...' });
      
      try {
          // 1. Delete from Cloud with progress callback
          console.log("🗑️ Calling deleteSessions...");
          await deleteSessions(session.user.id, idsToDelete, (progress) => {
              setDeleteProgress(progress);
              console.log("📊 Delete progress:", progress);
          });
          console.log("✅ deleteSessions completed");

          // 2. Update Local State (Soft Delete)
          console.log("🔄 Updating local state...");
          setSessions(prev => prev.map(s => idsToDelete.includes(s.id) ? { ...s, deleted: true } : s));
          setWords(prev => prev.map(w => idsToDelete.includes(w.sessionId) ? { ...w, deleted: true } : w));
          
          // 3. Clear Selection if deleted
          const newSelected = new Set(selectedDashboardSessionIds);
          idsToDelete.forEach(id => newSelected.delete(id));
          setSelectedDashboardSessionIds(newSelected);

          // 4. Close Modal
          setShowDeleteConfirm(false);
          setIdsToDelete([]);
          setDeleteProgress(null);
          console.log("✅ Delete completed successfully");
          playDing(); // Success sound
      } catch (e) {
          console.error("❌ Delete failed", e);
          setDeleteProgress({ step: 'complete', message: `Error: ${(e as Error).message}` });
          alert(copy("Could not delete the selected sessions. Please try again.", "无法删除所选学习批次，请重试。"));
      } finally {
          setIsDeleting(false);
      }
  };

  const handleUpdateWordResult = async (id: string, correct: boolean) => {
    setWords(prev => prev.map(w => w.id === id ? { ...w, correct, tested: true } : w));
    await updateWordStatus(id, correct);
  };

  const handleInputModeDeleteWord = async (wordId: string) => {
      console.log("🔧 handleInputModeDeleteWord called with wordId:", wordId);
      console.log("📋 Current session:", session?.user?.id);
      console.log("📝 Editing session ID:", editingSessionId);
      
      if (!session?.user) {
          console.error("❌ No session user found");
          return;
      }
      
      try {
          if (editingSessionId) {
             console.log("🗑️ Deleting individual word:", wordId, "from session:", editingSessionId);
             await modifySession(session.user.id, editingSessionId, [], [wordId]);
             console.log("✅ modifySession completed successfully");
             
             // Update local state immediately
             setWords(prev => prev.filter(w => w.id !== wordId));
             setSessions(prev => prev.map(s => 
                 s.id === editingSessionId 
                 ? { ...s, wordCount: Math.max(0, s.wordCount - 1) } 
                 : s
             ));
             console.log("✅ Local state updated");
             playDing();
          } else {
              console.error("⚠️ No editingSessionId found");
          }
      } catch (e) {
          console.error("❌ Delete individual word failed", e);
          alert(copy("Could not delete this word. Please try again.", "无法删除这个单词，请重试。"));
      }
  };

  const applyCloudSession = (userId: string, data: { session: InputSession; words: WordEntry[] }) => {
    if (authUserIdRef.current !== userId) return;
    setSessions(prev => prev.map(item => item.id === data.session.id ? { ...data.session, syncStatus: 'synced' } : item));
    // Replace by session, preserving words whose IDs also exist in the cloud response.
    const next = overlayLearningProgress(userId, [
      ...latestWordsRef.current.filter(word => word.sessionId !== data.session.id), ...data.words,
    ]);
    latestWordsRef.current = next;
    setWords(next);
  };

  const refreshAfterSessionSync = async (userId: string) => {
    const cloud = await fetchUserData(userId);
    if (authUserIdRef.current !== userId) return;
    const backup = await loadLocalBackup(userId);
    if (authUserIdRef.current !== userId) return;
    // Keep other offline edits visible while refreshing one successful upload.
    const pending = backup?.sessions.filter(item => item.syncStatus !== 'synced') ?? [];
    const pendingIds = new Set(pending.map(item => item.id));
    const currentWords = overlayLearningProgress(userId, [
      ...cloud.words.filter(word => !pendingIds.has(word.sessionId)),
      ...(backup?.words.filter(word => pendingIds.has(word.sessionId)) ?? []),
    ]);
    latestWordsRef.current = currentWords;
    setWords(currentWords);
    setSessions([...cloud.sessions.filter(item => !pendingIds.has(item.id)), ...pending]);
  };

  const handleManualSync = async (sessionId: string) => {
    const userId = session?.user?.id;
    if (!userId || authUserIdRef.current !== userId) return;
    const isCurrent = () => authUserIdRef.current === userId;
    setSyncingSessionId(sessionId);
    try {
      const localBackup = await loadLocalBackup(userId);
      if (!isCurrent()) return;
      const localSession = localBackup?.sessions.find(item => item.id === sessionId);
      if (!localSession) {
        await refreshAfterSessionSync(userId);
        if (isCurrent()) showLocalizedNotification("Data refreshed from the cloud.", "✅ 数据已从云端刷新", 'success');
        return;
      }
      const localWords = localBackup.words.filter(word => word.sessionId === sessionId);
      const result = await syncSessionToCloud(userId, localSession, localWords);
      if (!isCurrent()) return;
      const applied = await persistSessionSyncResult(userId, localSession, result);
      if (!isCurrent()) return;
      if (!applied) {
        showLocalizedNotification("Your library changed during sync. Those edits are safe and will sync later.", "本地词库在同步期间有新修改，已保留，稍后继续同步。", 'warning');
        return;
      }
      if (result.success) {
        if (result.cloudData) applyCloudSession(userId, result.cloudData);
        else await refreshAfterSessionSync(userId);
        if (isCurrent()) showLocalizedNotification("Sync complete. Your learning progress is preserved.", "✅ 同步完成，学习进度已保留", 'success');
      } else {
        const syncStatus = result.action === 'conflict' ? 'conflict' : 'failed';
        setSessions(prev => prev.map(item => item.id === sessionId ? { ...item, syncStatus } : item));
        if (result.action === 'conflict' && result.conflictData) {
          setConflictModal({ sessionId, cloud: result.conflictData.cloud, local: result.conflictData.local });
        } else showLocalizedNotification("Sync is incomplete. Your local records are safe; please try again.", `同步暂未完成：${result.message}`, 'warning');
      }
    } catch (error) {
      if (isCurrent()) showLocalizedNotification("Sync is incomplete. Your local records are safe; please try again.", `同步暂未完成：${(error as Error).message}`, 'warning');
    } finally {
      if (isCurrent()) setSyncingSessionId(null);
    }
  };

  const handleConfirmConflictResolution = async () => {
    const userId = session?.user?.id;
    const conflict = conflictModal;
    const choice = conflictChoice;
    if (!conflict || !choice || !userId || authUserIdRef.current !== userId) return;
    const isCurrent = () => authUserIdRef.current === userId;
    try {
      const backup = await loadLocalBackup(userId);
      if (!isCurrent()) return;
      const localSession = backup?.sessions.find(item => item.id === conflict.sessionId);
      if (!localSession) throw new Error(copy("The local conflict backup is missing. No data was removed.", "本地冲突备份不存在，未清除任何数据。"));
      const localWords = backup.words.filter(word => word.sessionId === conflict.sessionId);
      if (choice === 'local' && localSession.wordCount > 0 && !localWords.length) throw new Error(copy("The local backup is missing words and cannot be uploaded safely.", "本地备份缺少单词，无法安全上传。"));
      const cloud = await fetchUserData(userId);
      if (!isCurrent()) return;
      const result = await resolveConflict(userId, conflict.sessionId, choice,
        { session: localSession, words: localWords },
        { session: cloud.sessions.find(item => item.id === conflict.sessionId) ?? conflict.cloud,
          words: cloud.words.filter(word => word.sessionId === conflict.sessionId) });
      if (!isCurrent()) return;
      if (!result.success) throw new Error(result.message || copy("The conflict is not resolved yet.", "冲突尚未解决"));
      const applied = await persistSessionSyncResult(userId, localSession, result);
      if (!isCurrent()) return;
      if (!applied) throw new Error(copy("The local library has changed. Please review the conflict again.", "本地词库已有新修改，请重新确认冲突。"));
      await refreshAfterSessionSync(userId);
      if (!isCurrent()) return;
      setConflictModal(null);
      setConflictChoice(null);
      showLocalizedNotification("Conflict resolved. Your learning progress is preserved.", "✅ 冲突已解决，学习进度已保留", 'success');
    } catch (error) {
      if (isCurrent()) showLocalizedNotification("The conflict is not resolved yet. Please review and try again.", `冲突尚未解决：${(error as Error).message}`, 'warning');
    }
  };

  // Older content sync shares the same captured account guard as learning sync.
  useEffect(() => {
    const userId = session?.user?.id;
    if (!userId) return;
    let cancelled = false;
    let running = false;
    const isCurrent = () => !cancelled && authUserIdRef.current === userId;
    const syncContent = async () => {
      if (!isCurrent() || running) return;
      running = true;
      try {
        const backup = await loadLocalBackup(userId);
        if (!isCurrent() || !backup?.sessions.some(item => item.syncStatus === 'pending' || item.syncStatus === 'failed')) return;
        const result = await syncAllPendingSessions(userId);
        if (!isCurrent()) return;
        if (result.synced > 0) await refreshAfterSessionSync(userId);
        if (isCurrent() && result.conflicts > 0) showLocalizedNotification("A library sync conflict needs your review.", "检测到词库同步冲突，请手动处理。", 'warning');
      } catch (error) {
        if (isCurrent()) console.warn('[ContentSync] Backup preserved for retry:', error);
      } finally { running = false; }
    };
    const onOnline = () => { void syncContent(); };
    const onOffline = () => {
      if (isCurrent()) showLocalizedNotification("You are offline. Learning records will be saved on this device.", "网络已断开，学习记录将保存在本机。", 'warning');
    };
    const timer = window.setInterval(() => { void syncContent(); }, 30 * 60 * 1000);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [session?.user?.id]);

  const handleStartEdit = (sessionId: string) => {
    setEditingSessionId(sessionId);
    setMode('INPUT');
  };

  const handleStartTest = (sessionIds: string[]) => {
    setTestConfig({ kind: 'CLASSIC', sessionIds });
    setMode('TEST');
  };

  const handleStartTestFromLibrary = (wordIds: string[], family?: WordFamilyRef) => {
    setTestConfig({ kind: 'CLASSIC', wordIds, family });
    setMode('TEST');
  };

  const handleLearningWordUpdate = (id: string, attempt: PlanetReviewAttempt & { result: LearningResult }) => {
    const userId = session?.user?.id;
    const current = latestWordsRef.current.find(word => word.id === id);
    if (!userId || authUserIdRef.current !== userId || !current || !attempt) throw new Error(copy("The learning record is missing its account or answer event.", "学习记录缺少账号或真实作答事件。"));
    try {
      const updated = persistLearningAttempt(userId, current, { ...attempt.result, submitted: attempt.submitted, usedDefinition: attempt.usedDefinition }, attempt.eventId, attempt.occurredAt);
      dictation.record(current, attempt);
      setReviewClock(Date.now());
      awardPlanetEffort(userId, effort => creditPlanetReview(effort, current, attempt));
      // Use the journal's projected error decay instead of calculating it again in the view.
      let tags = current.tags ?? [];
      if (attempt.result.status === 'incorrect' && !tags.includes('Mistake')) {
        tags = [...tags, 'Mistake'];
        void supabase.from('words').update({ tags }).eq('id', id).eq('user_id', userId)
          .then(({ error }) => { if (error) console.warn('Failed to tag word as Mistake:', error.message); });
      } else if (current.error_count > 0 && updated.error_count === 0) {
        tags = tags.filter(tag => tag !== 'Mistake');
      }
      const next = latestWordsRef.current.map(word => word.id === id ? { ...updated, tags } : word);
      latestWordsRef.current = next;
      setWords(next);
      void syncPendingLearningProgress(userId).then(() => {
        if (authUserIdRef.current !== userId) return;
        const merged = overlayLearningProgress(userId, latestWordsRef.current);
        latestWordsRef.current = merged; setWords(merged);
      }).catch(error => console.warn('[LearningSync] Saved locally:', error));
    } catch (error) {
      showLocalizedNotification("Learning records could not be saved locally. Keep this page open and try again.", "本机学习记录保存失败，请保留页面并重试。", 'error');
      throw error;
    }
  };

  const saveGameLearning = async (roundId: string, occurredAt: number, results: LearningResult[]) => {
    const userId = session?.user?.id;
    if (!userId || authUserIdRef.current !== userId) throw new Error(copy("Please sign in to save learning records.", "请登录后保存学习记录。"));
    const next = recordLearningRound(userId, roundId, occurredAt, results, latestWordsRef.current);
    const roundWords = new Map(next.filter(word => !word.deleted).map(word => [word.id, word]));
    awardPlanetEffort(userId, effort => results.reduce((progress, result) => {
      const word = roundWords.get(result.wordId);
      return word ? creditPlanetReview(progress, word, { eventId: `${roundId}:${word.id}`, occurredAt, result }) : progress;
    }, effort));
    latestWordsRef.current = next;
    setWords(next);
    showLocalizedNotification("Progress saved on this device. Syncing in the background.", "学习进度已保存在本机，正在后台同步。", 'success');
    void syncPendingLearningProgress(userId).then(result => {
      if (authUserIdRef.current !== userId) return;
      const merged = overlayLearningProgress(userId, latestWordsRef.current);
      latestWordsRef.current = merged; setWords(merged);
      if (result.pending > 0) showLocalizedNotification("Progress saved on this device. Cloud sync is still pending.", "学习进度已保存在本机，云端仍待同步。", 'warning');
    }).catch(error => console.warn('[LearningSync] Saved locally:', error));
  };

  const handleStartPuzzleGame = () => {
    setTestConfig({ kind: 'PUZZLE' });
    setMode('TEST');
  };

  const openDialogue = () => {
    setShowQuickTestModal(false);
    setTestConfig({ kind: 'DIALOGUE' });
    setMode('TEST');
    window.scrollTo(0, 0);
  };
  const closeDialogue = () => {
    setTestConfig(null);
    setMode('DASHBOARD');
  };
  const visibleSaveNotice = saveNotice?.userId === dataUserId ? saveNotice : null;
  const dailyLoginReward = loginReceipt?.day === reviewDay ? loginReceipt.reward : null;
  const visibleDailyLoginReward = mode === 'DASHBOARD' && loginDetailsDay === reviewDay ? dailyLoginReward : null;
  const allowPopups = !visibleSaveNotice && !tourOpen && !showQuickTestModal && !showGamePickerModal && !apiDialog && !showAccountPanel && !showGlobalLeaderboard;
  const monster = useLocalMonsterDay();
  const tourBatch = tour && typeof tour === 'object' ? savedTourBatch(tour, visibleWords) : null;
  const tourSelection = tourBatch?.count ? new Set([tourBatch.sessionId]) : selectedDashboardSessionIds;
  const finishTour = (action: TourAction) => {
    setTourPreview(undefined);
    window.scrollTo(0, 0);
    if (action === 'add') {
      setTour('adding');
      setEditingSessionId(null);
      setMode('INPUT');
      return;
    }
    setTour(null);
    try { localStorage.setItem(`welcome-tour:${session.user.id}`, 'done'); } catch {}
    if (session.user.user_metadata?.welcome_tour !== 'done') {
      void supabase.auth.updateUser({ data: { welcome_tour: 'done' } }).then(({error}) => {
        if (error) console.warn('[Welcome] Could not sync tour completion:', error.message);
      });
    }
    if (action === 'test') {
      if (tourSelection.size) handleStartTest(Array.from(tourSelection));
      else setShowQuickTestModal(true);
    } else if (action === 'game') {
      setShowGamePickerModal(true);
    } else {
      requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('[data-tour="help"]')?.focus({ preventScroll: true }));
    }
  };
  const quizNotice = mode === 'DASHBOARD' && pendingCoinReward?.source === 'quiz' ? pendingCoinReward : null;
  useEffect(() => {
    if (!quizNotice || !allowPopups || visibleDailyLoginReward) return;
    const timer = window.setTimeout(() => setPendingCoinReward(value => value === quizNotice ? null : value), 5000);
    return () => window.clearTimeout(timer);
  }, [quizNotice, allowPopups, visibleDailyLoginReward]);

  if (!isSupabaseConfigured) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-dark-charcoal p-4 text-center animate-in fade-in duration-700">
        <span className="material-symbols-outlined text-6xl text-red-500 mb-6 drop-shadow-[0_0_15px_rgba(239,68,68,0.5)]">cloud_off</span>
        <h1 className="font-headline text-4xl text-white mb-4 tracking-wider">{t.neuralLinkSevered}</h1>
        <div className="bg-light-charcoal border border-mid-charcoal p-6 rounded-2xl max-w-lg shadow-2xl">
          <p className="font-mono text-text-dark text-sm mb-4 leading-relaxed">
            {t.dbMissingDesc}
          </p>
          <div className="bg-dark-charcoal p-4 rounded-lg text-left mb-4 overflow-x-auto">
             <code className="text-xs font-mono text-electric-blue block mb-2">SUPABASE_URL=...</code>
             <code className="text-xs font-mono text-electric-blue block">SUPABASE_ANON_KEY=...</code>
          </div>
          <p className="text-xs text-text-dark uppercase tracking-widest">{t.configureEnvVars}</p>
        </div>
      </div>
    );
  }

  // Password reset page has highest priority
  if (resetToken) {
    // Show password reset page - don't sign out as the access token will set the session
    return <PasswordReset accessToken={resetToken} onClose={() => setResetToken(null)} />;
  }

  // Watcha OAuth callback handling
  if (isWatchaCallback) {
    return <WatchaCallback />;
  }

  // Password forgot request page
  if (showPasswordForgot) {
    return <PasswordForgotRequest onBackToLogin={() => setShowPasswordForgot(false)} />;
  }

  if (!session && !awaitingSession) {
    if (showLanding) {
      return <LandingPage onStart={() => setShowLanding(false)} />;
    }
    return <Auth onForgotPassword={() => setShowPasswordForgot(true)} />;
  }

  if (awaitingSession || (loadingData && (loadedDataIdentityRef.current?.userId !== dataUserId
    || loadedDataIdentityRef.current?.revision !== dataIdentityRevision))) {
    return (
        <div className="min-h-screen flex items-center justify-center bg-dark-charcoal text-electric-blue font-headline text-2xl animate-pulse">
            {t.syncingNeuralLink}
        </div>
    );
  }

  if (dataError) {
      return (
        <div className="min-h-screen flex flex-col items-center justify-center bg-dark-charcoal p-4 text-center">
            <DailyCompanion pose="think" size={152} className="mb-4" />
            <p className="text-white font-headline text-2xl mb-4">{dataError}</p>
            <button 
                onClick={refreshData}
                className="px-6 py-2 bg-mid-charcoal text-electric-blue rounded-lg hover:bg-electric-blue hover:text-charcoal transition-colors"
            >
                {t.retryConnection}
            </button>
        </div>
      );
  }

  const accountName = accountProfile?.username?.trim() || session.user.email?.split('@')[0] || copy('My profile', '个人信息');
  const accountDue = dueWords.length;
  const profileOpen = showAccountPanel || tourPreview === 'profile';

  return (
    <div className="min-h-screen flex flex-col font-body overflow-x-hidden relative bg-charcoal">

      {visibleSaveNotice && <SessionSaveNotice outcome={visibleSaveNotice.outcome} />}

      {/* 🔔 Notification Toast */}
      {notification && (
        <div
          role={notification.type === 'error' ? 'alert' : 'status'}
          className={`pointer-events-none fixed top-4 left-1/2 -translate-x-1/2 z-[200] px-5 py-3 rounded-2xl shadow-2xl border-2 flex items-center gap-3 animate-in slide-in-from-top-4 fade-in duration-300 ${
            notification.type === 'success'
              ? 'bg-electric-green/20 border-electric-green text-white'
              : notification.type === 'warning'
              ? 'bg-yellow-500/20 border-yellow-500 text-white'
              : 'bg-red-500/20 border-red-500 text-white'
          }`}
        >
          <span className="material-symbols-outlined text-2xl" aria-hidden="true">
            {notification.type === 'success'
              ? 'check_circle'
              : notification.type === 'warning'
              ? 'warning'
              : 'error'}
          </span>
          <p className="font-medium">{typeof notification.message === 'string' ? notification.message : isZh ? notification.message.zh : notification.message.en}</p>
        </div>
      )}

      {/* ✅ NEW (Phase C): Pending Sync Queue Indicator */}
      {pendingSyncCount > 0 && (
        <div className="fixed top-[4.5rem] right-4 z-40 px-4 py-2 rounded-lg shadow-lg bg-yellow-500/90 border border-yellow-500 text-white flex items-center gap-2 animate-in slide-in-from-right-4 fade-in duration-300">
          <span className="material-symbols-outlined text-lg">sync_problem</span>
          <span className="text-sm font-medium">
            {copy(`${pendingSyncCount} pending sync`, `${pendingSyncCount} 条待同步`)}
          </span>
        </div>
      )}

      {/* ⚠️ Conflict Resolution Modal */}
      {conflictModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[100] flex items-center justify-center p-6 animate-in fade-in duration-300">
          <div className="bg-light-charcoal border-2 border-yellow-500 rounded-3xl p-8 max-w-2xl w-full shadow-[0_0_50px_rgba(234,179,8,0.3)] scale-in-center">
            <div className="flex items-center gap-3 mb-6">
              <span className="material-symbols-outlined text-5xl text-yellow-500">warning</span>
              <h3 className="text-3xl font-headline text-white tracking-tight">{t.syncConflict}</h3>
            </div>

            <p className="text-text-light mb-8 text-sm leading-relaxed">
              {copy("This session has different cloud and local versions. Choose the version to keep:", "云端与本机的学习批次存在不同版本，请选择要保留的版本：")}
            </p>

            <div className="grid md:grid-cols-2 gap-6 mb-8">
              {/* 云端版本 */}
              <div
                role="button"
                data-ui-sound="select"
                tabIndex={0}
                aria-pressed={conflictChoice === 'cloud'}
                onKeyDown={activatePanelFromKeyboard}
                onClick={() => setConflictChoice('cloud')}
                className={`cursor-pointer p-6 rounded-2xl border-2 transition-all ${
                  conflictChoice === 'cloud'
                    ? 'border-electric-blue bg-electric-blue/10'
                    : 'border-mid-charcoal hover:border-electric-blue/50'
                }`}
              >
                <div className="flex items-center gap-2 mb-4">
                  <span className="material-symbols-outlined text-electric-blue">cloud</span>
                  <h4 className="text-lg font-headline text-white">{copy("Cloud version","云端版本")}</h4>
                </div>
                <div className="space-y-2 text-sm">
                  <p className="text-text-light">
                    <span className="text-text-dark">{copy("Time: ","时间：")}</span>
                    {new Date(conflictModal.cloud.timestamp).toLocaleString(language === "zh" ? "zh-CN" : "en-US")}
                  </p>
                  <p className="text-text-light">
                    <span className="text-text-dark">{copy("Words: ","单词数：")}</span>
                    {conflictModal.cloud.wordCount}
                  </p>
                  <p className="text-text-light">
                    <span className="text-text-dark">{copy("Tag: ","标签：")}</span>
                    {conflictModal.cloud.libraryTag}
                  </p>
                </div>
              </div>

              {/* 本地版本 */}
              <div
                role="button"
                data-ui-sound="select"
                tabIndex={0}
                aria-pressed={conflictChoice === 'local'}
                onKeyDown={activatePanelFromKeyboard}
                onClick={() => setConflictChoice('local')}
                className={`cursor-pointer p-6 rounded-2xl border-2 transition-all ${
                  conflictChoice === 'local'
                    ? 'border-electric-green bg-electric-green/10'
                    : 'border-mid-charcoal hover:border-electric-green/50'
                }`}
              >
                <div className="flex items-center gap-2 mb-4">
                  <span className="material-symbols-outlined text-electric-green">devices</span>
                  <h4 className="text-lg font-headline text-white">{copy("Local version","本地版本")}</h4>
                </div>
                <div className="space-y-2 text-sm">
                  <p className="text-text-light">
                    <span className="text-text-dark">{copy("Time: ","时间：")}</span>
                    {new Date(conflictModal.local.timestamp).toLocaleString(language === "zh" ? "zh-CN" : "en-US")}
                  </p>
                  <p className="text-text-light">
                    <span className="text-text-dark">{copy("Words: ","单词数：")}</span>
                    {conflictModal.local.wordCount}
                  </p>
                  <p className="text-text-light">
                    <span className="text-text-dark">{copy("Tag: ","标签：")}</span>
                    {conflictModal.local.libraryTag}
                  </p>
                </div>
              </div>
            </div>

            {/* 按钮组 */}
            <div className="flex gap-4">
              <button
                onClick={() => {
                  setConflictModal(null);
                  setConflictChoice(null);
                }}
                className="flex-1 py-4 rounded-xl bg-mid-charcoal text-text-light hover:bg-white hover:text-charcoal transition-all font-mono text-xs uppercase tracking-widest"
              >
                {copy("Cancel", "取消")}
              </button>
              <button
                onClick={handleConfirmConflictResolution}
                disabled={!conflictChoice}
                className="flex-1 py-4 rounded-xl bg-electric-green text-charcoal hover:bg-white transition-all font-headline text-lg shadow-lg disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                <span className="material-symbols-outlined">check_circle</span>
                {conflictChoice === 'cloud' ? copy('Use cloud version', '使用云端版本') : copy('Use local version', '使用本机版本')}
              </button>
            </div>
          </div>
        </div>
      )}

      <style>{`
          @keyframes breathe {
            0%, 100% { opacity: 0.3; transform: scale(1); }
            50% { opacity: 0.5; transform: scale(1.2); }
          }
          @keyframes rotate-bg {
            0% { transform: translate(-50%, -50%) rotate(0deg); }
            100% { transform: translate(-50%, -50%) rotate(360deg); }
          }
          @keyframes champion-flip-out {
            from { transform: translateY(0); opacity: 1; }
            to   { transform: translateY(-110%); opacity: 0; }
          }
          @keyframes champion-flip-in {
            from { transform: translateY(110%); opacity: 0; }
            to   { transform: translateY(0); opacity: 1; }
          }
          @keyframes champion-glow {
            0%, 100% {
              box-shadow:
                0 0 0 1px rgba(0, 240, 255, 0.10),
                0 0 10px 0 rgba(0, 240, 255, 0.12);
            }
            50% {
              box-shadow:
                0 0 0 1px rgba(0, 240, 255, 0.35),
                0 0 22px 4px rgba(0, 240, 255, 0.38);
            }
          }
          .animate-champion-glow {
            animation: champion-glow 3s ease-in-out infinite;
          }
          @media (prefers-reduced-motion: reduce) {
            .animate-champion-glow { animation: none; }
          }
          .animate-breathe {
            animation: breathe 8s ease-in-out infinite;
          }
          .animate-rotate-bg {
            animation: rotate-bg 30s linear infinite;
          }
        `}</style>

        {/* Background Decorations - Rotating Container */}
        <div className="fixed top-1/2 left-1/2 w-[150vw] h-[150vw] md:w-[120vmax] md:h-[120vmax] pointer-events-none animate-rotate-bg z-0">
            {/* Purple Blob - Top Left */}
            <div className="absolute top-[5%] left-[5%] w-[45%] h-[45%] bg-electric-purple/40 blur-[150px] rounded-full animate-breathe" />
            
            {/* Blue Blob - Bottom Right */}
            <div className="absolute bottom-[5%] right-[5%] w-[45%] h-[45%] bg-electric-blue/40 blur-[150px] rounded-full animate-breathe" style={{ animationDelay: '-4s' }} />
        </div>

      <header className="h-16 border-b border-mid-charcoal bg-dark-charcoal/80 backdrop-blur-md fixed top-0 left-0 right-0 z-50 px-6 flex items-center justify-between">
        <div role="button" tabIndex={0} onKeyDown={activatePanelFromKeyboard} className="relative flex items-center cursor-pointer" onClick={() => {
          if (mode === 'INPUT') { inputExit.current?.(); return; }
          if (mode === 'TEST' && classicExit.current) { classicExit.current(); return; }
          setMode('DASHBOARD');
          setEditingSessionId(null);
          setTestConfig(null);
        }}>
          <img
            src="/monsterImages/home-logo.webp"
            alt=""
            className="absolute left-0 top-1/3 w-12 h-12 object-contain -translate-y-[35%] z-20 pointer-events-none"
          />
          <h1 lang="en" className="pl-16 font-headline text-3xl tracking-[0.02em] text-electric-blue">VOCAB MONSTER</h1>
        </div>
        <div className="flex items-center gap-4">
          {quizNotice && allowPopups && !visibleDailyLoginReward && (
            <span role="status" className="text-sm font-semibold text-amber-300">
              {copy(`Practice reward +${quizNotice.amount} coins`, `练习奖励 +${quizNotice.amount} 金币`)}
            </span>
          )}
          {mode === 'DASHBOARD' && dailyLoginReward && !quizNotice && (
            <button type="button" aria-haspopup="dialog" onClick={() => setLoginDetailsDay(reviewDay)}
              className="inline-flex min-h-9 items-center gap-1 rounded-full border border-amber-400/30 bg-amber-400/5 px-3 text-sm font-semibold text-amber-300 hover:bg-amber-400/15">
              {copy(`Login +${dailyLoginReward.total_awarded} coins`, `登录奖励 +${dailyLoginReward.total_awarded} 金币`)}
              <span className="material-symbols-outlined text-base" aria-hidden="true">chevron_right</span>
            </button>
          )}
          {mode === 'DASHBOARD' && (
            <button
              type="button"
              data-tour="help"
              onClick={() => { setHighlightRecentSessions(false); setTour('home'); }}
              aria-haspopup="dialog"
              className="inline-flex min-h-9 shrink-0 items-center gap-2 rounded-full border border-mid-charcoal px-3 text-sm text-text-light transition-colors hover:border-electric-blue hover:text-electric-blue focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-electric-blue"
            >
              <span className="material-symbols-outlined text-lg" aria-hidden="true">lightbulb</span>
              {copy('Dashboard tour', '首页导览')}
            </button>
          )}
          <CoinCounter balance={coinBalance} />
          <button
            ref={accountButtonRef} type="button" data-tour="account"
            aria-haspopup="dialog" aria-expanded={profileOpen}
            aria-label={accountName + copy(', My profile', '，个人信息') + (accountDue ? copy(`, ${accountDue} words due`, `，${accountDue} 个词待复习`) : '')}
            title={accountName + ' · ' + copy('My profile', '个人信息')}
            onClick={() => setShowAccountPanel(true)}
            className="inline-flex min-h-9 items-center gap-2 rounded-full border border-electric-blue/35 bg-electric-blue/5 pl-4 pr-2 text-sm font-semibold text-electric-blue transition-colors hover:bg-electric-blue/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-electric-blue"
          >
            <bdi className="max-w-[12rem] truncate">{accountName}</bdi>
            {accountDue > 0 && <span className="font-mono text-xs text-electric-green" title={copy('Words due', '待复习')}>{accountDue}</span>}
            <span className="material-symbols-outlined text-lg" aria-hidden="true">chevron_right</span>
          </button>
        </div>
      </header>

      <main className={`flex-1 max-w-[1400px] mx-auto w-full relative z-10 ${mode === 'TEST' && testConfig?.kind === 'DIALOGUE' ? 'px-8 pt-20 pb-4 grid items-center' : 'p-4 md:p-8 pt-20 md:pt-24 pb-12 md:pb-16'}`}>
        {mode === 'DASHBOARD' && (
          <Dashboard
            planet={planet}
            planetUserId={session.user.id}
            key={session.user.id}
            tourOpen={tourOpen}
            onOpenGlobal={() => { setHasOpenedGlobalLeaderboard(true); setShowGlobalLeaderboard(true); }}
            monster={monster} tourPreview={tourPreview}
            stats={getStats()}
            sessions={visibleSessions}
            words={visibleWords}
            cachedImageDataUrls={cachedImageDataUrls}
            selectedSessionIds={tourSelection}
            onToggleSessionSelect={(id) => {
                setSelectedDashboardSessionIds(prev => {
                    const next = new Set(prev);
                    if (next.has(id)) next.delete(id);
                    else next.add(id);
                    return next;
                });
            }}
            onStartInput={() => {
                setEditingSessionId(null);
                setMode('INPUT');
            }}
            onStartTest={(ids) => handleStartTest(ids)}
            onStartEdit={handleStartEdit}
            onOpenLibrary={() => setMode('LIBRARY')}
            onQuickTest={() => setShowQuickTestModal(true)}
            onOpenGamePicker={() => setShowGamePickerModal(true)}
            onDeleteSessions={(ids) => {
                setIdsToDelete(ids);
                setShowDeleteConfirm(true);
            }}
            onManualSync={handleManualSync}
            syncingSessionId={syncingSessionId}
            highlightRecentSessions={highlightRecentSessions}
            onDismissRecentSessionsHighlight={() => setHighlightRecentSessions(false)}
            persistedUnlocks={unlockedAchievements}
          />
        )}
        {mode === 'INPUT' && (
          <InputMode 
            userId={session.user.id}
            onImageNotice={showImageNotice}
            exitRef={inputExit}
            guided={tour === 'adding'}
            plannedFamily={plannedFamily}
            initialWords={editingSessionId ? visibleWords.filter(w => w.sessionId === editingSessionId) : undefined}
            currentLibrary={editingSessionId ? (sessions.find(s => s.id === editingSessionId)?.libraryTag || 'Custom') : 'Custom'}
            onComplete={handleSaveSession}
            onSaveFailure={() => showSessionSaveNotice('failed')}
            onCancel={() => {
                if (tour === 'adding') finishTour('exit');
                setEditingSessionId(null);
                setMode('DASHBOARD');
            }}
            onDeleteWord={handleInputModeDeleteWord}
            allWords={visibleWords}
            cachedImageWordIds={cachedImageWordIds}
            cachedImageDataUrls={cachedImageDataUrls}
            onGenerateImageForWord={handleGenerateImageForWord}
          />
        )}
        {mode === 'TEST' && (
          testConfig?.kind === 'DIALOGUE' ? (
            <DialogueTest
              key={'dialogue:' + session.user.id + ':' + providerRevision}
              userId={session.user.id}
              words={visibleWords}
              settings={dialogueSettings}
              onScore={updateLocalStats}
              onConfigure={() => { closeDialogue(); setShowAccountPanel(true); setApiDialog('dialogue'); }}
              onCancel={closeDialogue}
            />
          ) : testConfig?.kind === 'PUZZLE' ? (
            <PuzzleGameMode
              allWords={visibleWords}
              sessions={sessions}
              onComplete={async (summary: PuzzleGameSummary) => {
                await saveGameLearning(summary.roundId || `puzzle:${crypto.randomUUID()}`, summary.occurredAt || Date.now(), summary.results.map(result => ({
                  wordId: result.wordId,
                  status: result.status || (result.correct ? 'correct' : result.attemptsUsed > 0 ? 'incorrect' : 'unattempted'),
                  hintUsed: result.hintUsed, hadMistake: result.attemptsUsed > (result.correct ? 1 : 0),
                  durationMs: result.activatedAtMs != null && result.solvedAtMs != null ? result.solvedAtMs - result.activatedAtMs : null,
                })));
                if (!summary.rankingEligible || summary.rulesVersion) return;
                try {
                  const round: any = await recordPuzzleGameRound(summary);
                  const roundId = round?.round_id || round?.id;
                  if (roundId) {
                    const awarded = await awardPuzzleCoins(roundId, summary.totalScore);
                    if (awarded > 0) {
                      void refreshCoinBalance();
                      setPendingCoinReward({ amount: awarded, source: 'puzzle' });
                    } else {
                      showLocalizedNotification(`Puzzle score recorded: ${summary.totalScore} points`, `🧩 字谜成绩已记录：${summary.totalScore} 分`, 'success');
                    }
                  } else {
                    showLocalizedNotification(`Puzzle score recorded: ${summary.totalScore} points`, `🧩 字谜成绩已记录：${summary.totalScore} 分`, 'success');
                  }
                } catch (error) {
                  console.error('[PuzzleGameMode] Failed to record puzzle game round:', error);
                  showLocalizedNotification("Your puzzle score could not sync. The round results remain on this page.", "⚠️ 字谜成绩上传失败，但本局结果仍已保留在页面中。", 'warning');
                }
              }}
              onCancel={() => setMode('DASHBOARD')}
            />
          ) : (
            <TestModeV2
              key={session.user.id}
              userId={session.user.id}
              exitRef={classicExit}
              allWords={testWords}
              initialSessionIds={testConfig?.sessionIds || []}
              initialWordIds={testConfig?.wordIds}
              todayCount={today.total}
              onUpdateWord={handleLearningWordUpdate}
              onSaveComplete={updateLocalStats}
              onExit={() => setMode('DASHBOARD')}
            />
          )
        )}
        {mode === 'LIBRARY' && (
            <LibraryMode
                words={visibleWords}
                onClose={() => setMode('DASHBOARD')}
                onAddWords={() => { setEditingSessionId(null); setMode('INPUT'); }}
                onStartFamily={plan => { setPlannedFamily(plan); setEditingSessionId(null); setMode('INPUT'); }}
                onTest={handleStartTestFromLibrary}
                userId={session?.user?.id}
                onRefresh={refreshData}
            cachedImageWordIds={cachedImageWordIds}
            cachedImageDataUrls={cachedImageDataUrls}
            onGenerateImageForWord={handleGenerateImageForWord}
            />
        )}

        {/* Delete Confirmation Modal */}
        {showDeleteConfirm && (
            <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[100] flex items-center justify-center p-6 animate-in fade-in duration-300">
                <div className="bg-light-charcoal border border-red-500/50 rounded-3xl p-8 max-w-md w-full shadow-[0_0_30px_rgba(239,68,68,0.2)] scale-in-center">
                    <div className="flex items-center gap-3 mb-4 text-red-500">
                        <span className="material-symbols-outlined text-4xl">{isDeleting ? 'delete_sweep' : 'warning'}</span>
                        <h3 className="text-2xl font-headline tracking-tight">
                            {isDeleting ? t.deleting : t.confirmDeletion}
                        </h3>
                    </div>
                    
                    {isDeleting ? (
                        // Progress View
                        <div className="space-y-4">
                            <div className="flex items-center gap-3">
                                <div className="w-6 h-6 border-2 border-electric-blue border-t-transparent rounded-full animate-spin"></div>
                                <p className="text-white font-mono text-sm">{deleteProgress?.message || 'Processing...'}</p>
                            </div>
                            
                            {/* Progress Steps */}
                            <div className="bg-dark-charcoal rounded-xl p-4 border border-mid-charcoal space-y-2">
                                <div className={`flex items-center gap-2 text-xs font-mono ${deleteProgress?.step === 'fetching' ? 'text-electric-blue' : deleteProgress?.step && ['deleting-words', 'deleting-sessions', 'cleaning-tags', 'complete'].includes(deleteProgress.step) ? 'text-electric-green' : 'text-text-dark'}`}>
                                    <span className="material-symbols-outlined text-sm">
                                        {deleteProgress?.step === 'fetching' ? 'pending' : deleteProgress?.step && ['deleting-words', 'deleting-sessions', 'cleaning-tags', 'complete'].includes(deleteProgress.step) ? 'check_circle' : 'radio_button_unchecked'}
                                    </span>
                                    {t.preparing}
                                </div>
                                <div className={`flex items-center gap-2 text-xs font-mono ${deleteProgress?.step === 'deleting-words' ? 'text-electric-blue' : deleteProgress?.step && ['deleting-sessions', 'cleaning-tags', 'complete'].includes(deleteProgress.step) ? 'text-electric-green' : 'text-text-dark'}`}>
                                    <span className="material-symbols-outlined text-sm">
                                        {deleteProgress?.step === 'deleting-words' ? 'pending' : deleteProgress?.step && ['deleting-sessions', 'cleaning-tags', 'complete'].includes(deleteProgress.step) ? 'check_circle' : 'radio_button_unchecked'}
                                    </span>
                                    {t.deletingWords}
                                </div>
                                <div className={`flex items-center gap-2 text-xs font-mono ${deleteProgress?.step === 'deleting-sessions' ? 'text-electric-blue' : deleteProgress?.step && ['cleaning-tags', 'complete'].includes(deleteProgress.step) ? 'text-electric-green' : 'text-text-dark'}`}>
                                    <span className="material-symbols-outlined text-sm">
                                        {deleteProgress?.step === 'deleting-sessions' ? 'pending' : deleteProgress?.step && ['cleaning-tags', 'complete'].includes(deleteProgress.step) ? 'check_circle' : 'radio_button_unchecked'}
                                    </span>
                                    {t.deletingSessions}
                                </div>
                                <div className={`flex items-center gap-2 text-xs font-mono ${deleteProgress?.step === 'cleaning-tags' ? 'text-electric-blue' : deleteProgress?.step === 'complete' ? 'text-electric-green' : 'text-text-dark'}`}>
                                    <span className="material-symbols-outlined text-sm">
                                        {deleteProgress?.step === 'cleaning-tags' ? 'pending' : deleteProgress?.step === 'complete' ? 'check_circle' : 'radio_button_unchecked'}
                                    </span>
                                    {t.cleaningTags}
                                </div>
                            </div>
                        </div>
                    ) : (
                        // Confirmation View
                        <>
                            <p className="text-white font-body mb-2">
                                {t.deleteConfirmText(idsToDelete.length)}
                            </p>
                            <p className="text-text-dark font-mono text-xs mb-8 p-4 bg-dark-charcoal rounded-xl border border-mid-charcoal">
                                {t.deleteWarning}
                            </p>
                            
                            <div className="grid grid-cols-2 gap-4">
                                <button 
                                    onClick={() => {
                                        setShowDeleteConfirm(false);
                                        setIdsToDelete([]);
                                    }}
                                    className="bg-mid-charcoal hover:bg-white hover:text-charcoal text-text-light transition-all p-4 rounded-xl font-headline tracking-wider text-sm"
                                >
                                    {t.cancel}
                                </button>
                                <button 
                                    onClick={handleExecuteDelete}
                                    className="bg-red-500 hover:bg-red-600 text-white transition-all p-4 rounded-xl font-headline tracking-wider text-sm shadow-lg shadow-red-900/20"
                                >
                                    {t.deleteForever}
                                </button>
                            </div>
                        </>
                    )}
                </div>
            </div>
        )}

        {apiDialog && (
          <DialogueApiSettings
            key={'dialogue-settings:' + session.user.id}
            initial={dialogueSettings}
            initialRemember={rememberDialogue}
            resume={apiDialog === 'dialogue'}
            onClose={() => setApiDialog(null)}
            onSave={(settings, remember) => {
              if (authUserIdRef.current !== session.user.id) return false;
              if (!saveDialogueSettings(session.user.id, settings, remember, rememberDialogue)) return false;
              setDialogueSettings(settings);
              setRememberDialogue(!!settings && remember);
              setApiDialog(null);
              if (apiDialog === 'dialogue' && settings) {
                setShowAccountPanel(false);
                openDialogue();
              }
              return true;
            }}
          />
        )}
        {/* Quick Test Modal */}
        {showQuickTestModal && (
            <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[100] flex items-center justify-center p-6 animate-in fade-in duration-300">
                <div className="bg-light-charcoal border border-mid-charcoal rounded-3xl p-8 max-w-md max-h-full overflow-y-auto w-full shadow-2xl scale-in-center">
                    <h3 className="text-3xl font-headline text-white mb-5 tracking-tight">{copy('CHOOSE TEST MODE', '选择测试模式')}</h3>
                    <QuickTestProgress {...today} />
                    
                    <div className="grid gap-4">
                        <button
                            autoFocus
                            onClick={() => {
                                if (selectedDashboardSessionIds.size > 0) {
                                    handleStartTest(Array.from(selectedDashboardSessionIds));
                                    setShowQuickTestModal(false);
                                } else {
                              setShowQuickTestModal(false);
                              setMode('DASHBOARD');
                              setHighlightRecentSessions(true);
                                }
                            }}
                            className={`transition-all p-6 rounded-2xl flex flex-col items-start gap-1 group text-left ${
                                selectedDashboardSessionIds.size > 0 
                            ? 'bg-mid-charcoal hover:bg-electric-blue hover:text-charcoal' 
                            : 'bg-mid-charcoal/70 border border-dashed border-mid-charcoal hover:bg-electric-green hover:border-electric-green hover:text-charcoal hover:-translate-y-1 hover:shadow-[0_0_20px_rgba(163,255,0,0.18)]'
                            }`}
                        >
                            <span className={`text-sm font-mono uppercase tracking-widest ${
                            selectedDashboardSessionIds.size > 0 ? 'text-electric-blue group-hover:text-charcoal' : 'text-text-dark group-hover:text-charcoal/80'
                            }`}>
                                <HoverTranslationText text="Option 1" translation="选项 1" />
                            </span>
                            <span className={`text-xl font-headline ${
                            selectedDashboardSessionIds.size > 0 ? 'group-hover:text-charcoal' : 'text-text-dark group-hover:text-charcoal'
                            }`}>
                                {selectedDashboardSessionIds.size > 0 ? <HoverTranslationText text={'TEST SELECTED (' + selectedDashboardSessionIds.size + ')'} translation="测试当前已选择的内容" /> : <HoverTranslationText text="RECENT SESSION" translation="最近的学习批次" />}
                            </span>
                            <span className={`text-xs font-body ${
                            selectedDashboardSessionIds.size > 0 ? 'opacity-50 group-hover:text-charcoal/70' : 'text-text-dark/60 group-hover:text-charcoal/70'
                            }`}>
                                {selectedDashboardSessionIds.size > 0 
                                    ? <HoverTranslationText text="Practice words from your current selection." translation="练习你当前选中的单词。" /> 
                                    : <HoverTranslationText text="Select one or more cards on the dashboard to test." translation="请先在仪表盘上选择一个或多个卡片再开始测试。" />
                                }
                            </span>
                        </button>

                        <button 
                            onClick={() => {
                                const allIds = visibleWords.map(w => w.id);
                                handleStartTestFromLibrary(allIds);
                                setShowQuickTestModal(false);
                            }}
                            className="bg-mid-charcoal hover:bg-electric-green hover:text-charcoal transition-all p-6 rounded-2xl flex flex-col items-start gap-1 group text-left"
                        >
                            <span className="text-sm font-mono text-electric-green group-hover:text-charcoal uppercase tracking-widest"><HoverTranslationText text="Option 2" translation="选项 2" /></span>
                            <span className="text-xl font-headline group-hover:text-charcoal"><HoverTranslationText text="ALL WORD LIBRARY" translation="全部词库" /></span>
                            <span className="text-xs opacity-50 font-body group-hover:text-charcoal/70"><HoverTranslationText text={`A comprehensive test of all ${visibleWords.length} words in your vault.`} translation={`对你词库中的全部 ${visibleWords.length} 个单词进行综合测试。`} /></span>
                        </button>

                        <button
                            onClick={openDialogue}
                            className="bg-mid-charcoal hover:bg-electric-blue hover:text-charcoal transition-all p-6 rounded-2xl flex flex-col items-start gap-1 group text-left"
                        >
                            <span className="text-sm font-mono text-electric-blue group-hover:text-charcoal uppercase tracking-widest">AI · {copy('Listening', '听力练习')}</span>
                            <span className="text-xl font-headline">{copy('SCENE DIALOGUE', '情景对话')}</span>
                            <span className="text-xs font-body text-text-light group-hover:text-charcoal">{copy('Smart selection from your whole library. Fill a gap or write a sentence.', '从全部词库智能选词，听对话填词或默写整句。')}</span>
                        </button>

                        <button
                            onClick={() => setShowQuickTestModal(false)}
                            className="mt-4 text-text-dark hover:text-white transition-colors uppercase font-mono text-xs tracking-[0.2em]"
                        >
                            <HoverTranslationText text="Maybe Later" translation="稍后再说" />
                        </button>
                    </div>
                </div>
            </div>
        )}

        {/* Game Mode Picker Modal */}
        {showGamePickerModal && (
            <GameModePickerModal
                visibleWords={visibleWords}
                onSelectPuzzle={() => { handleStartPuzzleGame(); setShowGamePickerModal(false); }}
                onClose={() => setShowGamePickerModal(false)}
            />
        )}
        
        {allowPopups && mode === 'DASHBOARD' && reviewReminderOwner === session.user.id && dueWords.length > 0 && !visibleDailyLoginReward && (
          <DailyReviewReminder count={dueWords.length} anchorRef={accountButtonRef}
            onClose={() => { setReviewReminderOwner(null); accountButtonRef.current?.focus(); }}
            onStart={() => {
              setReviewReminderOwner(null);
              handleStartTestFromLibrary(adaptiveWordSelector.calculateQueue(visibleWords, dueWords, 12).map(word => word.id));
            }} />
        )}

        {/* Queued rewards wait until save feedback clears the center of the screen. */}
        {allowPopups && mode !== 'TEST' && !visibleDailyLoginReward && !pendingCoinReward && reviewReminderOwner !== session.user.id && achievementQueue.length > 0 && (
            <AchievementUnlockModal
                achievement={achievementQueue[0].achievement}
                coinsAwarded={achievementQueue[0].coinsAwarded}
                onClose={() => setAchievementQueue(prev => prev.slice(1))}
            />
        )}

        {/* Daily Login Reward Modal */}
        {allowPopups && visibleDailyLoginReward && (
          <DailyLoginRewardModal
            reward={visibleDailyLoginReward}
            onClose={() => { setLoginReceipt(null); setLoginDetailsDay(null); }}
          />
        )}

        {/* Coin Reward Popup (quiz / puzzle / achievement bonus) */}
        {allowPopups && !quizNotice && !(mode === 'TEST' && testConfig?.kind === 'CLASSIC') && !visibleDailyLoginReward && pendingCoinReward && (
          <CoinRewardPopup
            amount={pendingCoinReward.amount}
            source={pendingCoinReward.source}
            onClose={() => {
              const nav = pendingCoinReward.navigateAfter;
              setPendingCoinReward(null);
              if (nav) setMode('DASHBOARD');
            }}
          />
        )}
      </main>

      <footer className="py-2 text-center text-text-dark text-[10px] border-t border-mid-charcoal bg-dark-charcoal/80 backdrop-blur-md fixed bottom-0 left-0 right-0 z-50">
        <p>{t.footerText}</p>
      </footer>

      {tourOpen && mode === 'DASHBOARD' && (
        <HomeTour key={session.user.id} monster={monster} preview={setTourPreview}
          batch={tourBatch} hasWords={visibleWords.length > 0} selectedCount={tourSelection.size} finish={finishTour} />
      )}
      {profileOpen && session && (
        <AccountPanel
          key={'account:' + session.user.id}
          user={session.user}
          profile={accountProfile}
          accountName={accountName}
          onProfileSaved={updated => {
            if (updated.user_id !== authUserIdRef.current || dataIdentityRevision !== authIdentityRevisionRef.current) return;
            profileRequest.current++;
            setAccountProfile(updated);
            saveProfileCache(updated);
          }}
          words={visibleWords}
          sessions={visibleSessions}
          dailyStats={dailyStats}
          persistedUnlocks={unlockedAchievements}
          onClose={() => {
            setShowAccountPanel(false);
            requestAnimationFrame(() => accountButtonRef.current?.focus({ preventScroll: true }));
          }}
          dueCount={accountDue}
          onReview={() => {
            setShowAccountPanel(false);
            playCompanionSound('page');
            setReviewReminderOwner(session.user.id);
          }}
          memoryStatus={memoryStatus}
          apiDialogOpen={!!apiDialog}
          apiConfigured={!!dialogueSettings}
          apiRemembered={rememberDialogue}
          onConfigureApi={() => setApiDialog('home')}
          onLogout={() => {
              handleLogout();
              setShowAccountPanel(false);
          }}
        />
      )}
      {hasOpenedGlobalLeaderboard && (
        <div hidden={!showGlobalLeaderboard}>
          <GlobalLeaderboardModal
            open={showGlobalLeaderboard}
            onClose={() => setShowGlobalLeaderboard(false)}
          />
        </div>
      )}
      {showAdminConsole && (
        <AdminConsole 
          onClose={() => setShowAdminConsole(false)} 
          onDataChange={() => {
            // Re-fetch user data to reflect changes in images/words
            if (session?.user?.id) {
                setLoadingData(true);
                fetchUserData(session.user.id)
                    .then(({ words, sessions }) => {
                        setWords(words);
                        setSessions(sessions);
                    })
                    .finally(() => setLoadingData(false));
            }
          }}
        />
      )}
      {showPronunciationMaintenancePanel && (
        <PronunciationMaintenancePanel onClose={() => setShowPronunciationMaintenancePanel(false)} />
      )}
    </div>
  );
};

const isDragSelectionBlocked = (target: EventTarget | null) => {
  if (!(target instanceof HTMLElement)) return false;

  return Boolean(target.closest('button, input, label, a, [data-no-drag-select="true"]'));
};

const useSessionDragSelection = (
  selectedIds: Set<string>,
  onToggleSelect: (id: string) => void,
) => {
  const [isDraggingSelection, setIsDraggingSelection] = useState(false);
  const dragModeRef = useRef<'select' | 'deselect' | null>(null);
  const dragSelectedIdsRef = useRef<Set<string>>(new Set(selectedIds));
  const visitedIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    dragSelectedIdsRef.current = new Set(selectedIds);
  }, [selectedIds]);

  const stopDragSelection = useCallback(() => {
    setIsDraggingSelection(false);
    dragModeRef.current = null;
    visitedIdsRef.current.clear();
  }, []);

  useEffect(() => {
    if (!isDraggingSelection) return;

    window.addEventListener('mouseup', stopDragSelection);
    window.addEventListener('blur', stopDragSelection);

    return () => {
      window.removeEventListener('mouseup', stopDragSelection);
      window.removeEventListener('blur', stopDragSelection);
    };
  }, [isDraggingSelection, stopDragSelection]);

  const applySelectionState = useCallback((id: string) => {
    const mode = dragModeRef.current;
    if (!mode || visitedIdsRef.current.has(id)) return;

    visitedIdsRef.current.add(id);

    const shouldSelect = mode === 'select';
    const nextSelectedIds = new Set(dragSelectedIdsRef.current);
    const isSelected = nextSelectedIds.has(id);

    if (isSelected === shouldSelect) return;

    onToggleSelect(id);

    if (shouldSelect) nextSelectedIds.add(id);
    else nextSelectedIds.delete(id);

    dragSelectedIdsRef.current = nextSelectedIds;
  }, [onToggleSelect]);

  const handleCardMouseDown = useCallback((event: React.MouseEvent<HTMLElement>, id: string) => {
    if (event.button !== 0 || isDragSelectionBlocked(event.target)) return;

    event.preventDefault();
    dragSelectedIdsRef.current = new Set(selectedIds);
    visitedIdsRef.current.clear();
    dragModeRef.current = dragSelectedIdsRef.current.has(id) ? 'deselect' : 'select';
    setIsDraggingSelection(true);
    applySelectionState(id);
  }, [applySelectionState, selectedIds]);

  const handleCardMouseEnter = useCallback((id: string) => {
    if (!isDraggingSelection) return;
    applySelectionState(id);
  }, [applySelectionState, isDraggingSelection]);

  return {
    isDraggingSelection,
    handleCardMouseDown,
    handleCardMouseEnter,
    stopDragSelection,
  };
};

// --- Session Matrix Component ---
const SessionMatrix: React.FC<{
  sessions: InputSession[],
  selectedIds: Set<string>,
  onToggleSelect: (id: string) => void,
  onStartTest: (id: string) => void,
  onEdit: (id: string) => void,
  onDelete: (id: string) => void,
  onExpand: () => void,
  onManualSync?: (id: string) => void,
  syncingSessionId?: string | null
}> = ({ sessions, selectedIds, onToggleSelect, onStartTest, onEdit, onDelete, onExpand, onManualSync, syncingSessionId }) => {
  const { isZh } = useLanguage();
  const tr = (en: string, zh: string) => isZh ? zh : en;
  const MAX_SLOTS = 12; // 2 rows x 6 cols
  const count = sessions.length;
  const showMoreButton = count > MAX_SLOTS;
  const { isDraggingSelection, handleCardMouseDown, handleCardMouseEnter } = useSessionDragSelection(selectedIds, onToggleSelect);
  
  const visibleCount = showMoreButton ? MAX_SLOTS - 1 : count;
  const visibleSessions = sessions.slice(0, visibleCount);
  const totalSlotsUsed = showMoreButton ? MAX_SLOTS : count;

  let gridClass = "grid-cols-1 grid-rows-1";
  if (totalSlotsUsed >= 2) gridClass = "grid-cols-1 md:grid-cols-2 grid-rows-1";
  if (totalSlotsUsed >= 3) gridClass = "grid-cols-1 md:grid-cols-3 grid-rows-1";
  if (totalSlotsUsed >= 4) gridClass = "grid-cols-2 md:grid-cols-2 grid-rows-2";
  if (totalSlotsUsed >= 5) gridClass = "grid-cols-2 md:grid-cols-3 grid-rows-2";
  if (totalSlotsUsed >= 7) gridClass = "grid-cols-2 md:grid-cols-4 grid-rows-2";
  if (totalSlotsUsed >= 9) gridClass = "grid-cols-3 md:grid-cols-5 grid-rows-2";
  if (totalSlotsUsed >= 11) gridClass = "grid-cols-3 md:grid-cols-6 grid-rows-2";

  const isHighDensity = totalSlotsUsed > 6;

  return (
    <div className={`grid gap-4 w-full h-full transition-all duration-700 ${gridClass} ${isDraggingSelection ? 'select-none cursor-crosshair' : ''}`}>
      {visibleSessions.map(s => (
        <div data-ui-sound="pointer"
          key={s.id} 
          onMouseDown={(event) => handleCardMouseDown(event, s.id)}
          onMouseEnter={() => handleCardMouseEnter(s.id)}
          onDragStart={(event) => event.preventDefault()}
          className={`bg-light-charcoal rounded-xl border group transition-all flex flex-col overflow-hidden relative shadow-lg ${selectedIds.has(s.id) ? 'border-electric-green ring-1 ring-electric-green' : 'border-mid-charcoal hover:border-electric-blue'} ${isDraggingSelection ? 'cursor-crosshair' : ''}`}
        >
          {/* Library Banner at Top */}
          {s.libraryTag && s.libraryTag !== 'Custom' && (
            <div className={`w-full bg-gradient-to-r from-electric-blue/20 to-electric-blue/5 border-b border-electric-blue/30 flex items-center justify-center ${isHighDensity ? 'py-1' : 'py-1.5'}`}>
              <span className={`font-mono font-bold text-electric-blue uppercase tracking-widest ${isHighDensity ? 'text-[8px]' : 'text-[10px]'}`}>
                {s.libraryTag}
              </span>
            </div>
          )}
          
          {/* Main Content */}
          <div className={`flex flex-col justify-between flex-1 ${isHighDensity ? 'p-3' : 'p-6'}`}>
            <div className="flex justify-between items-start mb-2 z-10">
              <span className={`font-mono text-text-dark truncate ${isHighDensity ? 'text-[10px]' : 'text-xs'}`}>
                  {new Date(s.timestamp).toLocaleDateString(isZh ? 'zh-CN' : 'en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute:'2-digit' })}
              </span>
              {/* CHECKBOX for Multi-Select */}
              <div className="flex items-center">
                  <input 
                      type="checkbox" 
                      checked={selectedIds.has(s.id)}
                      onChange={(e) => {
                          e.stopPropagation();
                          onToggleSelect(s.id);
                      }}
                      className="w-5 h-5 rounded border-mid-charcoal text-electric-green focus:ring-offset-0 focus:ring-0 bg-dark-charcoal cursor-pointer z-20"
                  />
              </div>
              </div>
            
            <div className="flex justify-between items-end z-10">
              <div role="button" tabIndex={0} onKeyDown={activatePanelFromKeyboard} data-no-drag-select="true" className="cursor-pointer" onClick={() => onEdit(s.id)} title={tr("Click to Edit Words", "点击编辑单词")}>
                <p className={`font-headline text-white group-hover:text-electric-blue leading-none transition-colors ${isHighDensity ? 'text-xl' : 'text-5xl'}`}>
                  {s.wordCount} <span className={`text-text-dark font-body font-normal ${isHighDensity ? 'text-[10px]' : 'text-sm'}`}>{tr("WORDS", "个词")}</span>
                </p>
                <div className="flex items-center gap-1 mt-1 opacity-0 group-hover:opacity-100 transition-opacity">
                   <span className="material-symbols-outlined text-[10px] text-electric-blue">edit</span>
                   <span className="text-[10px] text-electric-blue uppercase">{tr("Edit", "编辑")}</span>
                </div>
              </div>
              
              <button
                onClick={(e) => {
                    e.stopPropagation();
                    onDelete(s.id);
                }}
                className={`bg-mid-charcoal rounded-lg text-text-dark hover:bg-red-500 hover:text-white transition-colors flex items-center justify-center z-20 ${isHighDensity ? 'p-1.5' : 'p-3'}`}
                title={tr("Delete Session", "删除学习批次")}
              >
                <span className={`material-symbols-outlined ${isHighDensity ? 'text-lg' : 'text-2xl'}`}>delete</span>
              </button>

              {/* ☁️ Cloud Sync Button */}
              {onManualSync && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onManualSync(s.id);
                  }}
                  disabled={syncingSessionId === s.id}
                  className={`rounded-lg transition-colors flex items-center justify-center z-20 ${isHighDensity ? 'p-1.5' : 'p-3'} ${
                    syncingSessionId === s.id
                      ? 'bg-electric-blue/20 text-electric-blue cursor-wait'
                      : 'bg-mid-charcoal text-text-dark hover:bg-electric-blue hover:text-white'
                  }`}
                  title={syncingSessionId === s.id ? tr('Syncing…', '正在同步…') : tr('Sync to cloud', '同步到云端')}
                >
                  <span className={`material-symbols-outlined ${syncingSessionId === s.id ? 'animate-spin' : ''} ${isHighDensity ? 'text-lg' : 'text-2xl'}`}>
                    {syncingSessionId === s.id ? 'refresh' : (
                      s.syncStatus === 'synced' ? 'check_box' :
                      s.syncStatus === 'pending' ? 'check_box_outline_blank' :
                      'error'
                    )}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>
      ))}

      {showMoreButton && (
        <button 
            onClick={onExpand}
            className="bg-mid-charcoal/30 hover:bg-mid-charcoal rounded-xl border-2 border-dashed border-mid-charcoal hover:border-electric-blue transition-all flex flex-col items-center justify-center gap-2 group"
        >
            <span className="material-symbols-outlined text-4xl text-text-dark group-hover:text-white transition-transform group-hover:scale-110">grid_view</span>
            <span className="font-headline text-xl text-text-dark group-hover:text-white">{count - visibleCount} {tr('MORE', '个更多批次')}</span>
        </button>
      )}
    </div>
  );
};

// --- Shared Image Preview Modal (fullscreen lightbox with prev/next + gallery strip) ---
interface PreviewItem {
  id: string;
  text: string;
  imageSrc: string;
  sessionId?: string;
}

const ImagePreviewModal: React.FC<{
  items: PreviewItem[];
  currentId: string | null;
  onChangeCurrentId: (id: string) => void;
  onClose: () => void;
  onOpenSession?: (sessionId: string) => void;
}> = ({ items, currentId, onChangeCurrentId, onClose, onOpenSession }) => {
  const { isZh } = useLanguage();
  const tr = (en: string, zh: string) => isZh ? zh : en;
  const [scale, setScale] = useState(1);
  const galleryRef = useRef<HTMLDivElement>(null);
  const activeThumbRef = useRef<HTMLButtonElement | null>(null);

  const currentIndex = currentId ? items.findIndex(it => it.id === currentId) : -1;
  const current = currentIndex !== -1 ? items[currentIndex] : null;
  const hasMultiple = items.length > 1;

  // 切换图片时重置缩放
  useEffect(() => {
    setScale(1);
  }, [currentId]);

  const navigate = useCallback((delta: number) => {
    if (currentIndex === -1 || items.length === 0) return;
    const len = items.length;
    const nextIdx = ((currentIndex + delta) % len + len) % len;
    onChangeCurrentId(items[nextIdx].id);
  }, [currentIndex, items, onChangeCurrentId]);

  // 键盘左右方向键切换上一张/下一张
  useEffect(() => {
    if (!current) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (hasMultiple && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        if (!e.repeat) playInteractionSound('select');
        navigate(e.key === 'ArrowLeft' ? -1 : 1);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [current, hasMultiple, navigate, onClose]);

  // 缩略图窗口：当前张前后各 5 张
  const galleryWindow = useMemo(() => {
    if (currentIndex === -1) return [] as PreviewItem[];
    const half = 5;
    const len = items.length;
    let start = currentIndex - half;
    let end = currentIndex + half + 1;
    if (start < 0) { end -= start; start = 0; }
    if (end > len) { start -= (end - len); end = len; }
    start = Math.max(0, start);
    return items.slice(start, end);
  }, [currentIndex, items]);

  // 自动将当前缩略图滚动到画廊中央（仅滚动画廊容器本身）
  useEffect(() => {
    const container = galleryRef.current;
    const thumb = activeThumbRef.current;
    if (!container || !thumb) return;
    const target = thumb.offsetLeft - container.clientWidth / 2 + thumb.clientWidth / 2;
    container.scrollTo({ left: Math.max(0, target), behavior: 'smooth' });
  }, [currentId, currentIndex]);

  const handleWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    const delta = event.deltaY < 0 ? 0.12 : -0.12;
    setScale(prev => Math.max(0.5, Math.min(4, Number((prev + delta).toFixed(2)))));
  };

  if (!current) return null;

  return (
    <div
      data-ui-sound="backdrop"
      className="fixed inset-0 z-[220] bg-black/90 backdrop-blur-sm flex items-center justify-center p-4 md:p-8"
      onClick={onClose}
    >
      <div
        className="relative flex flex-col items-center max-w-[calc(100vw-40px)]"
        onClick={(event) => event.stopPropagation()}
      >
        <div
          className="relative rounded-2xl overflow-hidden border border-mid-charcoal"
          onWheel={handleWheel}
          title={tr("Scroll to zoom the picture", "可使用鼠标滚轮缩放图片")}
        >
          <img
            src={current.imageSrc}
            alt={current.text}
            className="block max-w-[calc(100vw-40px)] max-h-[calc(100vh-260px)] w-auto h-auto transition-transform duration-150"
            style={{ transform: `scale(${scale})`, transformOrigin: 'center center' }}
          />

          {onOpenSession && current.sessionId && (
            <div className="absolute left-3 top-3 flex items-center gap-2">
              <button
                onClick={() => onOpenSession(current.sessionId!)}
                className="px-3 py-1.5 rounded-lg bg-electric-blue text-charcoal hover:bg-white transition-colors text-xs font-headline"
              >
                {tr('Open source session', '打开所属学习批次')}
              </button>
            </div>
          )}

          <div className="absolute right-3 top-3 flex items-center gap-2">
            {hasMultiple && (
              <span className="px-2 py-1 rounded-md bg-black/45 text-white font-mono text-[10px]">
                {currentIndex + 1} / {items.length}
              </span>
            )}
            <span className="px-2 py-1 rounded-md bg-black/45 text-white font-mono text-[10px]">
              {Math.round(scale * 100)}%
            </span>
            <button
              onClick={onClose}
              className="w-8 h-8 rounded-lg bg-black/45 text-text-light hover:bg-red-500 hover:text-white transition-colors flex items-center justify-center"
              title={tr("Close preview", "关闭预览")}
            >
              <span className="material-symbols-outlined text-base">close</span>
            </button>
          </div>

          <div className="absolute left-0 right-0 bottom-0 px-4 py-3 bg-gradient-to-t from-black/75 to-transparent">
            <p className="text-[10px] font-mono text-electric-blue uppercase tracking-[0.2em]">{tr("Image Preview", "图片预览")}</p>
            <p className="text-white font-serif text-lg truncate">{current.text}</p>
          </div>
        </div>

        {/* Gallery 缩略图陈列：当前张前后各 5 张，可点击跳转；两侧箭头一次跳 10 张 */}
        {hasMultiple && (
          <div className="mt-3 flex items-center justify-center gap-2 max-w-[calc(100vw-40px)]">
            <button
              onClick={(event) => { event.stopPropagation(); navigate(-10); }}
              className="shrink-0 w-8 h-8 rounded-full bg-black/45 text-white hover:bg-black/65 hover:scale-110 transition-all flex items-center justify-center"
              title={tr("Previous 10 pictures", "向前 10 张")}
            >
              <span className="material-symbols-outlined text-lg">keyboard_double_arrow_left</span>
            </button>
            <div
              ref={galleryRef}
              className="flex items-center gap-1.5 overflow-x-auto pb-1 max-w-[calc(100vw-140px)]"
            >
              {galleryWindow.map((it) => {
                const active = it.id === currentId;
                return (
                  <button
                    key={it.id}
                    ref={active ? activeThumbRef : null}
                    onClick={() => onChangeCurrentId(it.id)}
                    title={it.text}
                    className={`relative shrink-0 w-14 h-14 rounded-md overflow-hidden border-2 transition-all ${active ? 'border-electric-blue ring-2 ring-electric-blue/40 scale-105' : 'border-transparent opacity-60 hover:opacity-100'}`}
                  >
                    <img src={it.imageSrc} alt={it.text} className="w-full h-full object-cover" />
                  </button>
                );
              })}
            </div>
            <button
              onClick={(event) => { event.stopPropagation(); navigate(10); }}
              className="shrink-0 w-8 h-8 rounded-full bg-black/45 text-white hover:bg-black/65 hover:scale-110 transition-all flex items-center justify-center"
              title={tr("Next 10 pictures", "向后 10 张")}
            >
              <span className="material-symbols-outlined text-lg">keyboard_double_arrow_right</span>
            </button>
          </div>
        )}
      </div>

      {hasMultiple && (
        <>
          <button
            onClick={(event) => {
              event.stopPropagation();
              navigate(-1);
            }}
            className="absolute left-3 md:left-6 top-1/2 -translate-y-1/2 z-30 w-11 h-11 rounded-full bg-black/45 text-white hover:bg-black/65 hover:scale-110 transition-all flex items-center justify-center"
            title={tr("Previous picture (←)", "上一张（←）")}
          >
            <span className="material-symbols-outlined text-xl">chevron_left</span>
          </button>
          <button
            onClick={(event) => {
              event.stopPropagation();
              navigate(1);
            }}
            className="absolute right-3 md:right-6 top-1/2 -translate-y-1/2 z-30 w-11 h-11 rounded-full bg-black/45 text-white hover:bg-black/65 hover:scale-110 transition-all flex items-center justify-center"
            title={tr("Next picture (→)", "下一张（→）")}
          >
            <span className="material-symbols-outlined text-xl">chevron_right</span>
          </button>
        </>
      )}
    </div>
  );
};

// --- Dashboard Component ---
const dashboardTitleArtwork = {
  src: '/publicImages/dashboard-title-zh.webp',
  width: 780,
  height: 631,
};

const Dashboard: React.FC<{
  planet: PlanetPlaySession;
  planetUserId: string;
  onOpenGlobal: () => void;
  monster: number; tourPreview?: TourPreview; tourOpen: boolean;
  stats: Record<string, DayStats>,
  sessions: InputSession[],
  words: WordEntry[],
  cachedImageDataUrls?: Record<string, string>;
  selectedSessionIds: Set<string>,
  onToggleSessionSelect: (id: string) => void,
  onStartInput: () => void,
  onStartTest: (sIds: string[]) => void,
  onStartEdit: (sId: string) => void,
  onOpenLibrary: () => void,
  onQuickTest: () => void,
  onOpenGamePicker: () => void,
  onDeleteSessions: (ids: string[]) => void,
  onManualSync?: (id: string) => void,
  syncingSessionId?: string | null,
  highlightRecentSessions?: boolean,
  onDismissRecentSessionsHighlight?: () => void,
  persistedUnlocks?: Set<string>,
}> = ({ planet, planetUserId, onOpenGlobal, monster, tourPreview, tourOpen, stats, sessions, words, cachedImageDataUrls = {}, selectedSessionIds, onToggleSessionSelect, onStartInput, onStartTest, onStartEdit, onOpenLibrary, onQuickTest, onOpenGamePicker, onDeleteSessions, onManualSync, syncingSessionId, highlightRecentSessions = false, onDismissRecentSessionsHighlight, persistedUnlocks }) => {
  const { isZh } = useLanguage();
  const tr = (en: string, zh: string) => isZh ? zh : en;
  const t = useT();
  const [requestedSlide, setCarouselIndex] = useState(0);
  const [previewImage, setPreviewImage] = useState<{ id: string; text: string; imageSrc: string; sessionId: string } | null>(null);
  const [showAllSessions, setShowAllSessions] = useState(false);
  const recentSessionsRef = useRef<HTMLDivElement>(null);
  const {
    isDraggingSelection: isDraggingListSelection,
    handleCardMouseDown: handleListCardMouseDown,
    handleCardMouseEnter: handleListCardMouseEnter,
  } = useSessionDragSelection(selectedSessionIds, onToggleSessionSelect);

  const wordsWithImages = useMemo(() => {
    return words
      .map((word) => {
        const src = word.image_url || cachedImageDataUrls[word.id] || null;
        if (!src) return null;
        return {
          id: word.id,
          text: word.text,
          imageSrc: src,
          sessionId: word.sessionId,
        };
      })
      .filter(Boolean) as { id: string; text: string; imageSrc: string; sessionId: string }[];
  }, [words, cachedImageDataUrls]);

  // Bound the number of images and controls even when a library has thousands of words.
  // Clamp during render as well as in the effect when a deletion shrinks the list.
  const carouselIndex = requestedSlide < wordsWithImages.length ? requestedSlide : 0;
  const slides = carouselWindow(wordsWithImages.length, carouselIndex);

  // 1. Auto-rotation logic (5 seconds)
  useEffect(() => {
    if (wordsWithImages.length <= 1) return;

    const timer = setInterval(() => {
      if (!document.hidden && !previewImage) setCarouselIndex(prev => (prev + 1) % wordsWithImages.length);
    }, 5000);

    return () => clearInterval(timer);
  }, [wordsWithImages.length, previewImage]);

  // Reset index if it goes out of sync with library updates
  useEffect(() => {
    if (requestedSlide !== carouselIndex) {
      setCarouselIndex(0);
    }
  }, [requestedSlide, carouselIndex]);

  useEffect(() => {
    if (!highlightRecentSessions) return;

    setShowAllSessions(false);

    const timer = window.setTimeout(() => {
      recentSessionsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 120);

    return () => window.clearTimeout(timer);
  }, [highlightRecentSessions]);

  const totalCorrect = Object.values(stats).reduce((acc: number, curr: DayStats) => acc + curr.correct, 0);
  const totalAll = Object.values(stats).reduce((acc: number, curr: DayStats) => acc + curr.total, 0);
  const accuracy = (totalAll as number) > 0 ? ((totalCorrect as number) / (totalAll as number)) * 100 : 0;

  const openPreview = (item: { id: string; text: string; imageSrc: string; sessionId: string }) => {
    setPreviewImage(item);
  };

  const closePreview = () => {
    setPreviewImage(null);
  };

  const handlePreviewChangeCurrentId = (id: string) => {
    const next = wordsWithImages.find(w => w.id === id);
    if (next) setPreviewImage(next);
  };

  const handlePreviewOpenSession = (sessionId: string) => {
    closePreview();
    onStartEdit(sessionId);
  };

  return (
    <div className={`relative grid lg:grid-cols-12 gap-8 items-stretch ${tourOpen ? '' : 'animate-in fade-in slide-in-from-bottom-4 duration-700'}`}>
      <ImagePreviewModal
        items={wordsWithImages}
        currentId={previewImage?.id ?? null}
        onChangeCurrentId={handlePreviewChangeCurrentId}
        onClose={closePreview}
        onOpenSession={handlePreviewOpenSession}
      />


      {highlightRecentSessions && (
        <div
          data-ui-sound="backdrop"
          className="fixed inset-0 z-30 bg-black/75 backdrop-blur-[2px] animate-in fade-in duration-300"
          onClick={onDismissRecentSessionsHighlight}
          aria-hidden="true"
        />
      )}
      <div className="lg:col-span-8 flex flex-col gap-10">
        <div className="flex flex-col md:flex-row items-center gap-10 md:gap-5">
          
          <div className="w-full md:w-80 h-80 flex-shrink-0 relative group order-last md:order-first">
            <div className="absolute -inset-1 bg-gradient-to-r from-electric-blue to-electric-purple rounded-3xl blur opacity-25 group-hover:opacity-50 transition duration-1000 group-hover:duration-200"></div>
            <div className="relative w-full h-full bg-light-charcoal rounded-3xl border border-mid-charcoal overflow-hidden flex flex-col items-center justify-center">
              {wordsWithImages.length > 0 ? (
                <>
                  <div className="relative w-full h-full overflow-hidden">
                    {slides.images.map(({ index, offset }) => {
                      const item = wordsWithImages[index];
                      return (
                        <button
                          key={item.id}
                          className="absolute inset-0 w-full h-full text-left transition-transform duration-700 ease-out"
                          style={{ transform: `translateX(${offset * 100}%)` }}
                          aria-hidden={offset !== 0}
                          tabIndex={offset === 0 ? 0 : -1}
                          onClick={() => openPreview(item)}
                          title={tr("Preview picture (right-click to save)", "点击预览大图（可右键保存）")}
                        >
                          <img
                            src={item.imageSrc}
                            decoding="async"
                            fetchPriority={offset === 0 ? 'auto' : 'low'}
                            alt={item.text}
                            className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-110"
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-dark-charcoal via-transparent to-transparent opacity-80 shadow-[inset_0_-40px_60px_rgba(0,0,0,0.5)]"></div>
                        </button>
                      );
                    })}
                  </div>

                  {wordsWithImages.length > 1 && (
                    <>
                      <button
                        onClick={() => setCarouselIndex(prev => (prev - 1 + wordsWithImages.length) % wordsWithImages.length)}
                        className="absolute left-2 top-1/2 -translate-y-1/2 z-20 w-8 h-8 rounded-full bg-black/45 text-white hover:bg-black/65 transition-colors flex items-center justify-center"
                        title={tr("Previous picture", "上一张")}
                      >
                        <span className="material-symbols-outlined text-base">chevron_left</span>
                      </button>
                      <button
                        onClick={() => setCarouselIndex(prev => (prev + 1) % wordsWithImages.length)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 z-20 w-8 h-8 rounded-full bg-black/45 text-white hover:bg-black/65 transition-colors flex items-center justify-center"
                        title={tr("Next picture", "下一张")}
                      >
                        <span className="material-symbols-outlined text-base">chevron_right</span>
                      </button>
                    </>
                  )}

                  <div className="absolute bottom-4 left-4 right-4 z-10 animate-in slide-in-from-bottom-2 fade-in duration-700 delay-150 pointer-events-none">
                    <p className="text-[10px] font-mono text-electric-blue uppercase tracking-[0.2em] mb-1 drop-shadow-sm">{tr("Featured", "精选单词")}</p>
                    <p className="font-serif text-2xl text-white italic capitalize drop-shadow-lg">{wordsWithImages[carouselIndex].text}</p>
                    {wordsWithImages.length > 1 && (
                      <div className="flex gap-1 mt-3 pointer-events-auto">
                          {slides.controls.map(idx => (
                              <button
                                key={idx}
                                onClick={() => setCarouselIndex(idx)}
                                className={`h-1 rounded-full transition-all duration-500 ${idx === carouselIndex ? 'w-4 bg-electric-blue' : 'w-1 bg-white/20 hover:bg-white/40'}`}
                                title={tr(`Show picture ${idx + 1}`, `切换到第 ${idx + 1} 张`)}
                              />
                          ))}
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div className="w-full h-full relative animate-in fade-in duration-700">
                  <img src="/publicImages/ALL.webp" alt={tr("Welcome", "欢迎")} className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-110" />
                  <div className="absolute inset-0 bg-gradient-to-t from-dark-charcoal via-transparent to-transparent opacity-80"></div>
                </div>
              )}
            </div>
          </div>

          <div data-tour="home"
            className="text-center md:text-left flex-1 order-first md:order-last relative"
          >
            <span className={isZh ? 'home-monster home-monster--compact' : 'home-monster'} aria-hidden="true">
              <img src={`/monsterImages/companion/M${monster}-welcome.webp`} alt="" />
              <img className="monster-reading" src={`/monsterImages/companion/M${monster}-read.webp`} alt="" />
            </span>
            {isZh ? (
              <h2 className="relative z-10 mb-3">
                <span className="relative mx-auto block w-[min(64%,19.5rem)] md:mx-0">
                  <img
                    {...dashboardTitleArtwork}
                    alt="单词萌兽"
                    fetchPriority="high"
                    className="home-title-left block h-auto w-full"
                  />
                  <img
                    {...dashboardTitleArtwork}
                    alt=""
                    aria-hidden="true"
                    className="home-title-right pointer-events-none absolute inset-0 block h-auto w-full"
                  />
                </span>
              </h2>
            ) : (
              <h2 className="text-7xl sm:text-9xl lg:text-[min(8.2vw,7.25rem)] font-headline text-electric-blue leading-tight mb-4 relative z-10">
                VOCAB<br />MONSTER
              </h2>
            )}
            <p className={`relative z-10 max-w-xl text-xl ${isZh ? 'font-body text-balance leading-snug text-[#efe9df]' : 'md:ml-auto text-text-dark'}`}>
              {t.dashboardDesc.map(line => <span key={line} className="block">{line}</span>)}
            </p>
          </div>
        </div>

        <div className="grid lg:grid-cols-3 gap-4 md:gap-6">
          <button
            data-tour="add" onClick={onStartInput}
            className={`border-2 border-electric-green font-headline text-2xl md:text-3xl py-7 md:py-8 px-6 md:px-10 rounded-2xl transition-all transform hover:-translate-y-1 hover:shadow-2xl flex items-center justify-center gap-4 ${words.length ? 'bg-mid-charcoal text-electric-green hover:bg-electric-green hover:text-charcoal' : 'bg-electric-green text-charcoal hover:bg-white'}`}
          >
            <span className="material-symbols-outlined text-4xl">add_circle</span>
            {t.addWords}
          </button>

          {selectedSessionIds.size > 0 ? (
             <button
                data-tour="test" onClick={onQuickTest}
                className="bg-electric-blue text-charcoal font-headline text-2xl md:text-3xl py-7 md:py-8 px-4 rounded-2xl hover:bg-white transition-all transform hover:-translate-y-1 hover:shadow-[0_0_20px_rgba(0,240,255,0.4)] flex items-center justify-center gap-4 animate-in fade-in"
             >
                <span className="material-symbols-outlined text-4xl">checklist</span>
                {t.testSelected(selectedSessionIds.size)}
             </button>
          ) : (
             <button
                className={`font-headline text-2xl md:text-3xl py-7 md:py-8 px-6 md:px-10 rounded-2xl hover:bg-electric-blue hover:text-charcoal transition-all transform hover:-translate-y-1 hover:shadow-2xl flex items-center justify-center gap-4 ${words.length ? 'bg-electric-green text-charcoal' : 'bg-mid-charcoal text-electric-blue border-2 border-electric-blue'}`}
                data-tour="test" onClick={() => words.length ? onQuickTest() : onStartInput()}
                title={words.length ? undefined : tr('Add a word first', '先添加单词，保存后就能测试')}
             >
                <span className="material-symbols-outlined text-4xl">play_arrow</span>
                {t.quickTest}
             </button>
          )}

          <button
            data-tour="game" onClick={onOpenGamePicker}
            className="bg-mid-charcoal border-2 border-electric-purple text-electric-purple font-headline text-2xl md:text-3xl py-7 md:py-8 px-6 md:px-10 rounded-2xl hover:bg-electric-purple hover:text-white transition-all transform hover:-translate-y-1 hover:shadow-[0_0_25px_rgba(187,0,255,0.35)] flex items-center justify-center gap-4"
          >
            <span className="material-symbols-outlined text-4xl">sports_esports</span>
            {t.gameMode}
          </button>
        </div>

        {/* Adaptive Session Matrix Section */}
        <div
          ref={recentSessionsRef}
          className={`space-y-4 relative ${highlightRecentSessions ? 'z-40 rounded-[2rem] bg-dark-charcoal/20 p-4 ring-2 ring-electric-green/80 shadow-[0_0_0_1px_rgba(163,255,0,0.12),0_0_35px_rgba(163,255,0,0.28)]' : ''}`}
        >
          {highlightRecentSessions && (
            <div className="absolute -top-5 left-4 z-50 inline-flex items-center gap-2 rounded-full bg-electric-green px-4 py-2 text-[11px] font-mono uppercase tracking-[0.22em] text-charcoal shadow-2xl">
              <span className="material-symbols-outlined text-sm">ads_click</span>
              <HoverTranslationText text="Select session cards here" translation="请在这里选择要测试的学习卡片" />
            </div>
          )}
          <div className="flex justify-between items-end border-b border-mid-charcoal pb-2">
            <h3 className="font-headline text-2xl text-text-light tracking-widest"><HoverTranslationText text="RECENT SESSIONS" translation="最近的学习批次" /></h3>
            <div className="flex items-center gap-4">
            {highlightRecentSessions && (
              <>
                <button
                  onClick={() => {
                    if (selectedSessionIds.size === 0) return;
                    onDismissRecentSessionsHighlight?.();
                    onStartTest(Array.from(selectedSessionIds));
                  }}
                  disabled={selectedSessionIds.size === 0}
                  className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-[11px] font-mono uppercase tracking-[0.2em] transition-all ${
                    selectedSessionIds.size > 0
                      ? 'bg-electric-green text-charcoal hover:scale-[1.02] hover:shadow-[0_0_20px_rgba(163,255,0,0.28)]'
                      : 'bg-mid-charcoal text-text-dark cursor-not-allowed opacity-70'
                  }`}
                >
                  <span className="material-symbols-outlined text-sm">play_arrow</span>
                  <HoverTranslationText
                    text={selectedSessionIds.size > 0 ? `START TEST (${selectedSessionIds.size})` : 'SELECT A SESSION'}
                    translation={selectedSessionIds.size > 0 ? `开始测试（${selectedSessionIds.size}）` : '请先选择学习批次'}
                  />
                </button>
                <button
                  onClick={onDismissRecentSessionsHighlight}
                  className="text-xs font-mono text-text-dark hover:text-white uppercase transition-colors"
                >
                  <HoverTranslationText text="Dismiss" translation="关闭引导" />
                </button>
              </>
            )}
                {showAllSessions && selectedSessionIds.size > 0 && (
                    <button
                        onClick={() => onDeleteSessions(Array.from(selectedSessionIds))}
                        className="text-xs font-mono text-red-500 hover:text-red-400 uppercase flex items-center gap-1 transition-colors"
                    >
                        <span className="material-symbols-outlined text-sm">delete</span>
                        <HoverTranslationText text={`DELETE (${selectedSessionIds.size})`} translation={`删除（${selectedSessionIds.size}）`} />
                    </button>
                )}
                {showAllSessions ? (
                    <button onClick={() => setShowAllSessions(false)} className="text-xs font-mono text-electric-blue hover:text-white uppercase">
                        <HoverTranslationText text="Back to Matrix" translation="返回矩阵视图" />
                    </button>
                ) : (
                    sessions.length > 0 && <span className="text-xs font-mono text-text-dark opacity-50"><HoverTranslationText text={`${sessions.length} TOTAL`} translation={`共 ${sessions.length} 个`} /></span>
                )}
            </div>
          </div>

          <div className="bg-dark-charcoal/50 p-1 rounded-2xl border border-mid-charcoal/30">
            {sessions.length === 0 ? (
                <div className="p-12 border-2 border-dashed border-mid-charcoal rounded-xl text-center text-text-dark h-96 flex flex-col items-center justify-center">
                    <DailyCompanion pose="wait" size={152} day={monster} />
                    <p className="my-3 text-text-light">{tr('Add a word to make your first test.', '先添加一个想记的词，保存后就能测试。')}</p>
                    <button className="px-4 py-2 rounded-lg bg-mid-charcoal text-electric-green hover:bg-electric-green hover:text-charcoal" onClick={onStartInput}>{t.addWords}</button>
                </div>
            ) : showAllSessions ? (
                /* Full List View */
              <div className={`grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 h-96 overflow-y-auto p-4 custom-scrollbar ${isDraggingListSelection ? 'select-none cursor-crosshair' : ''}`}>
                    {sessions.map(s => (
                  <div
                    data-ui-sound="pointer"
                    key={s.id}
                    onMouseDown={(event) => handleListCardMouseDown(event, s.id)}
                    onMouseEnter={() => handleListCardMouseEnter(s.id)}
                    onDragStart={(event) => event.preventDefault()}
                    className={`bg-light-charcoal p-4 rounded-xl border flex justify-between items-center group transition-all ${selectedSessionIds.has(s.id) ? 'border-electric-green' : 'border-mid-charcoal hover:border-text-light'} ${isDraggingListSelection ? 'cursor-crosshair' : ''}`}
                  >
                             <div className="flex items-center gap-3">
                                <input 
                                    type="checkbox" 
                                    checked={selectedSessionIds.has(s.id)}
                                    onChange={() => onToggleSessionSelect(s.id)}
                                    className="w-4 h-4 rounded border-mid-charcoal text-electric-green bg-dark-charcoal cursor-pointer"
                                />
                      <div role="button" tabIndex={0} onKeyDown={activatePanelFromKeyboard} data-no-drag-select="true" onClick={() => onStartEdit(s.id)} className="cursor-pointer">
                                    <p className="text-xs font-mono text-text-dark mb-1">{new Date(s.timestamp).toLocaleDateString(isZh ? 'zh-CN' : 'en-US')}</p>
                                    <p className="font-headline text-2xl text-white group-hover:text-electric-blue">{t.wordsUnit(s.wordCount)}</p>
                                </div>
                             </div>
                             <div className="flex gap-2">
                                {/* ☁️ Cloud Sync Button */}
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onManualSync?.(s.id);
                                  }}
                                  disabled={syncingSessionId === s.id}
                                  className={`p-2 rounded-lg transition-colors ${
                                    syncingSessionId === s.id
                                      ? 'bg-electric-blue/20 text-electric-blue cursor-wait'
                                      : 'bg-mid-charcoal text-text-dark hover:bg-electric-blue hover:text-white'
                                  }`}
                                  title={syncingSessionId === s.id ? tr('Syncing…', '正在同步…') : tr('Sync to cloud', '同步到云端')}
                                >
                                  <span className={`material-symbols-outlined text-lg ${syncingSessionId === s.id ? 'animate-spin' : ''}`}>
                                    {syncingSessionId === s.id ? 'refresh' : (
                                      s.syncStatus === 'synced' ? 'check_box' :
                                      s.syncStatus === 'pending' ? 'check_box_outline_blank' :
                                      'error'
                                    )}
                                  </span>
                                </button>

                                <button onClick={() => onStartEdit(s.id)} className="p-2 bg-mid-charcoal rounded-lg text-text-light hover:text-electric-blue transition-colors" title={tr("Edit", "编辑")}>
                                    <span className="material-symbols-outlined text-lg">edit</span>
                                </button>
                                <button onClick={() => onDeleteSessions([s.id])} className="p-2 bg-mid-charcoal rounded-lg text-text-dark hover:bg-red-500 hover:text-white transition-colors" title={tr("Delete", "删除")}>
                                    <span className="material-symbols-outlined text-lg">delete</span>
                                </button>
                             </div>
                        </div>
                    ))}
                </div>
            ) : (
                /* Adaptive Matrix View */
                <div className="h-96 w-full p-2">
                    <SessionMatrix
                        sessions={sessions}
                        selectedIds={selectedSessionIds}
                        onToggleSelect={onToggleSessionSelect}
                        onStartTest={(id) => onStartTest([id])}
                        onEdit={onStartEdit}
                        onDelete={(id) => onDeleteSessions([id])}
                        onExpand={() => setShowAllSessions(true)}
                        onManualSync={onManualSync}
                        syncingSessionId={syncingSessionId}
                    />
                </div>
            )}
          </div>
        </div>

        {/* Word Library Section */}
        <div className="space-y-4">
          <div className="flex justify-between items-end border-b border-mid-charcoal pb-2">
            <h3 className="font-headline text-2xl text-text-light tracking-widest"><HoverTranslationText text="WORD LIBRARY" translation="单词库" /></h3>
            <div className="flex items-center gap-4">
              <span className="text-xs font-mono text-text-dark opacity-50">{t.wordsUnit(words.length)}</span>
            </div>
          </div>

          <div
            role="button" tabIndex={0} onKeyDown={activatePanelFromKeyboard}
            onClick={onOpenLibrary}
            className="bg-light-charcoal py-4 px-6 rounded-2xl border border-mid-charcoal group hover:border-electric-blue cursor-pointer transition-all relative overflow-hidden flex flex-col justify-center min-h-[130px]"
          >
            <p className="text-text-dark text-[10px] mb-3 relative z-10 opacity-70"><HoverTranslationText text="Browse and manage your full collection alphabetically." translation="按字母顺序浏览并管理你的全部单词收藏。" /></p>

            <div className="flex items-center justify-between relative z-10 pr-1">
              <div className="flex items-center gap-3">
                <div className="bg-dark-charcoal p-1.5 rounded-lg border border-mid-charcoal group-hover:border-electric-blue/50 transition-colors">
                  <span className="font-mono text-electric-blue font-bold text-lg">{words.length}</span>
                </div>
                <span className="font-mono text-[9px] text-text-dark uppercase tracking-tighter"><HoverTranslationText text="Total Entries" translation="总条目数" /></span>
              </div>
              <div className="bg-electric-blue/20 p-1 rounded-full text-electric-blue group-hover:bg-electric-blue group-hover:text-charcoal transition-all">
                <span className="material-symbols-outlined text-xl">arrow_forward</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="lg:col-span-4 flex flex-col gap-4">
        <CalendarPlanetCard key={planetUserId} userId={planetUserId} onStudy={onQuickTest} planet={planet} stats={stats} tourOpen={tourOpen} previewPlanet={tourPreview === 'planet'} />

        <LeaderboardPanel onOpenGlobal={onOpenGlobal} tourOpen={tourOpen} tourFace={tourPreview === 'puzzle' ? true : tourPreview === 'ranking' ? false : undefined} />

        <AchievementsPanel words={words} sessions={sessions} dailyStats={stats} persistedUnlocks={persistedUnlocks} className="flex-1" />
      </div>
    </div>
  );
};

// --- Library Mode Component ---
const LibraryMode: React.FC<{
    words: WordEntry[];
    onClose: () => void;
    onAddWords: () => void;
    onStartFamily: (plan: FamilyPlan) => void;
    onTest: (ids: string[], family?: WordFamilyRef) => void;
    userId?: string;
    onRefresh?: () => Promise<WordEntry[] | void> | void;
  cachedImageWordIds?: Set<string>;
  cachedImageDataUrls?: Record<string, string>;
  onGenerateImageForWord?: (word: { id: string; text: string; language?: string | null; hasExistingImage?: boolean }) => Promise<boolean>;
}> = ({ words, onClose, onAddWords, onStartFamily, onTest, userId, onRefresh, cachedImageWordIds = new Set(), cachedImageDataUrls = {}, onGenerateImageForWord }) => {
  const { isZh } = useLanguage();
  const tr = (en: string, zh: string) => isZh ? zh : en;
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
    const [previewId, setPreviewId] = useState<string | null>(null);
    const [generatingWordIds, setGeneratingWordIds] = useState<Set<string>>(new Set());

    // 带图单词列表，用于全屏预览与缩略图导航
    const libraryItems = useMemo(() => {
      return words
        .map((word) => {
          const src = word.image_url || cachedImageDataUrls[word.id] || null;
          if (!src) return null;
          return { id: word.id, text: word.text, imageSrc: src, sessionId: word.sessionId };
        })
        .filter(Boolean) as { id: string; text: string; imageSrc: string; sessionId: string }[];
    }, [words, cachedImageDataUrls]);

    // Helper function to determine error severity level
    // 辅助函数：确定错误严重度等级
    const getErrorSeverity = (errorCount: number): {
        level: 'none' | 'low' | 'medium' | 'high' | 'critical'
        color: string
        label: string
        icon: string
    } => {
        if (errorCount === 0) return {
            level: 'none',
            color: 'text-electric-green',
            label: tr('Perfect', '无错误'),
            icon: 'check_circle'
        }
        if (errorCount < 0.5) return {
            level: 'low',
            color: 'text-yellow-400',
            label: tr('Minor', '轻微'),
            icon: 'info'
        }
        if (errorCount < 1.0) return {
            level: 'medium',
            color: 'text-orange-400',
            label: tr('Moderate', '中等'),
            icon: 'warning'
        }
        if (errorCount < 2.0) return {
            level: 'high',
            color: 'text-red-400',
            label: tr('Severe', '严重'),
            icon: 'error'
        }
        return {
            level: 'critical',
            color: 'text-red-600',
            label: tr('Critical', '高风险'),
            icon: 'dangerous'
        }
    };
    
    // Persist library selection to localStorage
    const [selectedLibraries, setSelectedLibraries] = useState<Set<string>>(() => {
        try {
            const saved = localStorage.getItem('vibe-word-master-selected-libraries');
            if (saved) {
                const parsed = JSON.parse(saved);
                if (Array.isArray(parsed) && parsed.length > 0) {
                    // 如果保存的选择中没有 'All'，强制添加 'All'
                    // 确保用户看到所有单词
                    const libSet = new Set(parsed);
                    if (!libSet.has('All')) {
                        console.log('[LibraryMode] Auto-upgrading to show all words');
                        return new Set(['All']);
                    }
                    return libSet;
                }
            }
        } catch (e) {
            console.error('Failed to load saved library selection:', e);
        }
        // 默认选择 'All'，显示所有单词
        return new Set(['All']);
    });

    // Save library selection whenever it changes
    useEffect(() => {
        try {
            localStorage.setItem('vibe-word-master-selected-libraries', JSON.stringify(Array.from(selectedLibraries)));
        } catch (e) {
            console.error('Failed to save library selection:', e);
        }
    }, [selectedLibraries]);

    const [searchTerm, setSearchTerm] = useState('');
    const [familyPreview, setFamilyPreview] = useState<{ input: string; families: WordFamily[] } | null>(null);
    const [familyNotice, setFamilyNotice] = useState('');
    const [showFamilies, setShowFamilies] = useState(false);
    const familyRequest = useRef(0);
    const openFamily = async (word: WordEntry, preferred = savedFamily(word)) => {
      const request = ++familyRequest.current;
      setFamilyNotice(tr('Looking up word forms…', '正在查找词形…'));
      try {
        const families = await lookupFamilies(word.text, preferred);
        if (request !== familyRequest.current) return;
        setFamilyNotice(families.length ? '' : tr(`No word forms found for “${word.text}”.`, `暂未找到“${word.text}”的其他词形。`));
        if (families.length) setFamilyPreview({ input: word.text, families });
      } catch {
        if (request === familyRequest.current) setFamilyNotice(tr('Word forms are unavailable. Please try again.', '词形表暂时不可用，请重试。'));
      }
    };
    const [related, setRelated] = useState<{ key: string; forms: Set<string> } | null>(null);
    useEffect(() => {
      const key = formKey(searchTerm);
      if (key.length < 2) return;
      let active = true;
      const timer = window.setTimeout(() => {
        void lookupFamilies(key).then(families => {
          if (active) setRelated({ key, forms: new Set(families.flatMap(f => f.forms.map(v => v.text))) });
        }).catch(() => { /* Literal matches still work offline. */ });
      }, 180);
      return () => { active = false; window.clearTimeout(timer); };
    }, [searchTerm]);
    const searchRef = useRef<HTMLInputElement>(null);
    const [randomCount, setRandomCount] = useState<string>('10');
    const [isMouseDown, setIsMouseDown] = useState(false);
    const [playingPreviewWordId, setPlayingPreviewWordId] = useState<string | null>(null);
    const previewAudioRequest = useRef(0);

    // 字母点击自动滚动定位：每个字母分组节点的 ref 映射（'#' 作为 key 也合法）
    const letterSectionRefs = useRef<Record<string, HTMLDivElement | null>>({});
    // 区分"纯点击"与"拖拽"：记录本次按下的起始字母 + 是否已发生拖拽
    const pressStateRef = useRef<{ letter: string; moved: boolean } | null>(null);
    const scrollToLetter = (letter: string) => {
        const el = letterSectionRefs.current[letter];
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };

    // Advanced Filter States
    // 高级过滤状态
    const [filterMistakeOnly, setFilterMistakeOnly] = useState(false);
    const [filterMinErrorCount, setFilterMinErrorCount] = useState<number | null>(null);
    const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);

    // Derived Libraries Option List
    const availableLibraries = useMemo(() => {
        const libs = new Set<string>();
        libs.add('All');
        libs.add('Custom'); // Always present
        words.forEach(w => w.tags?.forEach(t => libs.add(t)));
        return Array.from(libs).sort(); 
    }, [words]);

    // Apply Filter based on Library Selection
    const libraryFilteredWords = useMemo(() => {
         if (selectedLibraries.has('All')) return words;
         return words.filter(w => {
             const tags = w.tags && w.tags.length > 0 ? w.tags : ['Custom'];
             return tags.some(t => selectedLibraries.has(t));
         });
    }, [words, selectedLibraries]);

    const sortedWords = useMemo(() => {
        return [...libraryFilteredWords].sort((a, b) => a.text.localeCompare(b.text));
    }, [libraryFilteredWords]);

    const filteredWords = useMemo(() => {
        const key = formKey(searchTerm);
        let result = sortedWords.filter(w => !key || formKey(w.text).includes(key)
          || w.meaning_options?.some(o => o.wordFamily?.headword === key)
          || (related?.key === key && related.forms.has(formKey(w.text))));

        // Apply Mistake Bank filter
        // 应用错词库过滤
        if (filterMistakeOnly) {
            result = result.filter(w => w.tags?.includes('Mistake'));
        }

        // Apply minimum error count filter
        // 应用最小错误计数过滤
        if (filterMinErrorCount !== null) {
            result = result.filter(w => w.error_count >= filterMinErrorCount);
        }

        return result;
    }, [sortedWords, searchTerm, related, filterMistakeOnly, filterMinErrorCount]);

    const [familyIndex, setFamilyIndex] = useState<FamilyIndex | null>(null);
    useEffect(() => {
      if (!showFamilies) return;
      let cancelled = false;
      setFamilyIndex(null);
      void import('./services/wordFamilyLookup').then(m => m.inferLibraryFamilies(words, () => cancelled))
        .then(index => { if (!cancelled) setFamilyIndex(index); })
        .catch(() => { if (!cancelled) setFamilyIndex({ inferred: new Map(), paradigms: new Map() }); });
      return () => { cancelled = true; };
    }, [showFamilies, words]);
    const familyGroups = useMemo(() => showFamilies ? groupSavedFamilies(filteredWords, familyIndex) : [],
      [showFamilies, filteredWords, familyIndex]);

    // Group by letter
    const grouped = useMemo(() => {
        const groups: Record<string, WordEntry[]> = {};
        filteredWords.forEach(w => {
            const letter = w.text.charAt(0).toUpperCase();
            // Handle non-alphabetic chars
            const key = /^[A-Z]$/.test(letter) ? letter : '#';
            if (!groups[key]) groups[key] = [];
            groups[key].push(w);
        });
        return groups;
    }, [filteredWords]);

    const alphabet = useMemo(() => {
        const alpha = [];
        for (let i = 65; i <= 90; i++) alpha.push(String.fromCharCode(i));
        alpha.push('#');
        return alpha;
    }, []);

    const toggleSelection = (id: string) => {
        const newSet = new Set(selectedIds);
        if (newSet.has(id)) newSet.delete(id);
        else newSet.add(id);
        setSelectedIds(newSet);
    };

    const toggleLetterGroup = (letter: string, forceState?: boolean) => {
        const groupWords = grouped[letter] || [];
        if (groupWords.length === 0) return;

        const groupIds = groupWords.map(w => w.id);
        const allSelected = groupIds.every(id => selectedIds.has(id));
        
        const newSet = new Set(selectedIds);
        
        // If forceState is provided, use it. Otherwise toggle.
        const shouldSelect = forceState !== undefined ? forceState : !allSelected;

        if (!shouldSelect) {
            groupIds.forEach(id => newSet.delete(id));
        } else {
            groupIds.forEach(id => newSet.add(id));
        }
        setSelectedIds(newSet);
    };

    const handleRandomSelect = () => {
        const count = parseInt(randomCount);
        if (isNaN(count) || count <= 0) return;
        
        // Shuffle current view (libraryFilteredWords)
        const allIds = libraryFilteredWords.map(w => w.id);
        for (let i = allIds.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [allIds[i], allIds[j]] = [allIds[j], allIds[i]];
        }
        
        const selected = allIds.slice(0, Math.min(count, allIds.length));
        setSelectedIds(new Set(selected));
    };

    const clearSelection = () => setSelectedIds(new Set());

    // ---- Delete logic ----
    // pendingDeleteIds: null = dialog closed, string[] = ids to confirm
    const [pendingDeleteIds, setPendingDeleteIds] = useState<string[] | null>(null);
    const [isWordDeleting, setIsWordDeleting] = useState(false);

    const requestDeleteWords = (e: React.MouseEvent, ids: string[]) => {
        e.stopPropagation();
        if (ids.length === 0) return;
        setPendingDeleteIds(ids);
    };

    const confirmDeleteWords = async () => {
        if (!pendingDeleteIds || pendingDeleteIds.length === 0 || !userId) return;
        setIsWordDeleting(true);
        try {
            await deleteWordsByIds(userId, pendingDeleteIds);
            // Remove from local selected set
            setSelectedIds(prev => {
                const next = new Set(prev);
                pendingDeleteIds.forEach(id => next.delete(id));
                return next;
            });
            setPendingDeleteIds(null);
            onRefresh?.();
        } catch (err) {
            console.error('[LibraryMode] Delete word error:', err);
        } finally {
            setIsWordDeleting(false);
        }
    };

    const handlePreviewAudio = async (e: React.MouseEvent, word: WordEntry) => {
      e.stopPropagation();
      if (playingPreviewWordId === word.id) return;
      const request = ++previewAudioRequest.current;

      setPlayingPreviewWordId(word.id);
      try {
        await playWordAudioService(word.text, word.language || 'en', word.audio_url);
      } catch (error) {
        console.error('[LibraryMode] Preview audio failed:', error);
      } finally {
        if (request === previewAudioRequest.current) setPlayingPreviewWordId(null);
      }
    };

    const handleGenerateImageClick = async (e: React.MouseEvent, word: WordEntry) => {
      e.stopPropagation();
      if (!onGenerateImageForWord || generatingWordIds.has(word.id)) return;

      const hasExistingImage = cachedImageWordIds.has(word.id) || !!word.image_url || !!word.image_path;
      setGeneratingWordIds(prev => {
        const next = new Set(prev);
        next.add(word.id);
        return next;
      });
      try {
        await onGenerateImageForWord({
          id: word.id,
          text: word.text,
          language: word.language || 'en',
          hasExistingImage,
        });
      } finally {
        setGeneratingWordIds(prev => {
          const next = new Set(prev);
          next.delete(word.id);
          return next;
        });
      }
    };

    return (
        <div className="max-w-7xl mx-auto py-8 px-4 animate-in fade-in slide-in-from-bottom-4 duration-500 min-h-[calc(100vh-100px)] flex flex-col md:flex-row gap-6">
            <ImagePreviewModal
                items={libraryItems}
                currentId={previewId}
                onChangeCurrentId={setPreviewId}
                onClose={() => setPreviewId(null)}
            />
            
            {familyPreview && <WordFamilyDialog {...familyPreview} words={words} onClose={() => setFamilyPreview(null)}
              onStart={onStartFamily} onTest={onTest} />}
            {/* Sidebar Tools */}
            <div className="w-full md:w-80 flex flex-col gap-6 flex-shrink-0">
                <div className="flex items-center gap-4 mb-2">
                     <button onClick={onClose} className="p-3 bg-mid-charcoal hover:bg-text-light hover:text-charcoal rounded-full transition-colors border border-mid-charcoal">
                        <span className="material-symbols-outlined">arrow_back</span>
                     </button>
                     <div>
                        <h2 className="font-headline text-3xl text-white tracking-wide">{tr("LIBRARY", "单词库")}</h2>
                        <p className="font-mono text-[10px] text-text-dark uppercase">{new Set(words.map((w: WordEntry) => w.text)).size} {tr('UNIQUE WORDS', '个不同单词')} ({selectedLibraries.has('All') ? tr('SHOWING ALL', '显示全部') : tr(`FILTERED: ${libraryFilteredWords.length}`, `筛选后：${libraryFilteredWords.length}`)})</p>
                     </div>
                </div>

                <div className="bg-light-charcoal p-5 rounded-2xl border border-mid-charcoal shadow-lg">
                    <h3 className="font-headline text-xl text-electric-blue mb-4 flex items-center gap-2">
                        <span className="material-symbols-outlined">casino</span>
                        {tr("RANDOMIZER", "随机选词")}
                    </h3>
                    <div className="flex gap-2">
                        <input 
                            type="number" 
                            value={randomCount}
                            onChange={(e) => setRandomCount(e.target.value)}
                            className="w-20 bg-dark-charcoal border border-mid-charcoal rounded-lg px-3 py-2 text-white font-mono text-center focus:border-electric-blue outline-none"
                            min="1"
                            max={libraryFilteredWords.length}
                        />
                        <button 
                            onClick={handleRandomSelect}
                            className="flex-1 bg-mid-charcoal hover:bg-electric-blue hover:text-charcoal text-white rounded-lg px-4 py-2 font-headline tracking-wider transition-colors"
                        >
                            {tr("PICK RANDOM", "随机选择")}
                        </button>
                    </div>
                </div>

                <LibrarySelector
                    selectedLibraries={selectedLibraries}
                    onChange={setSelectedLibraries}
                    availableLibraries={availableLibraries}
                    words={words}
                    userId={userId || ''}
                    onImportComplete={onRefresh}
                />

                {/* Advanced Filters Panel */}
                {/* 高级过滤面板 */}
                <div className="bg-light-charcoal p-5 rounded-2xl border border-mid-charcoal shadow-lg">
                    <div className="flex justify-between items-center mb-4">
                        <h3 className="font-headline text-xl text-electric-blue flex items-center gap-2">
                            <span className="material-symbols-outlined">filter_list</span>
                            {tr("FILTERS", "筛选")}
                        </h3>
                        <button
                            onClick={() => setShowAdvancedFilters(!showAdvancedFilters)}
                            className="text-text-dark hover:text-electric-blue transition-colors"
                        >
                            <span className="material-symbols-outlined">
                                {showAdvancedFilters ? 'expand_less' : 'expand_more'}
                            </span>
                        </button>
                    </div>

                    {showAdvancedFilters && (
                        <div className="space-y-4 animate-in fade-in slide-in-from-top-2 duration-300">
                            {/* Real-time Statistics */}
                            {/* 实时统计 */}
                            <div className="bg-dark-charcoal/50 rounded-lg p-3 space-y-2">
                                <div className="flex justify-between items-center">
                                    <span className="text-[10px] text-text-dark uppercase">{tr("Mistake Words", "错词数量")}</span>
                                    <span className="font-mono text-sm text-red-400">
                                        {words.filter(w => w.tags?.includes('Mistake')).length}
                                    </span>
                                </div>
                                <div className="flex justify-between items-center">
                                    <span className="text-[10px] text-text-dark uppercase">{tr("High Risk (≥2)", "高风险词（≥2）")}</span>
                                    <span className="font-mono text-sm text-orange-400">
                                        {words.filter(w => w.error_count >= 2).length}
                                    </span>
                                </div>
                                <div className="flex justify-between items-center">
                                    <span className="text-[10px] text-text-dark uppercase">{tr("Visible", "当前可见")}</span>
                                    <span className="font-mono text-sm text-electric-blue">
                                        {sortedWords.filter(w => w.text.toLowerCase().includes(searchTerm.toLowerCase())).length}
                                    </span>
                                </div>
                            </div>

                            {/* Mistake Bank Filter */}
                            {/* 错词库过滤 */}
                            <label className="flex items-center gap-3 cursor-pointer group">
                                <div className="relative">
                                    <input
                                        type="checkbox"
                                        checked={filterMistakeOnly}
                                        onChange={(e) => setFilterMistakeOnly(e.target.checked)}
                                        className="sr-only"
                                    />
                                    <div className={`w-5 h-5 rounded border-2 transition-all flex items-center justify-center
                                        ${filterMistakeOnly
                                            ? 'bg-red-500 border-red-500'
                                            : 'border-mid-charcoal group-hover:border-red-400'
                                        }`}
                                    >
                                        {filterMistakeOnly && (
                                            <span className="material-symbols-outlined text-charcoal text-sm">check</span>
                                        )}
                                    </div>
                                </div>
                                <div className="flex-1">
                                    <div className="text-sm text-text-light group-hover:text-white transition-colors">
                                        {tr("Mistake Bank Only", "仅显示错词")}
                                    </div>
                                    <div className="text-[10px] text-text-dark font-mono uppercase">
                                        {tr("Show only words with errors", "只显示有错误记录的单词")}
                                    </div>
                                </div>
                            </label>

                            {/* Minimum Error Count Slider */}
                            {/* 最小错误计数滑块 */}
                            <div className="space-y-2">
                                <div className="flex justify-between items-center">
                                    <label className="text-sm text-text-light">
                                        {tr("Min Error Count", "最低错误次数")}
                                    </label>
                                    <span className={`font-mono text-sm px-2 py-0.5 rounded ${
                                        filterMinErrorCount
                                            ? 'bg-orange-500/20 text-orange-400'
                                            : 'bg-mid-charcoal text-text-dark'
                                    }`}>
                                        {filterMinErrorCount ? `≥ ${filterMinErrorCount}` : tr('All', '全部')}
                                    </span>
                                </div>
                                <input
                                    type="range"
                                    min="0"
                                    max="5"
                                    step="0.5"
                                    value={filterMinErrorCount || 0}
                                    onChange={(e) => {
                                        const val = parseFloat(e.target.value);
                                        setFilterMinErrorCount(val > 0 ? val : null);
                                    }}
                                    className="w-full h-2 bg-dark-charcoal rounded-lg appearance-none cursor-pointer
                                        [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:h-4
                                        [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-orange-400
                                        [&::-webkit-slider-thumb]:cursor-pointer [&::-webkit-slider-thumb]:transition-all
                                        [&::-webkit-slider-thumb]:hover:bg-orange-300"
                                />
                                <div className="flex justify-between text-[10px] text-text-dark font-mono">
                                    <span>0</span>
                                    <span>1</span>
                                    <span>2</span>
                                    <span>3</span>
                                    <span>4</span>
                                    <span>5+</span>
                                </div>
                            </div>

                            {/* Reset Button */}
                            {/* 重置按钮 */}
                            <button
                                onClick={() => {
                                    setFilterMistakeOnly(false);
                                    setFilterMinErrorCount(null);
                                }}
                                className="w-full px-4 py-2 rounded-lg border border-mid-charcoal text-text-dark hover:text-electric-blue hover:border-electric-blue transition-all font-mono text-xs uppercase"
                            >
                                {tr("Reset Filters", "重置筛选")}
                            </button>

                            {/* Status Icons Legend */}
                            {/* 状态图标图例 */}
                            <div className="mt-4 pt-4 border-t border-mid-charcoal space-y-2">
                                <div className="text-[10px] text-text-dark uppercase tracking-wide mb-2">{tr("Status Icons", "状态图标")}</div>

                                <div className="flex items-center gap-2 text-xs">
                                    <span className="material-symbols-outlined text-sm text-red-400">error</span>
                                    <span className="text-text-light">{tr("Error Count", "错误次数")}</span>
                                    <span className="text-text-dark ml-auto text-[10px]">{tr("Higher = more errors", "数值越高，错误越多")}</span>
                                </div>

                                <div className="flex items-center gap-2 text-xs">
                                    <span className="material-symbols-outlined text-sm text-red-500">bookmark</span>
                                    <span className="text-text-light">{tr("In Mistake Bank", "已加入错词库")}</span>
                                    <span className="text-text-dark ml-auto text-[10px]">{tr("Added for review", "已加入复习")}</span>
                                </div>
                            </div>
                        </div>
                    )}
                </div>

                <div className="bg-light-charcoal p-5 rounded-2xl border border-mid-charcoal shadow-lg flex-1 flex flex-col">
                    <div className="flex justify-between items-center mb-4">
                        <h3 className="font-headline text-xl text-electric-blue flex items-center gap-2">
                            <span className="material-symbols-outlined">grid_view</span>
                            {tr("A-Z MATRIX", "字母矩阵")}
                        </h3>
                        <span className="text-[10px] text-text-dark uppercase">{tr("Drag to select", "拖动以多选")}</span>
                    </div>
                    
                    <div 
                        className="grid grid-cols-5 gap-2 select-none"
                        onMouseLeave={() => setIsMouseDown(false)}
                    >
                        {alphabet.map(letter => {
                            const hasWords = grouped[letter]?.length > 0;
                            const allSelected = hasWords && grouped[letter].every(w => selectedIds.has(w.id));
                            const partialSelected = !allSelected && hasWords && grouped[letter].some(w => selectedIds.has(w.id));
                            
                            return (
                                <button
                                    data-ui-sound="pointer"
                                    key={letter}
                                    onMouseDown={() => {
                                        if (!hasWords) return;
                                        setIsMouseDown(true);
                                        // 不立即选中——等待判定是点击（滚动）还是拖拽（多选）
                                        pressStateRef.current = { letter, moved: false };
                                    }}
                                    onMouseEnter={() => {
                                        if (!isMouseDown || !hasWords) return;
                                        const st = pressStateRef.current;
                                        if (!st) return;
                                        if (!st.moved) {
                                            // 首次进入"另一个字母" → 视为拖拽开始：先把起始字母纳入选中
                                            if (letter !== st.letter) {
                                                toggleLetterGroup(st.letter);
                                                st.moved = true;
                                                toggleLetterGroup(letter);
                                            }
                                            // 仍在起始字母上 → 可能是纯点击，暂不动
                                        } else {
                                            // 拖拽进行中：涂抹选中当前字母
                                            toggleLetterGroup(letter);
                                        }
                                    }}
                                    onMouseUp={() => setIsMouseDown(false)}
                                    onClick={() => {
                                        if (!hasWords) return;
                                        // 仅在"纯点击（未拖拽）"时滚动；跨字母拖拽不会触发按钮 click
                                        const st = pressStateRef.current;
                                        if (!st || !st.moved) scrollToLetter(letter);
                                        pressStateRef.current = null;
                                    }}
                                    disabled={!hasWords}
                                    className={`
                                        aspect-square rounded-lg font-headline text-xl flex items-center justify-center transition-all relative overflow-hidden
                                        ${!hasWords ? 'opacity-20 cursor-default border border-transparent' : 'cursor-pointer border border-mid-charcoal hover:border-electric-blue'}
                                        ${allSelected ? 'bg-electric-green text-charcoal' : partialSelected ? 'bg-electric-blue/20 text-electric-blue' : 'bg-dark-charcoal text-text-dark'}
                                    `}
                                >
                                    {letter}
                                    {partialSelected && <div className="absolute bottom-1 w-1 h-1 bg-electric-blue rounded-full"></div>}
                                </button>
                            );
                        })}
                    </div>
                </div>


            </div>

            {/* Main Content */}
            <div className="flex-1 flex flex-col h-[calc(100vh-100px)] sticky top-[80px] bg-light-charcoal/50 rounded-2xl border border-mid-charcoal overflow-hidden relative">
                {/* Action Bar */}
                <div className="p-4 border-b border-mid-charcoal bg-light-charcoal flex flex-wrap gap-4 justify-between items-center z-20">
                    <div className="relative group w-full md:w-auto md:min-w-[300px]">
                        <span className="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-text-dark group-focus-within:text-electric-blue transition-colors">search</span>
                        <input 
                            type="text" 
                            ref={searchRef}
                            value={searchTerm}
                            onChange={e => { setSearchTerm(e.target.value); setFamilyNotice(''); }}
                            placeholder={tr("Search words and forms…", "搜索单词或词形…")}
                            className="w-full bg-dark-charcoal border border-mid-charcoal rounded-xl py-2 pl-10 pr-4 text-white focus:border-electric-blue outline-none transition-all font-mono text-sm"
                        />
                    </div>
                    
                    <div className="flex gap-2 w-full md:w-auto justify-end">
                         {(showFamilies || words.length > 0) && (
                           <button type="button" aria-pressed={showFamilies} onClick={() => { setShowFamilies(!showFamilies); setFamilyNotice(''); }}
                             className="px-4 rounded-xl border border-electric-blue/40 text-electric-blue font-body text-sm hover:bg-electric-blue/10">
                             {showFamilies ? tr('All words', '按字母查看') : tr('Word families', '按词族查看')}
                           </button>
                         )}
                         {selectedIds.size > 0 && (
                            <>
                                <button 
                                    onClick={clearSelection}
                                    className="px-4 py-2 rounded-lg text-text-dark hover:text-red-400 font-mono text-xs uppercase hover:bg-mid-charcoal transition-colors"
                                >
                                    {tr("Reset", "清空选择")}
                                </button>
                                <button
                                    onClick={(e) => requestDeleteWords(e, Array.from(selectedIds))}
                                    className="px-4 py-2 bg-red-500/10 border border-red-500/40 text-red-400 font-headline text-sm rounded-xl hover:bg-red-500/20 hover:border-red-400 transition-colors flex items-center gap-1 animate-in zoom-in"
                                >
                                    <span className="material-symbols-outlined text-base">delete</span>
                                    {tr('DELETE', '删除')} ({selectedIds.size})
                                </button>
                                <button 
                                    onClick={() => onTest(Array.from(selectedIds))}
                                    className="px-6 py-2 bg-electric-blue text-charcoal font-headline text-xl rounded-xl hover:bg-white transition-colors flex items-center gap-2 shadow-[0_0_15px_rgba(0,240,255,0.3)] animate-in zoom-in"
                                >
                                    <span className="material-symbols-outlined">checklist</span>
                                    {tr('TEST', '测验')} ({selectedIds.size})
                                </button>
                            </>
                         )}
                    </div>
                </div>

                {familyNotice && <p className="px-6 py-2 text-sm text-amber-200" role="status">{familyNotice}</p>}
                {/* Word List */}
                <div className="flex-1 overflow-y-auto custom-scrollbar p-6 bg-dark-charcoal/30">
                    {showFamilies ? (
                      <div className="space-y-3">
                        <p className="text-sm text-slate-300" role="status">{!familyIndex
                          ? tr('Organizing your library…', '正在整理词库…') : familyGroups.length
                          ? tr('Open a family to compare, add or test forms. * indicates a suggestion for an older entry.', '打开词族，对照词形、补充新词或测验已收录的词。带 * 的旧词按拼写推断，未改动原记录。')
                          : tr('No saved families match these filters.', '当前筛选范围没有已保存的词族。')}</p>
                        {familyGroups.map(({family, members, paradigm}) => (
                          <button key={family.kind + family.headword} className="grid w-full grid-cols-[12rem_1fr_auto] gap-5 items-center rounded-xl border border-mid-charcoal bg-light-charcoal hover:border-electric-blue p-5 text-left"
                            onClick={() => void openFamily(members[0], family)}>
                            <span><span className="block text-xs text-electric-blue">{familyTitle(family, isZh)}</span>
                              <strong lang="en" className="font-serif text-2xl text-white break-words">{family.headword}</strong></span>
                            <span className="flex gap-x-5 gap-y-2 flex-wrap">{members.map(member => <span key={member.id}>
                              {paradigm && <span className="block text-[11px] text-slate-300">{rolesOf(paradigm, member.text, isZh)}</span>}
                              <span lang="en" className="block text-white font-mono">{member.text}{familyIndex?.inferred.has(member.id) && <small className="text-amber-200"> *</small>}</span>
                              <span className="text-xs text-slate-400">{member.meaning_options?.find(o => o.wordFamily?.kind === family.kind && o.wordFamily.headword === family.headword)?.meaningZh || member.definition_cn}</span>
                            </span>)}</span>
                            <span className="material-symbols-outlined text-electric-blue">chevron_right</span>
                          </button>
                        ))}
                      </div>
                    ) : Object.keys(grouped).length === 0 ? (
                        <div className="h-full flex flex-col items-center justify-center gap-3 text-text-light">
                            <DailyCompanion pose="wait" size={152} />
                            <p role="status" className="font-headline text-xl">{words.length ? tr('No matching words', '没有符合筛选条件的单词') : tr('Your library is empty', '你的词库还是空的')}</p>
                            <button type="button" className="px-4 py-2 rounded-lg bg-mid-charcoal text-electric-blue hover:bg-electric-blue hover:text-charcoal" onClick={words.length ? () => {
                              setSearchTerm('');
                              setSelectedLibraries(new Set(['All']));
                              setFilterMistakeOnly(false);
                              setFilterMinErrorCount(null);
                              searchRef.current?.focus();
                            } : onAddWords}>
                              {words.length ? tr('Clear filters', '清除筛选') : tr('Add your first word', '添加第一个单词')}
                            </button>
                        </div>
                    ) : (
                        Object.keys(grouped).sort().map(letter => {
                            if (grouped[letter].length === 0) return null;
                            return (
                                <div
                                    key={letter}
                                    className="mb-8"
                                    ref={node => { letterSectionRefs.current[letter] = node; }}
                                >
                                    <div className="flex items-center gap-4 mb-4 border-b border-mid-charcoal/50 pb-2">
                                        <h3 className="font-headline text-3xl text-electric-blue w-8">{letter}</h3>
                                        <span className="text-[10px] font-mono text-text-dark opacity-50 ml-auto">{grouped[letter].length} {tr('items', '个词')}</span>
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                                        {grouped[letter].map(word => {
                                            const severity = getErrorSeverity(word.error_count);
                                          const hasGeneratedImage = (cachedImageWordIds.has(word.id) || !!word.image_url || !!word.image_path);
                                          const isGenerating = generatingWordIds.has(word.id);
                                          const family = savedFamily(word);
                                            return (
                                                <div
                                                    data-ui-sound="select"
                                                    key={word.id}
                                                    onClick={() => toggleSelection(word.id)}
                                                    className={`px-4 py-4 min-h-[70px] rounded-lg border cursor-pointer transition-all flex flex-col justify-center gap-2 group relative overflow-hidden ${
                                                        selectedIds.has(word.id)
                                                        ? 'bg-electric-blue/10 border-electric-blue shadow-[inset_0_0_10px_rgba(0,240,255,0.1)]'
                                                        : 'bg-light-charcoal border-mid-charcoal hover:border-text-light'
                                                    }`}
                                                >
                                                    <button
                                                      onClick={(e) => {
                                                        if (isGenerating) return;
                                                        if (hasGeneratedImage) {
                                                          e.stopPropagation();
                                                          setPreviewId(word.id);
                                                        } else {
                                                          handleGenerateImageClick(e, word);
                                                        }
                                                      }}
                                                      disabled={isGenerating}
                                                      className={`absolute top-1 right-1 z-10 w-6 h-6 rounded flex items-center justify-center transition-colors ${isGenerating ? 'opacity-70 cursor-wait' : 'hover:bg-dark-charcoal/60'} ${hasGeneratedImage ? 'text-electric-green' : 'text-yellow-400'}`}
                                                      title={isGenerating ? tr('Generating…', '生成中…') : hasGeneratedImage ? tr('View picture', '点击查看大图') : tr('Generate picture', '未生成，点击立即生成')}
                                                      aria-label={isGenerating ? tr(`Generating a picture for ${word.text}`, `正在生成 ${word.text} 的图片`) : hasGeneratedImage ? tr(`View the picture for ${word.text}`, `查看 ${word.text} 的大图`) : tr(`Generate a picture for ${word.text}`, `生成 ${word.text} 的图片`)}
                                                    >
                                                      <span className={`material-symbols-outlined text-sm ${isGenerating ? 'animate-spin' : ''}`}>{isGenerating ? 'sync' : 'image'}</span>
                                                    </button>

                                                    {/* Delete Button - hover visible */}
                                                    <button
                                                        onClick={(e) => requestDeleteWords(e, [word.id])}
                                                        className="absolute top-1 right-8 w-6 h-6 rounded flex items-center justify-center opacity-0 group-hover:opacity-100 hover:bg-red-500/20 text-text-dark hover:text-red-400 transition-all z-10"
                                                        title={tr(`Delete "${word.text}"`, `删除 "${word.text}"`)}
                                                        aria-label={tr(`Delete ${word.text}`, `删除 ${word.text}`)}
                                                    >
                                                        <span className="material-symbols-outlined text-sm">delete</span>
                                                    </button>

                                                    {/* Main Content: Checkbox + Word */}
                                                    <div className="flex items-start gap-3">
                                                        <button type="button" role="checkbox" aria-checked={selectedIds.has(word.id)} aria-label={tr(`Select ${word.text}`, `选择 ${word.text}`)} className={`w-4 h-4 rounded-sm border flex items-center justify-center transition-colors flex-shrink-0 ${selectedIds.has(word.id) ? 'bg-electric-blue border-electric-blue' : 'border-text-dark bg-transparent'}`}>
                                                            {selectedIds.has(word.id) && <span className="material-symbols-outlined text-charcoal text-[10px] font-bold">check</span>}
                                                        </button>
                                                      <div className="min-w-0 flex-1">
                                                        <span className={`block font-mono text-sm truncate ${selectedIds.has(word.id) ? 'text-white' : 'text-text-light'}`}>{word.text}</span>
                                                        <span className={`mt-1 block text-xs leading-relaxed line-clamp-2 ${selectedIds.has(word.id) ? 'text-electric-blue/90' : 'text-text-dark'}`}>
                                                          {wordMeaningForLanguage(word, isZh)}
                                                        </span>
                                                      </div>
                                                    </div>

                                                    {/* Status Indicators */}
                                                    <div className="flex items-center justify-between gap-2 flex-wrap">
                                                      <button
                                                        data-ui-sound="off"
                                                        onClick={(e) => handlePreviewAudio(e, word)}
                                                        className={`w-8 h-8 rounded-full flex items-center justify-center hover:bg-electric-blue hover:text-charcoal transition-colors ${playingPreviewWordId === word.id ? 'text-electric-green animate-pulse' : 'text-text-dark'}`}
                                                        title={tr(`Play pronunciation: ${word.text}`, `播放 ${word.text} 的发音`)}
                                                        aria-label={tr(`Play pronunciation for ${word.text}`, `播放 ${word.text} 的发音`)}
                                                      >
                                                        <span className="material-symbols-outlined text-lg">volume_up</span>
                                                      </button>

                                                      <div className="flex items-center gap-2 flex-wrap ml-auto">
                                                        {(!word.language || /^en(?:-|$)/i.test(word.language)) && (
                                                          <button type="button" onClick={event => { event.stopPropagation(); void openFamily(word); }}
                                                            aria-label={tr(`View forms of ${word.text}`, `查看 ${word.text} 的词形`)}
                                                            className="rounded-md py-1 px-2 text-xs text-electric-blue bg-electric-blue/5 hover:bg-electric-blue/15 max-w-36 truncate">
                                                            {family ? tr(`Family · ${family.headword}`, `词族 · ${family.headword}`) : tr('Word forms', '查词形')}
                                                          </button>
                                                        )}
                                                        {/* Error Count Indicator - displays value directly */}
                                                        {word.error_count > 0 && (
                                                          <div className={`flex items-center gap-1 ${severity.color}`}>
                                                            <span className="material-symbols-outlined text-sm">
                                                              {severity.icon}
                                                            </span>
                                                            <span className="text-xs font-mono">{word.error_count.toFixed(1)}</span>
                                                          </div>
                                                        )}

                                                        {/* Mistake Bank Tag - no tooltip */}
                                                        {word.tags?.includes('Mistake') && (
                                                          <span className="material-symbols-outlined text-red-500 text-sm">
                                                            bookmark
                                                          </span>
                                                        )}
                                                      </div>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            );
                        })
                    )}
                </div>
            </div>

            {/* ---- Delete Confirmation Modal ---- */}
            {pendingDeleteIds !== null && (
                <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[200] flex items-center justify-center p-6 animate-in fade-in duration-200">
                    <div className="bg-light-charcoal border border-red-500/50 rounded-3xl p-8 max-w-sm w-full shadow-[0_0_30px_rgba(239,68,68,0.2)]">
                        <div className="flex items-center gap-3 mb-4 text-red-400">
                            <span className="material-symbols-outlined text-4xl">{isWordDeleting ? 'delete_sweep' : 'warning'}</span>
                            <h3 className="text-2xl font-headline tracking-tight">
                                {isWordDeleting ? tr('Deleting…', '删除中…') : tr('Confirm deletion', '确认删除')}
                            </h3>
                        </div>

                        {isWordDeleting ? (
                            <div className="flex items-center gap-3 py-4">
                                <div className="w-5 h-5 border-2 border-red-400 border-t-transparent rounded-full animate-spin flex-shrink-0" />
                                <p className="text-text-light font-mono text-sm">{tr("Deleting. Please wait…", "正在删除，请稍候...")}</p>
                            </div>
                        ) : (
                            <>
                                <p className="text-text-light mb-2">
                                    {tr('Delete', '即将删除')}
                                    <span className="text-red-400 font-bold mx-1">{pendingDeleteIds.length}</span>
                                    {tr('word(s)? This cannot be undone.', '个单词，此操作不可撤销。')}
                                </p>
                                <p className="text-text-dark text-xs font-mono mb-6">{tr("Their learning records will also be removed.", "删除后这些单词的学习记录也将一并移除。")}</p>
                                <div className="grid grid-cols-2 gap-3">
                                    <button
                                        onClick={() => setPendingDeleteIds(null)}
                                        className="py-3 rounded-xl bg-mid-charcoal text-text-light hover:bg-text-dark hover:text-charcoal transition-all font-headline tracking-wider"
                                    >
                                        {tr("Cancel", "取消")}
                                    </button>
                                    <button
                                        onClick={confirmDeleteWords}
                                        className="py-3 rounded-xl bg-red-500 text-white hover:bg-red-400 transition-all font-headline tracking-wider flex items-center justify-center gap-2"
                                    >
                                        <span className="material-symbols-outlined text-base">delete_forever</span>
                                        {tr("Confirm deletion", "确认删除")}
                                    </button>
                                </div>
                            </>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
};

// --- Input Mode Component ---
const InputMode: React.FC<{ 
  userId: string,
  onImageNotice: (error: unknown, userId: string) => boolean,
  exitRef: React.Ref<() => void>,
  guided?: boolean,
  plannedFamily?: FamilyPlan | null,
  initialWords?: WordEntry[],
  currentLibrary: string, // The library tag of the session being edited (or 'Custom' for new sessions)
  onComplete: (words: EditableWord[], deletedIds: string[], identity: SessionIdentity) => Promise<'saved' | 'retry' | 'aborted'>,
  onSaveFailure: () => void,
  onCancel: () => void,
  onDeleteWord?: (id: string) => Promise<void>,
  allWords: WordEntry[],
  cachedImageWordIds?: Set<string>,
  cachedImageDataUrls?: Record<string, string>,
  onGenerateImageForWord?: (word: { id: string; text: string; language?: string | null; hasExistingImage?: boolean }) => Promise<boolean>
}> = ({ userId, onImageNotice, exitRef, guided, plannedFamily, initialWords = [], currentLibrary, onComplete, onSaveFailure, onCancel, onDeleteWord, allWords, cachedImageWordIds = new Set(), cachedImageDataUrls = {}, onGenerateImageForWord }) => {
  const { isZh } = useLanguage();
  const tr = (en: string, zh: string) => isZh ? zh : en;
  const [currentWords, setCurrentWords] = useState<EditableWord[]>(
    () => initialWords.map(w => createEditableWord({
      id: w.id,
      text: w.text,
      hasImage: !!w.image_url || !!w.image_path,
      imageUrl: w.image_url || undefined,
      audioUrl: w.audio_url || undefined,
      definition_cn: w.definition_cn || undefined,
      definition_en: w.definition_en || undefined,
      meaning_options: w.meaning_options || undefined,
      selected_meaning_key: w.selected_meaning_key || undefined,
      language: w.language || 'en'
    }))
  );
  // We don't use deletedIds for batch delete anymore based on new requirements, 
  // but keeping it empty for compatibility with onComplete refactoring if needed.
  const [deletedIds, setDeletedIds] = useState<string[]>([]);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [inputValue, setInputValue] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [validationStage, setValidationStage] = useState<InputValidationStage>('IDLE');
  const [isSaving, setIsSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const saveButtonRef = useRef<HTMLButtonElement>(null);
  const companionDay = useLocalMonsterDay();

  useEffect(() => {
    // Warm just the entry tools while the learner is typing the first word.
    void aiService.preloadSpelling();
    void import('./services/wordFamilyLookup').catch(() => { /* Optional, retry on submission. */ });
  }, []);

  useEffect(() => {
    if (saveFailed && !isSaving) saveButtonRef.current?.focus();
  }, [isSaving, saveFailed]);
  const [errorMsg, setErrorMsg] = useState<{ en: string; zh: string } | null>(null);
  const [serviceErrorWord, setServiceErrorWord] = useState<string | null>(null);

  // Phrase validation states
  const [collocationWarning, setCollocationWarning] = useState<{
    phrase: string;
    suggestion?: string;
  } | null>(null);
  const [pendingPhrase, setPendingPhrase] = useState<string | null>(null);
  
  // Feature 1: Drill Logic
  const [targetWord, setTargetWord] = useState<string | null>(null);
  const drillRef = useRef<HTMLDivElement>(null);
  const drillField = useRef<HTMLInputElement>(null);
  React.useLayoutEffect(() => {
    // A family choice may have scrolled into view under the fixed header.
    // Reposition once when the target changes, never on each keystroke.
    const drill = drillRef.current;
    if (!drill || !targetWord) return;
    const rect = drill.getBoundingClientRect();
    if (rect.top < 64 || rect.bottom > window.innerHeight - 32) {
      drill.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
  }, [targetWord]);
  const [targetDefinitionCn, setTargetDefinitionCn] = useState<string | null>(null);
  const [targetDefinitionEn, setTargetDefinitionEn] = useState<string | null>(null);
  const [targetMeaningOptions, setTargetMeaningOptions] = useState<WordMeaningOption[]>([]);
  const [targetSelectedMeaningKey, setTargetSelectedMeaningKey] = useState<string | null>(null);
  const repeatCount = 3;
  const [drillProgress, setDrillProgress] = useState<number>(0);
  const music = useTypingMusic(currentWords.length + drillProgress);
  const [inputStatus, setInputStatus] = useState<'idle' | 'correct' | 'wrong'>('idle');
  const [drillMiss, setDrillMiss] = useState<{ value: string; fits: boolean }>();
  const drillChange = targetWord && drillMiss && inputStatus !== 'idle'
    ? entryDrillCorrection(targetWord, drillMiss.value, isZh) : undefined;
  const [pendingMeaningSelection, setPendingMeaningSelection] = useState<{
    text: string;
    initialDrafts: ManualMeaningDraft[];
    editingTempId?: string;
  } | null>(null);
  const meaningEditButtonRef = useRef<HTMLButtonElement>(null);

  const [familySuggestion, setFamilySuggestion] = useState<{ input: string; families: WordFamily[] } | null>(null);
  const [familyQueue, setFamilyQueue] = useState<(FamilyPlan & { index: number }) | null>(null);
  const launchedPlan = useRef(false);

  // Feature 2: Audio
  const [playingAudio, setPlayingAudio] = useState<string | null>(null);
  const audioRequest = useRef(0);

  // Bug Fix: Delete Confirmation
  const [wordToDelete, setWordToDelete] = useState<EditableWord | null>(null);
  
  // Bug Fix: Unsaved Changes Warning
  const [showUnsavedWarning, setShowUnsavedWarning] = useState(false);
  const [generatingWordTempIds, setGeneratingWordTempIds] = useState<Set<string>>(new Set());

  const fileInputRef = useRef<HTMLInputElement>(null);
  const processingLockRef = useRef(false);
  const fallbackMeaning = '暂无中文释义';

  // Saved entries can receive a new audio or image URL while the editor stays open.
  const savedById = useMemo(() => new Map(initialWords.map(word => [word.id, word])), [initialWords]);
  const hasWordImage = (word: EditableWord) => !!(word.imageBase64 || word.hasImage ||
    (word.id && (savedById.get(word.id)?.image_url || cachedImageWordIds.has(word.id))));
  const inputItems = useMemo(() => {
    if (!previewId) return [];
    return currentWords
      .map((w) => {
        const src = (w.id && savedById.get(w.id)?.image_url) || w.imageBase64 || w.imageUrl || (w.id && cachedImageDataUrls[w.id]);
        if (!src) return null;
        return { id: w.id || w.tempId, text: w.text, imageSrc: src };
      })
      .filter(Boolean) as { id: string; text: string; imageSrc: string }[];
  }, [currentWords, cachedImageDataUrls, savedById, previewId]);

  const validationStageLabel: Record<InputValidationStage, string> = {
    IDLE: tr('VALIDATING…', '正在验证…'),
    VALIDATING_SPELLING: tr('VALIDATING SPELLING…', '正在验证拼写…'),
    VALIDATING_PHRASE: tr('VALIDATING PHRASE STRUCTURE…', '正在验证短语结构…'),
    CHECKING_COLLOCATION: tr('CHECKING PHRASE NATURALNESS…', '正在检查短语搭配…'),
  };

  const validationStageStep: Partial<Record<InputValidationStage, number>> = {
    VALIDATING_SPELLING: 1,
    VALIDATING_PHRASE: 1,
    CHECKING_COLLOCATION: 2,
  };
  const validationTotalSteps = validationStage === 'VALIDATING_SPELLING' ? 1 : 2;

  const normalizeAcceptedInput = (rawInput: string, suggestion?: string) => {
    const trimmedRaw = rawInput.trim();
    const trimmedSuggestion = suggestion?.trim();
    if (!trimmedSuggestion) return trimmedRaw;
    return trimmedSuggestion.toLowerCase() === trimmedRaw.toLowerCase() ? trimmedSuggestion : trimmedRaw;
  };

  // Collapse runs of internal whitespace into a single space and trim edges.
  // Used for the drill target text and the repeat-input comparison so a
  // multi-word phrase typed with a stray double-space or tab still matches.
  // The UI hides these extra spaces (HTML collapses them in the placeholder
  // and rendered text), so without this the mismatch is invisible and the
  // user sees a baffling "Type X again!" on every repeat.
  const collapseWhitespace = (s: string) => s.replace(/\s+/g, ' ').trim();

  const buildFallbackMeaningOption = (text: string, details?: Partial<ResolvedDictionaryDetails>): WordMeaningOption => {
    const meaningZh = details?.definition_cn?.trim() || fallbackMeaning;
    return {
      key: `na::${meaningZh.trim().toLowerCase()}`,
      meaningZh,
      partOfSpeech: null,
      definitionEn: details?.definition_en?.trim() || text,
      sourceProvider: 'input-fallback',
    };
  };

  const normalizeMeaningOptions = (text: string, details?: Partial<ResolvedDictionaryDetails>): WordMeaningOption[] => {
    const options = (details?.meaning_options || []).filter(option => option?.meaningZh?.trim()).map(option => ({
      ...option,
      key: option.key || `na::${option.meaningZh.trim().toLowerCase()}`,
      meaningZh: option.meaningZh.trim(),
    }));

    if (options.length > 0) {
      return options;
    }

    return [buildFallbackMeaningOption(text, details)];
  };

  const startWordDrill = (text: string, repetitions = 1, details?: ResolvedDictionaryDetails) => {
    // Normalize internal whitespace before storing/using the drill target.
    // This keeps the saved word text clean AND makes the repeat comparison
    // resilient to accidental double-spaces/tabs in a phrase.
    const drillText = collapseWhitespace(text);
    const normalizedMeaningOptions = normalizeMeaningOptions(drillText, details);
    const selectedMeaningKey = details?.selected_meaning_key && normalizedMeaningOptions.some(option => option.key === details.selected_meaning_key)
      ? details.selected_meaning_key
      : normalizedMeaningOptions[0]?.key || null;

    setTargetWord(drillText);
    setTargetDefinitionCn(details?.definition_cn || normalizedMeaningOptions[0]?.meaningZh || fallbackMeaning);
    setTargetDefinitionEn(details?.definition_en || null);
    setTargetMeaningOptions(normalizedMeaningOptions);
    setTargetSelectedMeaningKey(selectedMeaningKey);
    setDrillProgress(repetitions);
    setInputValue('');
    setDrillMiss(undefined);
    setInputStatus(repetitions > 0 ? 'correct' : 'idle');
    playWordAudio(drillText);

  };

  // Track if there are unsaved changes
  const hasUnsavedChanges = () => {
    // New words added (comparing length with initial words)
    const newWordsCount = currentWords.filter(w => !w.id).length;
    // Words deleted from initial set (via deletedIds or onDeleteWord immediate sync)
    const deletedCount = initialWords.length - currentWords.filter(w => w.id).length;
    const meaningsChanged = currentWords.some(w => {
      const original = w.id ? savedById.get(w.id) : undefined;
      return original && (w.definition_cn !== (original.definition_cn || undefined)
        || w.selected_meaning_key !== (original.selected_meaning_key || undefined)
        || JSON.stringify(w.meaning_options || []) !== JSON.stringify(original.meaning_options || []));
    });
    return newWordsCount > 0 || deletedCount > 0 || meaningsChanged;
  };

  const closeMeaningEditor = () => {
    setPendingMeaningSelection(null);
    const editButton = meaningEditButtonRef.current;
    meaningEditButtonRef.current = null;
    if (editButton) requestAnimationFrame(() => editButton.focus());
  };

  const confirmMeaningSelection = (drafts: ManualMeaningDraft[]) => {
    if (!pendingMeaningSelection) return;
    const { text, editingTempId } = pendingMeaningSelection;
    const editingWord = editingTempId ? currentWords.find(word => word.tempId === editingTempId) : undefined;
    if (editingTempId && !editingWord) return;
    const meanings = resolveManualMeanings(drafts, editingWord);
    if (!meanings) return;

    if (editingWord) {
      setCurrentWords(prev => prev.map(word => word.tempId === editingWord.tempId ? { ...word, ...meanings } : word));
      closeMeaningEditor();
      return;
    }

    const newEntry = createEditableWord({
      text,
      imageBase64: undefined,
      hasImage: false,
      ...meanings,
      language: 'en',
    });

    startDraftImage(newEntry, false);
    closeMeaningEditor();
    setTargetWord(null);
    setTargetDefinitionCn(null);
    setTargetDefinitionEn(null);
    setTargetMeaningOptions([]);
    setTargetSelectedMeaningKey(null);
    setDrillProgress(0);
    setInputValue('');
    setInputStatus('idle');
    if (familyQueue) {
      const nextIndex = familyQueue.index + 1;
      if (nextIndex < familyQueue.forms.length) {
        setFamilyQueue({ ...familyQueue, index: nextIndex });
        startWordDrill(familyQueue.forms[nextIndex], 0);
      } else {
        setFamilyQueue(null);
      }
    }
  };

  const handleCancelClick = () => {
    if (isSaving || isProcessing || familySuggestion || pendingMeaningSelection) return;
    if (hasUnsavedChanges()) {
      setShowUnsavedWarning(true);
    } else {
      onCancel();
    }
  };

  React.useImperativeHandle(exitRef, () => handleCancelClick);

  const playWordAudio = async (text: string, language = 'en', audioUrl?: string) => {
    if (playingAudio === text) return;
    stopSpellingSounds();
    const request = ++audioRequest.current;
    setPlayingAudio(text);
    try {
      await playWordAudioService(text, language, audioUrl);
    } catch (error) {
      console.error('Audio playback error:', error);
    } finally {
      if (request === audioRequest.current) setPlayingAudio(null);
    }
  };

  const entryCue = (sound: 'peek' | 'happy') => {
    if (!playingAudio) playCompanionSound(sound, companionDay);
  };

  const handleInputEnter = async () => {
    if (processingLockRef.current || isProcessing || familySuggestion || pendingMeaningSelection) {
      return;
    }

    music.clear();
    setErrorMsg(null);
    setServiceErrorWord(null);
    setCollocationWarning(null);
    setPendingPhrase(null);
    setInputStatus('idle');
    const trimmed = collapseWhitespace(inputValue);
    if (!trimmed) return;

    // --- PHASE 1: New Word Validation ---
    if (!targetWord) {
      setIsProcessing(true);
      processingLockRef.current = true;
      try {
        const isPhrase = trimmed.includes(' ');
        setValidationStage(isPhrase ? 'VALIDATING_PHRASE' : 'VALIDATING_SPELLING');
        const key = formKey(trimmed);
        const draft = currentWords.find(w => formKey(w.text) === key);
        const existing = draft ?? allWords.find(w => formKey(w.text) === key);
        const families = await lookupFamilies(key, existing ? savedFamily(existing) : undefined, !existing)
          .catch(() => [] as WordFamily[]);
        // Only exact, dictionary-backed verb and adjective forms can override
        // the US spellchecker's rejection of a valid variant, e.g. "learnt".
        // Plurals inferred by pluralize must still pass spelling validation.
        const verified = families.some(f => f.kind !== 'noun');
        if (families.length && (verified || existing)) {
          setFamilySuggestion({ input: trimmed, families });
          return;
        }
        if (existing) {
          setErrorMsg(draft
            ? { en: `"${trimmed}" is already in this session.`, zh: `“${trimmed}”已在当前学习批次中。` }
            : { en: `"${trimmed}" already exists in your collection.`, zh: `“${trimmed}”已在你的单词库中。` });
          entryCue('peek');
          return;
        }

        const validation = isPhrase ? await aiService.validatePhrase(trimmed) : await aiService.validateSpelling(trimmed);

        if (validation.serviceError) {
          setServiceErrorWord(trimmed);
          entryCue('peek');
          return;
        }

        // Handle phrase length errors
        if (validation.error === 'TOO_MANY_WORDS' || validation.error === 'TOO_FEW_WORDS') {
          entryCue('peek');
          setErrorMsg({ en: 'Please enter a phrase with 2–3 words.', zh: '请输入由 2–3 个单词组成的短语。' });
          return;
        }

        if (!validation.isValid) {
          entryCue('peek');
          // Show highlighted phrase if available
          const displayText = validation.highlightedPhrase || validation.suggestion || 'something else';
          setErrorMsg({ en: `Did you mean "${displayText}"?`, zh: `你想输入的是“${displayText}”吗？` });
          return;
        }

        const normalizedInput = normalizeAcceptedInput(trimmed, validation.suggestion);

        if (families.length) {
          setFamilySuggestion({ input: normalizedInput, families });
          return;
        }

        // Handle 2-word phrase collocation check
        if (validation.needsCollocationCheck) {
          try {
            setValidationStage('CHECKING_COLLOCATION');
            const collocationResult = await aiService.validateCollocation(trimmed);

            if (!collocationResult.isCommon) {
              // Show collocation warning
              setCollocationWarning({
                phrase: trimmed,
                suggestion: validation.suggestion
              });
              setPendingPhrase(trimmed);
              entryCue('peek');
              return;
            }
          } catch (error) {
            console.error('Collocation check error:', error);
            // On error, continue with the phrase
          }
        }

        // Starting the drill already starts playback. Audio must never gate typing.
        startWordDrill(normalizedInput);
      } finally {
        setIsProcessing(false);
        setValidationStage('IDLE');
        processingLockRef.current = false;
      }
      return;
    }

    // --- PHASE 2: Drill Repetition ---
    if (trimmed.toLowerCase() === collapseWhitespace(targetWord).toLowerCase()) {
      const newProgress = drillProgress + 1;
      setDrillProgress(newProgress);
      setInputValue('');
      setInputStatus('correct');
      if (newProgress >= repeatCount) finishAddingWord(targetWord);
      else entryCue('happy');
      return;
    }

    // Keep the learner's spelling and place the caret at the actual edit.
    // Multiple differences have no single reliable location.
    const change = entryDrillCorrection(targetWord, inputValue, isZh);
    setInputStatus('wrong');
    const field = drillField.current;
    setDrillMiss({ value: inputValue, fits: !!field && field.scrollWidth <= field.clientWidth });
    if (field) {
      field.focus({ preventScroll: true });
      if (change.position == null) field.select();
      else field.setSelectionRange(change.position, change.position + (change.length ?? 0));
    }
    if (inputValue !== drillMiss?.value) entryCue('peek');
  };

  const finishAddingWord = (text: string) => {
    const family = familyQueue?.family;
    const initialDrafts = family && familyQueue.forms[familyQueue.index] === text
      ? [{ partOfSpeech: familyPart[family.kind], meaningZh: '', wordFamily: { kind: family.kind, headword: family.headword } }]
      : manualMeaningDrafts();
    setPendingMeaningSelection({ text, initialDrafts });
    setTargetWord(null);
    setTargetDefinitionCn(null);
    setTargetDefinitionEn(null);
    setTargetMeaningOptions([]);
    setTargetSelectedMeaningKey(null);
    setDrillProgress(0);
    setInputValue('');
    setDrillMiss(undefined);
    setInputStatus('idle');
  };

  const handleManualAdd = () => {
    if (processingLockRef.current || isProcessing || familyQueue || targetWord || familySuggestion || pendingMeaningSelection) return;
    if (serviceErrorWord) {
      const text = serviceErrorWord;
      setServiceErrorWord(null);
      startWordDrill(text);
    } else if (collocationWarning && pendingPhrase) {
      const text = pendingPhrase;
      setCollocationWarning(null);
      setPendingPhrase(null);
      startWordDrill(text);
    }
  };

  const startFamilyDrill = (plan: FamilyPlan) => {
    if (!plan.forms.length) return;
    const typed = familySuggestion && formKey(familySuggestion.input) === plan.forms[0];
    setFamilySuggestion(null);
    setFamilyQueue({ ...plan, index: 0 });
    startWordDrill(plan.forms[0], typed ? 1 : 0);
  };

  useEffect(() => {
    if (!plannedFamily || launchedPlan.current) return;
    launchedPlan.current = true;
    startFamilyDrill(plannedFamily);
  }, [plannedFamily]);

  const stopFamilyDrill = () => {
    music.clear();
    setDrillMiss(undefined);
    setPendingMeaningSelection(null);
    setFamilyQueue(null);
    setTargetWord(null);
    setInputValue('');
    setDrillProgress(0);
    setInputStatus('idle');
    setErrorMsg(null);
  };

  const confirmDelete = async () => {
    if (!wordToDelete) return;
    const { id, tempId } = wordToDelete;
    try {
      if (id && onDeleteWord) await onDeleteWord(id);
      else if (id) setDeletedIds(prev => [...prev, id]);
      // Another draft might have finished while the server deleted this one.
      setCurrentWords(prev => prev.filter(word => word.tempId !== tempId));
    } catch (error) {
      console.warn('[InputMode] Delete failed', error);
      alert(tr('Could not delete this word. Please try again.', '删除单词失败，请重试。'));
    } finally {
      setWordToDelete(null);
    }
  };

  const saveIdentity = useRef<SessionIdentity | null>(null);
  const saveInFlight = useRef(false);
  const unfinishedEntry = !!guided && (isProcessing || !!inputValue.trim());
  const handleSubmitSession = async () => {
    if (isSaving || saveInFlight.current || unfinishedEntry) return;
    saveInFlight.current = true;
    setIsSaving(true);
    setSaveFailed(false);
    try {
      saveIdentity.current ??= createSessionIdentity(userId, !plannedFamily);
      const result = await onComplete(currentWords, deletedIds, saveIdentity.current);
      if (result !== 'retry') return;
    } catch (error) {
      console.warn('[InputMode] Unable to save this session', error);
    } finally {
      saveInFlight.current = false;
      setIsSaving(false);
    }
    setSaveFailed(true);
    onSaveFailure();
  };

  const startDraftImage = (draft: EditableWord, retry: boolean) => {
    const task = requestQueuedWordImage(draft.text, {
      language: draft.language, expectedUserId: userId,
      priority: retry ? 'interactive' : 'background',
      force: retry && hasWordImage(draft),
      partOfSpeech: draft.meaning_options?.find(option => option.key === draft.selected_meaning_key)?.partOfSpeech,
    });
    const pending = { ...draft, imageTask: task };
    setCurrentWords(prev => retry
      ? prev.map(item => item.tempId === draft.tempId ? pending : item)
      : [...prev, pending]);

    const finish = (patch: Partial<EditableWord>) => {
      setCurrentWords(prev => prev.map(item => item.tempId === draft.tempId && item.imageTask === task
        ? { ...item, ...patch, imageTask: undefined }
        : item));
    };
    void task.then(({ dataUrl, publicUrl }) => {
      finish({ imageBase64: publicUrl ? undefined : dataUrl || undefined, imageUrl: publicUrl || undefined, hasImage: true });
    }, error => {
      finish({});
      if (!retry && !onImageNotice(error, userId)) console.warn('[InputMode] draft image generation failed:', error);
    });
    return task;
  };

  const handleGenerateWordImageClick = async (event: React.MouseEvent, word: EditableWord) => {
    event.stopPropagation();
    if (generatingWordTempIds.has(word.tempId)) return;

    const hasGeneratedImage = hasWordImage(word);
    if (hasGeneratedImage) {
      const confirmed = window.confirm(tr(`"${word.text}" already has a picture. Generate a replacement?`, `"${word.text}" 已有图片，是否重新生成并替换当前图片？`));
      if (!confirmed) return;
    }

    setGeneratingWordTempIds(prev => {
      const next = new Set(prev);
      next.add(word.tempId);
      return next;
    });
    try {
      if (word.id && onGenerateImageForWord) {
        const success = await onGenerateImageForWord({
          id: word.id,
          text: word.text,
          language: word.language || 'en',
          hasExistingImage: hasGeneratedImage,
        });
        if (success) {
          setCurrentWords(prev => prev.map(item =>
            item.tempId === word.tempId
              ? { ...item, hasImage: true, imageBase64: undefined }
              : item
          ));
        }
      } else {
        await startDraftImage(word, true);
      }
    } catch (error) {
      if (onImageNotice(error, userId)) return;
      console.warn('[InputMode] generate image failed:', error);
      alert(tr(`Picture generation failed for ${word.text}.`, `图片生成异常：${word.text}`));
    } finally {
      setGeneratingWordTempIds(prev => {
        const next = new Set(prev);
        next.delete(word.tempId);
        return next;
      });
    }
  };

  const handleVoiceInput = () => {
    setErrorMsg(null);
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      alert(tr('Speech recognition is not supported in this browser.', '此浏览器不支持语音识别。'));
      return;
    }
    const recognition = new SpeechRecognition();
    recognition.lang = 'en-US';
    recognition.onstart = () => {
      setValidationStage('VALIDATING_SPELLING');
      setIsProcessing(true);
    };
    recognition.onresult = (event: any) => {
      const text = event.results[0][0].transcript;
      setInputValue(text);
      setIsProcessing(false);
      setValidationStage('IDLE');
      // Auto-submit if needed? No, let user confirm.
    };
    recognition.onerror = () => {
      setIsProcessing(false);
      setValidationStage('IDLE');
    };
    recognition.start();
  };

  const handlePhotoInput = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setErrorMsg(null);
    const file = e.target.files?.[0];
    if (!file) return;

    setIsProcessing(true);
    const reader = new FileReader();
    reader.onload = async () => {
      const base64 = reader.result as string;
      const extracted = await aiService.extractWordFromImage(base64);
      if (extracted) {
        setInputValue(extracted);
      } else {
        alert(tr('Could not extract a word from the picture.', '未能从图片中识别出单词。'));
      }
      setIsProcessing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    };
    reader.readAsDataURL(file);
  };

  if (isSaving) {
    return (
        <div role="status" className="flex flex-col items-center justify-center h-[60vh] gap-4">
            <DailyCompanion pose="wait" size={156} day={companionDay} />
            <h2 className="font-headline text-2xl text-white">{tr('Saving your session…', '正在保存本批次单词…')}</h2>
        </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto space-y-6 py-6 animate-in fade-in duration-500 relative">
      <ImagePreviewModal
        items={inputItems}
        currentId={previewId}
        onChangeCurrentId={setPreviewId}
        onClose={() => setPreviewId(null)}
      />
      <div className="w-full flex flex-col items-center gap-3 px-2">
        <div className="w-full grid grid-cols-3 items-center gap-3">
          <div className="flex justify-start">
            <button 
              onClick={handleCancelClick} 
              className="flex items-center gap-2 px-4 py-2 rounded-lg bg-light-charcoal border border-mid-charcoal text-text-light hover:text-white hover:border-electric-blue transition-all group"
            >
              <span className="material-symbols-outlined group-hover:-translate-x-1 transition-transform">arrow_back</span>
              <span className="font-mono text-xs uppercase tracking-wider"><HoverTranslationText text="Dashboard" translation="仪表盘" /></span>
            </button>
          </div>

          <div className="flex justify-center">
            <div className="flex items-center gap-3 bg-light-charcoal px-4 py-2 rounded-xl border border-mid-charcoal shadow-lg">
              <span className="material-symbols-outlined text-electric-blue">checklist</span>
              <label className="text-xs font-headline text-text-dark tracking-widest uppercase"><HoverTranslationText text="Session Words:" translation="本批次单词：" /></label>
              <span className="font-mono font-bold text-xl text-electric-green leading-none">{currentWords.length}</span>
            </div>
          </div>

          <div className="flex justify-end">
            <div className="flex items-center gap-3 bg-light-charcoal border border-mid-charcoal px-4 py-2 rounded-full">
              <span className="text-[10px] font-mono uppercase text-text-dark"><HoverTranslationText text="Repetitions" translation="添加单词时，要重复输入的次数" /></span>
              <span className="font-mono text-electric-blue font-bold w-4 text-center">{repeatCount}</span>
            </div>
          </div>
        </div>

        {guided ? (
          <GuidedWordEntry
            repetitions={repeatCount}
            progress={targetWord ? drillProgress : null}
            hasWords={allWords.length > 0}
            ready={currentWords.length > 0 && !targetWord && !familyQueue && !pendingMeaningSelection}
            unfinished={unfinishedEntry}
            retry={saveFailed}
            onSave={handleSubmitSession}
          />
        ) : <div className="h-6 flex items-center justify-center">
          {initialWords.length > 0 && (
            <span className="font-mono text-xs text-electric-blue border border-electric-blue/30 px-3 py-1 rounded-full uppercase tracking-wider"><HoverTranslationText text="Editing Mode" translation="编辑模式" /></span>
          )}
        </div>}
      </div>

      <div ref={drillRef} className="word-entry-drill relative flex flex-col items-center">
        {/* Drill Indicators */}
        <div className="flex gap-3 mb-3 h-8 items-center" aria-label={tr(`Repetitions: ${drillProgress} of ${repeatCount}`, `重复拼写：${drillProgress}/${repeatCount}`)}>
            {familyQueue && (
              <div className="self-center flex items-center gap-2 mr-2 px-3 py-1 rounded-full bg-electric-blue/10 border border-electric-blue/30">
                <span className="font-mono text-[10px] uppercase tracking-wider text-electric-blue">{tr('Family', '词族')} · {familyQueue.family.headword}</span>
                <span className="font-mono text-xs text-white">{familyQueue.index + 1}/{familyQueue.forms.length}</span>
                <div className="flex gap-1 ml-1">
                  {familyQueue.forms.map((f, i) => (
                    <span key={f} className={`w-1.5 h-1.5 rounded-full transition-all ${i < familyQueue.index ? 'bg-electric-green' : i === familyQueue.index ? 'bg-electric-blue animate-pulse' : 'bg-mid-charcoal'}`} />
                  ))}
                </div>
              </div>
            )}
            {Array.from({ length: repeatCount }).map((_, i) => (
                <div 
                    key={i} 
                    className={`
                        w-4 h-4 rounded-full border-2 transition-all duration-300
                        ${i < drillProgress 
                            ? 'bg-electric-green border-electric-green shadow-[0_0_10px_rgba(46,230,124,0.5)] transform scale-125' 
                            : 'bg-transparent border-mid-charcoal'
                        }
                    `}
                />
            ))}
        </div>

        <LargeWordInput
          fillWidth
          inputRef={drillField}
          ariaDescribedBy={[guided && 'tour-coach', targetWord && 'drill-feedback'].filter(Boolean).join(' ') || undefined}
          ariaInvalid={inputStatus === 'wrong'}
          spellingMark={inputStatus === 'wrong' && drillChange?.position != null && drillMiss?.fits
            ? { position: drillChange.position, length: drillChange.length ?? 0, tone: 'retry' } : undefined}
          manageFocus={!familySuggestion && !showUnsavedWarning && !pendingMeaningSelection}
          autoFocus={!saveFailed && !familySuggestion && !showUnsavedWarning && !pendingMeaningSelection}
          onInput={event => { music.play(event, !!playingAudio); }}
          onCompositionStart={music.clear}
          fieldCorner={!pendingMeaningSelection && !previewId && !wordToDelete && !showUnsavedWarning && !saveFailed && !familySuggestion && (
            <>
              <TypingCompanion music={music} keepToggle pose={inputStatus === 'wrong' ? 'wait' : inputStatus === 'correct' ? 'celebrate' : 'think'}
                cue={drillProgress} onRefocus={() => drillField.current?.focus({ preventScroll: true })} />
              <LetterSpark beat={music.beat} value={inputValue} />
            </>
          )}
          value={inputValue} 
          onChange={(v) => {
            setInputValue(v);
            if (inputStatus === 'correct') setDrillMiss(undefined);
            if (errorMsg) setErrorMsg(null);
            if (serviceErrorWord) setServiceErrorWord(null);
            if (collocationWarning) { setCollocationWarning(null); setPendingPhrase(null); }
            if (inputStatus !== 'idle') setInputStatus('idle');
          }} 
          onEnter={handleInputEnter}
          placeholder={targetWord ? tr(`TYPE "${targetWord}"`, `输入“${targetWord}”`) : tr('TYPE WORD…', '输入单词…')}
          maxWidth="100%"
          disabled={isProcessing || !!pendingMeaningSelection || !!familySuggestion}
          status={inputStatus === 'wrong' ? 'idle' : inputStatus}
          hintOverlay={targetWord ? undefined : undefined} 
          showProcessingOverlay={isProcessing}
          processingLabel={validationStageLabel[validationStage]}
          processingStep={validationStageStep[validationStage]}
          processingTotalSteps={validationTotalSteps}
        />
        
        {/* Drill Info Text */}
        {targetWord && (
            <div className="absolute top-0 right-0 transform translate-x-full pl-4 hidden md:block w-48">
                 <div className="bg-light-charcoal/50 border border-electric-blue/30 p-4 rounded-2xl backdrop-blur-md">
                     <p className="font-mono text-[10px] uppercase text-text-dark mb-1"><HoverTranslationText text="Target" translation="目标单词" /></p>
                     <p className="break-words font-serif text-xl text-white">{targetWord}</p>
                     {familyQueue && <p className="mt-1 text-sm text-amber-200">{rolesOf(familyQueue.family, targetWord, isZh)}</p>}
                     <div id="drill-feedback" role="status" aria-atomic="true" className="mt-3 border-t border-electric-blue/10 pt-3">
                       <p className="text-sm text-white leading-relaxed break-words">
                         {inputStatus === 'wrong' ? drillChange?.clue
                           : inputStatus === 'correct' && drillChange ? drillChange.success
                           : drillProgress === repeatCount - 1 ? tr('One more, then add the meaning!', '再拼对一次，就能填释义啦！')
                           : tr('Add a Chinese meaning after the repetitions.', '完成重复输入后填写中文释义。')}
                       </p>
                       <p className="text-[10px] text-electric-blue mt-2">
                         {tr(`Spelled correctly ${drillProgress} / ${repeatCount}`, `已拼对 ${drillProgress} / ${repeatCount} 次`)}
                       </p>
                     </div>
                       {familyQueue && <button className="text-slate-300 text-xs hover:text-white underline underline-offset-4 mt-2" type="button" onClick={stopFamilyDrill}>
                         {tr('End this group', '结束本组练习')}
                       </button>}
                 </div>
            </div>
        )}

        {errorMsg && (
          <div className="absolute top-full text-center mt-4 flex justify-center animate-in slide-in-from-top-2 z-50">
            <div className="bg-red-600 border border-red-400 text-white px-6 py-3 rounded-xl flex items-center gap-3 shadow-[0_0_25px_rgba(220,38,38,0.4)]">
               <span className="material-symbols-outlined">report</span>
               <span className="font-mono font-bold tracking-tight">{isZh ? errorMsg.zh : errorMsg.en}</span>
            </div>
          </div>
        )}

        {serviceErrorWord && (
          <div className="word-entry-choice absolute top-full left-1/2 -translate-x-1/2 mt-4 flex justify-center animate-in slide-in-from-top-2 z-50 w-full max-w-md">
            <div className="bg-light-charcoal border-2 border-electric-purple text-white px-8 py-6 rounded-2xl flex flex-col items-center gap-4 shadow-[0_0_40px_rgba(147,51,234,0.3)] w-full text-center">
               <div className="flex items-center gap-3 text-electric-purple mb-1">
                  <span className="material-symbols-outlined text-3xl">cloud_off</span>
                  <span className="font-headline text-xl uppercase tracking-widest">{tr('Spelling not checked', '拼写尚未核验')}</span>
               </div>
               <p className="font-mono text-sm text-text-light leading-relaxed">
                  {tr('We could not check', '暂时无法核验')} <span className="text-electric-blue">"{serviceErrorWord}"</span>{tr('. Press Enter to retry, or add it if you are sure.', '。按回车重试，或确认拼写后仍然添加。')}
               </p>
               <div className="flex gap-4 w-full">
                  <button 
                    onClick={() => setServiceErrorWord(null)}
                    className="flex-1 py-3 px-4 rounded-xl border border-mid-charcoal hover:bg-mid-charcoal transition-all font-mono text-xs uppercase tracking-widest"
                  >
                    {tr('Cancel', '取消')}
                  </button>
                  <button 
                    data-ui-sound="off"
                    onClick={handleManualAdd}
                    className="flex-1 py-3 px-4 rounded-xl bg-electric-purple text-white hover:bg-purple-500 transition-all font-sans font-bold text-sm shadow-lg shadow-purple-900/20"
                  >
                    {tr('Add Anyway', '仍然添加')}
                  </button>
               </div>
            </div>
          </div>
        )}

        {collocationWarning && (
          <div className="word-entry-choice absolute top-full left-1/2 -translate-x-1/2 mt-4 flex justify-center animate-in slide-in-from-top-2 z-50 w-full max-w-md">
            <div className="bg-amber-900/90 border-2 border-amber-500 text-white px-8 py-6 rounded-2xl flex flex-col items-center gap-4 shadow-[0_0_40px_rgba(245,158,11,0.3)] w-full text-center backdrop-blur-sm">
               <div className="flex items-center gap-3 text-amber-400 mb-1">
                  <span className="material-symbols-outlined text-3xl">warning</span>
                  <span className="font-headline text-xl uppercase tracking-widest"><HoverTranslationText text="Uncommon Phrase" translation="非常见短语" /></span>
               </div>
               <p className="font-mono text-sm text-text-light leading-relaxed">
                  <span className="text-electric-blue">"{collocationWarning.phrase}"</span> {tr('may not be a common English phrase.', '可能不是常见的英文短语。')}
               </p>
               {collocationWarning.suggestion && (
                 <p className="font-mono text-xs text-text-dark">
                    {tr('Did you mean:', '你想输入的是：')} <span className="text-electric-blue">{collocationWarning.suggestion}</span>{tr('?', '？')}
                 </p>
               )}
               <div className="flex gap-4 w-full">
                  <button
                    onClick={() => {
                      setCollocationWarning(null);
                      setPendingPhrase(null);
                    }}
                    className="flex-1 py-3 px-4 rounded-xl border border-mid-charcoal hover:bg-mid-charcoal transition-all font-mono text-xs uppercase tracking-widest"
                  >
                    <HoverTranslationText text="Cancel" translation="取消" />
                  </button>
                  <button
                    data-ui-sound="off"
                    onClick={handleManualAdd}
                    className="flex-1 py-3 px-4 rounded-xl bg-amber-500 text-white hover:bg-amber-600 transition-all font-sans font-bold text-sm shadow-lg shadow-amber-900/20"
                  >
                    <HoverTranslationText text="Force Add" translation="强制添加" />
                  </button>
               </div>
            </div>
          </div>
        )}

        {familySuggestion && (
          <WordFamilyDialog {...familySuggestion} words={allWords} sessionWords={currentWords.map(w => w.text)}
            onStart={startFamilyDrill} onClose={() => { setFamilySuggestion(null); setInputValue(''); }} />
        )}
      </div>

      <div className="flex flex-wrap justify-center gap-6 mt-8">
        <button 
          onClick={handleVoiceInput}
          title={tr("Voice input", "语音输入")}
          className="flex h-24 w-24 items-center justify-center bg-mid-charcoal rounded-full text-white hover:text-electric-blue border-2 border-transparent hover:border-electric-blue transition-all group"
        >
          <span className="material-symbols-outlined text-4xl group-active:scale-90 transition-transform">mic</span>
        </button>
        <button 
          onClick={() => fileInputRef.current?.click()}
          title={tr("Recognize words in a picture", "图片识别")}
          className="flex h-24 w-24 items-center justify-center bg-mid-charcoal rounded-full text-white hover:text-electric-purple border-2 border-transparent hover:border-electric-purple transition-all group"
        >
          <span className="material-symbols-outlined text-4xl group-active:scale-90 transition-transform">photo_camera</span>
          <input type="file" ref={fileInputRef} onChange={handlePhotoInput} className="hidden" accept="image/*" />
        </button>
        <button data-ui-sound="off"
          onClick={handleInputEnter}
          disabled={!inputValue.trim() || isProcessing}
          className="flex h-24 items-center justify-center px-10 bg-mid-charcoal text-white font-headline text-3xl rounded-full hover:bg-electric-blue hover:text-charcoal transition-all disabled:opacity-50 disabled:hover:bg-mid-charcoal disabled:hover:text-white border-2 border-electric-blue"
        >
          <HoverTranslationText text="ENTER" translation="确认输入" />
        </button>
      </div>

      <div className="min-h-[100px]">
        {currentWords.length === 0 ? (
          <div className="text-center text-text-dark opacity-50 font-mono text-sm py-8 border-2 border-dashed border-mid-charcoal rounded-xl">
             <HoverTranslationText text="Words will appear here..." translation="单词会显示在这里..." />
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
            {currentWords.map(w => (
              <MeaningFlipCard
                key={w.tempId}
                wordText={w.text}
                meaning={w.definition_cn}
                definitionEn={w.definition_en}
                meaningOptions={w.meaning_options}
                selectedMeaningKey={w.selected_meaning_key}
                className="h-24"
                frontClassName="rounded-xl"
                backClassName="rounded-xl border border-electric-blue/30 bg-light-charcoal p-3"
                front={
                  <div className="group relative flex h-full items-center justify-between rounded-xl border border-mid-charcoal bg-light-charcoal p-3 text-center transition-all hover:border-text-light">
                    {(() => {
                      const hasGeneratedImage = hasWordImage(w);
                      const isGenerating = generatingWordTempIds.has(w.tempId) || !!w.imageTask;
                      return (
                      <button
                        onClick={(event) => {
                          if (isGenerating) return;
                          if (hasGeneratedImage) {
                            event.stopPropagation();
                            setPreviewId(w.id || w.tempId);
                          } else {
                            handleGenerateWordImageClick(event, w);
                          }
                        }}
                        disabled={isGenerating}
                        className={`absolute top-1 right-1 w-6 h-6 rounded flex items-center justify-center transition-colors ${isGenerating ? 'opacity-70 cursor-wait' : 'hover:bg-dark-charcoal/60'} ${hasGeneratedImage ? 'text-electric-green' : 'text-yellow-400'}`}
                        title={isGenerating ? tr('Generating…', '生成中…') : hasGeneratedImage ? tr('View picture', '点击查看大图') : tr('Generate picture', '未生成，点击立即生成')}
                      >
                        <span className={`material-symbols-outlined text-sm ${isGenerating ? 'animate-spin' : ''}`}>{isGenerating ? 'sync' : 'image'}</span>
                      </button>
                      );
                    })()}
                    <div className="flex items-center gap-2 overflow-hidden flex-1">
                        <button data-ui-sound="off"
                            onClick={(event) => {
                              event.stopPropagation();
                              void playWordAudio(w.text, w.language, (w.id && savedById.get(w.id)?.audio_url) || w.audioUrl);
                            }}
                            className={`w-8 h-8 rounded-full flex items-center justify-center hover:bg-electric-blue hover:text-charcoal transition-colors ${playingAudio === w.text ? 'text-electric-green animate-pulse' : 'text-text-dark'}`}
                        >
                            <span className="material-symbols-outlined text-lg">volume_up</span>
                        </button>
                        <div className="min-w-0 flex-1 text-left">
                          <span className="block truncate font-mono text-electric-blue">{w.text}</span>
                          {savedFamily(w) && <span className="block text-[11px] text-amber-200 truncate">{tr('Family', '词族')} · {savedFamily(w)?.headword}</span>}
                          <span className={`mt-1 block text-[10px] font-mono uppercase tracking-[0.1em] ${normalizeChineseMeaning(w.meaning_options?.find(option => option.key === w.selected_meaning_key)?.meaningZh) || normalizeChineseMeaning(w.definition_cn) ? 'text-text-dark' : 'text-amber-300'}`}>
                            {normalizeChineseMeaning(w.meaning_options?.find(option => option.key === w.selected_meaning_key)?.meaningZh) || normalizeChineseMeaning(w.definition_cn)
                              ? tr('Flip to see the meaning', '点击翻面看中文')
                              : tr('Use pencil to add meaning', '点铅笔填写中文释义')}
                          </span>
                        </div>
                    </div>
                    <button
                        data-ui-sound="off"
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          meaningEditButtonRef.current = event.currentTarget;
                          setPendingMeaningSelection({ text: w.text, editingTempId: w.tempId, initialDrafts: manualMeaningDrafts(w) });
                        }}
                        onKeyDown={event => event.stopPropagation()}
                        className="ml-1 w-8 h-8 rounded-lg flex items-center justify-center text-text-dark hover:bg-electric-blue hover:text-charcoal transition-colors"
                        title={tr('Edit Chinese meaning', '编辑中文释义')}
                        aria-label={tr(`Edit Chinese meaning for ${w.text}`, `编辑 ${w.text} 的中文释义`)}
                    >
                        <span className="material-symbols-outlined text-sm">edit</span>
                    </button>
                    <button 
                        onClick={(event) => {
                          event.stopPropagation();
                          setWordToDelete(w);
                        }}
                        className="ml-2 w-8 h-8 rounded-lg flex items-center justify-center text-text-dark hover:bg-red-500 hover:text-white transition-colors"
                        title={tr("Remove word", "移除单词")}
                    >
                        <span className="material-symbols-outlined text-sm">close</span>
                    </button>
                  </div>
                }
              />
            ))}
          </div>
        )}
      </div>
      
      <div className="flex flex-col items-center gap-4 pt-4 pb-8">
        {saveFailed && (
          <p id="session-save-error" className="sr-only">
            {tr('Keep this page open. Check your connection or device storage, then retry.', '请保留本页，检查网络或设备存储后重试。')}
          </p>
        )}
        <button
            ref={saveButtonRef}
            aria-describedby={saveFailed ? 'session-save-error' : undefined}
            onClick={handleSubmitSession}
            disabled={unfinishedEntry || currentWords.length === 0 || !!targetWord || !!pendingMeaningSelection || !!familyQueue}
            className={`w-full max-w-md py-6 rounded-2xl font-headline text-3xl transition-all transform hover:-translate-y-1 hover:shadow-2xl flex items-center justify-center gap-3 disabled:opacity-50 disabled:transform-none bg-mid-charcoal text-text-light hover:bg-electric-green hover:text-charcoal border-2 border-transparent hover:border-white`}
        >
            <span className="material-symbols-outlined text-4xl">check_circle</span>
            {unfinishedEntry || targetWord || familyQueue ? <HoverTranslationText text="FINISH WORD FIRST" translation="请先完成当前单词" /> : pendingMeaningSelection ? <HoverTranslationText text="SELECT MEANING FIRST" translation="请先选择释义" /> : saveFailed ? tr('RETRY SAVE', '重新保存') : (initialWords.length > 0 ? <HoverTranslationText text="UPDATE SESSION" translation="更新本次批次" /> : <HoverTranslationText text="FINISH & SAVE" translation="完成并保存" />)}
        </button>
      </div>

      {pendingMeaningSelection && (
        <ManualMeaningDialog
          word={pendingMeaningSelection.text}
          initialDrafts={pendingMeaningSelection.initialDrafts}
          onConfirm={confirmMeaningSelection}
          continuesWithPronunciation={!pendingMeaningSelection.editingTempId && !!familyQueue && familyQueue.index + 1 < familyQueue.forms.length}
          familyRole={familyQueue && !pendingMeaningSelection.editingTempId ? rolesOf(familyQueue.family, pendingMeaningSelection.text, isZh) : undefined}
          onCancel={pendingMeaningSelection.editingTempId ? closeMeaningEditor : familyQueue ? stopFamilyDrill : undefined}
        />
      )}

      {/* Word Delete Confirmation Modal */}
      {wordToDelete && (
        <div data-ui-sound="backdrop"
            className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[80] flex items-center justify-center p-6 animate-in fade-in duration-300"
            onClick={(e) => {
                console.log("🎯 Backdrop clicked", e.target);
                // 只在点击背景时关闭，不影响内部点击
                if (e.target === e.currentTarget) {
                    setWordToDelete(null);
                }
            }}
        >
            <div 
                className="bg-light-charcoal border border-red-500/50 rounded-3xl p-8 max-w-[400px] w-full shadow-[0_0_30px_rgba(239,68,68,0.2)] scale-in-center"
                onClick={(e) => {
                    console.log("📦 Modal content clicked", e.target);
                    e.stopPropagation(); // 阻止冒泡到背景
                }}
            >
                <h3 className="text-xl font-headline text-white mb-2"><HoverTranslationText text="REMOVE WORD?" translation="要移除这个单词吗？" /></h3>
                <p className="text-text-dark mb-6 text-sm">
                    {tr('Remove', '确定移除')} <span className="text-electric-blue font-bold">"{wordToDelete.text}"</span>{tr('?', '？')}
                    {wordToDelete.id && tr(' This permanently deletes it from your library.', ' 这会将其从单词库中永久删除。')}
                </p>
                <div className="flex gap-4">
                    <button 
                        onClick={() => {
                            console.log("❌ Cancel delete clicked");
                            setWordToDelete(null);
                        }}
                        className="flex-1 py-3 rounded-xl bg-dark-charcoal text-text-light hover:bg-white hover:text-charcoal transition-colors font-mono text-xs uppercase"
                        type="button"
                    >
                        <HoverTranslationText text="Cancel" translation="取消" />
                    </button>
                    <button 
                        onClick={(e) => {
                            console.log("🔴 DELETE button clicked", e);
                            console.log("🔴 Event target:", e.target);
                            console.log("🔴 Event currentTarget:", e.currentTarget);
                            confirmDelete();
                        }}
                        onMouseDown={() => console.log("🖱️ DELETE button mousedown")}
                        onMouseEnter={() => console.log("🖱️ DELETE button hover")}
                        className="flex-1 py-3 rounded-xl bg-red-500 text-white hover:bg-red-600 transition-colors font-headline tracking-wider text-sm shadow-lg"
                        type="button"
                    >
                        <HoverTranslationText text="DELETE" translation="删除" />
                    </button>
                </div>
            </div>
        </div>
      )}

      {/* Unsaved Changes Warning Modal */}
      {showUnsavedWarning && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[70] flex items-center justify-center p-6 animate-in fade-in duration-300">
            <div className="bg-light-charcoal border border-electric-blue/50 rounded-3xl p-8 max-w-[500px] w-full shadow-[0_0_30px_rgba(0,240,255,0.2)] scale-in-center">
                <div className="flex items-center gap-3 mb-4">
                    <span className="material-symbols-outlined text-4xl text-electric-blue">warning</span>
                    <h3 className="text-2xl font-headline text-white tracking-tight"><HoverTranslationText text="UNSAVED CHANGES" translation="未保存的更改" /></h3>
                </div>
                
                <p className="text-text-light mb-2 text-sm leading-relaxed">
                    {tr("You have unsaved changes in this session. What would you like to do?", "本批次有尚未保存的更改，请选择后续操作。")}
                </p>
                <p className="text-text-dark font-mono text-xs mb-8 p-4 bg-dark-charcoal rounded-xl border border-mid-charcoal">
                    {currentWords.filter(w => !w.id).length > 0 && tr(`${currentWords.filter(w => !w.id).length} new word(s) added. `, `新增 ${currentWords.filter(w => !w.id).length} 个单词。`)}
                    {(initialWords.length - currentWords.filter(w => w.id).length) > 0 && tr(`${initialWords.length - currentWords.filter(w => w.id).length} word(s) removed.`, `移除 ${initialWords.length - currentWords.filter(w => w.id).length} 个单词。`)}
                </p>
                
                <div className="grid gap-3">
                    <button 
                        onClick={async () => {
                            setShowUnsavedWarning(false);
                            await handleSubmitSession();
                        }}
                        disabled={unfinishedEntry || !!targetWord || !!familyQueue || !!pendingMeaningSelection}
                        className="w-full py-4 rounded-xl bg-electric-green text-charcoal hover:bg-white transition-all font-headline tracking-wider text-lg shadow-lg disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                    >
                        <span className="material-symbols-outlined">save</span>
                        {unfinishedEntry || targetWord || familyQueue ? <HoverTranslationText text="FINISH WORD FIRST" translation="请先完成当前单词" /> : pendingMeaningSelection ? <HoverTranslationText text="SELECT MEANING FIRST" translation="请先选择释义" /> : <HoverTranslationText text="SAVE & UPDATE" translation="保存并更新" />}
                    </button>
                    <button 
                        onClick={() => {
                            setShowUnsavedWarning(false);
                            onCancel();
                        }}
                        className="w-full py-4 rounded-xl bg-red-500 text-white hover:bg-red-600 transition-all font-headline tracking-wider shadow-lg"
                    >
                        <HoverTranslationText text="DISCARD CHANGES" translation="放弃更改" />
                    </button>
                    <button 
                        onClick={() => setShowUnsavedWarning(false)}
                        className="w-full py-3 rounded-xl bg-mid-charcoal text-text-light hover:bg-white hover:text-charcoal transition-colors font-mono text-xs uppercase tracking-widest"
                    >
                        {tr("CANCEL (KEEP EDITING)", "取消（继续编辑）")}
                    </button>
                </div>
            </div>
        </div>
      )}
    </div>
  );
};

// --- Test Mode Component ---
const TestMode: React.FC<{ 
  allWords: WordEntry[];
  allSessions: InputSession[];
  initialSessionIds: string[];
  initialWordIds?: string[];
  onComplete: (results: { id: string; correct: boolean }[]) => void;
  onCancel: () => void;
}> = ({ allWords, initialSessionIds, initialWordIds, onComplete, onCancel }) => {
  const { isZh } = useLanguage();
  const tr = (en: string, zh: string) => isZh ? zh : en;
  const t = useT();
  const [queue, setQueue] = useState<WordEntry[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [inputValue, setInputValue] = useState('');
  const [feedback, setFeedback] = useState<'NONE' | 'CORRECT' | 'WRONG'>('NONE');
  const [results, setResults] = useState<{ id: string; correct: boolean }[]>([]);
  const [isFinished, setIsFinished] = useState(false);
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);

  useEffect(() => {
    let selected: WordEntry[] = [];
    if (initialWordIds && initialWordIds.length > 0) {
      selected = allWords.filter(w => initialWordIds.includes(w.id));
    } else if (initialSessionIds.length > 0) {
      selected = allWords.filter(w => initialSessionIds.includes(w.sessionId));
    } else {
        selected = [];
    }

    const shuffled = [...selected];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    setQueue(shuffled);
  }, [initialSessionIds, initialWordIds, allWords]);

  const currentWord = queue[currentIndex];

  const handlePlayAudio = async () => {
      if (!currentWord || isPlayingAudio) return;
      setIsPlayingAudio(true);
      try {
          const audio = await aiService.generateSpeech(currentWord.text);
          if (audio) {
              if (typeof audio === 'string') {
                  const u = new SpeechSynthesisUtterance(audio);
                  window.speechSynthesis.speak(u);
              } else {
                  const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
                  const source = ctx.createBufferSource();
                  source.buffer = audio;
                  source.connect(ctx.destination);
                  source.start(0);
              }
          }
      } catch (e) {
          console.error("Audio playback error", e);
      } finally {
          setIsPlayingAudio(false);
      }
  };

  const checkAnswer = () => {
      if (!currentWord) return;
      const normalizedInput = inputValue.trim().toLowerCase();
      const normalizedTarget = currentWord.text.trim().toLowerCase();

      if (normalizedInput === normalizedTarget) {
          setFeedback('CORRECT');
          playDing();
      } else {
          setFeedback('WRONG');
          playBuzzer();
      }
  };

  const handleNext = (success: boolean) => {
      const newResults = [...results, { id: currentWord.id, correct: success }];
      setResults(newResults);
      
      if (currentIndex >= queue.length - 1) {
          setIsFinished(true);
      } else {
          setCurrentIndex(prev => prev + 1);
          setInputValue('');
          setFeedback('NONE');
      }
  };

  useEffect(() => {
      if (feedback === 'CORRECT') {
          const t = setTimeout(() => {
              handleNext(true);
          }, 1500);
          return () => clearTimeout(t);
      }
  }, [feedback]);

  useEffect(() => {
      if (currentWord && feedback === 'NONE' && !isFinished) {
          const t = setTimeout(() => handlePlayAudio(), 500);
          return () => clearTimeout(t);
      }
  }, [currentWord, feedback, isFinished]);


  if (queue.length === 0) {
      return (
          <div className="flex flex-col items-center justify-center min-h-[50vh] text-text-dark">
              <span className="material-symbols-outlined text-4xl mb-4 animate-spin">sync</span>
              <p>{tr("Preparing neural pathways...", "正在准备测验…")}</p>
          </div>
      );
  }

  if (isFinished) {
      const correctCount = results.filter(r => r.correct).length;
      const isPerfect = correctCount === queue.length;

      return (
          <div className="flex flex-col items-center justify-center min-h-[60vh] animate-in zoom-in duration-500">
              {isPerfect && <Confetti />}
              <h2 className="font-headline text-6xl text-white mb-4">{tr("SESSION COMPLETE", "测验完成")}</h2>
              <div className="text-9xl font-mono text-electric-blue mb-8 drop-shadow-[0_0_15px_rgba(0,240,255,0.5)]">
                  {Math.round((correctCount / queue.length) * 100)}%
              </div>
              <p className="text-text-dark mb-8 text-xl">
                  {t.correctOutOf(correctCount, queue.length)}
              </p>
              <button 
                  onClick={() => onComplete(results)}
                  className="px-10 py-4 bg-mid-charcoal hover:bg-electric-green hover:text-charcoal text-white rounded-xl font-headline text-2xl transition-all"
              >
                  {t.returnToDashboard}
              </button>
          </div>
      );
  }

  return (
      <div className="max-w-3xl mx-auto py-8 px-4 flex flex-col items-center gap-8 relative">
          <div className="w-full flex items-center gap-4">
              <button onClick={onCancel} className="p-2 rounded-full hover:bg-mid-charcoal text-text-dark transition-colors">
                  <span className="material-symbols-outlined">close</span>
              </button>
              <div className="flex-1 h-2 bg-mid-charcoal rounded-full overflow-hidden">
                  <div 
                    className="h-full bg-electric-blue transition-all duration-500"
                    style={{ width: `${(currentIndex / queue.length) * 100}%` }}
                  ></div>
              </div>
              <span className="font-mono text-xs text-text-dark">{currentIndex + 1}/{queue.length}</span>
          </div>

          <div className="w-full bg-light-charcoal rounded-3xl border border-mid-charcoal p-8 shadow-2xl flex flex-col items-center gap-8 relative overflow-hidden">
             <div className="relative w-full aspect-video bg-dark-charcoal rounded-2xl overflow-hidden group border border-mid-charcoal">
                 {currentWord.image_url ? (
                     <img 
                        src={currentWord.image_url} 
                        className={`w-full h-full object-cover transition-all duration-700 ${feedback === 'WRONG' ? 'blur-0' : 'blur-lg group-hover:blur-md'}`}
                        alt={tr("Hint", "提示图片")}
                     />
                 ) : (
                     <div className="w-full h-full flex items-center justify-center opacity-20">
                         <span className="material-symbols-outlined text-6xl">image</span>
                     </div>
                 )}
                 
                 <div className="absolute inset-0 flex items-center justify-center">
                      <button data-ui-sound="off"
                          onClick={handlePlayAudio}
                          className="p-6 bg-black/40 hover:bg-electric-blue hover:text-charcoal backdrop-blur-sm rounded-full border border-white/20 transition-all transform hover:scale-110 text-white"
                      >
                          <span className="material-symbols-outlined text-5xl">{isPlayingAudio ? 'volume_up' : 'play_arrow'}</span>
                      </button>
                 </div>
             </div>

             <div className="w-full relative min-h-[150px] flex items-center justify-center">
                 {feedback === 'WRONG' ? (
                     <div className="text-center animate-in fade-in slide-in-from-bottom-4 w-full">
                         <p className="text-red-400 font-mono text-sm uppercase mb-2">{tr("Correction", "正确答案")}</p>
                         <h3 className="text-4xl md:text-5xl font-serif text-white mb-6 tracking-wide">{currentWord.text}</h3>
                         <button 
                            onClick={() => handleNext(false)}
                            className="px-8 py-3 bg-mid-charcoal border border-mid-charcoal hover:border-text-light text-white rounded-xl transition-all"
                         >
                             {tr("Got it", "记住了")}
                         </button>
                     </div>
                 ) : feedback === 'CORRECT' ? (
                     <div className="text-center animate-in zoom-in duration-300">
                         <span className="material-symbols-outlined text-8xl text-electric-green mb-2">check_circle</span>
                         <h3 className="text-2xl font-headline text-white">{tr("CORRECT", "答对了")}</h3>
                     </div>
                 ) : (
                     <LargeWordInput 
                        value={inputValue}
                        onChange={setInputValue}
                        onEnter={checkAnswer}
                        placeholder={tr("Type word...", "输入单词…")}
                     />
                 )}
             </div>

             {feedback === 'NONE' && (
                 <button data-ui-sound="off"
                    onClick={checkAnswer}
                    disabled={!inputValue.trim()}
                    className="px-12 py-4 bg-electric-blue text-charcoal font-headline text-2xl rounded-xl hover:bg-white transition-all transform active:scale-95 disabled:opacity-50 disabled:transform-none"
                 >
                     {tr("CHECK", "检查答案")}
                 </button>
             )}
          </div>
      </div>
  );
};

export default App;
