import { useLocalMonsterDay } from '../hooks/useLocalMonsterDay';
import './TestModeV2.css';
import { DailyCompanion } from './DailyCompanion';
import { useTypingMusic } from '../hooks/useTypingMusic';
import { LetterSpark, TypingCompanion } from './TypingCompanion';
import { streakCheer } from '../utils/typingMusic';
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import type { WordEntry, CompletedTestSummary } from '../types';
import { playWordAudio as playWordAudioService, preloadWordAudio } from '../services/dictionaryService';
import { stopCurrentAudio as stopPronunciationAudio, clearAudioCache } from '../services/pronunciationService';
import { adaptiveWordSelector, type SmartTestQueueSummary } from '../services/adaptiveWordSelector';
import { getReviewSchedule } from '../services/reviewScheduler';
import { LargeWordInput } from './LargeWordInput';
import { MeaningFlipCard } from './MeaningFlipCard';
import { HoverTranslationText } from './HoverTranslationText';
import { useLanguage } from '../contexts/LanguageContext';
import { chineseWordMeaning, wordMeaningForLanguage } from '../utils/wordMeaningLocale';
import { forEachWithConcurrency, latestTestWordMeaning, preloadHintImage, randomTestQueue, testAudioSignature } from '../services/testPreparation';
import { WORD_LEARNING_CONFIG } from '../config/wordLearningConfig';
import { dictationRankRule } from '../utils/dailyPoints';
import type { LearningResult } from '../services/learningRecordStore';
import { playCompanionSound, stopSpellingSounds } from '../utils/companionSound';
import { assessClassicInput, buildClassicSummary, classicLearningResult } from '../services/classicTest';
import { checkClassicCopy, classicAnswerFlags, classicSpeedLabel } from '../utils/classicResults';
import { meaningWithoutAnswer, needsMeaningContext, normalizeSpelling, spellingFeedback } from '../utils/classicSpelling';
import { previousClassicProgress, rememberClassicProgress } from '../utils/classicProgress';
import { ClassicTestResults, type ClassicResultItem } from './ClassicTestResults';

interface WordAttempt {
  result: LearningResult;
  eventId: string;
  occurredAt: number;
  submitted: boolean;
  usedDefinition: boolean;
}

interface TestModeV2Props {
  userId: string;
  allWords: WordEntry[];
  initialSessionIds: string[];
  initialWordIds?: string[];
  todayCount: number;
  exitRef?: React.Ref<() => void>;
  onSaveComplete: (summary: CompletedTestSummary) => Promise<void>;
  onExit: () => void;
  onUpdateWord: (id: string, attempt: WordAttempt) => void;
}

type TestWordResult = ClassicResultItem & { id: string };
type Answer = { item: TestWordResult; attempt: WordAttempt };
type Correction = ReturnType<typeof spellingFeedback>;
const MAX_ATTEMPTS = WORD_LEARNING_CONFIG.ui.maxStandardAttempts;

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

const HistoryCard = React.memo(function HistoryCard({ result, word }: { result: TestWordResult, word: WordEntry }) {
    let bgColor = 'bg-blue-500/15 border-blue-500/40 text-blue-300';
    let statusIcon = 'volume_up';

    if (result.correct && !result.hasUsedHint && !result.usedDefinition) {
        bgColor = 'bg-green-500/20 border-green-500/50 text-green-400';
        statusIcon = 'check';
    } else if (result.correct) {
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
                    <span className="material-symbols-outlined text-sm" aria-hidden="true">{statusIcon}</span>
                    <div className="flex flex-col min-w-0">
                        <span className="font-bold text-sm tracking-wide text-white truncate">{word.text}</span>
                        <span className="text-[10px] font-mono opacity-80">
                            {result.score.toFixed(1)} <HoverTranslationText text="pts ·" translation="分 ·" /> {formatDurationCompact(result.timeSpentMs)} · <HoverTranslationText text={classicSpeedLabel(result, false)} translation={classicSpeedLabel(result, true)} />
                        </span>
                    </div>
                </div>
            }
        />
    );
});

