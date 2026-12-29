import type { ReviewState } from './services/reviewScheduler';
import type { WordFamilyRef } from './services/wordFamilyTypes.ts';
export interface WordMeaningOption {
  key: string;
  meaningZh: string;
  partOfSpeech?: string | null;
  definitionEn?: string | null;
  sourceProvider?: string | null;
  wordFamily?: WordFamilyRef;
}

export interface WordEntry {
  id: string;
  text: string;
  planetManual?: boolean; // Provenance of a word created through the manual editor.
  addWordsEntry?: boolean; // Created in a fresh Add Words batch, excluding edits and planned drills.
  timestamp: number; // Date.now() when added
  sessionId: string;
  correct: boolean;
  tested: boolean;
  image_path?: string | null; // Path in Supabase Storage (legacy, being phased out)
  image_url?: string | null; // Public URL (computed from image_asset or legacy image_path)
  image_asset_id?: string | null; // FK to shared image_assets table
  // V2 Fields
  error_count: number;
  best_time_ms: number | null;
  last_tested: number | null;
  phonetic: string | null;
  audio_url: string | null;
  language?: string | null; // e.g. 'en', 'ja', 'ko'
  lexeme_id?: string | null;
  definition_cn: string | null;
  definition_en: string | null;
  meaning_options?: WordMeaningOption[] | null;
  selected_meaning_key?: string | null;
  deleted?: boolean;
  tags?: string[];
  score?: number; // Added for point system (3 for direct, 2.4 for hint)
  consecutive_correct?: number; // Error decay mechanism: consecutive correct answers without hints
  review_state?: ReviewState | null;
  learning_revision?: number;
}

export interface InputSession {
  id: string;
  timestamp: number;
  wordCount: number;
  targetCount: number;
  deleted?: boolean;
  libraryTag?: string; // Which library this session belongs to (Custom, CET-4, etc.)
  syncStatus?: 'synced' | 'syncing' | 'pending' | 'failed' | 'conflict'; // ☁️ Cloud sync status for UI
}

export interface CompletedTestWordResult {
  id: string;
  correct: boolean;
  score: number;
  timeSpentMs: number;
  averageCharsPerMinute: number;
}

/** Both arrays are empty for an all-revealed test. Legacy and dialogue rounds omit them. */
export interface ClassicEligibility {
  eligibleWordIds?: string[];
  /** The queued error count for each eligible word, in the same order as its ID. */
  eligibleErrorCounts?: number[];
}

export interface CompletedTestSummary extends ClassicEligibility {
  roundId?: string;
  occurredAt?: number;
  results: CompletedTestWordResult[];
  totalTimeMs: number;
  rawPoints: number;
  timeBonusPoints: number;
  totalScore: number;
  timeEfficiencyRatio: number;
  averageWordTimeMs: number;
  fastestWordTimeMs: number | null;
  slowestWordTimeMs: number | null;
}

export type TestModeKind = 'CLASSIC' | 'PUZZLE' | 'STRIKE' | 'ORBIT' | 'DIALOGUE';

export type PuzzleGamePhase = 'INTRO' | 'PREPARING' | 'READY' | 'COUNTDOWN' | 'PLAYING' | 'REVIEW' | 'RESULT';

export type PuzzleGameSelectionMode = 'smart' | 'random';

export type PuzzleLeaderboardScope = 'daily' | 'all_time';

export type PuzzleLeaderboardMetric = 'total_score' | 'accuracy_rate' | 'speed_score' | 'no_hint_score';

export interface PuzzleGameConfig {
  kind: 'PUZZLE';
}

export interface ClassicTestConfig {
  kind?: 'CLASSIC';
  family?: WordFamilyRef;
  sessionIds?: string[];
  wordIds?: string[];
}

export interface PuzzleCardResult {
  wordId: string;
  wordText: string;
  correct: boolean;
  attemptsUsed: number;
  hintUsed: boolean;
  solvedAtMs: number | null;
  activatedAtMs: number | null;
  status?: 'correct' | 'incorrect' | 'skipped' | 'unattempted';
}

export interface PuzzleGameSummary {
  roundId?: string;
  occurredAt?: number;
  rulesVersion?: string;
  completedLines?: number;
  lineBonus?: number;
  completionBonus?: number;
  totalScore: number;
  accuracyRate: number;
  speedScore: number;
  noHintScore: number;
  wordsCorrect: number;
  wordsTotal: number;
  hintsUsed: number;
  solvedWithoutHint: number;
  timeUsedSeconds: number;
  secondsRemaining: number;
  selectionMode: PuzzleGameSelectionMode;
  overlapRate: number;
  rankingEligible: boolean;
  rankingIneligibleReason?: string | null;
  results: PuzzleCardResult[];
}

export interface PuzzleGameCardState {
  word: WordEntry;
  imageUrl: string | null;
  attemptsUsed: number;
  hintUsed: boolean;
  inputValue: string;
  isInputOpen: boolean;
  isSolved: boolean;
  isLocked: boolean;
  activatedAtMs: number | null;
  solvedAtMs: number | null;
  lastWrongInput: string | null;
}

// ================================================================
// WORD STRIKE — physics typing-shooter (falling letter-brick game).
// Mirrors the Puzzle block: phases/selection reuse PuzzleGameSelectionMode,
// summary keeps the ranking-eligibility contract, leaderboard entries mirror
// PuzzleLeaderboardEntry with combo_score in place of no_hint_score.
// ================================================================

