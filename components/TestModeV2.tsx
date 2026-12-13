import { useLocalMonsterDay } from '../hooks/useLocalMonsterDay';
import './TestModeV2.css';
import { DailyCompanion } from './DailyCompanion';
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { WordEntry, InputSession, CompletedTestSummary } from '../types';
import { updateWordStatusV2 } from '../services/dataService';
import { supabase } from '../lib/supabaseClient'; // Adjusted import for supabase
import { playWordAudio as playWordAudioService, preloadWordAudio } from '../services/dictionaryService';
import { stopCurrentAudio as stopPronunciationAudio, clearAudioCache } from '../services/pronunciationService';
import { playDing, playBuzzer, playCheer } from '../utils/audioFeedback';
import { adaptiveWordSelector, type SmartTestQueueSummary } from '../services/adaptiveWordSelector';
import { updateReviewState, getReviewSchedule } from '../services/reviewScheduler';
import { LargeWordInput } from './LargeWordInput';
import { Confetti } from './Confetti';
import { MeaningFlipCard } from './MeaningFlipCard';
import { FamilySummary } from './FamilySummary';
import { HoverTranslationText } from './HoverTranslationText';
import { useLanguage } from '../contexts/LanguageContext';
import { chineseWordMeaning, wordMeaningForLanguage } from '../utils/wordMeaningLocale';
import { normalizeChineseMeaning } from '../utils/chineseMeaning';
import { useT } from '../hooks/useT';
import { forEachWithConcurrency, latestTestWordMeaning, preloadHintImage } from '../services/testPreparation';
import { WORD_LEARNING_CONFIG } from '../config/wordLearningConfig';
import type { LearningResult } from '../services/learningRecordStore';

interface TestModeV2Props {
  allWords: WordEntry[];
  sessions: InputSession[]; // Added sessions prop
  initialSessionIds: string[];
  initialWordIds?: string[];
  onComplete: (summary: CompletedTestSummary) => void | Promise<void>;
  onSaveComplete?: (summary: CompletedTestSummary) => Promise<void>;
  onCancel: () => void;
  onUpdateWord?: (id: string, updates: Partial<WordEntry>, attempt: { result: LearningResult; eventId: string; occurredAt: number; submitted: boolean; usedDefinition: boolean }) => void;
}

type TestPhase = 'TESTING' | 'REVIEW_SUMMARY' | 'REVIEW_DRILL' | 'REVIEW_CONFIRM' | 'REVIEW_INSTANT_TEST' | 'FINAL_RESULT';

type ReviewReason = 'revealed' | 'unmastered_hint' | 'both';

interface TestWordResult {
        id: string;
        correct: boolean;
        score: number;
    timeSpentMs: number;
    averageCharsPerMinute: number;
        hasUsedHint: boolean;
        hintWrongAttempts: number;
    hintLetterTrialCount: number;
        standardWrongAttempts: number;
    wasRevealed: boolean;
        isUnmasteredByHint: boolean;
        needsReview: boolean;
}

interface ReviewItem {
        id: string;
        reviewReason: ReviewReason;
}

const HINT_UNMASTERED_THRESHOLD = 3;
const REVIEW_REQUIRED_REPETITIONS = 2;

const SMART_SELECTION_LABELS = {
    newCount: { en: 'New words', zh: '新词' },
    mistakeCount: { en: 'Mistake-prone', zh: '易错词' },
    hardCount: { en: 'Difficult', zh: '难词' },
    dueCount: { en: 'Due reviews', zh: '到期复习词' },
} satisfies Record<keyof SmartTestQueueSummary, { en: string; zh: string }>;