const TestModeV2: React.FC<TestModeV2Props> = ({
  userId, allWords, initialSessionIds, initialWordIds, onSaveComplete, onExit, onUpdateWord, exitRef,
  todayCount,
}) => {
  const { isZh } = useLanguage();
  const copy = (zh: string, en: string) => isZh ? zh : en;
  const companionDay = useLocalMonsterDay();
  const [selectedCount, setSelectedCount] = useState<number | null>(null);
  const [confirmedCount, setConfirmedCount] = useState<number | null>(null);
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
  // The existing range control is the only count picker. Step by one word
  // so even a library of thousands can be narrowed to an exact short test.
  const previewCount = Math.min(selectedCount ?? availablePool.length, availablePool.length);
  const targetCount = Math.min(confirmedCount ?? previewCount, availablePool.length);
  const coverage = availablePool.length ? Math.round(previewCount / availablePool.length * 100) : 0;
  const smartPlan = useMemo(() => smartSelectionEnabled && !isStarted
    ? adaptiveWordSelector.planSmartTestQueue(availablePool, targetCount)
    : null, [availablePool, isStarted, smartSelectionEnabled, targetCount]);
  const confirmCoverage = () => {
    setConfirmedCount(previewCount);
    setIsSelectionConfirmed(true);
  };
  const [queue, setQueue] = useState<WordEntry[]>([]);
  const queueMatchesPlan = useMemo(() => queue.length === targetCount
    && (!smartPlan || smartPlan.words.every((word, index) => word.id === queue[index]?.id)),
  [queue, smartPlan, targetCount]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const music = useTypingMusic(currentIndex);
  const [inputValue, setInputValue] = useState('');
  const [hintLevel, setHintLevel] = useState(0); // 0: Audio, 1: Letter Blocks, 2: Image + Meaning
  const [showChineseHint, setShowChineseHint] = useState(false);
  const [usedDefinition, setUsedDefinition] = useState(false);
  const [misses, setMisses] = useState(0);
  const [copyDone, setCopyDone] = useState(false);
  const [copyMiss, setCopyMiss] = useState('');
  const [hintMisses, setHintMisses] = useState(0);
  const composing = useRef(false);
  const [manualContinue, setManualContinue] = useState(false);
  const [freeTry, setFreeTry] = useState(false);
  const [previous, setPrevious] = useState<string>();
  const [correction, setCorrection] = useState<Correction>();
  const [notice, setNotice] = useState('');
  const [results, setResults] = useState<TestWordResult[]>([]);
  const [summary, setSummary] = useState<CompletedTestSummary>();
  const [saveState, setSaveState] = useState<'saving' | 'saved' | 'error'>('saving');
  const [unsaved, setUnsaved] = useState<Answer>();
  const [confirmExit, setConfirmExit] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const roundIdRef = useRef('');
  const startedAt = useRef(0);
  const answerLocked = useRef(false);
  const saving = useRef(false);
  const field = useRef<HTMLInputElement>(null);
  const practiceCopyField = useRef<HTMLInputElement>(null);
  const nextButton = useRef<HTMLButtonElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const currentWord = queue[currentIndex];
  const finished = isStarted && currentIndex === queue.length;
  const resolved = results[currentIndex];
  const isRevealed = !!resolved?.wasRevealed;
  const copying = isRevealed && !copyDone;
  const wordComplete = !!resolved && !copying;
  const historyItems = useMemo(() => {
    if (!currentIndex || finished) return [];
    const latest = new Map(allWords.map(word => [word.id, word]));
    return results.slice(0, currentIndex).reverse().map(result => (
      <HistoryCard key={result.id} result={result} word={latest.get(result.id) ?? result.word} />
    ));
  }, [currentIndex, results, allWords, finished]);
  const [streak, setStreak] = useState(0);
  const [currentWordElapsedMs, setCurrentWordElapsedMs] = useState(0);
  const [liveCharsPerMinute, setLiveCharsPerMinute] = useState(0);
  const typingEventsRef = useRef<number[]>([]);
  const wordStartedAt = useRef(0);
  const pausedTime = useRef(0);
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [playbackError, setPlaybackError] = useState<'initial' | 'replay' | null>(null);
  const heard = useRef(false);
  const playbackSequence = useRef(0);
  // Loading States & Refs
  const [isResourcesLoaded, setIsResourcesLoaded] = useState(false);
  const [isRetryingAudio, setIsRetryingAudio] = useState(false);
  const [missingResources, setMissingResources] = useState<{images: number, audio: number}>({ images: 0, audio: 0 });
  // Never include failed recordings in a listening test. Retry only the missing words.
  const failedAudioRef = useRef<Set<string>>(new Set());
  const preparationRef = useRef<AbortController | null>(null);
  // Per-resource preload progress for the detailed Loading bar (audio X/Y · images X/Y)
  const [resourceProgress, setResourceProgress] = useState({ audioReady: 0, audioTotal: 0, imagesReady: 0, imagesTotal: 0 });
  const isMountedRef = useRef(true);

  // Mirror the queue into a ref so async loops (preload, retry) can read the
  // latest words WITHOUT depending on the `queue` array reference. The parent
  // hands us a brand-new `allWords` array (and thus a new `queue`) whenever it
  // re-renders words — e.g. every time background image generation completes for
  // a newly-added word. Depending on that reference restarted the preload loop
  // and reset progress to 0, causing the loading bar to flicker.
  const queueRef = useRef<WordEntry[]>(queue);
  queueRef.current = queue;

  const queueSignature = useMemo(() => testAudioSignature(queue), [queue]);

  // Lifecycle
  useEffect(() => {
    isMountedRef.current = true;
    return () => { isMountedRef.current = false; };
  }, []);

  React.useLayoutEffect(() => {
    // Update the queue and close the start gate before a stale recording can be used.
    // Once the test starts, the selected questions stay fixed for the entire round.
    if (isStarted || !isSelectionConfirmed) return;
    const current = queueRef.current;
    const next = smartPlan?.words ?? randomTestQueue(current, availablePool, targetCount);
    if (next.length === current.length && next.every((word, index) => word === current[index])) return;

    if (testAudioSignature(next) !== queueSignature) setIsResourcesLoaded(false);
    setQueue(next);
  }, [availablePool, isStarted, isSelectionConfirmed, smartPlan, targetCount, queueSignature]);

  // Re-attempt pronunciation preload for words still in failedAudioRef.
  // Used both for auto-retry (inside the preload effect) and the manual "retry" button.
  // Reads from queueRef (always fresh) and has no reactive deps, so this callback
  // keeps a stable identity forever — which lets the preload effect depend on it
  // without re-firing on queue reference churn.
  const retryFailedAudio = useCallback(async (): Promise<void> => {
    const controller = preparationRef.current;
    const isCurrent = () => isMountedRef.current && !!controller && !controller.signal.aborted
      && preparationRef.current === controller;
    if (!isCurrent() || failedAudioRef.current.size === 0) return;
    setIsRetryingAudio(true);
    try {
      const failedWords = queueRef.current.filter(word => failedAudioRef.current.has(word.id));
      await forEachWithConcurrency(failedWords, 4, controller!.signal, async word => {
        const ok = await preloadWordAudio(word.text, word.language || 'en', 12000, word.audio_url).catch(() => false);
        if (isCurrent() && ok && failedAudioRef.current.delete(word.id)) {
          setResourceProgress(progress => ({ ...progress, audioReady: progress.audioReady + 1 }));
        }
      });
    } finally {
      if (isCurrent()) {
        setIsRetryingAudio(false);
        setMissingResources(previous => ({ ...previous, audio: failedAudioRef.current.size }));
      }
    }
  }, []);

  useEffect(() => {
    const snapshot = queueRef.current;
    if (isStarted || snapshot.length === 0) return;
    const controller = new AbortController();
    preparationRef.current = controller;
    const isCurrent = () => isMountedRef.current && !controller.signal.aborted
      && preparationRef.current === controller;

    setIsResourcesLoaded(false);
    setIsRetryingAudio(false);
    failedAudioRef.current = new Set();
    setMissingResources({ images: 0, audio: 0 });
    setResourceProgress({ audioReady: 0, audioTotal: snapshot.length, imagesReady: 0,
      imagesTotal: snapshot.filter(word => word.image_url).length });

    const loadAudio = async () => {
      await forEachWithConcurrency(snapshot, 4, controller.signal, async word => {
        let ready = false;
        try { ready = await preloadWordAudio(word.text, word.language || 'en', 12000, word.audio_url); }
        catch { /* Failed pronunciation remains behind the strict retry gate. */ }
        if (!isCurrent()) return;
        if (ready) setResourceProgress(progress => ({ ...progress, audioReady: progress.audioReady + 1 }));
        else failedAudioRef.current.add(word.id);
      });
      if (isCurrent() && failedAudioRef.current.size > 0) await retryFailedAudio();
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

    return () => controller.abort();
  }, [queueSignature, retryFailedAudio]);

  const stopAudio = useCallback(() => {
    stopSpellingSounds();
    playbackSequence.current++;
    void stopPronunciationAudio();
    window.speechSynthesis?.cancel();
  }, []);
  useEffect(() => () => { stopAudio(); clearAudioCache(); }, [stopAudio]);

  const replay = useCallback(async (word: WordEntry) => {
    stopAudio();
    const sequence = playbackSequence.current;
    const played = await playWordAudioService(word.text, word.language || 'en', word.audio_url).catch(() => false);
    return played && playbackSequence.current === sequence;
  }, [stopAudio]);

  const playQuestion = useCallback(async (word: WordEntry) => {
    setIsPlayingAudio(true);
    const playing = replay(word);
    const sequence = playbackSequence.current;
    const ok = await playing;
    if (!isMountedRef.current || sequence !== playbackSequence.current) return;
    setIsPlayingAudio(false);
    setPlaybackError(ok ? null : heard.current || answerLocked.current ? 'replay' : 'initial');
    if (answerLocked.current) return;
    if (ok) {
      heard.current = true;
      if (!wordStartedAt.current) wordStartedAt.current = Date.now();
    } else if (!heard.current && wordStartedAt.current) {
      pausedTime.current += Math.max(0, Date.now() - wordStartedAt.current);
      wordStartedAt.current = 0;
    }
  }, [replay]);

  useEffect(() => {
    if (!isStarted || !currentWord) return;
    void playQuestion(currentWord);
    return stopAudio;
  }, [isStarted, currentWord, playQuestion, stopAudio]);

  const elapsed = () => pausedTime.current + (wordStartedAt.current ? Math.max(0, Date.now() - wordStartedAt.current) : 0);
  useEffect(() => {
    if (!isStarted || finished || wordComplete || unsaved) return;
    const timer = window.setInterval(() => {
      const windowMs = WORD_LEARNING_CONFIG.scoring.timing.speedWindowMs;
      const cutoff = Date.now() - windowMs;
      typingEventsRef.current = typingEventsRef.current.filter(time => time >= cutoff);
      setLiveCharsPerMinute(Math.round(typingEventsRef.current.length * 60000 / windowMs));
      if (!copying) setCurrentWordElapsedMs(elapsed());
    }, 120);
    return () => clearInterval(timer);
  }, [isStarted, finished, wordComplete, copying, unsaved]);

  const saveRound = async (round: CompletedTestSummary) => {
    if (saving.current) return;
    saving.current = true;
    setSaveState('saving');
    try {
      await onSaveComplete(round);
      if (isMountedRef.current) setSaveState('saved');
    } catch (error) {
      console.error('[Classic] Round not saved:', error);
      if (isMountedRef.current) setSaveState('error');
    } finally {
      saving.current = false;
    }
  };

  const advance = useCallback(() => {
    if (!wordComplete || !answerLocked.current || confirmExit) return;
    answerLocked.current = false;
    stopAudio();
    setInputValue('');
    setPrevious(undefined);
    setNotice('');
    setCorrection(undefined);
    setHintLevel(0);
    setShowChineseHint(false);
    setUsedDefinition(false);
    setMisses(0);
    setCopyDone(false);
    setCopyMiss('');
    setHintMisses(0);
    setFreeTry(false);
    setManualContinue(false);
    composing.current = false;
    setPlaybackError(null);
    heard.current = false;
    wordStartedAt.current = 0;
    pausedTime.current = 0;
    typingEventsRef.current = [];
    setLiveCharsPerMinute(0);
    setCurrentWordElapsedMs(0);
    setCurrentIndex(index => index + 1);
  }, [confirmExit, wordComplete, stopAudio]);

  const focusInput = useCallback(() => {
    field.current?.focus({ preventScroll: true });
  }, []);
  React.useLayoutEffect(() => {
    if (!isStarted || finished || confirmExit) return;
    if (stage.current) stage.current.scrollTop = 0;
    if (wordComplete || unsaved) nextButton.current?.focus({ preventScroll: true });
    else focusInput();
  }, [currentIndex, isStarted, finished, wordComplete, copying, unsaved, confirmExit, focusInput]);

  useEffect(() => {
    if (!resolved?.correct || confirmExit || manualContinue || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const delay = resolved.progressMessage && !resolved.hadMistake ? 2000
      : resolved.hadMistake || resolved.hasUsedHint || resolved.usedDefinition ? 1500 : 800;
    const timer = window.setTimeout(advance, delay);
    return () => window.clearTimeout(timer);
  }, [resolved, confirmExit, manualContinue, advance]);

  const requestExit = () => {
    if (!isStarted || (!copying && !practiceCopyField.current && summary && saveState === 'saved')) { onExit(); return; }
    if (!copying && summary && saveState === 'saving') { if (!finished) advance(); return; }
    setConfirmExit(true);
    dialogRef.current?.showModal();
  };
  React.useImperativeHandle(exitRef, () => requestExit);

  const saveAnswer = ({ item, attempt }: Answer) => {
    try {
      onUpdateWord(item.id, attempt);
    } catch (error) {
      console.error('[Classic] Answer not saved:', error);
      setUnsaved({ item, attempt });
      return;
    }
    setUnsaved(undefined);
    const completed = [...results, item];
    setResults(completed);
    setStreak(item.correct ? streak + 1 : 0);
    if (item.wasRevealed) {
      composing.current = false;
      setInputValue('');
      setCorrection(undefined);
      setNotice('');
      typingEventsRef.current = [];
      setLiveCharsPerMinute(0);
    }
    if (completed.length === queue.length) {
      // Freeze the original outcome and duration now. Submit only after the last required copy.
      const round = buildClassicSummary(roundIdRef.current, attempt.occurredAt, queue, completed);
      setSummary(round);
      if (!item.wasRevealed) void saveRound(round);
    }
    rememberClassicProgress(userId, item.word, attempt.occurredAt, item.wasRevealed ? 'revealed'
      : item.hasUsedHint || item.usedDefinition ? 'hint' : item.hadMistake ? 'corrected' : 'independent');
    if (item.correct) playCompanionSound('happy', companionDay);
    else void playQuestion(item.word);
  };

  // No key repeats can submit the next card, trigger an extra save or leave the results.
  useEffect(() => {
    const preventRepeat = (event: KeyboardEvent) => {
      if (event.key === 'Enter' && event.repeat) event.preventDefault();
    };
    window.addEventListener('keydown', preventRepeat, true);
    return () => window.removeEventListener('keydown', preventRepeat, true);
  }, []);

  const canStart = !isStarted && isSelectionConfirmed && queueMatchesPlan && isResourcesLoaded && !isRetryingAudio;
  const readyCount = resourceProgress.audioReady;
  const startTest = useCallback(() => {
    // A partial queue always requires an explicit choice.
    if (!canStart || !readyCount || roundIdRef.current || queueRef.current !== queue) return;
    const failed = failedAudioRef.current;
    if (failed.size !== missingResources.audio || readyCount + failed.size !== queue.length) return;
    const ready = failed.size ? queue.filter(word => !failed.has(word.id)) : queue;
    if (ready.length !== readyCount) return;
    if (failed.size) setQueue(ready);
    // Old tabs sharing the offline queue must not downgrade a new test to v1.
    roundIdRef.current = `classic-v2-${crypto.randomUUID()}`;
    startedAt.current = Date.now();
    setIsStarted(true);
  }, [canStart, readyCount, queue, missingResources.audio]);

  if (!isStarted) {
    const percent = readyCount / Math.max(resourceProgress.audioTotal, 1) * 100;
    const canPrepareOrStart = availablePool.length > 0 && (!isSelectionConfirmed || (canStart && readyCount > 0));
    return (
        <div className="fixed top-16 inset-x-0 bottom-0 bg-[#0a0a0a] flex flex-col overflow-y-auto px-6 py-5 z-50 text-white">
            <div className="m-auto max-w-md w-full text-center">
                <div className="w-24 h-24 bg-white/5 rounded-full flex items-center justify-center mx-auto mb-4 border border-white/10">
                    <DailyCompanion day={companionDay} pose={isSelectionConfirmed && !isResourcesLoaded ? 'wait' : 'welcome'} size={108} />
                </div>
                <h2 className="text-4xl font-headline mb-2 tracking-tight uppercase"><HoverTranslationText text="Ready to Vibe?" translation="准备开始了吗？" /></h2>
                <p className="text-gray-400 mb-2 font-body leading-relaxed">
                    <HoverTranslationText text="You're about to test" translation="即将测验" /> <span className="text-white font-bold">{previewCount} <HoverTranslationText text="words" translation="个词" /></span>
                </p>
                <p className="text-sm text-gray-300 mb-4 font-body">
                    {dictationRankRule(isZh)}
                </p>

                {smartPlan && <SmartSelectionOverview summary={smartPlan.summary} isZh={isZh} />}

                {/* Coverage Slider */}
                <div className="mb-5 w-full max-w-xs mx-auto text-left">
                    <div className="flex justify-between items-end mb-3">
                        <span className="text-[10px] font-mono text-gray-500 uppercase tracking-[0.2em]"><HoverTranslationText text="Test Coverage" translation="测验范围" /></span>
                        <span className="text-lg font-headline text-blue-500 leading-none">
                            {coverage || !previewCount ? coverage : '<1'}% <span className="text-xs text-gray-500 font-mono ml-1">({previewCount} <HoverTranslationText text="words" translation="个词" />)</span>
                        </span>
                    </div>
                    <input 
                        type="range" 
                        min="1" 
                        max={Math.max(1, availablePool.length)}
                        disabled={availablePool.length === 0}
                        aria-label={isZh ? '测验范围' : 'Test coverage'}
                        aria-valuetext={copy(`${previewCount} 个词`, `${previewCount} words`)}
                        value={previewCount}
                        onChange={e => setSelectedCount(e.currentTarget.valueAsNumber)}
                        onBlur={() => { if (selectedCount !== null) confirmCoverage(); }}
                        onMouseUp={confirmCoverage}
                        onTouchEnd={confirmCoverage}
                        onKeyUp={(event) => {
                            if (/^(Arrow(Left|Right|Up|Down)|Home|End|PageUp|PageDown|Enter)$/.test(event.key)) confirmCoverage();
                        }}
                        className="w-full h-1 bg-gray-800 rounded-full appearance-none cursor-pointer accent-blue-500 hover:accent-blue-400 transition-all transition-thumb mb-2"
                    />
                    <div className="flex items-center justify-between min-h-6 text-[10px] font-mono text-gray-500">
                        <span><HoverTranslationText text="LITE" translation="少量" /></span>
                        <span><HoverTranslationText text="FULL COLLECTION" translation="全部词汇" /></span>
                    </div>
                </div>

                {/* Loading Progress Bar */}
                <div className="mb-5 w-full max-w-xs mx-auto">
                    <div className="h-1.5 w-full bg-gray-800 rounded-full overflow-hidden mb-2">
                         <div 
                            className={`h-full transition-all duration-300 ${!canStart ? 'bg-blue-500' : missingResources.audio ? 'bg-amber-400' : 'bg-green-500'}`}
                            style={{ width: `${percent}%` }}
                         />
                    </div>
                    <div className="flex justify-between text-xs font-mono text-gray-500" role="status">
                      <span>
                        {!isSelectionConfirmed
                          ? (isZh ? '等待准备' : 'IDLE')
                          : isRetryingAudio
                            ? (isZh ? '正在重试发音…' : 'RETRYING AUDIO...')
                            : !isResourcesLoaded
                              ? (isZh ? '正在加载资源…' : 'LOADING RESOURCES...')
                              : missingResources.audio > 0
                                ? (isZh ? `发音已就绪 ${readyCount}/${queue.length}` : `AUDIO READY ${readyCount}/${queue.length}`)
                                : (isZh ? '准备就绪' : 'READY')}
                      </span>
                      <span>{Math.floor(percent)}%</span>
                    </div>

                    {/* Real-time per-resource detail: AUDIO X/Y · IMAGES X/Y */}
                    {isSelectionConfirmed && (!isResourcesLoaded || isRetryingAudio) && (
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

                    {isResourcesLoaded && missingResources.audio === 0
                        && resourceProgress.imagesReady + missingResources.images < resourceProgress.imagesTotal && (
                        <p className="mt-2 text-[10px] text-gray-400"><HoverTranslationText text="Audio is ready. You can start while image hints load in the background." translation="发音已就绪，可以开始；图片提示仍在后台加载。" /></p>
                    )}

                    {isResourcesLoaded && missingResources.images > 0 && (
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

                    {isResourcesLoaded && !isRetryingAudio && missingResources.audio > 0 && (
                        <div className="mt-2 p-3 bg-red-500/10 border border-red-500/20 rounded-lg flex flex-col gap-2 text-left animate-in fade-in slide-in-from-bottom-2">
                             <div className="flex gap-3">
                                 <svg className="w-5 h-5 text-red-500 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
                                 <div>
                                     <p className="text-xs text-red-200 font-bold mb-0.5"><HoverTranslationText text="Audio Not Ready" translation="发音尚未就绪" /></p>
                                     <p className="text-xs text-red-200 leading-relaxed">
                                         {missingResources.audio} <HoverTranslationText text="recording(s) unavailable. Retry to include them. Untested words do not count toward your score." translation="个发音暂时不可用。可重试加载。未测的词不计分，也不会记错。" />
                                     </p>
                                 </div>
                             </div>
                             <button
                                 onClick={() => void retryFailedAudio()}
                                 className="self-start px-3 py-1.5 bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-red-200 rounded-lg text-xs font-mono transition-colors"
                             >
                                 <HoverTranslationText text="↻ RETRY AUDIO" translation="↻ 重试发音" />
                             </button>
                        </div>
                    )}
                </div>

                <div className="flex flex-col gap-2">
                    <button 
                        onClick={() => isSelectionConfirmed ? startTest() : confirmCoverage()}
                        disabled={!canPrepareOrStart}
                        className={`w-full px-8 py-3 text-black rounded-2xl font-headline text-xl transition-all transform duration-300
                            ${canPrepareOrStart
                                ? 'bg-blue-500 hover:bg-blue-400 hover:scale-[1.02] active:scale-95 shadow-[0_0_20px_rgba(59,130,246,0.3)] cursor-pointer' 
                                : 'bg-gray-800 text-gray-500 cursor-not-allowed opacity-50'}`}
                    >
                        {!isSelectionConfirmed
                            ? (isZh ? '准备测验' : 'PREPARE TEST')
                            : isRetryingAudio
                                ? (isZh ? '正在重试发音…' : 'RETRYING AUDIO...')
                                : !isResourcesLoaded
                                    ? (isZh ? '正在加载发音…' : 'SYNCING...')
                                    : !readyCount
                                        ? (isZh ? '发音尚未就绪' : 'AUDIO INCOMPLETE')
                                        : missingResources.audio
                                            ? (isZh ? `先测已就绪的 ${readyCount} 个词` : `Test ${readyCount} ready words only`)
                                            : (isZh ? '开始测验' : 'START TEST')}
                    </button>
                    <button 
                        onClick={onExit}
                        className="w-full px-8 py-3 bg-transparent text-gray-500 rounded-2xl font-mono text-sm hover:text-white transition-colors"
                    >
                        <HoverTranslationText text="GO BACK" translation="返回" />
                    </button>
                </div>
            </div>
        </div>
    );
  }

  const exitDialog = (
    <dialog ref={dialogRef} onClose={() => {
      setConfirmExit(false);
      practiceCopyField.current?.focus({ preventScroll: true });
    }}
      className="m-auto w-[420px] rounded-3xl border border-white/10 bg-dark-charcoal p-7 text-center text-white shadow-2xl backdrop:bg-black/70">
      <h2 className="text-2xl font-bold">{copy('要先休息吗？', 'Take a break?')}</h2>
      <p className="my-5 text-gray-300">
        {finished && saveState === 'saved'
          ? copy('照着拼对这个词，就能继续加练。现在退出会结束加练，原测成绩已保存。', 'Copy the word to continue. Leaving ends practice. Your test is already saved.')
          : copying
          ? copy('照着拼对这个词，就能继续。现在退出会保留练习记录，但这轮不交卷、不计分。', 'Copy the word to continue. Leaving keeps your practice history but ends this test without a score.')
          : summary || unsaved
          ? copy('这次还没存好。现在离开，未保存的记录会丢失。', 'Unsaved progress will be lost if you leave now.')
          : copy(`已完成的 ${results.length} 个词会保留。这轮还没交卷，不计分，也不计入排行榜。`, `Your ${results.length} completed words are saved. Unfinished tests earn no points and do not count towards the board.`)}
      </p>
      <div className="flex justify-center gap-3">
        <button type="button" className="rounded-full bg-electric-blue px-6 py-3 font-bold text-black" onClick={() => dialogRef.current?.close()}>
          {copying || (finished && saveState === 'saved') ? copy('接着拼', 'Keep spelling') : summary || unsaved ? copy('返回重试', 'Go back') : copy('接着练', 'Keep going')}
        </button>
        <button type="button" className="rounded-full border border-white/20 px-6 py-3" onClick={onExit}>
          {copy('回首页', 'Go home')}
        </button>
      </div>
    </dialog>
  );

  if (finished && summary) return <>
    <ClassicTestResults items={results} summary={summary} saveState={saveState} todayCount={todayCount} practiceCopyField={practiceCopyField}
      onRetry={() => void saveRound(summary)} onExit={requestExit} onReplay={replay} onStopAudio={stopAudio} />
    {exitDialog}
  </>;

  if (!currentWord) return null;
  const meaningWord = latestTestWordMeaning(currentWord, allWords);
  const meaning = meaningWithoutAnswer(chineseWordMeaning(meaningWord), currentWord.text);
  const hasContext = !!meaning && /^en(?:-|$)/i.test(currentWord.language || 'en') && needsMeaningContext(currentWord.text);
  const showMeaning = showChineseHint || hasContext || hintLevel >= 2 || !!resolved;
  const audioFailed = playbackError === 'initial';
  const hasUsedHint = hintLevel > 0;
  const elapsedTime = Math.floor((results.reduce((sum, item) => sum + item.timeSpentMs, 0)
    + (resolved ? 0 : currentWordElapsedMs)) / 1000);
  const wrong = !!previous && previous === normalizeSpelling(inputValue);
  const nextLabel = currentIndex === queue.length - 1 ? copy('看结果', 'See results') : copy('下一词', 'Next word');

  const resolveAnswer = (outcome: 'correct' | 'copy' | 'shown') => {
    if (answerLocked.current || audioFailed) return;
    const { correct, submitted, wasRevealed } = classicAnswerFlags(outcome, previous);
    answerLocked.current = true;
    stopAudio();
    setPlaybackError(null);
    setIsPlayingAudio(false);
    const occurredAt = Date.now();
    const timeSpentMs = elapsed();
    setCurrentWordElapsedMs(timeSpentMs);
    const result = classicLearningResult(currentWord.id, correct, hasUsedHint, misses, hintMisses, timeSpentMs);
    const guided = hasUsedHint || usedDefinition;
    const progressMessage = !correct || guided ? undefined : result.hadMistake
      ? correction && copy(`${currentWord.text}，${correction.success}`, `${currentWord.text} — ${correction.success}`)
      : previousClassicProgress(userId, meaningWord, occurredAt, isZh);
    const item: TestWordResult = {
      id: currentWord.id, word: meaningWord, correct, score: result.score, timeSpentMs,
      averageCharsPerMinute: calculateAverageCharsPerMinute(currentWord.text, timeSpentMs),
      hasUsedHint, usedDefinition, hadMistake: result.hadMistake, wasRevealed,
      submitted, wasDue: getReviewSchedule(currentWord, startedAt.current).isDue, progressMessage,
    };
    saveAnswer({ item, attempt: {
      eventId: `${roundIdRef.current}:${currentIndex}:${item.id}`, occurredAt, result, submitted, usedDefinition,
    } });
  };

  const selectCorrection = (change?: Correction) => {
    focusInput();
    if (change?.position != null) field.current?.setSelectionRange(change.position, change.position + (change.length ?? 0));
  };
  const checkAnswer = () => {
    if (answerLocked.current || confirmExit || composing.current) return;
    music.clear();
    focusInput();
    if (audioFailed) { void playQuestion(currentWord); return; }
    setPlaybackError(null);
    const outcome = assessClassicInput(currentWord, inputValue, { previous, hasContext, freeTry, misses });
    if (outcome === 'empty') return setNotice(copy('先拼一个字母，也可以点重听。', 'Type a letter or listen again.'));
    if (outcome === 'ime') return setNotice(copy('切到英文输入，再试一次。', 'Switch to English input and try again.'));
    if (outcome === 'unchanged') {
      const change = spellingFeedback(currentWord.text, inputValue, isZh);
      setCorrection(change);
      selectCorrection(change);
      return setNotice(copy('改一改再试，或者听一遍。', 'Change your spelling or listen again.'));
    }
    if (outcome === 'correct' || outcome === 'copy') return resolveAnswer(outcome);

    const change = spellingFeedback(currentWord.text, inputValue, isZh);
    setCorrection(change);
    setNotice('');
    setPrevious(normalizeSpelling(inputValue));
    selectCorrection(change);
    if (outcome === 'ambiguous') { setFreeTry(true); return; }
    setMisses(misses + 1);
    if (hasUsedHint) setHintMisses(hintMisses + 1);
    if (!isPlayingAudio) playCompanionSound('peek', companionDay);
  };

  const checkCopy = () => {
    if (!copying || composing.current || confirmExit) return;
    music.clear();
    focusInput();
    setPlaybackError(null);
    const outcome = checkClassicCopy(currentWord, inputValue);
    if (outcome === 'empty') return setNotice(copy('看着上面的单词，从第一个字母开始拼。', 'Start with the first letter of the word above.'));
    if (outcome === 'ime') return setNotice(copy('切到英文输入，再试一次。', 'Switch to English input and try again.'));
    if (outcome === 'retry') {
      const change = spellingFeedback(currentWord.text, inputValue, isZh);
      setCopyMiss(inputValue);
      setCorrection(change);
      selectCorrection(change);
      setNotice(change.position == null
        ? copy('对照上面的单词，一个字母一个字母地看。', 'Check each letter against the word above.')
        : change.clue);
      return;
    }
    setCopyDone(true);
    setNotice('');
    setCorrection(undefined);
    if (!isPlayingAudio) playCompanionSound('happy', companionDay);
    if (summary) void saveRound(summary);
  };

  const preventCopyShortcut = (event: React.SyntheticEvent) => {
    event.preventDefault();
    focusInput();
    setNotice(copy('自己敲一遍，更容易记住哦。', 'Type the word yourself to help remember it.'));
  };

  const handleTypingChange = (value: string) => {
    if (copying) {
      setInputValue(value);
      setCorrection(undefined);
      setNotice('');
      return;
    }
    if (answerLocked.current) return;
    if (!wordStartedAt.current && !audioFailed) wordStartedAt.current = Date.now();
    setInputValue(value);
    setNotice('');
  };

  const feedbackText = () => {
    if (unsaved) return copy('这次还没存好。先别关页面，点一下重试。', 'Keep this page open and try saving again.');
    if (audioFailed) return copy('没播出来，点一下重试录音。', 'Audio failed. Try playing it again.');
    if (playbackError === 'replay') return copy('重听没播出来，可以再点一次。', 'Replay failed. You can listen again.');
    if (copying) return notice || copy('看着上面的单词拼一遍，按 Enter 检查。', 'Copy the word above, then press Enter to check.');
    if (copyDone) return copyMiss ? spellingFeedback(currentWord.text, copyMiss, isZh).success
      : copy('照着拼对啦！再读一遍吧。', 'You copied it correctly! Say it once more.');
    if (resolved) {
      if (hasUsedHint || usedDefinition) return copy('跟着提示，拼对了！', 'You got it with a hint!');
      return (resolved.hadMistake ? correction?.success : resolved.progressMessage) || copy('拼对了！', 'Correct!');
    }
    if (notice) return notice;
    if (correction && wrong) {
      if (correction.kind === 'homophone' && meaning) return copy(`读音一样。这题要拼“${meaning}”。`, `Same sound. Spell the word for “${meaning}”.`);
      if (hintLevel >= 2) return correction.clue;
      if (misses >= 2 && correction.position != null &&
          (correction.kind === 'missing' || (correction.kind === 'replace' && inputValue.length > 2))) {
        const gap = inputValue.slice(0, correction.position) + ' _ ' + inputValue.slice(correction.position + (correction.length ?? 0));
        return copy(`看看 ${gap}。`, `Look at ${gap}.`);
      }
      return correction.message;
    }
    if (hintLevel >= 2 && currentWord.text.length > 1)
      return copy(`开头是 ${currentWord.text[0]}，再听一遍。`, `It starts with ${currentWord.text[0]}. Listen again.`);
    if (hasUsedHint) return copy('看看下面的格子，每格放一个字母或空格。', 'Each bar stands for a letter or a space.');
    if (!previous && music.strikeId && currentIndex === 0) {
      return music.enabled ? copy('你来拼，我伴奏！', 'You spell, I’ll play!')
        : copy('按自己的节奏，慢慢拼。', 'Spell at your own pace.');
    }
    return previous ? copy('改好后，按 Enter 再试。', 'Press Enter when you’re ready.') : copy('听一听，拼一拼。', 'Listen and spell the word.');
  };
  // Success is rendered using the canonical spelling, without the learner's leading spaces.
  const position = resolved?.correct && previous ? spellingFeedback(currentWord.text, previous, isZh).position : correction?.position;
  const mark = copying && correction?.position != null
    ? { position: correction.position, length: correction.length ?? 0, tone: 'retry' as const }
    : position == null || isRevealed || (resolved && correction?.kind === 'extra') || (!resolved && !wrong) ? undefined
    : resolved ? {
      position: Math.min(position, Math.max(0, currentWord.text.length - 1)),
      length: correction.kind === 'swap' ? 2 : 1, tone: 'success' as const,
    } : { position, length: correction.length ?? 0, tone: 'retry' as const };

  const cheer = resolved?.correct && streakCheer(streak, isZh);
  const typingFlowMetrics = getTypingFlowMetrics(liveCharsPerMinute);
  const typingFlowLedColors = [
    '#60a5fa', '#4fc3ff', '#00f0ff', '#50e4ef', '#77caff',
    '#a498ff', '#c4a5ff', '#e7acff', '#ffce77', '#ffe45c',
  ];

  return (
    <div className="fixed top-16 inset-x-0 bottom-0 bg-[#0a0a0a] flex flex-col z-50 text-white overflow-hidden">
      {exitDialog}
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
            <button aria-label={copy('退出听写', 'Exit test')} onClick={requestExit} className="p-2 bg-white/5 hover:bg-white/10 rounded-xl text-gray-500 hover:text-white transition-all">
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
                <span className="text-emerald-300">{isRevealed ? classicSpeedLabel(resolved, isZh)
                  : <>{Math.round(liveCharsPerMinute / 5) || 0} <HoverTranslationText text="WPM" translation="词/分钟" /></>}</span>
                <span className="text-gray-500">•</span>
                <span className="text-white">{isRevealed ? copy('原测', 'Test') : <HoverTranslationText text="Word" translation="单词" />} {formatDurationCompact(currentWordElapsedMs)}</span>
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
      <div ref={stage} className="flex-1 overflow-y-auto no-scrollbar pb-20">
        <div className="test-answer-stage flex flex-col items-center justify-center p-4 min-h-[500px]"
          onMouseDown={event => {
            if (document.activeElement === field.current && !(event.target as Element).closest('input, button, [role="button"]')) {
              event.preventDefault();
            }
          }}
          onClickCapture={event => {
            if (event.detail > 1 && (event.target as Element).closest('button')) {
              event.preventDefault();
              event.stopPropagation();
            }
          }}
          onKeyDownCapture={event => {
            if (resolved && event.key === 'Tab') setManualContinue(true);
          }}>
            {/* The Main Card */}
            <div className="test-question-card relative w-full max-w-2xl aspect-video bg-[#111] rounded-[2rem] shadow-2xl border border-white/5 mb-8 group ring-1 ring-white/10">
                <div className="absolute inset-0 overflow-hidden rounded-[inherit]">
                    {currentWord.image_url ? (
                        <img
                          src={currentWord.image_url}
                          alt=""
                          className={`w-full h-full object-cover transition-all duration-700 ${!resolved && hintLevel < 2 ? 'blur-3xl saturate-0 scale-110' : 'blur-0'}`}
                        />
                    ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center text-gray-700 bg-[#0d0d0d]">

                            {!showMeaning && <span className="material-symbols-outlined text-6xl text-gray-600" aria-hidden="true">volume_up</span>}
                        </div>
                    )}

                    <div className="absolute inset-0 bg-gradient-to-t from-black via-transparent to-transparent opacity-80" />


                    {copying ? (
                      <div className="classic-copy-prompt">
                        <div className="classic-copy-model font-serif" id="classic-copy-model" dir="auto"
                          style={{ fontSize: `clamp(24px, min(8.5vh, ${710 / Math.max(1, currentWord.text.length)}px), 80px)` }}>
                          {currentWord.text}
                        </div>
                        {meaning && <p>{meaning}</p>}
                      </div>
                    ) : showMeaning && (
                      <div className={`absolute inset-x-0 px-20 text-center ${currentWord.image_url ? 'bottom-6' : 'top-1/2 -translate-y-1/2'}`}>
                        {resolved && meaningWord.phonetic && <span className="mb-2 inline-block rounded-lg bg-black/50 px-3 py-1 font-mono text-sm text-gray-200">{meaningWord.phonetic}</span>}
                        <p className={`mx-auto w-fit max-w-lg max-h-[16vh] overflow-y-auto rounded-xl px-4 py-2 text-white ${currentWord.image_url ? 'bg-black/60 text-xl backdrop-blur-md' : 'text-3xl'}`}>
                          {resolved ? wordMeaningForLanguage(meaningWord, isZh) : meaning || copy('听发音，想想怎么拼。', 'Listen and try spelling it.')}
                        </p>
                      </div>
                    )}
                    <button
                      data-ui-sound="off"
                      onClick={() => {
                        void playQuestion(currentWord);
                        if (wordComplete || unsaved) { setManualContinue(true); nextButton.current?.focus(); }
                        else focusInput();
                      }}
                      className={`absolute top-6 right-6 p-4 bg-blue-500 text-black rounded-2xl hover:bg-blue-400 transition-all shadow-xl flex items-center gap-2 group/play ${isPlayingAudio ? 'animate-pulse scale-95' : ''}`}
                      title={isZh ? '重播发音' : 'Replay audio'}
                    >
                        <svg className="w-6 h-6" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM9.555 7.168A1 1 0 008 8v4a1 1 0 001.555.832l3-2a1 1 0 000-1.664l-3-2z" clipRule="evenodd" /></svg>
                        <span className="font-headline text-xs tracking-widest hidden group-hover/play:inline"><HoverTranslationText text="REPLAY" translation="重播" /></span>
                    </button>
                </div>


                <TypingCompanion music={music} onRefocus={focusInput}
                  pose={wordComplete ? 'celebrate' : copying || hasUsedHint ? 'read' : wrong ? 'wait' : 'think'}
                  cue={`${currentWord.id}-${misses}-${hintLevel}`} />
            </div>

            <div className="w-full max-w-4xl flex flex-col items-center"
              onPasteCapture={copying ? preventCopyShortcut : undefined}
              onDropCapture={copying ? preventCopyShortcut : undefined}>
              <div className="flex items-center gap-2 text-sm font-medium text-gray-300">
                <span className={`size-1.5 rounded-full ${resolved?.correct || copyDone ? 'bg-electric-green' : 'bg-electric-blue'}`} />
                {copying ? copy('照着拼一遍', 'Copy the word')
                  : copyDone ? copy('已照着拼对', 'Copied correctly')
                  : resolved ? hasUsedHint || usedDefinition ? copy('看提示拼对', 'With help')
                  : resolved.hadMistake ? copy('改后拼对', 'Self-corrected') : copy('一次拼对', 'First try')
                  : copy(`还能试 ${MAX_ATTEMPTS - misses} 次`, `${MAX_ATTEMPTS - misses} tries left`)}
              </div>
              <LargeWordInput
                key={copying ? 'copy' : 'answer'}
                inputRef={field} value={wordComplete ? currentWord.text : inputValue}
                fieldCorner={<LetterSpark beat={music.beat} value={inputValue} />}
                onInput={event => {
                  if (!composing.current && music.play(event, isPlayingAudio)) typingEventsRef.current.push(Date.now());
                }}
                onChange={handleTypingChange} onEnter={copying ? checkCopy : checkAnswer}
                onCompositionStart={() => { composing.current = true; music.clear(); }}
                onCompositionEnd={() => { composing.current = false; }}
                ariaLabel={copying ? copy('照着拼一遍', 'Copy the word') : copy('输入单词', 'Type the word')}
                ariaDescribedBy={copying ? 'classic-copy-model classic-feedback' : 'classic-feedback'}
                ariaInvalid={copying ? !!correction : !resolved && wrong}
                fitLongWords fillWidth maxWidth="100%" manageFocus={false}
                disabled={wordComplete || !!unsaved}
                status={copyDone || (resolved?.correct && !mark) ? 'correct' : 'idle'}
                spellingMark={mark} showWordBlocks={hasUsedHint && !resolved}
                neutralBlocks targetWord={currentWord.text}
              />
              <p id="classic-feedback" role="status" aria-live="polite" aria-atomic="true"
                className={`mt-2 text-center text-lg font-medium leading-7 ${unsaved || playbackError ? 'text-amber-200'
                  : resolved?.correct || copyDone ? 'text-electric-green' : copying && notice ? 'text-amber-200' : isRevealed ? 'text-blue-300'
                  : wrong || notice ? 'text-amber-200' : 'text-gray-300'}`}>
                {feedbackText()}{cheer && !playbackError && <span className="ml-2 text-amber-300">{cheer}</span>}
              </p>
              <div className="test-answer-actions flex items-center justify-center gap-6">
                {unsaved ? (
                  <button className="classic-primary" ref={nextButton} onClick={() => saveAnswer(unsaved)}>
                    {copy('重试保存', 'Retry saving')}
                  </button>
                ) : wordComplete ? (
                  <>
                    <button className="classic-primary" ref={nextButton} onClick={advance}>
                      {nextLabel}<span className="material-symbols-outlined" aria-hidden="true">arrow_forward</span>
                    </button>
                    <button type="button" className="classic-action" data-ui-sound="off" onClick={() => {
                      setManualContinue(true);
                      void playQuestion(currentWord);
                      nextButton.current?.focus();
                    }}>
                      <span className="material-symbols-outlined" aria-hidden="true">volume_up</span>
                      {copy('再听一遍', 'Replay')}
                    </button>
                  </>
                ) : (
                  <>
                    <button type="button" className="classic-action" data-ui-sound="off" onClick={() => {
                      void playQuestion(currentWord);
                      focusInput();
                    }}>
                      <span className="material-symbols-outlined" aria-hidden="true">volume_up</span>
                      {copy('重听', 'Replay')}
                    </button>
                    {!copying && !hasContext && hintLevel < 2 && meaning && (
                      <button type="button" className="classic-action" aria-pressed={showChineseHint} onClick={() => {
                        setUsedDefinition(true);
                        setShowChineseHint(!showChineseHint);
                        focusInput();
                      }}>
                        <span><svg aria-hidden="true" width="24" height="24" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 7h16M4 12h10M4 17h7" /></svg></span>
                        {showChineseHint ? copy('收起中文', 'Hide meaning') : copy('看中文', 'Meaning')}
                      </button>
                    )}
                    <button type="button" className="classic-primary" data-ui-sound="off"
                      onClick={copying ? checkCopy : checkAnswer}>
                      {copying ? copy('检查拼写', 'Check spelling') : audioFailed ? copy('重试录音', 'Retry audio') : copy('检查答案', 'Check answer')}
                      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M20 5v10H4m6-6-6 6 6 6" />
                      </svg>
                    </button>
                    {!copying && <>
                      <button type="button" className="classic-action" disabled={hintLevel >= 2 || audioFailed}
                        onClick={() => {
                          setHintLevel(hintLevel + 1);
                          setNotice('');
                          selectCorrection(wrong ? correction : undefined);
                        }}>
                        <span className="material-symbols-outlined" aria-hidden="true">lightbulb</span>
                        {hintLevel === 0 ? copy('看线索', 'Get a clue') : hintLevel === 1 ? copy('再给一个线索', 'Another clue') : copy('线索已打开', 'Clues shown')}
                      </button>
                      <button type="button" className="classic-action" disabled={audioFailed} data-ui-sound="off"
                        onClick={() => { music.clear(); resolveAnswer('shown'); }} aria-describedby="classic-reveal-note">
                        <span><svg aria-hidden="true" width="24" height="24" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" /></svg></span>
                        {copy('看答案', 'Show answer')}
                      </button>
                    </>}
                  </>
                )}
              </div>
              {!resolved && !unsaved && (
                <p id="classic-reveal-note" className="mt-2 text-xs text-gray-400">
                  {audioFailed ? copy('重试录音不会用掉答题机会。', 'Retrying audio does not use a try.')
                    : copy('按 Enter 检查。点「看答案」后，这个词不计分，要照着拼对一遍才能继续。', 'Press Enter to check. Showing the answer earns no points. Copy it correctly to continue.')}
                </p>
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
                        {historyItems}
                    </div>
                </section>
            )}
        </div>
      </div>
    </div>
  );
};

export default TestModeV2;