export type WordStrikeGamePhase = 'INTRO' | 'PREPARING' | 'READY' | 'COUNTDOWN' | 'PLAYING' | 'REVIEW' | 'RESULT';

export interface WordStrikeGameConfig {
  kind: 'STRIKE';
}

export interface WordStrikeCardResult {
  wordId: string;
  wordText: string;
  correct: boolean;
  attemptsUsed: number;
  lettersHit: number;
  lettersMissed: number;
  hintUsed: boolean;
  solvedAtMs: number | null;
  activatedAtMs: number | null;
}

export interface WordStrikeGameSummary {
  totalScore: number;
  accuracyRate: number;
  speedScore: number;
  comboScore: number;
  wordsCorrect: number;
  wordsTotal: number;
  livesLost: number;
  livesRemaining: number;
  maxCombo: number;
  lettersHit: number;
  lettersFired: number;
  timeUsedSeconds: number;
  selectionMode: PuzzleGameSelectionMode;
  overlapRate: number;
  rankingEligible: boolean;
  rankingIneligibleReason?: string | null;
  results: WordStrikeCardResult[];
}

export type WordStrikeLeaderboardScope = 'daily' | 'all_time';

export type WordStrikeLeaderboardMetric = 'total_score' | 'accuracy_rate' | 'speed_score' | 'combo_score';

export interface WordStrikeLeaderboardEntry {
  user_id: string;
  rank_position: number;
  metric_value: number;
  total_score: number;
  accuracy_rate: number;
  speed_score: number;
  combo_score: number;
  words_total: number;
  words_correct: number;
  time_used_seconds: number;
  played_date: string;
  display_name?: string;
  email_masked?: string;
  is_current_user?: boolean;
}

export type AppMode = 'DASHBOARD' | 'INPUT' | 'TEST' | 'LIBRARY';

export interface DayStats {
  date: string; // YYYY-MM-DD
  total: number;
  correct: number;
  /** Completed classic questions where the spelling was revealed. Absent on legacy days. */
  revealed_count?: number;
  /** Session scores earned in tests. Daily ranking points are settled separately. */
  points?: number;
  is_frozen?: boolean; // Whether this day's stats are frozen (immutable)
  version?: number; // Version number for optimistic locking (Phase B)
  updated_at?: string; // Last update timestamp (ISO 8601) for conflict detection
}

/**
 * Extended DayStats with version control metadata
 * Used for handling version conflicts
 */
export interface DayStatsWithVersion extends DayStats {
  _conflict?: boolean;  // Whether this record resulted from a conflict merge
  _resolved?: 'local' | 'server' | 'merged';  // How the conflict was resolved
}

/**
 * Pending sync item for offline queue (Phase C)
 * Stores test data locally when sync fails, for retry when connection is restored
 */
export interface PendingSyncItem extends ClassicEligibility {
  id: string;  // UUID for tracking
  userId?: string; // Missing only on legacy records whose owner is unknown.
  date: string;  // Test date (YYYY-MM-DD)
  testCount: number;  // Total words tested
  correctCount: number;  // Correct answers
  points: number;  // Points earned
  expectedVersion: number;  // Version for conflict detection
  timestamp: number;  // When created (ms)
  retryCount?: number;  // Current retry attempt
  lastError?: string;  // Last error message
  nextRetryAt?: number;
}

// ================================================================
// Leaderboard Types
// ================================================================

/**
 * Leaderboard entry returned from database
 * Represents a single user's ranking for a specific date
 */
export interface LeaderboardEntry {
  user_id: string;
  rank_position: number;
  total_score: number;
  /** Older versions of get_leaderboard return only the total and activity counts. */
  test_count_score?: number;
  new_words_score?: number;
  accuracy_score?: number;
  difficulty_score?: number;
  tests_completed: number;
  new_words_added: number;
  accuracy_rate: number;
  avg_difficulty: number;
  display_name?: string;  // Custom username if set, otherwise masked email
  email_masked?: string;  // Always the masked email (for hover tooltip)
  is_current_user?: boolean;
}

export interface PuzzleLeaderboardEntry {
  user_id: string;
  rank_position: number;
  metric_value: number;
  total_score: number;
  accuracy_rate: number;
  speed_score: number;
  no_hint_score: number;
  hints_used: number;
  words_total: number;
  words_correct: number;
  time_used_seconds: number;
  played_date: string;
  display_name?: string;
  email_masked?: string;
  is_current_user?: boolean;
}

/**
 * User's rank history for trend visualization
 */
export interface RankHistoryEntry {
  rank_date: string;
  rank_position: number;
  total_score: number;
  percentile: number;
}

/**
 * Current user's ranking summary
 */
export interface CurrentUserRanking {
  rank_date: string;
  rank_position: number;
  total_score: number;
  percentile: number;
  tests_completed: number;
  new_words_added: number;
  accuracy_rate: number;
  avg_difficulty: number;
}

/**
 * Leaderboard configuration type
 * Derived from wordLearningConfig.ts
 */
export interface LeaderboardConfig {
  points: { perManualWord: number; dailyWordLimit: number; manualOnlySince: string };
  display: {
    topRankCount: number;
    includeSelf: boolean;
    showPercentile: boolean;
  };
  cache: {
    ttlSeconds: number;
    staleWhileRevalidate: boolean;
  };
  privacy: {
    maskEmail: boolean;
    showRankPosition: boolean;
    showPercentile: boolean;
  };
}