function SmartSelectionOverview({ summary, isZh }: { summary: SmartTestQueueSummary; isZh: boolean }) {
    return (
        <section aria-labelledby="smart-selection-title" className="mb-5 rounded-xl border border-electric-blue/25 bg-electric-blue/[0.04] px-3 py-3">
            <h3 id="smart-selection-title" className="mb-2 flex items-center justify-center gap-2 text-sm font-semibold text-electric-blue">
                <span className="size-1.5 shrink-0 rounded-full bg-electric-blue" aria-hidden="true" />
                {isZh ? 'Smart 模式已开启' : 'Smart mode on'}
            </h3>
            <dl className="grid grid-cols-4 divide-x divide-white/10" aria-live="polite" aria-atomic="true">
                {(Object.keys(SMART_SELECTION_LABELS) as (keyof SmartTestQueueSummary)[]).map(key => (
                    <div key={key} className="flex flex-col items-center gap-1 px-1">
                        <dt className="order-2 text-[11px] leading-tight text-gray-300">{SMART_SELECTION_LABELS[key][isZh ? 'zh' : 'en']}</dt>
                        <dd className="font-mono text-xl font-bold leading-none tabular-nums text-white">{summary[key]}</dd>
                    </div>
                ))}
            </dl>
            <p className="mt-2 text-[11px] text-gray-400">{isZh ? '同一单词可计入多项。' : 'A word can count in more than one category.'}</p>
        </section>
    );
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const formatDurationCompact = (durationMs: number) => {
    if (durationMs <= 0) return '0.0s';
    if (durationMs < 10000) return `${(durationMs / 1000).toFixed(1)}s`;

    const totalSeconds = Math.round(durationMs / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;

    if (minutes === 0) return `${seconds}s`;
    return `${minutes}m ${seconds}s`;
};

const calculateAverageCharsPerMinute = (wordText: string, durationMs: number) => {
    if (durationMs <= 0) return 0;
    return Math.round((wordText.length * 60000) / durationMs);
};

const getTypingFlowMetrics = (liveCharsPerMinute: number) => {
    const normalizedSpeed = clamp(
        liveCharsPerMinute / (WORD_LEARNING_CONFIG.scoring.timing.idealCharsPerSecond * 60),
        0,
        1
    );

    return {
        normalizedSpeed,
        glowStrength: 0.35 + (normalizedSpeed * 0.55),
        litLedCount: Math.min(10, Math.max(0, Math.ceil(normalizedSpeed * 10))),
    };
};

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

const getReviewReasonLabel = (reason: ReviewReason, isZh: boolean) => {
    switch (reason) {
        case 'both':
            return isZh ? '已查看答案 + 提示试错过多' : 'Answer revealed + too many hint attempts';
        case 'revealed':
            return isZh ? '已查看答案' : 'Answer revealed';
        case 'unmastered_hint':
        default:
            return isZh ? '提示试错过多' : 'Too many hint attempts';
    }
};

const getReviewReasonBadge = (reason: ReviewReason, t: { reviewReasonBoth: string; reviewReasonReveal: string; reviewReasonHint: string }) => {
    switch (reason) {
        case 'both':
            return t.reviewReasonBoth;
        case 'revealed':
            return t.reviewReasonReveal;
        case 'unmastered_hint':
        default:
            return t.reviewReasonHint;
    }
};

const SyncOverlay = ({ showForceExit, onForceExit }: { showForceExit: boolean, onForceExit: () => void }) => {
    const t = useT();
    return (
    <div className="fixed inset-0 z-[100] bg-black/90 flex flex-col items-center justify-center p-8 text-center animate-in fade-in duration-300">
        <div className="w-16 h-16 border-4 border-blue-500 border-t-transparent rounded-full animate-spin mb-6"></div>
        <h3 className="text-2xl font-headline text-white mb-2 tracking-widest uppercase">{t.syncingNeuralDatabase}</h3>
        <p className="text-gray-500 font-mono text-sm mb-8">{t.syncingPleaseWait}</p>
        
        {showForceExit && (
            <button 
                onClick={onForceExit}
                className="text-red-500 text-xs font-mono border-b border-red-500/30 pb-1 hover:text-red-400 hover:border-red-400 transition-colors cursor-pointer uppercase tracking-widest"
            >
                {t.forceExit}
            </button>
        )}
    </div>
    );
};

const HistoryCard = ({ result, word }: { result: TestWordResult, word: WordEntry }) => {
    const t = useT();
    let bgColor = 'bg-red-500/20 border-red-500/50 text-red-400';
    let statusIcon = 'close';

    if (result.score >= 3) {
        bgColor = 'bg-green-500/20 border-green-500/50 text-green-400';
        statusIcon = 'check';
    } else if (result.score > 0) { // Included 2.4 (Hint)
        bgColor = 'bg-yellow-500/20 border-yellow-500/50 text-yellow-400';
        statusIcon = 'lightbulb';
    }

    return (
        <MeaningFlipCard
            wordText={word.text}
            meaning={word.definition_cn}
            definitionEn={word.definition_en}
            meaningOptions={word.meaning_options}
            selectedMeaningKey={word.selected_meaning_key}
            className="min-h-[88px] w-full sm:w-[220px]"
            frontClassName="rounded-xl"
            backClassName={`rounded-xl border p-3 ${bgColor}`}
            front={
                <div className={`flex h-full items-center gap-3 rounded-xl border p-3 backdrop-blur-md transition-all animate-in slide-in-from-right-4 duration-500 ${bgColor}`}>
                    <span className="material-symbols-outlined text-sm">{statusIcon}</span>
                    <div className="flex flex-col min-w-0">
                        <span className="font-bold text-sm tracking-wide text-white truncate">{word.text}</span>
                        <span className="text-[10px] font-mono opacity-80">
                            {result.score.toFixed(1)} <HoverTranslationText text="pts ·" translation="分 ·" /> {formatDurationCompact(result.timeSpentMs)} · {Math.round(result.averageCharsPerMinute / 5) || 0} <HoverTranslationText text="WPM" translation="词/分钟" />
                        </span>
                    </div>
                </div>
            }
        />
    );
};

const TestModeV2: React.FC<TestModeV2Props> = ({ 
  allWords, 
  initialSessionIds, 
  initialWordIds, 
  onComplete,
  onSaveComplete,
  onCancel,
  onUpdateWord
}) => {
    const t = useT();
    const { isZh } = useLanguage();
  const companionDay = useLocalMonsterDay();
  const [phase, setPhase] = useState<TestPhase>('TESTING');
  const [coverage, setCoverage] = useState(100);
  const [tempCoverage, setTempCoverage] = useState(100);
  const [isSelectionConfirmed, setIsSelectionConfirmed] = useState(false);
  const [isStarted, setIsStarted] = useState(false);
  const [smartSelectionEnabled] = useState(() => {
    try { return localStorage.getItem('vibe_ai_selection') !== 'false'; }
    catch { return true; }
  });
  const availablePool = useMemo(() => {
    if (isStarted) return [];
    const wordIds = new Set(initialWordIds);
    const sessionIds = new Set(initialSessionIds);
    const scopedWords = allWords.filter(word => wordIds.size ? wordIds.has(word.id) : sessionIds.has(word.sessionId));
    return adaptiveWordSelector.rankCandidates(scopedWords).map(({ word }) => word);
  }, [allWords, initialSessionIds, initialWordIds, isStarted]);
  const previewCount = availablePool.length ? Math.max(1, Math.round((availablePool.length * tempCoverage) / 100)) : 0;
  const targetCount = isSelectionConfirmed && availablePool.length
    ? Math.max(1, Math.round((availablePool.length * coverage) / 100))
    : previewCount;
  const smartPlan = useMemo(() => smartSelectionEnabled && !isStarted
    ? adaptiveWordSelector.planSmartTestQueue(availablePool, targetCount)
    : null, [availablePool, isStarted, smartSelectionEnabled, targetCount]);
  const confirmCoverage = () => {
    setCoverage(tempCoverage);
    setIsSelectionConfirmed(true);
  };
  const [queue, setQueue] = useState<WordEntry[]>([]);
  const queueMatchesPlan = useMemo(() => queue.length === targetCount
    && (!smartPlan || smartPlan.words.every((word, index) => word.id === queue[index]?.id)), [queue, smartPlan, targetCount]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [inputValue, setInputValue] = useState('');
  const [feedback, setFeedback] = useState<'NONE' | 'CORRECT' | 'WRONG'>('NONE');
  const [hintLevel, setHintLevel] = useState(0); // 0: Audio, 1: Letter Blocks, 2: Image + Meaning
    const [showChineseHint, setShowChineseHint] = useState(false);
  const [isRevealed, setIsRevealed] = useState(false);
    const [sessionStartTime, setSessionStartTime] = useState<number>(0);
    const roundIdRef = useRef(crypto.randomUUID());
    const completedAtRef = useRef<number | null>(null);
    const savedCompletionAttemptRef = useRef<string | null>(null);
    const [completionSaveError, setCompletionSaveError] = useState(false);
    const attemptTimesRef = useRef(new Map<string, number>());
    const recordedAttemptsRef = useRef(new Set<string>());
    const lastSubmissionKey = useRef('');
    const lastDefinitionKey = useRef('');
    const [currentWordStartTime, setCurrentWordStartTime] = useState<number>(0);
    const [completedSessionTimeMs, setCompletedSessionTimeMs] = useState<number>(0);
    const [currentWordElapsedMs, setCurrentWordElapsedMs] = useState<number>(0);
    const [lastCompletedWordDurationMs, setLastCompletedWordDurationMs] = useState<number | null>(null);
    const [liveCharsPerMinute, setLiveCharsPerMinute] = useState(0);
  
  // Updated Results State
    const [results, setResults] = useState<TestWordResult[]>([]);
    const [reviewQueue, setReviewQueue] = useState<ReviewItem[]>([]);
    const [reviewIndex, setReviewIndex] = useState(0);
    const [reviewInputValue, setReviewInputValue] = useState('');
    const [reviewDrillProgress, setReviewDrillProgress] = useState(0);
    const [reviewFeedback, setReviewFeedback] = useState<'idle' | 'correct' | 'wrong'>('idle');
  
  // New Logic States
  const [currentAttempts, setCurrentAttempts] = useState(0);
  const [hasUsedHint, setHasUsedHint] = useState(false);
  const [hintAttempts, setHintAttempts] = useState(0);  // Hint模式下的错误次数
    const [hintLetterTrialCount, setHintLetterTrialCount] = useState(0); // Hint模式下按字母位置累计试错次数
  
  // Exit/Sync States
  const [isSyncing, setIsSyncing] = useState(false);
  const [showForceExit, setShowForceExit] = useState(false);
  
  const [isFinished, setIsFinished] = useState(false);
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [showConfetti, setShowConfetti] = useState(false);
  const [confettiConfig, setConfettiConfig] = useState<{title?: string, subtitle?: string, variant?: 'green' | 'blue' | 'purple', showParticles?: boolean}>({});
  const [streak, setStreak] = useState(0);
  const [isOptimizing, setIsOptimizing] = useState(false);
  const [notification, setNotification] = useState<{word: string, type: 'info' | 'error' | 'success'} | null>(null);

  // Loading States & Refs
  const [loadingProgress, setLoadingProgress] = useState({ current: 0, total: 0 });
  const [isResourcesLoaded, setIsResourcesLoaded] = useState(false);
  const [isRetryingAudio, setIsRetryingAudio] = useState(false);
  const [missingResources, setMissingResources] = useState<{images: number, audio: number}>({ images: 0, audio: 0 });
  const resourceCacheRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  // word.id set of words whose pronunciation failed to preload (drives strict START gate + retry)
  const failedAudioRef = useRef<Set<string>>(new Set());
  const preparationRef = useRef<AbortController | null>(null);
  // Per-resource preload progress for the detailed Loading bar (audio X/Y · images X/Y)
  const [resourceProgress, setResourceProgress] = useState({ audioReady: 0, audioTotal: 0, imagesReady: 0, imagesTotal: 0 });
  const objectUrlsRef = useRef<string[]>([]);
  const isMountedRef = useRef(true);
  const syncTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Mirror the queue into a ref so async loops (preload, retry) can read the
  // latest words WITHOUT depending on the `queue` array reference. The parent
  // hands us a brand-new `allWords` array (and thus a new `queue`) whenever it
  // re-renders words — e.g. every time background image generation completes for
  // a newly-added word. Depending on that reference restarted the preload loop
  // and reset progress to 0, causing the loading bar to flicker.
  const queueRef = useRef<WordEntry[]>(queue);
  queueRef.current = queue;

  // Content signature of the selected word set. This is what the preload effect
  // depends on instead of `queue`: it only changes when the actual selection
  // changes, never when the array merely gets a new reference with the same ids.
  const queueSignature = useMemo(
    () => queue.map((w) => w.id).slice().sort().join('|'),
    [queue]
  );

  // Lifecycle
  useEffect(() => {
    isMountedRef.current = true;
    return () => { isMountedRef.current = false; };
  }, []);

  // Milestone tracking settings
  const milestonesReached = useRef<Set<string>>(new Set());
  const nextTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Time tracking
  const [elapsedTime, setElapsedTime] = useState(0);
  const timerRef = useRef<NodeJS.Timeout | null>(null);
    const typingEventsRef = useRef<number[]>([]);
    const resolvedWordDurationRef = useRef<number | null>(null);

  // Audio References
  const audioCtxRef = useRef<AudioContext | null>(null);
  const currentAudioSourceRef = useRef<AudioBufferSourceNode | HTMLAudioElement | null>(null);
  const activeWordIdRef = useRef<string | null>(null);
    const hintWrongLettersByPositionRef = useRef<Map<number, Set<string>>>(new Map());

  useEffect(() => {
    if (showConfetti) {
      const t = setTimeout(() => setShowConfetti(false), 5000);
      return () => clearTimeout(t);
    }
  }, [showConfetti]);

  useEffect(() => {
    // Regenerate queue when coverage is confirmed or updated, but only before starting
    if (isStarted || !isSelectionConfirmed) return;

    const generateQueue = () => {
        setIsOptimizing(true);

        let newQueue: WordEntry[];
        if (smartPlan) {
            console.log('🧠 [TestMode] Using Smart Selection (adaptive algorithm)...');
            newQueue = smartPlan.words;
        } else {
            // Random Selection: Shuffle and pick from available pool
            console.log('🎲 [TestMode] Using Random Selection...');
            const shuffled = [...availablePool].sort(() => Math.random() - 0.5);
            newQueue = shuffled.slice(0, Math.min(targetCount, shuffled.length));
        }

        console.log(`✓ Selected ${newQueue.length} words from ${availablePool.length} checked words (${coverage}% coverage)`);

        // Smart can reorder the same words as their learning state changes.
        // Resource preloading still uses the separate, order-independent signature.
        const currentIds = queueRef.current.map(word => word.id);
        const newIds = newQueue.map(word => word.id);
        if (!smartPlan) {
            currentIds.sort();
            newIds.sort();
        }
        if (newIds.length === currentIds.length && newIds.every((id, index) => id === currentIds[index])) {
            setIsOptimizing(false);
            return;
        }

        const currentIdSet = new Set(currentIds);
        if (newIds.length !== currentIds.length || newIds.some(id => !currentIdSet.has(id))) setIsResourcesLoaded(false);
        setQueue(newQueue);
        setIsOptimizing(false);
    };

    generateQueue();
  }, [availablePool, coverage, isStarted, isSelectionConfirmed, smartPlan, targetCount]);

  useEffect(() => {
    // Cleanup audio on unmount
    return () => {
        if (syncTimeoutRef.current) clearTimeout(syncTimeoutRef.current);
        activeWordIdRef.current = null;
        if (currentAudioSourceRef.current) {
            try {
                if (currentAudioSourceRef.current instanceof HTMLAudioElement) {
                    currentAudioSourceRef.current.pause();
                } else {
                    (currentAudioSourceRef.current as AudioBufferSourceNode).stop();
                }
            } catch (e) {}
        }
        window.speechSynthesis.cancel();
        clearAudioCache(); // Clear pronunciation service cache
    };
  }, []);

  // Re-attempt pronunciation preload for words still in failedAudioRef.
  // Used both for auto-retry (inside the preload effect) and the manual "retry" button.
  // Reads from queueRef (always fresh) and has no reactive deps, so this callback
  // keeps a stable identity forever — which lets the preload effect depend on it
  // without re-firing on queue reference churn.
  const retryFailedAudio = useCallback(async (rounds: number = 1): Promise<void> => {
    const controller = preparationRef.current;
    const isCurrent = () => isMountedRef.current && !!controller && !controller.signal.aborted
      && preparationRef.current === controller;
    if (!isCurrent() || failedAudioRef.current.size === 0) return;
    setIsRetryingAudio(true);
    try {
      for (let round = 0; round < rounds && isCurrent(); round++) {
        const failedWords = queueRef.current.filter(word => failedAudioRef.current.has(word.id));
        await forEachWithConcurrency(failedWords, 4, controller!.signal, async word => {
          const ok = await preloadWordAudio(word.text, word.language || 'en', 12000, word.audio_url);
          if (isCurrent() && ok && failedAudioRef.current.delete(word.id)) {
            setResourceProgress(progress => ({ ...progress, audioReady: progress.audioReady + 1 }));
          }
        });
        if (!isCurrent() || failedAudioRef.current.size === 0) break;
      }
    } finally {
      if (isCurrent()) {
        setIsRetryingAudio(false);
        setMissingResources(previous => ({ ...previous, audio: failedAudioRef.current.size }));
      }
    }
  }, []);

  useEffect(() => {
    const snapshot = queueRef.current;
    if (snapshot.length === 0) return;
    const controller = new AbortController();
    preparationRef.current = controller;
    const isCurrent = () => isMountedRef.current && !controller.signal.aborted
      && preparationRef.current === controller;

    setIsResourcesLoaded(false);
    setIsRetryingAudio(false);
    failedAudioRef.current = new Set();
    setLoadingProgress({ current: 0, total: snapshot.length });
    setMissingResources({ images: 0, audio: 0 });
    setResourceProgress({ audioReady: 0, audioTotal: snapshot.length, imagesReady: 0,
      imagesTotal: snapshot.filter(word => word.image_url).length });

    let completedAudio = 0;
    const loadAudio = async () => {
      await forEachWithConcurrency(snapshot, 4, controller.signal, async word => {
        let ready = false;
        try { ready = await preloadWordAudio(word.text, word.language || 'en', 12000, word.audio_url); }
        catch { /* Failed pronunciation remains behind the strict retry gate. */ }
        if (!isCurrent()) return;
        if (ready) setResourceProgress(progress => ({ ...progress, audioReady: progress.audioReady + 1 }));
        else failedAudioRef.current.add(word.id);
        completedAudio++;
        setLoadingProgress({ current: completedAudio, total: snapshot.length });
      });
      if (isCurrent() && failedAudioRef.current.size > 0) await retryFailedAudio(2);
      if (isCurrent()) {
        setMissingResources(previous => ({ ...previous, audio: failedAudioRef.current.size }));
        setIsResourcesLoaded(true);
      }
    };
    void loadAudio();
    void forEachWithConcurrency(snapshot.filter(word => word.image_url), 4, controller.signal, async word => {
      const ready = await preloadHintImage(word.image_url!, controller.signal);
      if (!isCurrent()) return;
      if (ready) setResourceProgress(progress => ({ ...progress, imagesReady: progress.imagesReady + 1 }));
      else setMissingResources(previous => ({ ...previous, images: previous.images + 1 }));
    });

    return () => {
      controller.abort();
      resourceCacheRef.current.forEach(audio => {
        try { audio.pause(); audio.removeAttribute('src'); audio.load(); } catch { /* Already released. */ }
      });
      resourceCacheRef.current.clear();
      objectUrlsRef.current.forEach(url => URL.revokeObjectURL(url));
      objectUrlsRef.current = [];
    };
  }, [queueSignature, retryFailedAudio]);

    useEffect(() => {
        if (!isStarted || isFinished || sessionStartTime === 0) return;

        const updateTimingState = () => {
                const now = Date.now();
                setElapsedTime(Math.floor((now - sessionStartTime) / 1000));

                if (phase === 'TESTING' && currentWordStartTime > 0 && feedback === 'NONE' && !isRevealed) {
                        setCurrentWordElapsedMs(now - currentWordStartTime);
                }

                const cutoff = now - WORD_LEARNING_CONFIG.scoring.timing.speedWindowMs;
                typingEventsRef.current = typingEventsRef.current.filter(timestamp => timestamp >= cutoff);

                const nextCharsPerMinute = typingEventsRef.current.length > 0
                        ? Math.round((typingEventsRef.current.length * 60000) / WORD_LEARNING_CONFIG.scoring.timing.speedWindowMs)
                        : 0;

                setLiveCharsPerMinute(nextCharsPerMinute);
        };

        updateTimingState();
        timerRef.current = setInterval(updateTimingState, 120);

        return () => {
                if (timerRef.current) clearInterval(timerRef.current);
        };
    }, [currentWordStartTime, feedback, isFinished, isRevealed, isStarted, phase, sessionStartTime]);

    const resetWordTimingState = useCallback((nextStartTime?: number) => {
        setCurrentWordStartTime(nextStartTime ?? 0);
        setCurrentWordElapsedMs(0);
        setLastCompletedWordDurationMs(null);
        setLiveCharsPerMinute(0);
        typingEventsRef.current = [];
        resolvedWordDurationRef.current = null;
    }, []);

    const beginWordTiming = useCallback(() => {
        const wordStart = Date.now();
        setCurrentWordStartTime(wordStart);
        setCurrentWordElapsedMs(0);
        setLastCompletedWordDurationMs(null);
        setLiveCharsPerMinute(0);
        typingEventsRef.current = [];
        resolvedWordDurationRef.current = null;
    }, []);

    const finalizeSession = useCallback(() => {
        completedAtRef.current ??= Date.now();
        const totalTimeMs = sessionStartTime > 0 ? Math.max(0, Date.now() - sessionStartTime) : 0;
        setCompletedSessionTimeMs(totalTimeMs);
        setElapsedTime(Math.floor(totalTimeMs / 1000));
        setPhase('FINAL_RESULT');
        setIsFinished(true);
    }, [sessionStartTime]);

    const buildCompletionSummary = useCallback((resultList: TestWordResult[]): CompletedTestSummary => {
        const rawPoints = resultList.reduce((sum, result) => sum + result.score, 0);
        const maxPoints = queue.length * WORD_LEARNING_CONFIG.scoring.fullScore;
        const totalTimeMs = completedSessionTimeMs > 0
                ? completedSessionTimeMs
                : sessionStartTime > 0
                        ? Math.max(0, Date.now() - sessionStartTime)
                        : 0;
        const totalChars = queue.reduce((sum, word) => sum + word.text.length, 0);
        const timeEfficiencyRatio = calculateTimeEfficiencyRatio(totalChars, queue.length, totalTimeMs);
        const timeBonusPoints = maxPoints * WORD_LEARNING_CONFIG.scoring.timeBonusWeight * timeEfficiencyRatio;
        const totalScore = (rawPoints * (1 - WORD_LEARNING_CONFIG.scoring.timeBonusWeight)) + timeBonusPoints;
        const durations = resultList.map(result => result.timeSpentMs).filter(duration => duration > 0);
        const averageWordTimeMs = durations.length > 0
                ? Math.round(durations.reduce((sum, duration) => sum + duration, 0) / durations.length)
                : 0;

        return {
                roundId: roundIdRef.current,
                occurredAt: completedAtRef.current ??= Date.now(),
                results: resultList.map(({ id, correct, score, timeSpentMs, averageCharsPerMinute }) => ({
                        id,
                        correct,
                        score,
                        timeSpentMs,
                        averageCharsPerMinute,
                })),
                totalTimeMs,
                rawPoints: Number(rawPoints.toFixed(2)),
                timeBonusPoints: Number(timeBonusPoints.toFixed(2)),
                totalScore: Number(totalScore.toFixed(2)),
                timeEfficiencyRatio: Number(timeEfficiencyRatio.toFixed(4)),
                averageWordTimeMs,
                fastestWordTimeMs: durations.length > 0 ? Math.min(...durations) : null,
                slowestWordTimeMs: durations.length > 0 ? Math.max(...durations) : null,
        };
    }, [completedSessionTimeMs, queue, sessionStartTime]);

    // Persist a finished round before the user navigates away or refreshes.
    useEffect(() => {
      if (phase !== 'FINAL_RESULT' || !onSaveComplete || savedCompletionAttemptRef.current === roundIdRef.current) return;
      savedCompletionAttemptRef.current = roundIdRef.current;
      let active = true;
      void onSaveComplete(buildCompletionSummary(results)).catch(error => {
        console.error('[TestComplete] Local save failed:', error);
        if (active) setCompletionSaveError(true);
      });
      return () => { active = false; };
    }, [phase, onSaveComplete, buildCompletionSummary, results]);


  const currentWord = queue[currentIndex];
    const currentReviewItem = reviewQueue[reviewIndex] || null;
    const currentReviewWord = currentReviewItem ? allWords.find(word => word.id === currentReviewItem.id) || queue.find(word => word.id === currentReviewItem.id) || null : null;
    const resetReviewState = useCallback(() => {
        setReviewInputValue('');
        setReviewDrillProgress(0);
        setReviewFeedback('idle');
    }, []);

    const buildReviewQueue = useCallback((resultList: TestWordResult[]): ReviewItem[] => {
        const reviewMap = new Map<string, ReviewItem>();

        resultList.forEach((result) => {
            if (!result.needsReview) return;

            const reviewReason: ReviewReason = result.wasRevealed && result.isUnmasteredByHint
                ? 'both'
                : result.wasRevealed
                    ? 'revealed'
                    : 'unmastered_hint';

            reviewMap.set(result.id, { id: result.id, reviewReason });
        });

        return Array.from(reviewMap.values());
    }, []);

    const startReviewFlow = useCallback((items: ReviewItem[]) => {
        console.log('🧠 [Review] Starting post-test review flow:', items);
        setReviewQueue(items);
        setReviewIndex(0);
        resetReviewState();
        setInputValue('');
        setFeedback('NONE');
        setIsRevealed(false);
        setIsFinished(false);
        setPhase('REVIEW_SUMMARY');
    }, [resetReviewState]);

    const finishReviewItem = useCallback(() => {
        if (reviewIndex >= reviewQueue.length - 1) {
            finalizeSession();
            return;
        }

        setReviewIndex(prev => prev + 1);
        resetReviewState();
        setPhase('REVIEW_DRILL');
    }, [finalizeSession, reviewIndex, reviewQueue.length, resetReviewState]);

  const stopAudio = useCallback(() => {
    // 1. Stop all cached audio elements to prevent overlaps during transitions
    resourceCacheRef.current.forEach(audio => {
        try {
            audio.pause();
            audio.currentTime = 0;
        } catch (e) { /* ignore */ }
    });

    // 2. Stop ad-hoc audio (TTS or non-cached)
    if (currentAudioSourceRef.current) {
        try {
            if (currentAudioSourceRef.current instanceof HTMLAudioElement) {
                currentAudioSourceRef.current.pause();
                currentAudioSourceRef.current.currentTime = 0;
            } else {
                (currentAudioSourceRef.current as AudioBufferSourceNode).stop();
            }
        } catch (e) {
            // Ignore errors if already stopped
        }
        currentAudioSourceRef.current = null;
    }

    // 3. Stop System TTS and new pronunciation service
    window.speechSynthesis.cancel();
    stopPronunciationAudio(); // Stop new pronunciation service audio
    setIsPlayingAudio(false);
  }, []);

    const registerHintLetterTrials = useCallback((previousValue: string, nextValue: string, targetWord: string) => {
        const normalizedTarget = targetWord.toLowerCase();
        const wrongLetterMap = hintWrongLettersByPositionRef.current;
        let totalTrials = 0;

        for (let index = 0; index < nextValue.length; index++) {
            const nextChar = nextValue[index]?.toLowerCase();
            const previousChar = previousValue[index]?.toLowerCase();

            if (!nextChar || nextChar === previousChar) continue;

            const targetChar = normalizedTarget[index];
            if (nextChar === targetChar) continue;

            const positionSet = wrongLetterMap.get(index) || new Set<string>();
            positionSet.add(nextChar);
            wrongLetterMap.set(index, positionSet);
        }

        wrongLetterMap.forEach((attempts) => {
            totalTrials += attempts.size;
        });

        setHintLetterTrialCount((previousCount) => {
            if (previousCount < HINT_UNMASTERED_THRESHOLD && totalTrials >= HINT_UNMASTERED_THRESHOLD) {
                setNotification({
                    word: targetWord,
                    type: 'info'
                });
            }
            return totalTrials;
        });
    }, []);

  useEffect(() => {
    // Global safety cleanup when 'isStarted' becomes false or component unmounts
    // Although main cleanup is in unmount effect, this handles immediate exit from Test UI
    if (!isStarted) {
        stopAudio();
    }
  }, [isStarted, stopAudio]);

    const playAudio = useCallback(async (word: WordEntry, options?: { startTimingAfterPlayback?: boolean }) => {
    if (!isMountedRef.current) return;
    
    // 1. Mark this word as the intended target for audio
    activeWordIdRef.current = word.id;
    
    // Stop any previous audio
    stopAudio();
    setIsPlayingAudio(true);
    
    try {
        // Double check before playing
        if (activeWordIdRef.current !== word.id) return;

        // Play via pronunciationService (remote Minimax audio primary; Web Speech is last-resort
        // fallback only). Audio is preloaded during Loading → this is a zero-network cache hit.
        const success = await playWordAudioService(word.text, word.language || 'en', word.audio_url);
        
        if (!success) {
            console.warn("Pronunciation playback failed for:", word.text);
        }
        
    } catch (e) {
        console.error("Audio playback error", e);
    } finally {
        // Only reset if we are still the active word
        if (activeWordIdRef.current === word.id && isMountedRef.current) {
            setIsPlayingAudio(false);

            if (options?.startTimingAfterPlayback && phase === 'TESTING' && currentWord?.id === word.id && !isRevealed) {
                beginWordTiming();
            }
        }
    }
  }, [beginWordTiming, currentWord?.id, isRevealed, phase, stopAudio]);

    useEffect(() => {
        if (phase === 'REVIEW_INSTANT_TEST' && currentReviewWord) {
                playAudio(currentReviewWord);
        }
    // Meaning updates must not restart pronunciation or the test clock.
    }, [phase, currentReviewWord?.id, currentReviewWord?.text, currentReviewWord?.language, currentReviewWord?.audio_url, playAudio]);

  useEffect(() => {
    // Auto-play audio when word changes IN SESSION
    if (currentWord && !isFinished && !isRevealed && feedback === 'NONE' && isStarted && phase === 'TESTING') {
        // IMPORTANT: Stop any previous audio IMMEDIATELY when the word changes
        // even before the 300ms delay to prevent hearing the wrong word.
        stopAudio();
        
        // Sync active ID immediately
        activeWordIdRef.current = currentWord.id;
        
        // Small delay to ensure UI transition is smooth
        const t = setTimeout(() => {
            if (activeWordIdRef.current === currentWord.id && isMountedRef.current) {
                playAudio(currentWord, { startTimingAfterPlayback: true });
            }
        }, 300);
        return () => clearTimeout(t);
    }
    }, [currentIndex, isFinished, isStarted, playAudio, currentWord, feedback, isRevealed, phase]); 

  const handleHint = () => {
      setHintLevel(prev => Math.min(prev + 1, 2));
      setHasUsedHint(true);
  };
  
  // Tag "Mistake" helper
  const addMistakeTag = async (wordId: string, currentTags: string[] = []) => {
      if (currentTags.includes('Mistake')) return;
      
      const newTags = [...currentTags, 'Mistake'];
      const { error } = await supabase
        .from('words')
        .update({ tags: newTags })
        .eq('id', wordId);
        
      if (error) console.error("Failed to tag word as Mistake:", error.message);
  };

    const handleNext = useCallback(async (score: number, resolvedDurationMs?: number) => {
      // Clear any pending timeouts
      if (nextTimeoutRef.current) {
          clearTimeout(nextTimeoutRef.current);
          nextTimeoutRef.current = null;
      }

      // Check if we are done
      if (!currentWord) return;
      const eventId = `${roundIdRef.current}:${currentIndex}:${currentWord.id}`;
      if (recordedAttemptsRef.current.has(eventId)) return;

      // CRITICAL FIX: 立即捕获当前状态值，避免闭包使用过期值
      const currentWordSnapshot = currentWord;
      const currentHintAttemptsSnapshot = hintAttempts;
      const hasUsedHintSnapshot = hasUsedHint;
      const errorCountBefore = (currentWordSnapshot?.error_count || 0);

      const success = score > 0;
      const wordDurationMs = resolvedDurationMs
          ?? resolvedWordDurationRef.current
          ?? (currentWordStartTime > 0 ? Math.max(0, Date.now() - currentWordStartTime) : 0);

      setLastCompletedWordDurationMs(wordDurationMs);

      // 计算error_count增量（严格追踪策略，使用小数）
      let errorCountDelta = 0;
      const errorTrackingConfig = WORD_LEARNING_CONFIG.errorTracking;

      if (score === 0) {
          // 完全答错：+1
          errorCountDelta = errorTrackingConfig.completeFailurePenalty;
      } else if (hasUsedHintSnapshot) {
          // Hint模式：根据错误次数精细递增
          const hintPenalties = errorTrackingConfig.hintPenalties;
          if (currentHintAttemptsSnapshot === 0) {
              errorCountDelta = hintPenalties.zeroErrors;  // hint模式下0次错误，轻微困难
          } else if (currentHintAttemptsSnapshot === 1) {
              errorCountDelta = hintPenalties.oneError;  // hint模式下1次错误，需要提示
          } else if (currentHintAttemptsSnapshot === 2) {
              errorCountDelta = hintPenalties.twoErrors;  // hint模式下2次错误，明显困难
          } else {
              errorCountDelta = hintPenalties.threePlusErrors;  // hint模式下3次及以上，严重困难
          }
      } else {
          // 不用hint且答对：不增加error_count
          errorCountDelta = 0;
      }

      // DEBUG: 输出调试信息
      console.log('🎯 [DEBUG] Word Test Result:', {
          word: currentWordSnapshot?.text,
          hasUsedHint: hasUsedHintSnapshot,
          hintAttempts: currentHintAttemptsSnapshot,
          score,
          error_count_delta: errorCountDelta,
          error_count: errorCountBefore + errorCountDelta
      });

      const reviewedAt = attemptTimesRef.current.get(eventId) ?? Date.now();
      attemptTimesRef.current.set(eventId, reviewedAt);
      const reviewState = updateReviewState(currentWordSnapshot, !success ? 'incorrect' : hasUsedHintSnapshot || currentAttempts > 0 || isRevealed ? 'assisted' : 'independent', reviewedAt);

      // 1. Sync to Database - updateWordStatusV2 handles tested and last_tested internally
      const dbUpdates = {
          correct: success,
          score: score,
          error_count_increment: errorCountDelta,  // 传给 dataService 的增量，内部会加到 error_count 上
          best_time_ms: success ? wordDurationMs : undefined,
          hasUsedHint: hasUsedHintSnapshot,  // Error decay: whether user used hints
          consecutiveCorrect: currentWordSnapshot?.consecutive_correct || 0,
          occurredAt: reviewedAt,
          reviewState,
          hadMistake: currentAttempts > 0 || isRevealed
      };

      // Non-blocking DB sync: updateWordStatusV2 is a per-word read-modify-write (error decay,
      // best_time, consecutive_correct). Keep per-word for correctness + crash recovery, but
      // fire-and-forget so word advancement never waits on the network.
      if (!onUpdateWord) void updateWordStatusV2(currentWordSnapshot.id, dbUpdates).catch((e) => {
        console.error("Failed to sync word status to DB:", e);
      });

      // --- Add to Mistake Bank if Score is 0 ---
      if (!success) {
        addMistakeTag(currentWordSnapshot.id, currentWordSnapshot.tags);
      }

      // 2. Real-time Local Update (for Calendar/Library synchronization)
      if (onUpdateWord) {
          let updatedErrorCount = errorCountBefore + errorCountDelta;  // 使用快照的值计算新error_count

          // Error decay logic for local update
          let newConsecutiveCorrect = (currentWordSnapshot?.consecutive_correct || 0);
          let shouldRemoveMistakeTag = false;
          const errorDecayConfig = WORD_LEARNING_CONFIG.errorDecay;

          if (success && !hasUsedHintSnapshot && currentAttempts === 0 && !isRevealed && score >= 3) {
            // Increment consecutive correct
            if (reviewState.repetitions > (getReviewSchedule(currentWordSnapshot, reviewedAt).state?.repetitions || 0)) newConsecutiveCorrect += 1;
            // Check if threshold reached (using config)
            if (newConsecutiveCorrect >= errorDecayConfig.consecutiveCorrectThreshold && updatedErrorCount > 0) {
              // Apply error decay
              updatedErrorCount = Math.max(0, updatedErrorCount - errorDecayConfig.decrementAmount);
              newConsecutiveCorrect = 0;
              if (updatedErrorCount === 0) {
                shouldRemoveMistakeTag = true;
              }
            }
          } else {
            // Reset on incorrect or hint usage
            newConsecutiveCorrect = 0;
          }

          // Calculate new tags
          let newTags = currentWordSnapshot.tags || [];
          // If 0 score (failed), we optimistically add the tag locally too
          if (!success && !newTags.includes('Mistake')) {
            newTags = [...newTags, 'Mistake'];
          }
          // If error decay removed the error, remove Mistake tag
          if (shouldRemoveMistakeTag && newTags.includes('Mistake')) {
            newTags = newTags.filter((t: string) => t !== 'Mistake');
          }

          try { onUpdateWord(currentWordSnapshot.id, {
              correct: success,
              score: score,
              tested: true,
              last_tested: reviewedAt,
              review_state: reviewState,
              best_time_ms: success ? Math.min(currentWordSnapshot.best_time_ms || Infinity, wordDurationMs) : currentWordSnapshot.best_time_ms,
              error_count: updatedErrorCount,
              consecutive_correct: newConsecutiveCorrect,
              tags: newTags
          }, {
              eventId, occurredAt: reviewedAt, submitted: lastSubmissionKey.current === eventId,
              usedDefinition: lastDefinitionKey.current === eventId,
              result: { wordId: currentWordSnapshot.id, status: success ? 'correct' : 'incorrect',
                hintUsed: hasUsedHintSnapshot, hadMistake: currentAttempts > 0 || isRevealed,
                durationMs: wordDurationMs, score, errorDelta: errorCountDelta },
          }); } catch (error) {
            console.error('[Learning] Answer not saved:', error);
            setIsProcessing(false);
            setFeedback('NONE');
            return;
          }
          recordedAttemptsRef.current.add(eventId);
      }

        const currentHintLetterTrialSnapshot = hintLetterTrialCount;
        const wasRevealed = isRevealed;
        const isUnmasteredByHint = hasUsedHintSnapshot && currentHintLetterTrialSnapshot >= HINT_UNMASTERED_THRESHOLD;
        const newResult: TestWordResult = {
            id: currentWordSnapshot.id,
            correct: success,
            score,
            timeSpentMs: wordDurationMs,
            averageCharsPerMinute: calculateAverageCharsPerMinute(currentWordSnapshot.text, wordDurationMs),
            hasUsedHint: hasUsedHintSnapshot,
            hintWrongAttempts: currentHintAttemptsSnapshot,
            hintLetterTrialCount: currentHintLetterTrialSnapshot,
            standardWrongAttempts: currentAttempts,
            wasRevealed,
            isUnmasteredByHint,
            needsReview: !success || wasRevealed || isUnmasteredByHint
        };

            const newResults = [...results, newResult];
      setResults(newResults);
      
      if (success) {
          setStreak(prev => prev + 1);
          
          // Celebration Logic
          const progress = (newResults.length / queue.length);
          const isLastWord = currentIndex >= queue.length - 1;

          if (isLastWord) {
            setConfettiConfig({
                variant: 'green',
                showParticles: true
            });
            setShowConfetti(true);
            
            // If every word in the results was correct (plus the final one)
            const allCorrectSoFar = newResults.every(r => r.correct);
            if (allCorrectSoFar) {
                // Perfect score cheer!
                playCheer();
            }
          } else if (queue.length >= 20) {
            // Milestone 1/3
            if (progress >= 0.33 && !milestonesReached.current.has('1/3')) {
                milestonesReached.current.add('1/3');
                setConfettiConfig({
                    variant: 'blue',
                    showParticles: true
                });
                setShowConfetti(true);
            } 
            // Milestone 2/3
            else if (progress >= 0.66 && !milestonesReached.current.has('2/3')) {
                milestonesReached.current.add('2/3');
                setConfettiConfig({
                    variant: 'purple',
                    showParticles: true
                });
                setShowConfetti(true);
            }
          }
      } else {
          setStreak(0);
      }

      if (currentIndex >= queue.length - 1) {
          const reviewItems = buildReviewQueue(newResults);

          setTimeout(() => {
              if (reviewItems.length > 0) {
                  startReviewFlow(reviewItems);
              } else {
                  finalizeSession();
              }
          }, 1500);
      } else {
          setCurrentIndex(prev => prev + 1);
          setInputValue('');
          setFeedback('NONE');
          setHintLevel(0);
          setShowChineseHint(false);
          setIsRevealed(false);
          setIsProcessing(false); // Reset lock
          setCurrentAttempts(0);
          setHintAttempts(0);  // Reset for next word
                    setHintLetterTrialCount(0);
          setHasUsedHint(false);  // Reset for next word
                    hintWrongLettersByPositionRef.current = new Map();
          resetWordTimingState();
      }
                }, [buildReviewQueue, currentAttempts, currentIndex, currentWord, currentWordStartTime, finalizeSession, hasUsedHint, hintAttempts, hintLetterTrialCount, isRevealed, onUpdateWord, queue, resetWordTimingState, results, startReviewFlow, streak]);

  const handleReveal = () => {
      const resolvedDurationMs = currentWordStartTime > 0 ? Math.max(0, Date.now() - currentWordStartTime) : 0;
      resolvedWordDurationRef.current = resolvedDurationMs;
      setLastCompletedWordDurationMs(resolvedDurationMs);
      setCurrentWordElapsedMs(resolvedDurationMs);
      setIsRevealed(true);
      setFeedback('WRONG');
      playBuzzer();
  };

  const handleTypingChange = useCallback((nextValue: string) => {
      if (!currentWord || isRevealed) return;

      if (hasUsedHint) {
          registerHintLetterTrials(inputValue, nextValue, currentWord.text);
      }

      if (nextValue !== inputValue) {
          const now = Date.now();
          const changeCount = Math.max(Math.abs(nextValue.length - inputValue.length), 1);
          for (let index = 0; index < changeCount; index++) {
              typingEventsRef.current.push(now);
          }
      }

      setInputValue(nextValue);
      if (feedback === 'WRONG') setFeedback('NONE');
  }, [currentWord, feedback, hasUsedHint, inputValue, isRevealed, registerHintLetterTrials]);

  const checkAnswer = () => {
      if (isProcessing || !currentWord) return;
      
      // If revealed, assume user wants to move on (Next with 'WRONG')
      if (isRevealed) {
          handleNext(0, resolvedWordDurationRef.current ?? (currentWordStartTime > 0 ? Math.max(0, Date.now() - currentWordStartTime) : 0));
          return;
      }
      
      // If already correct, just ensure next is called (safety)
      if (feedback === 'CORRECT') {
          return;
      }

      const normalizedInput = inputValue.trim().toLowerCase();
      const normalizedTarget = currentWord.text.trim().toLowerCase();
      if (normalizedInput) {
        const key = `${roundIdRef.current}:${currentIndex}:${currentWord.id}`;
        lastSubmissionKey.current = key;
        if (showChineseHint && chineseWordMeaning(latestTestWordMeaning(currentWord, allWords))) lastDefinitionKey.current = key;
      }

      if (normalizedInput === normalizedTarget) {
          const resolvedDurationMs = currentWordStartTime > 0 ? Math.max(0, Date.now() - currentWordStartTime) : 0;
          resolvedWordDurationRef.current = resolvedDurationMs;
          setLastCompletedWordDurationMs(resolvedDurationMs);
          setCurrentWordElapsedMs(resolvedDurationMs);
          setIsProcessing(true); // Lock
          setFeedback('CORRECT');
          playDing();
          
          // Score Calculation
          let score = 0;

          if (hasUsedHint) {
              // Hint模式：只要答对就有鼓励分，不受hintAttempts影响
              score = 1.5;
          } else if (currentAttempts < 3) {
              score = 3;  // 不用hint，3次内答对
          } else {
              // Should not happen with new fail logic, but safe fallback
              score = 0;  // 不用hint，3次都错
          }

          // Auto-advance
          nextTimeoutRef.current = setTimeout(() => handleNext(score, resolvedDurationMs), 1200);
      } else {
          // --- WRONG ANSWER LOGIC ---
          setIsProcessing(false); // Ensure unlocked
          playBuzzer();
          
          // Check Hints first (Unlimited attempts)
          if (hasUsedHint) {
              setFeedback('WRONG');
              const newHintAttempts = hintAttempts + 1;
              setHintAttempts(newHintAttempts);
              // DEBUG: 输出hint模式错误累积
              console.log('💡 [DEBUG] Hint Mode Error:', {
                  word: currentWord.text,
                  hintAttempts: newHintAttempts,
                  message: `用户在hint模式下答错${newHintAttempts}次`
              });

              return;
          }

          // Standard Mode (Limit 3)
          // Current attempts starts at 0.
          // 1st Fail: attempts 0 -> 1. User sees 'WRONG'.
          // 2nd Fail: attempts 1 -> 2. User sees 'WRONG'.
          // 3rd Fail: attempts 2 -> 3. User SEES 'WRONG' briefly then MOVES ON.
          
          const nextAttemptCount = currentAttempts + 1;
          
          if (nextAttemptCount >= 3) {
              const resolvedDurationMs = currentWordStartTime > 0 ? Math.max(0, Date.now() - currentWordStartTime) : 0;
              resolvedWordDurationRef.current = resolvedDurationMs;
              setLastCompletedWordDurationMs(resolvedDurationMs);
              setCurrentWordElapsedMs(resolvedDurationMs);
              // Trigger Failure
              setFeedback('WRONG');
              setIsProcessing(true); // Lock input
              // Wait 1s then move next with 0 score
              setTimeout(() => {
                  handleNext(0, resolvedDurationMs);
              }, 1000);
          } else {
             setFeedback('WRONG');
             setCurrentAttempts(nextAttemptCount);
          }
      }
  };

  const handleExit = (action: 'COMPLETE' | 'CANCEL') => {
      if (action === 'COMPLETE') onComplete(buildCompletionSummary(results));
      else onCancel();
  };

  const handleReviewDrillSubmit = () => {
      if (!currentReviewWord) return;

      const normalizedInput = reviewInputValue.trim().toLowerCase();
      const normalizedTarget = currentReviewWord.text.trim().toLowerCase();

      if (normalizedInput === normalizedTarget) {
          const nextProgress = reviewDrillProgress + 1;
          setReviewDrillProgress(nextProgress);
          setReviewInputValue('');
          setReviewFeedback('correct');
          playDing();

          if (nextProgress >= REVIEW_REQUIRED_REPETITIONS) {
              setTimeout(() => {
                  setReviewFeedback('idle');
                  setPhase('REVIEW_CONFIRM');
              }, 500);
          }
      } else {
          setReviewFeedback('wrong');
          setReviewInputValue('');
          playBuzzer();
      }
  };

  const handleReviewInstantCheck = () => {
      if (!currentReviewWord) return;

      const normalizedInput = reviewInputValue.trim().toLowerCase();
      const normalizedTarget = currentReviewWord.text.trim().toLowerCase();

      if (normalizedInput === normalizedTarget) {
          setReviewFeedback('correct');
          playDing();
          setTimeout(() => finishReviewItem(), 600);
      } else {
          setReviewFeedback('wrong');
          setReviewInputValue('');
          playBuzzer();
          setTimeout(() => {
              resetReviewState();
              setPhase('REVIEW_DRILL');
          }, 600);
      }
  };

    // Reversed history is used by both the active session and final result views.
    const historyItems = [...results].reverse();

    if (phase === 'FINAL_RESULT') {
      const completionSummary = buildCompletionSummary(results);
      const correctCount = results.filter(r => r.correct).length;
      const totalPoints = completionSummary.rawPoints;
      const maxPoints = queue.length * 3;
      // Simplified: Use correct/total directly for accuracy (removed points-based calculation)
      // CRITICAL: Clamp accuracy to valid range [0, 100] to prevent >100% display
      const accuracy = queue.length > 0 ? Math.max(0, Math.min(100, Math.round((correctCount / queue.length) * 100))) : 0;
      
      return (
        <div className="fixed top-16 inset-x-0 bottom-0 bg-[#0a0a0a] overflow-y-auto p-8 z-50 text-white animate-in fade-in duration-700">
                {completionSaveError && <p role="alert" className="mb-4 text-red-300"><HoverTranslationText text="Results have not been saved. Keep this page open and retry completing the session." translation="结果尚未保存，请保留页面并点击完成重试。" /></p>}
          {isSyncing && <SyncOverlay showForceExit={showForceExit} onForceExit={onCancel} />}
          <Confetti showParticles={true} variant={accuracy >= 80 ? 'purple' : 'blue'} />
          <div className="mx-auto flex w-full max-w-5xl flex-col items-center py-8">
              <DailyCompanion className="mb-6" day={companionDay} pose={correctCount ? 'celebrate' : 'read'} size={104} />

              <h2 className="text-4xl font-headline mb-4 tracking-tighter uppercase">{t.testComplete}</h2>
              <div className={`text-7xl font-black mb-3 ${accuracy >= 80 ? 'text-electric-green' : accuracy >= 60 ? 'text-electric-blue' : 'text-orange-500'}`}>
                {accuracy}%
              </div>
              <div className="mb-8 text-center">
                  <p className="text-[11px] font-mono uppercase tracking-[0.3em] text-gray-500 mb-2"><HoverTranslationText text="Session Score" translation="本次得分" /></p>
                  <div className="text-4xl font-black text-white">
                      {completionSummary.totalScore.toFixed(1)}
                      <span className="ml-2 text-lg font-mono text-gray-500">/ {maxPoints.toFixed(1)}</span>
                  </div>
              </div>

              <div className="grid w-full grid-cols-2 gap-4 md:grid-cols-3 mb-8">
                  <div className="rounded-3xl border border-white/[0.04] bg-white/[0.03] p-5">
                      <p className="text-[10px] font-mono uppercase tracking-[0.22em] text-gray-600 mb-2"><HoverTranslationText text="Correct Words" translation="答对单词" /></p>
                      <p className="text-2xl font-black text-white">{correctCount} / {queue.length}</p>
                  </div>
                  <div className="rounded-3xl border border-white/[0.04] bg-white/[0.03] p-5">
                      <p className="text-[10px] font-mono uppercase tracking-[0.22em] text-gray-600 mb-2"><HoverTranslationText text="Raw Points" translation="基础得分" /></p>
                      <p className="text-2xl font-black text-electric-blue">{totalPoints.toFixed(1)}</p>
                  </div>
                  <div className="rounded-3xl border border-white/[0.04] bg-white/[0.03] p-5">
                      <p className="text-[10px] font-mono uppercase tracking-[0.22em] text-gray-600 mb-2"><HoverTranslationText text="Time Bonus" translation="速度奖励" /></p>
                      <p className="text-2xl font-black text-cyan-300">{completionSummary.timeBonusPoints.toFixed(1)}</p>
                  </div>
                  <div className="rounded-3xl border border-white/[0.04] bg-white/[0.03] p-5">
                      <p className="text-[10px] font-mono uppercase tracking-[0.22em] text-gray-600 mb-2"><HoverTranslationText text="Total Time" translation="总用时" /></p>
                      <p className="text-2xl font-black text-white">{formatDurationCompact(completionSummary.totalTimeMs)}</p>
                  </div>
                  <div className="rounded-3xl border border-white/[0.04] bg-white/[0.03] p-5">
                      <p className="text-[10px] font-mono uppercase tracking-[0.22em] text-gray-600 mb-2"><HoverTranslationText text="Avg Word Time" translation="平均每词用时" /></p>
                      <p className="text-2xl font-black text-white">{formatDurationCompact(completionSummary.averageWordTimeMs)}</p>
                  </div>
                  <div className="rounded-3xl border border-white/[0.04] bg-white/[0.03] p-5">
                      <p className="text-[10px] font-mono uppercase tracking-[0.22em] text-gray-600 mb-2"><HoverTranslationText text="Review Cleared" translation="已复习词数" /></p>
                      <p className="text-2xl font-black text-white">{reviewQueue.length}</p>
                  </div>
              </div>

              <button 
                onClick={() => handleExit('COMPLETE')}
                className="px-12 py-4 bg-white text-black rounded-2xl font-headline text-xl hover:bg-electric-blue hover:text-white transition-all transform hover:scale-105 active:scale-95 shadow-xl"
              >
                {t.restoreSystem}
              </button>

              {results.length > 0 && (
                  <div className="w-full mt-12 rounded-[2rem] border border-white/[0.04] bg-white/[0.02] p-6">
                      <p className="text-[10px] font-mono text-gray-600 uppercase tracking-widest mb-5 flex items-center gap-2">
                          <span className="material-symbols-outlined text-sm">monitoring</span>
                          <HoverTranslationText text="Word Timing Stats" translation="单词用时统计" />
                      </p>
                      <div className="flex flex-wrap gap-3">
                          {historyItems.map((result) => {
                              const word = allWords.find(w => w.id === result.id);
                              if (!word) return null;
                              return <HistoryCard key={result.id} result={result} word={word} />;
                          })}
                      </div>
                  </div>
              )}
          </div>
        </div>
      );
  }

  if (!isStarted) {
    const canPrepareOrStart = availablePool.length > 0 && (!isSelectionConfirmed
        || (queueMatchesPlan && isResourcesLoaded && !isOptimizing && !isRetryingAudio && missingResources.audio === 0));
    return (
        <div className="fixed top-16 inset-x-0 bottom-0 bg-[#0a0a0a] flex flex-col overflow-y-auto px-6 py-5 z-50 text-white">
            {isSyncing && <SyncOverlay showForceExit={showForceExit} onForceExit={onCancel} />}
            <div className="m-auto max-w-md w-full text-center">
                <div className="w-24 h-24 bg-white/5 rounded-full flex items-center justify-center mx-auto mb-4 border border-white/10">
                    <DailyCompanion day={companionDay} pose={isSelectionConfirmed && !isResourcesLoaded ? 'wait' : 'welcome'} size={108} />
                </div>
                <h2 className="text-4xl font-headline mb-2 tracking-tight uppercase"><HoverTranslationText text="Ready to Vibe?" translation="准备开始了吗？" /></h2>
                <p className="text-gray-400 mb-2 font-body leading-relaxed">
                    <HoverTranslationText text="You're about to test" translation="即将测验" /> <span className="text-white font-bold">{smartPlan?.words.length ?? (isSelectionConfirmed ? queue.length : previewCount)} <HoverTranslationText text="words" translation="个词" /></span>.
                </p>
                <p className="text-xs text-gray-500 mb-4 font-body">
                    <HoverTranslationText text="Listen carefully to the audio and spell the word correctly." translation="仔细听发音，正确拼写单词。" />
                </p>

                {smartPlan && <SmartSelectionOverview summary={smartPlan.summary} isZh={isZh} />}

                {/* Coverage Slider */}
                <div className="mb-5 w-full max-w-xs mx-auto text-left">
                    <div className="flex justify-between items-end mb-3">
                        <span className="text-[10px] font-mono text-gray-500 uppercase tracking-[0.2em]"><HoverTranslationText text="Test Coverage" translation="测验范围" /></span>
                        <span className="text-lg font-headline text-blue-500 leading-none">
                            {tempCoverage}% <span className="text-xs text-gray-500 font-mono ml-1">({previewCount} <HoverTranslationText text="words" translation="个词" />)</span>
                        </span>
                    </div>
                    <input 
                        type="range" 
                        min="1" 
                        max="100"
                        aria-label={isZh ? '测验范围' : 'Test coverage'}
                        value={tempCoverage} 
                        onChange={(e) => setTempCoverage(parseInt(e.target.value))}
                        onMouseUp={confirmCoverage}
                        onTouchEnd={confirmCoverage}
                        onKeyUp={(event) => {
                            if (/^(Arrow(Left|Right|Up|Down)|Home|End|PageUp|PageDown|Enter)$/.test(event.key)) confirmCoverage();
                        }}
                        className="w-full h-1 bg-gray-800 rounded-full appearance-none cursor-pointer accent-blue-500 hover:accent-blue-400 transition-all transition-thumb mb-2"
                    />
                    <div className="flex justify-between text-[10px] font-mono text-gray-600">
                        <span><HoverTranslationText text="LITE" translation="少量" /></span>
                        <span><HoverTranslationText text="FULL COLLECTION" translation="全部词汇" /></span>
                    </div>
                </div>

                {/* Loading Progress Bar */}
                <div className="mb-5 w-full max-w-xs mx-auto">
                    <div className="h-1.5 w-full bg-gray-800 rounded-full overflow-hidden mb-2">
                         <div 
                            className={`h-full transition-all duration-300 ${!isSelectionConfirmed ? 'bg-gray-700' : (isResourcesLoaded && !isOptimizing) ? 'bg-green-500' : 'bg-blue-500'}`}
                            style={{ width: `${!isSelectionConfirmed ? 0 : (isOptimizing ? 100 : (loadingProgress.current / Math.max(loadingProgress.total, 1)) * 100)}%` }}
                         />
                    </div>
                    <div className="flex justify-between text-xs font-mono text-gray-500">
                      <span>
                        {!isSelectionConfirmed
                            ? (isZh ? '等待准备' : 'IDLE')
                            : isOptimizing
                                ? (isZh ? '正在优化选词…' : 'OPTIMIZING NEURAL PATHWAYS...')
                                : isRetryingAudio
                                    ? (isZh ? '正在重试发音…' : 'RETRYING AUDIO...')
                                    : isResourcesLoaded
                                        ? (missingResources.audio > 0 ? (isZh ? `发音加载失败（${missingResources.audio}）` : `AUDIO FAILED (${missingResources.audio})`) : (isZh ? '准备就绪' : 'READY'))
                                        : (isZh ? '正在加载资源…' : 'LOADING RESOURCES...')}
                      </span>
                      <span>
                        {!isSelectionConfirmed 
                            ? '0%' 
                            : isOptimizing 
                                ? 'AI' 
                                : Math.round((loadingProgress.current / Math.max(loadingProgress.total, 1)) * 100) + '%'}
                      </span>
                    </div>

                    {/* Real-time per-resource detail: AUDIO X/Y · IMAGES X/Y */}
                    {isSelectionConfirmed && !isOptimizing && (!isResourcesLoaded || isRetryingAudio) && (
                        <div className="mt-2 flex flex-col gap-1.5 text-[10px] font-mono">
                            <div>
                                <div className="flex justify-between text-gray-400 mb-0.5">
                                    <span className="text-blue-400"><HoverTranslationText text="AUDIO" translation="发音" /></span>
                                    <span>{resourceProgress.audioReady}/{resourceProgress.audioTotal}</span>
                                </div>
                                <div className="h-1 w-full bg-gray-800 rounded-full overflow-hidden">
                                    <div className="h-full bg-blue-500 transition-all duration-300" style={{ width: `${resourceProgress.audioTotal ? (resourceProgress.audioReady / resourceProgress.audioTotal) * 100 : 0}%` }} />
                                </div>
                            </div>
                            {resourceProgress.imagesTotal > 0 && (
                            <div>
                                <div className="flex justify-between text-gray-400 mb-0.5">
                                    <span className="text-green-400"><HoverTranslationText text="IMAGES" translation="图片" /></span>
                                    <span>{resourceProgress.imagesReady}/{resourceProgress.imagesTotal}</span>
                                </div>
                                <div className="h-1 w-full bg-gray-800 rounded-full overflow-hidden">
                                    <div className="h-full bg-green-500 transition-all duration-300" style={{ width: `${resourceProgress.imagesTotal ? (resourceProgress.imagesReady / resourceProgress.imagesTotal) * 100 : 0}%` }} />
                                </div>
                            </div>
                            )}
                        </div>
                    )}

                    {isResourcesLoaded && !isOptimizing && missingResources.audio === 0
                        && resourceProgress.imagesReady + missingResources.images < resourceProgress.imagesTotal && (
                        <p className="mt-2 text-[10px] text-gray-400"><HoverTranslationText text="Audio is ready. You can start while image hints load in the background." translation="发音已就绪，可以开始；图片提示仍在后台加载。" /></p>
                    )}

                    {isResourcesLoaded && !isOptimizing && missingResources.images > 0 && (
                        <div className="mt-2 p-3 bg-yellow-500/10 border border-yellow-500/20 rounded-lg flex gap-3 text-left animate-in fade-in slide-in-from-bottom-2">
                             <svg className="w-5 h-5 text-yellow-500 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
                             <div>
                                 <p className="text-xs text-yellow-200 font-bold mb-0.5"><HoverTranslationText text="Warning: Missing Visuals" translation="图片暂不可用" /></p>
                                 <p className="text-[10px] text-yellow-500/80 leading-relaxed">
                                     {missingResources.images} <HoverTranslationText text="images failed to load. You can continue, but hints will be limited to Audio/Definitions." translation="张图片未能加载。可以继续，提示将使用发音与释义。" />
                                 </p>
                             </div>
                        </div>
                    )}

                    {isResourcesLoaded && !isOptimizing && !isRetryingAudio && missingResources.audio > 0 && (
                        <div className="mt-2 p-3 bg-red-500/10 border border-red-500/20 rounded-lg flex flex-col gap-2 text-left animate-in fade-in slide-in-from-bottom-2">
                             <div className="flex gap-3">
                                 <svg className="w-5 h-5 text-red-500 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
                                 <div>
                                     <p className="text-xs text-red-200 font-bold mb-0.5"><HoverTranslationText text="Audio Not Ready" translation="发音尚未就绪" /></p>
                                     <p className="text-[10px] text-red-400/80 leading-relaxed">
                                         {missingResources.audio} <HoverTranslationText text="pronunciation(s) failed to preload. START is locked to avoid silent words mid-test. Retry or check your connection." translation="个发音未能加载，暂时无法开始。请重试或检查网络连接。" />
                                     </p>
                                 </div>
                             </div>
                             <button
                                 onClick={() => retryFailedAudio(1)}
                                 className="self-start px-3 py-1.5 bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-red-200 rounded-lg text-xs font-mono transition-colors"
                             >
                                 <HoverTranslationText text="↻ RETRY AUDIO" translation="↻ 重试发音" />
                             </button>
                        </div>
                    )}
                </div>

                <div className="flex flex-col gap-2">
                    <button 
                        onClick={() => {
                            if (!isSelectionConfirmed) {
                                confirmCoverage();
                            } else {
                                const now = Date.now();
                                setIsStarted(true);
                                roundIdRef.current = crypto.randomUUID();
                                completedAtRef.current = null;
                                savedCompletionAttemptRef.current = null;
                                setCompletionSaveError(false);
                                attemptTimesRef.current.clear();
                                recordedAttemptsRef.current.clear();
                                setSessionStartTime(now);
                                setCompletedSessionTimeMs(0);
                                resetWordTimingState();
                            }
                        }}
                        disabled={!canPrepareOrStart}
                        className={`w-full px-8 py-3 text-black rounded-2xl font-headline text-xl transition-all transform duration-300
                            ${canPrepareOrStart
                                ? 'bg-blue-500 hover:bg-blue-400 hover:scale-[1.02] active:scale-95 shadow-[0_0_20px_rgba(59,130,246,0.3)] cursor-pointer' 
                                : 'bg-gray-800 text-gray-500 cursor-not-allowed opacity-50'}`}
                    >
                        {!isSelectionConfirmed
                            ? (isZh ? '准备测验' : 'PREPARE NEURAL LINK')
                            : isOptimizing
                                ? (isZh ? '正在分析学习记录…' : 'ANALYZING BRAINWAVES...')
                                : isRetryingAudio
                                    ? (isZh ? '正在重试发音…' : 'RETRYING AUDIO...')
                                    : isResourcesLoaded
                                        ? (missingResources.audio > 0 ? (isZh ? '发音尚未就绪' : 'AUDIO INCOMPLETE') : (missingResources.images > 0 ? (isZh ? '仍然开始' : 'START ANYWAY') : (isZh ? '开始测验' : 'START SESSION')))
                                        : 'SYNCING...'}
                    </button>
                    <button 
                        onClick={() => handleExit('CANCEL')}
                        className="w-full px-8 py-3 bg-transparent text-gray-500 rounded-2xl font-mono text-sm hover:text-white transition-colors"
                    >
                        <HoverTranslationText text="GO BACK" translation="返回" />
                    </button>
                </div>
            </div>
        </div>
    );
  }

    if (phase === 'REVIEW_SUMMARY' || phase === 'REVIEW_DRILL' || phase === 'REVIEW_CONFIRM' || phase === 'REVIEW_INSTANT_TEST') {
        if (!currentReviewWord || !currentReviewItem) return null;

        const reviewReasonLabel = getReviewReasonLabel(currentReviewItem.reviewReason, isZh);
        const confirming = phase === 'REVIEW_CONFIRM';
        const displayedMeaning = confirming ? chineseWordMeaning(currentReviewWord) : '';
        const reviewMeaning = confirming ? currentReviewWord.meaning_options?.find(option =>
          currentReviewWord.selected_meaning_key
            ? option.key === currentReviewWord.selected_meaning_key
            : normalizeChineseMeaning(option.meaningZh) === displayedMeaning
        ) : undefined;

        return (
            <div className="fixed top-16 inset-x-0 bottom-0 bg-[#0a0a0a] flex flex-col z-50 text-white overflow-hidden">
                {isSyncing && <SyncOverlay showForceExit={showForceExit} onForceExit={onCancel} />}

                <div className="h-2 w-full bg-[#130b0d] border-b border-white/5">
                    <div
                        className="h-full bg-gradient-to-r from-red-800 via-red-600 to-red-400 transition-all duration-500 ease-out shadow-[0_0_18px_rgba(220,38,38,0.45)]"
                        style={{ width: `${((reviewIndex + (phase === 'REVIEW_SUMMARY' ? 0.15 : phase === 'REVIEW_CONFIRM' || phase === 'REVIEW_INSTANT_TEST' ? 0.5 : 0.3)) / Math.max(reviewQueue.length, 1)) * 100}%` }}
                    />
                </div>

                <div className="p-6 flex justify-between items-center bg-[#120b0d]/80 backdrop-blur-sm z-10 relative border-b border-red-500/10">
                    <div className="flex items-center gap-4">
                        <button onClick={() => handleExit('CANCEL')} className="p-2 bg-white/5 hover:bg-red-500/10 rounded-xl text-gray-500 hover:text-red-200 transition-all border border-white/5 hover:border-red-500/20">
                            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                        </button>
                        <div className="flex flex-col">
                            <span className="text-[10px] font-mono text-gray-600 uppercase tracking-widest leading-none mb-1"><HoverTranslationText text="Review Progress" translation="复习进度" /></span>
                            <span className="text-sm font-bold font-mono text-red-300">{reviewIndex + 1} / {reviewQueue.length}</span>
                        </div>
                    </div>
                    <div className="flex flex-col items-end">
                        <span className="text-[10px] text-gray-600 uppercase tracking-widest leading-none mb-1"><HoverTranslationText text="Reason" translation="复习原因" /></span>
                        <span className="font-mono text-xs text-red-200">{reviewReasonLabel}</span>
                    </div>
                </div>

                <div key={phase} className="flex-1 overflow-y-auto no-scrollbar pb-20">
                    <div className="flex flex-col items-center justify-center p-4 min-h-[500px] gap-8">
                        <div className={`${phase === 'REVIEW_SUMMARY' || confirming ? 'w-full max-w-3xl' : 'w-fit max-w-[calc(100vw-2rem)]'} rounded-[2rem] border border-red-500/15 bg-gradient-to-b from-[#171012] to-[#0f0a0b] ${phase === 'REVIEW_SUMMARY' ? 'p-8' : 'px-6 py-4'} shadow-[0_24px_80px_rgba(0,0,0,0.55)] ring-1 ring-white/5`}>
                            <div className={`flex flex-col items-center text-center ${phase === 'REVIEW_SUMMARY' ? 'gap-4 mb-8' : 'gap-2 mb-4'}`}>
                                <span className="inline-flex items-center rounded-full border border-red-500/25 bg-red-500/10 px-4 py-1 text-[10px] font-mono uppercase tracking-[0.3em] text-red-300">
                                    {phase === 'REVIEW_SUMMARY' ? (isZh ? '复盘概览' : 'Review Summary') : phase === 'REVIEW_DRILL' ? (isZh ? '复习练习' : 'Review Drill') : phase === 'REVIEW_CONFIRM' ? (isZh ? '掌握检查' : 'Mastery Check') : (isZh ? '即时测试' : 'Instant Test')}
                                </span>
                                <h2 className="text-4xl font-headline tracking-tight uppercase text-white">
                                    {phase === 'REVIEW_SUMMARY' ? (isZh ? '测后复盘' : 'Post Test Review') : phase === 'REVIEW_DRILL' ? (isZh ? '重新输入单词' : 'Retype The Word') : phase === 'REVIEW_CONFIRM' ? (isZh ? '是否已经掌握？' : 'Do You Own It?') : (isZh ? '再试一次' : 'One More Time')}
                                </h2>
                                <div className="text-sm text-gray-400 font-mono max-w-xl leading-relaxed text-center">
                                    {phase === 'REVIEW_SUMMARY' && (
                                        <HoverTranslationText
                                            text="These words require extra review before the session can truly end."
                                            translation="以下单词需要额外复盘，通过后本次测试才会真正结束。"
                                        />
                                    )}
                                    {phase === 'REVIEW_DRILL' && (
                                        <HoverTranslationText
                                            text={`Retype the word correctly ${REVIEW_REQUIRED_REPETITIONS} times before validation.`}
                                            translation={`请连续正确输入 ${REVIEW_REQUIRED_REPETITIONS} 次后再进入验收。`}
                                        />
                                    )}
                                    {phase === 'REVIEW_CONFIRM' && (
                                        <HoverTranslationText
                                            text="Confirm mastery to begin the instant test immediately."
                                            translation="确认掌握后会立刻进入即时测试。"
                                        />
                                    )}
                                    {phase === 'REVIEW_INSTANT_TEST' && (
                                        <HoverTranslationText
                                            text="Listen or use the meaning to spell the word."
                                            translation="根据发音或释义拼写单词，答对后进入下一题。"
                                        />
                                    )}
                                </div>
                            </div>

                            {phase === 'REVIEW_SUMMARY' && (
                                <div className="flex flex-col items-center gap-6">
                                    <div className="w-full rounded-3xl border border-red-500/20 bg-red-500/[0.06] p-6 text-left shadow-[0_0_30px_rgba(127,29,29,0.15)]">
                                        <p className="text-sm font-mono uppercase tracking-[0.25em] text-red-300 mb-3"><HoverTranslationText text="Need Review" translation="需要复习" /></p>
                                        <ul className="space-y-3 text-sm text-gray-200">
                                            {reviewQueue.map((item, index) => {
                                                const word = allWords.find(w => w.id === item.id);
                                                if (!word) return null;

                                                const reasonText = getReviewReasonLabel(item.reviewReason, isZh);

                                                return (
                                                    <li key={item.id} className="flex items-center justify-between gap-4 rounded-2xl border border-white/8 bg-white/[0.03] px-4 py-3">
                                                        <div>
                                                            <div className="font-headline text-lg tracking-wide text-white">{index + 1}. {word.text}</div>
                                                            <div className="text-xs text-gray-400">{wordMeaningForLanguage(word, isZh)}</div>
                                                        </div>
                                                        <span className="rounded-full border border-red-500/20 bg-red-500/10 px-3 py-1 text-[10px] font-mono uppercase tracking-[0.2em] text-red-200">{reasonText}</span>
                                                    </li>
                                                );
                                            })}
                                        </ul>
                                    </div>

                                    <button
                                        onClick={() => {
                                            resetReviewState();
                                            setPhase('REVIEW_DRILL');
                                        }}
                                        className="px-10 py-4 rounded-2xl bg-red-600 text-white font-headline text-lg tracking-wide uppercase hover:bg-red-500 transition-all shadow-[0_12px_28px_rgba(185,28,28,0.35)] hover:scale-[1.02] active:scale-95"
                                    >
                                        <HoverTranslationText text="Begin Review" translation="开始复习" />
                                    </button>
                                </div>
                            )}

                            {phase === 'REVIEW_DRILL' && (
                                <>
                                    <div className="mb-6 text-center">
                                        <p className="text-4xl font-headline tracking-[0.14em] uppercase text-white mb-3">{currentReviewWord.text}</p>
                                        <p className="text-sm text-red-200/90 font-body">{wordMeaningForLanguage(currentReviewWord, isZh)}</p>
                                    </div>

                                    <div className="flex justify-center gap-3 mb-4">
                                        {Array.from({ length: REVIEW_REQUIRED_REPETITIONS }).map((_, index) => (
                                            <div
                                                key={index}
                                                className={`h-2 w-16 rounded-full transition-all ${index < reviewDrillProgress ? 'bg-red-500 shadow-[0_0_12px_rgba(239,68,68,0.45)]' : 'bg-white/10'}`}
                                            />
                                        ))}
                                    </div>

                                    <LargeWordInput
                                        value={reviewInputValue}
                                        onChange={(val) => {
                                            setReviewInputValue(val);
                                            if (reviewFeedback === 'wrong') setReviewFeedback('idle');
                                        }}
                                        onEnter={handleReviewDrillSubmit}
                                        status={reviewFeedback}
                                        placeholder={isZh ? '再次输入单词…' : 'Retype word…'}
                                        theme="review"
                                        fitToContent={true}
                                        maxWidth="calc(100vw - 10rem)"
                                    />

                                    <div className="mt-3 flex justify-center gap-4">
                                        <button
                                            data-ui-sound="off"
                                            onClick={() => playAudio(currentReviewWord)}
                                            className="px-6 py-3 rounded-2xl border border-red-500/20 bg-red-500/10 text-red-200 font-mono text-sm uppercase tracking-wider hover:bg-red-500/20 transition-all"
                                        >
                                            <HoverTranslationText text="Replay Audio" translation="重播发音" />
                                        </button>
                                        <button
                                            data-ui-sound="off"
                                            onClick={handleReviewDrillSubmit}
                                            disabled={!reviewInputValue.trim()}
                                            className="px-8 py-3 rounded-2xl bg-red-600 text-white font-headline text-lg uppercase tracking-wide hover:bg-red-500 transition-all disabled:opacity-40 shadow-[0_12px_28px_rgba(185,28,28,0.35)]"
                                        >
                                            <HoverTranslationText text="Confirm Input" translation="确认输入" />
                                        </button>
                                    </div>
                                </>
                            )}

                            {phase === 'REVIEW_CONFIRM' && (
                                <div className="flex flex-col items-center gap-4">
                                    <div className="max-w-full break-words text-center">
                                        <p className="text-4xl font-headline tracking-[0.14em] uppercase text-white mb-3">{currentReviewWord.text}</p>
                                        <p className="text-sm text-red-200/90 font-body">{wordMeaningForLanguage(currentReviewWord, isZh)}</p>
                                    </div>
                                    {(!currentReviewWord.language || /^en(?:-|$)/i.test(currentReviewWord.language)) && (
                                        <FamilySummary text={currentReviewWord.text} meaning={reviewMeaning} />
                                    )}

                                    <div className="flex flex-wrap justify-center gap-4">
                                        <button
                                            onClick={() => {
                                                resetReviewState();
                                                setPhase('REVIEW_DRILL');
                                            }}
                                            className="px-8 py-4 rounded-2xl border border-white/10 bg-white/5 text-gray-200 font-headline text-lg uppercase tracking-wide hover:bg-white/10 transition-all"
                                        >
                                            <HoverTranslationText text="Keep Drilling" translation="继续练习" />
                                        </button>
                                        <button
                                            onClick={() => {
                                                resetReviewState();
                                                setPhase('REVIEW_INSTANT_TEST');
                                            }}
                                            className="px-8 py-4 rounded-2xl bg-red-600 text-white font-headline text-lg uppercase tracking-wide hover:bg-red-500 transition-all shadow-[0_12px_28px_rgba(185,28,28,0.35)]"
                                        >
                                            <HoverTranslationText text="Start Instant Test" translation="开始即时测试" />
                                        </button>
                                    </div>
                                </div>
                            )}

                            {phase === 'REVIEW_INSTANT_TEST' && (
                                <>
                                    <div className="mb-6 text-center">
                                        <p className="text-[10px] font-mono uppercase tracking-[0.3em] text-red-300 mb-3"><HoverTranslationText text="Meaning Cue" translation="释义提示" /></p>
                                        <p className="text-2xl font-headline tracking-wide text-white">{wordMeaningForLanguage(currentReviewWord, isZh)}</p>
                                    </div>

                                    <LargeWordInput
                                        value={reviewInputValue}
                                        onChange={(val) => {
                                            setReviewInputValue(val);
                                            if (reviewFeedback === 'wrong') setReviewFeedback('idle');
                                        }}
                                        onEnter={handleReviewInstantCheck}
                                        status={reviewFeedback}
                                        placeholder={isZh ? '凭记忆输入单词…' : 'Type from memory…'}
                                        theme="review"
                                        fitToContent={true}
                                        maxWidth="calc(100vw - 10rem)"
                                    />

                                    <div className="mt-3 flex justify-center gap-4">
                                        <button
                                            data-ui-sound="off"
                                            onClick={() => playAudio(currentReviewWord)}
                                            className="px-6 py-3 rounded-2xl border border-red-500/20 bg-red-500/10 text-red-200 font-mono text-sm uppercase tracking-wider hover:bg-red-500/20 transition-all"
                                        >
                                            <HoverTranslationText text="Play Audio" translation="播放发音" />
                                        </button>
                                        <button
                                            data-ui-sound="off"
                                            onClick={handleReviewInstantCheck}
                                            disabled={!reviewInputValue.trim()}
                                            className="px-8 py-3 rounded-2xl bg-red-600 text-white font-headline text-lg uppercase tracking-wide hover:bg-red-500 transition-all disabled:opacity-40 shadow-[0_12px_28px_rgba(185,28,28,0.35)]"
                                        >
                                            <HoverTranslationText text="Pass Instant Test" translation="提交答案" />
                                        </button>
                                    </div>
                                </>
                            )}
                        </div>

                        {phase !== 'REVIEW_INSTANT_TEST' && (
                            <div className="w-full max-w-3xl rounded-3xl border border-red-500/10 bg-[#120c0d] p-6 ring-1 ring-white/5">
                                <p className="text-[10px] font-mono text-gray-600 uppercase tracking-widest mb-4"><HoverTranslationText text="Review Queue" translation="复习队列" /></p>
                                <div className="flex flex-wrap gap-3">
                                    {reviewQueue.map((item, index) => {
                                        const word = allWords.find(w => w.id === item.id);
                                        if (!word) return null;

                                        const isActive = index === reviewIndex;
                                        const isPassed = index < reviewIndex;

                                        return (
                                            <div
                                                key={item.id}
                                                className={`rounded-2xl border px-4 py-3 text-sm font-mono transition-all ${isPassed ? 'border-red-500/30 bg-red-500/10 text-red-100' : isActive ? 'border-red-400/40 bg-red-500/10 text-red-200 shadow-[0_0_18px_rgba(185,28,28,0.18)]' : 'border-white/10 bg-white/[0.03] text-gray-400'}`}
                                            >
                                                <div className="font-headline tracking-wide text-white mb-1">{word.text}</div>
                                                <div className="text-[10px] uppercase tracking-[0.2em] opacity-80">
                                                    {getReviewReasonBadge(item.reviewReason, t)}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            </div>
        );
    }

  if (!currentWord) return null;

    // The app's paced repair updates allWords. Read its latest meaning without
    // changing the test queue, restarting pronunciation, or blocking the test.
    const meaningWord = latestTestWordMeaning(currentWord, allWords);
    const currentChineseMeaning = wordMeaningForLanguage(meaningWord, isZh);
    const typingFlowMetrics = getTypingFlowMetrics(liveCharsPerMinute);
    const typingFlowLedColors = [
        '#ff3b30',
        '#ff453a',
        '#ff8c1a',
        '#ff9f0a',
        '#ffd60a',
        '#ffe45c',
        '#d4ff3b',
        '#9ef01a',
        '#52ff78',
        '#2ee67c',
    ];

  return (
    <div className="fixed top-16 inset-x-0 bottom-0 bg-[#0a0a0a] flex flex-col z-50 text-white overflow-hidden">
      {isSyncing && <SyncOverlay showForceExit={showForceExit} onForceExit={onCancel} />}
      {showConfetti && <Confetti {...confettiConfig} />}
      {notification && (
        <div className={`fixed top-4 left-1/2 transform -translate-x-1/2 z-[200] px-6 py-3 rounded-xl border shadow-2xl flex items-center gap-3 animate-in slide-in-from-top-4 duration-300
            ${notification.type === 'error' ? 'bg-red-500/10 border-red-500/30 text-red-200' : 'bg-blue-500/10 border-blue-500/30 text-blue-200'}`}>
            <span className="material-symbols-outlined text-lg">
                {notification.type === 'error' ? 'warning' : 'info'}
            </span>
            <span className="font-mono text-xs font-bold">{isZh ? `“${notification.word}” 已因提示试错过多记入测后复盘` : `“${notification.word}” was added to your review after repeated hint attempts`}</span>
        </div>
      )}
      
      {/* Top Progress Bar */}
      <div className="h-2 w-full bg-gray-900 border-b border-white/5">
        <div 
          className="h-full bg-gradient-to-r from-blue-600 to-blue-400 transition-all duration-500 ease-out shadow-[0_0_15px_rgba(59,130,246,0.5)]" 
          style={{ width: `${((currentIndex + 1) / queue.length) * 100}%` }}
        />
      </div>

      {/* Header */}
      <div className="p-6 flex justify-between items-center bg-[#0a0a0a]/50 backdrop-blur-sm z-10 relative">
        <div className="flex items-center gap-4">
            <button onClick={() => handleExit('CANCEL')} className="p-2 bg-white/5 hover:bg-white/10 rounded-xl text-gray-500 hover:text-white transition-all">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
            </button>
            <div className="flex flex-col">
                <span className="text-[10px] font-mono text-gray-600 uppercase tracking-widest leading-none mb-1"><HoverTranslationText text="Progress" translation="进度" /></span>
                <span className="text-sm font-bold font-mono text-blue-500">{currentIndex + 1} / {queue.length}</span>
            </div>
        </div>
        <div className="absolute left-1/2 top-1/2 flex w-[460px] max-w-[48vw] -translate-x-1/2 -translate-y-1/2 items-center gap-4 px-4">
            <span className="shrink-0 text-[10px] font-mono text-gray-600 uppercase tracking-[0.24em] leading-none"><HoverTranslationText text="Typing Flow" translation="输入节奏" /></span>
            <div className="flex flex-1 items-center gap-1.5 rounded-full bg-[#030303]/55 px-2.5 py-1.5 shadow-[inset_0_0_18px_rgba(255,255,255,0.03)]">
                {typingFlowLedColors.map((color, index) => {
                    const isLit = index < typingFlowMetrics.litLedCount;

                    return (
                        <span
                            key={color}
                            className="h-3.5 flex-1 rounded-[999px] border transition-all duration-150 ease-out"
                            style={{
                                background: isLit ? color : 'rgba(255,255,255,0.05)',
                                borderColor: isLit ? `${color}99` : 'rgba(255,255,255,0.08)',
                                boxShadow: isLit
                                    ? `0 0 8px ${color}aa, 0 0 16px ${color}${Math.round(typingFlowMetrics.glowStrength * 255).toString(16).padStart(2, '0')}`
                                    : 'inset 0 0 6px rgba(255,255,255,0.03)',
                                opacity: isLit ? 1 : 0.28,
                                transform: isLit ? 'scaleY(1)' : 'scaleY(0.88)',
                            }}
                        />
                    );
                })}
            </div>
            <div className="flex shrink-0 items-center gap-3 text-[11px] font-mono leading-none whitespace-nowrap">
                <span className="text-emerald-300">{Math.round(liveCharsPerMinute / 5) || 0} <HoverTranslationText text="WPM" translation="词/分钟" /></span>
                <span className="text-gray-500">•</span>
                <span className="text-white"><HoverTranslationText text="Word" translation="单词" /> {formatDurationCompact(currentWordElapsedMs)}</span>
            </div>
        </div>
        <div className="flex items-center gap-8">
            <div className="flex flex-col items-end">
                <span className="text-[10px] text-gray-600 uppercase tracking-widest leading-none mb-1"><HoverTranslationText text="Time Elapsed" translation="已用时间" /></span>
                <span className="font-mono text-white">{elapsedTime}s</span>
            </div>
            <div className="flex flex-col items-end">
                <span className="text-[10px] text-gray-600 uppercase tracking-widest leading-none mb-1"><HoverTranslationText text="Streak" translation="连对次数" /></span>
                <span className="font-mono text-orange-500 font-bold">{streak}</span>
            </div>
        </div>
      </div>

      {/* Scrollable Content Area */}
      <div className="flex-1 overflow-y-auto no-scrollbar pb-20">
        <div className="test-answer-stage flex flex-col items-center justify-center p-4 min-h-[500px]">
            {/* The Main Card */}
            <div className="test-question-card relative w-full max-w-2xl aspect-video bg-[#111] rounded-[2rem] shadow-2xl border border-white/5 mb-8 group ring-1 ring-white/10">
                <div className="absolute inset-0 overflow-hidden rounded-[inherit]">
                    {currentWord.image_url ? (
                        <img
                          src={currentWord.image_url}
                          alt="Hint"
                          className={`w-full h-full object-cover transition-all duration-700 ${hintLevel < 2 ? 'blur-3xl saturate-0 scale-110' : 'blur-0'}`}
                        />
                    ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center text-gray-700 bg-[#0d0d0d]">
                            <svg className="w-12 h-12 mb-2 opacity-20" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
                            <span className="text-[10px] font-mono uppercase tracking-[0.2em]"><HoverTranslationText text="Visual Hint Pending" translation="图片提示待加载" /></span>
                        </div>
                    )}

                    <div className="absolute inset-0 bg-gradient-to-t from-black via-transparent to-transparent opacity-80" />

                    <div className="absolute inset-x-0 bottom-0 p-8 text-center">
                        {isRevealed && (
                            <div className="animate-in slide-in-from-bottom-2 duration-300">
                                <span className={`text-4xl font-black tracking-[0.2em] uppercase block mb-2 ${feedback === 'CORRECT' ? 'text-electric-green' : 'text-red-500'}`}>
                                    {currentWord.text}
                                </span>
                                <div className="inline-block px-3 py-1 bg-white/10 backdrop-blur-md rounded-lg text-gray-400 font-mono text-xs border border-white/5">
                                  {meaningWord.phonetic || "/ ... /"}
                                </div>
                            </div>
                        )}
                        {hintLevel >= 2 && !isRevealed && (
                            <div className="animate-in fade-in duration-500">
                                <p className="text-xl text-gray-300 font-light italic leading-relaxed max-w-lg mx-auto">
                                  "{currentChineseMeaning}"
                                </p>
                            </div>
                        )}
                    </div>

                    <button
                      data-ui-sound="off"
                      onClick={() => playAudio(currentWord)}
                      className={`absolute top-6 right-6 p-4 bg-blue-500 text-black rounded-2xl hover:bg-blue-400 transition-all shadow-xl flex items-center gap-2 group/play ${isPlayingAudio ? 'animate-pulse scale-95' : ''}`}
                      title={isZh ? '重播发音' : 'Replay audio'}
                    >
                        <svg className="w-6 h-6" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM9.555 7.168A1 1 0 008 8v4a1 1 0 001.555.832l3-2a1 1 0 000-1.664l-3-2z" clipRule="evenodd" /></svg>
                        <span className="font-headline text-xs tracking-widest hidden group-hover/play:inline"><HoverTranslationText text="REPLAY" translation="重播" /></span>
                    </button>
                </div>

                {(feedback !== 'NONE' || isRevealed || hintLevel > 0 || showChineseHint) && (
                    <DailyCompanion className="test-question-companion" day={companionDay} size={136}
                      pose={feedback === 'CORRECT' ? 'celebrate' : feedback === 'WRONG' || isRevealed ? 'wait' : 'read'}
                      gesture={feedback === 'CORRECT' ? 'nod' : undefined}
                      cue={`${currentWord.id}-${hintLevel}-${showChineseHint}`} />
                )}
            </div>

            {/* Action Zone */}
            <div className="w-full max-w-4xl px-4 md:px-0 flex flex-col items-center">
                {/* Attempt Indicators */}
                {!isRevealed && feedback !== 'CORRECT' && (
                    <div className="flex gap-3 mb-2 animate-in fade-in slide-in-from-bottom-2 duration-500">
                        {[0, 1, 2].map((i) => (
                            <div 
                                key={i}
                                className={`w-10 h-1.5 rounded-full transition-all duration-500 ${
                                    i < (3 - currentAttempts)
                                        ? 'bg-electric-blue shadow-[0_0_10px_rgba(0,240,255,0.5)]'
                                        : 'bg-mid-charcoal'
                                }`}
                            />
                        ))}
                    </div>
                )}
                
                <div className={`w-full transition-all duration-500 ${feedback === 'CORRECT' ? 'scale-105' : ''}`}>
                    <LargeWordInput
                      value={isRevealed ? currentWord.text : inputValue}
                      onChange={handleTypingChange}
                      onEnter={checkAnswer}
                      ariaLabel={isZh ? '输入单词' : 'Type the word'}
                      fillWidth
                      maxWidth="100%"
                      disabled={feedback === 'CORRECT' || isRevealed}
                      status={feedback === 'CORRECT' ? 'correct' : feedback === 'WRONG' ? 'wrong' : 'idle'}
                      showWordBlocks={hintLevel >= 1}
                      targetWord={currentWord.text}
                  />
                </div>

                <div className="test-answer-actions mt-8 flex items-center gap-6">
                    {isRevealed ? (
                        <button 
                          onClick={() => handleNext(0)}
                          className="px-12 py-4 bg-red-600 text-white rounded-[2rem] font-headline text-lg hover:bg-red-700 transition-all shadow-[0_10px_30px_rgba(220,38,38,0.3)] flex items-center gap-4 animate-in zoom-in duration-300 pointer-events-auto cursor-pointer"
                        >
                            <span><HoverTranslationText text="I'LL LEARN IT" translation="加入复习" /></span>
                            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" /></svg>
                        </button>
                    ) : feedback !== 'CORRECT' ? (
                      <>
                          <button 
                              onClick={handleHint}
                              disabled={hintLevel >= 2}
                              className="group flex flex-col items-center gap-2 transition-all disabled:opacity-20"
                          >
                              <div className="w-14 h-14 rounded-full border border-white/10 flex items-center justify-center group-hover:border-blue-500/50 group-hover:bg-blue-500/5 transition-all">
                                  <svg className="w-6 h-6 text-gray-500 group-hover:text-blue-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                              </div>
                              <span className="text-[10px] font-mono text-gray-600 group-hover:text-blue-500 tracking-widest uppercase"><HoverTranslationText text="Add Hint" translation="添加提示" /></span>
                          </button>

                          <div className="h-8 w-[1px] bg-white/5" />
                          
                          <button 
                              onClick={() => {
                                if (chineseWordMeaning(meaningWord)) lastDefinitionKey.current = `${roundIdRef.current}:${currentIndex}:${currentWord.id}`;
                                setShowChineseHint(!showChineseHint);
                              }}
                              className="group flex flex-col items-center gap-2 transition-all"
                                                            aria-pressed={showChineseHint}
                                                            title={isZh ? (showChineseHint ? '隐藏释义' : '显示释义') : (showChineseHint ? 'Hide definition' : 'Show definition')}
                          >
                                                               <div className={`flex h-14 items-center justify-center border border-white/10 px-4 transition-all ${showChineseHint ? 'min-w-[12rem] rounded-full border-emerald-500/50 bg-emerald-500/10' : 'w-14 rounded-full group-hover:border-green-500/50 group-hover:bg-green-500/5'}`}>
                                                                    {showChineseHint ? (
                                                                        <span className="line-clamp-2 text-center text-xs font-medium leading-snug text-emerald-200">{currentChineseMeaning}</span>
                                                                    ) : (
                                                                        <svg className="w-6 h-6 text-gray-500 group-hover:text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 7h16M4 12h10M4 17h7" /></svg>
                                                                    )}
                              </div>
                                                            <span className="text-[10px] font-mono text-gray-600 group-hover:text-green-500 tracking-widest uppercase">{isZh ? (showChineseHint ? '隐藏释义' : '显示释义') : (showChineseHint ? 'Hide definition' : 'Show definition')}</span>
                          </button>

                          <div className="h-8 w-[1px] bg-white/5" />

                          <button data-ui-sound="off"
                              onClick={handleReveal}
                              className="group flex flex-col items-center gap-2 transition-all"
                          >
                              <div className="w-14 h-14 rounded-full border border-white/10 flex items-center justify-center group-hover:border-red-500/50 group-hover:bg-red-500/5 transition-all">
                                  <svg className="w-6 h-6 text-gray-500 group-hover:text-red-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" /></svg>
                              </div>
                              <span className="text-[10px] font-mono text-gray-600 group-hover:text-red-500 tracking-widest uppercase"><HoverTranslationText text="Reveal" translation="揭示答案" /></span>
                          </button>
                      </>
                    ) : null}
                </div>

                                {!isRevealed && feedback !== 'CORRECT' && (
                                    <p className="mt-5 md:mt-2 text-[10px] font-mono uppercase tracking-[0.24em] text-gray-600"><HoverTranslationText text="Press Enter to check answer" translation="按 Enter 检查答案" /></p>
                                )}
            </div>

            {/* Six 220px history cards and five 12px gaps. */}
            {historyItems.length > 0 && (
                <section aria-labelledby="test-completed-words" className="w-full max-w-[1380px] mt-12 pt-8 border-t border-white/5">
                     <h2 id="test-completed-words" className="text-[10px] font-mono text-gray-600 uppercase tracking-widest mb-4 flex items-center justify-center gap-2">
                         <span className="material-symbols-outlined text-sm" aria-hidden="true">history</span>
                         <HoverTranslationText text="Completed Words" translation="已完成单词" />
                     </h2>
                    <div className="flex flex-wrap justify-center gap-3">
                        {historyItems.map((result) => {
                            const word = allWords.find(w => w.id === result.id);
                            if (!word) return null;
                            return <HistoryCard key={result.id} result={result} word={word} />;
                        })}
                    </div>
                </section>
            )}
        </div>
      </div>
    </div>
  );
};

export default TestModeV2;
