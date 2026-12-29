import React, { useState, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { supabase } from '../lib/supabaseClient';
import { LeaderboardEntry, PuzzleLeaderboardScope } from '../types';
import { WORD_LEARNING_CONFIG } from '../config/wordLearningConfig';
import { useLanguage } from '../contexts/LanguageContext';
import { getShanghaiDateString } from '../utils/timezone';
import { getLearningRevision, subscribeLearningPoints } from '../services/globalLeaderboard';
import { dailyScoreBreakdown, dictationRankRule, formatPoints } from '../utils/dailyPoints';
import { useAutoFlipCard } from '../hooks/useAutoFlipCard';
import { HoverTranslationText } from './HoverTranslationText';
import GlobalChampionBanner from './GlobalChampionBanner';
import { PuzzleLeaderboardPanel } from './PuzzleLeaderboardPanel';

interface LeaderboardPanelProps {
  onOpenGlobal: () => void;
  tourOpen?: boolean;
  tourFace?: boolean;
  selectedDate?: Date;
}

const { points, display } = WORD_LEARNING_CONFIG.leaderboard;

/**
 * Format date to YYYY-MM-DD string
 */
const formatDate = (date: Date): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

export const LeaderboardPanel: React.FC<LeaderboardPanelProps> = ({
  selectedDate, tourOpen = false, tourFace, onOpenGlobal,
}) => {
  const { isZh } = useLanguage();
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [viewDate, setViewDate] = useState<Date | undefined>(selectedDate);
  const [reload, setReload] = useState(0);
  const revision = useSyncExternalStore(subscribeLearningPoints, getLearningRevision);
  const today = getShanghaiDateString();
  const requestedDay = viewDate && getShanghaiDateString(viewDate.getTime());
  const day = requestedDay && requestedDay < today ? requestedDay : today;
  const legacy = day < points.manualOnlySince;
  const previewing = tourOpen || tourFace !== undefined;
  const { card, handlers, flipped, setFlipped } = useAutoFlipCard(previewing);
  const showPuzzle = tourFace ?? flipped;
  const visibleTitle = useRef<HTMLButtonElement>(null);
  const followTitle = useRef(false);
  const [puzzleScope, setPuzzleScope] = useState<PuzzleLeaderboardScope>('all_time');
  const [puzzleViewDate, setPuzzleViewDate] = useState<Date>(() => new Date());

  // When Enter or Space flips the card, keep focus on the newly visible title.
  useLayoutEffect(() => {
    if (followTitle.current) visibleTitle.current?.focus({ preventScroll: true });
    followTitle.current = false;
  }, [showPuzzle]);

  useEffect(() => { setViewDate(selectedDate); }, [selectedDate]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setError(false);
    async function read() {
      try {
        const result = await supabase.rpc('get_leaderboard', {
          p_date: day,
          p_limit: display.topRankCount,
          p_include_current_user: display.includeSelf,
        }).abortSignal(signal);
        if (signal.aborted) return;
        if (result.error) throw result.error;
        setEntries((result.data ?? []).filter((entry: LeaderboardEntry) => entry.total_score > 0));
      } catch {
        if (!signal.aborted) { setEntries([]); setError(true); }
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }
    void read();
    return () => controller.abort();
  }, [day, revision, reload]);

  const changeDate = (days: number) => {
    // Anchor at Shanghai noon so the browser's time zone and DST never shift a rank day.
    const next = new Date(day + 'T12:00:00+08:00');
    next.setUTCDate(next.getUTCDate() + days);
    setViewDate(getShanghaiDateString(next.getTime()) >= today ? undefined : next);
  };

  const jumpToToday = () => {
    setViewDate(undefined);
    setReload(n => n + 1);
  };

  const changePuzzleDate = (days: number) => {
    const nextDate = new Date(puzzleViewDate);
    nextDate.setDate(nextDate.getDate() + days);

    if (formatDate(nextDate) > formatDate(new Date())) {
      return;
    }

    setPuzzleViewDate(nextDate);
  };

  const togglePuzzleScope = () => {
    setPuzzleScope((current) => (current === 'daily' ? 'all_time' : 'daily'));
  };

  const getRankIcon = (rank: number): string => {
    switch (rank) {
      case 1: return '🥇';
      case 2: return '🥈';
      case 3: return '🥉';
      default: return `#${rank}`;
    }
  };

  const getRankColor = (rank: number): string => {
    if (rank === 1) return 'text-yellow-400';
    if (rank === 2) return 'text-gray-300';
    if (rank === 3) return 'text-orange-400';
    return 'text-electric-blue';
  };

  const renderFlipTitle = (text: string, translation: string, back = false) => (
    <button
      type="button"
      ref={showPuzzle === back ? visibleTitle : undefined}
      aria-label={isZh
        ? translation + (back ? '，切换到积分榜' : '，切换到游戏榜')
        : text + (back ? ', show daily points' : ', show game scores')}
      onClick={event => {
        followTitle.current = event.detail === 0;
        setFlipped(!showPuzzle);
      }}
      className="group inline-flex items-center text-left focus-visible:outline-electric-blue"
    >
      <span className="font-headline text-3xl text-electric-blue tracking-widest uppercase transition-colors group-hover:text-white">
        <HoverTranslationText text={text} translation={translation} />
      </span>
    </button>
  );

  const renderHeader = () => (
    <div className="flex justify-between items-center mb-4">
      <div className="flex flex-col">
        {renderFlipTitle('Leaderboard', '排行榜')}
        <span className="font-mono text-xs text-text-dark tracking-tighter">
          {day}
          {day === today ? (
            <span className="ml-2 text-electric-green text-xs"><HoverTranslationText text="(Real-time)" translation="（实时）" /></span>
          ) : (
            <span className="ml-2 text-text-dark text-xs"><HoverTranslationText text="(Frozen)" translation="（已冻结）" /></span>
          )}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <button
          aria-label={isZh ? '前一天' : 'Previous day'} onClick={() => changeDate(-1)}
          className="p-2 hover:bg-mid-charcoal rounded-full text-text-light transition-colors border border-transparent hover:border-mid-charcoal"
        >
          <span className="material-symbols-outlined">chevron_left</span>
        </button>
        <button
          onClick={jumpToToday}
          className="px-3 py-1 font-mono text-xs bg-mid-charcoal hover:bg-electric-blue hover:text-white rounded-full text-text-light transition-colors"
        >
          <HoverTranslationText text="Today" translation="今天" />
        </button>
        <button
          aria-label={isZh ? '后一天' : 'Next day'} onClick={() => changeDate(1)}
          className="p-2 hover:bg-mid-charcoal rounded-full text-text-light transition-colors border border-transparent hover:border-mid-charcoal disabled:opacity-30 disabled:cursor-not-allowed"
          disabled={day >= today}
        >
          <span className="material-symbols-outlined">chevron_right</span>
        </button>
      </div>
    </div>
  );

  const renderClassicBody = () => {
    if (loading) {
      return (
        <div className="flex-1 flex items-center justify-center">
          <div className="text-center">
            <div className="inline-block animate-spin rounded-full h-12 w-12 border-4 border-electric-blue border-t-transparent mb-4"></div>
            <p className="text-text-dark font-mono text-sm"><HoverTranslationText text="Loading leaderboard..." translation="排行榜加载中..." /></p>
          </div>
        </div>
      );
    }

    const rules = dictationRankRule(isZh) + ' ' + (isZh
      ? `手动添加新词每词 ${points.perManualWord} 分，每天最多 ${points.dailyWordLimit * points.perManualWord} 分。词库导入不计分。测试按题量、正确率和难度计分。`
      : `Add words manually for ${points.perManualWord} points each, up to ${points.dailyWordLimit * points.perManualWord} per day. Imports earn no points. Test points reflect question count, accuracy and difficulty.`);
    if (!entries.length) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
          <span className="material-symbols-outlined text-5xl text-electric-blue" aria-hidden="true">
            {error ? 'sync_problem' : 'emoji_events'}
          </span>
          <h4 className="font-headline text-2xl text-white">
            {error ? (isZh ? '积分榜加载失败' : 'Could not load scores')
              : day === today ? (isZh ? '今天谁会第一个上榜？' : 'Who will be first today?')
              : (isZh ? '当天暂无排名' : 'No scores for this day')}
          </h4>
          {!error && day === today && <p className="max-w-xs text-sm leading-relaxed text-text-light">{rules}</p>}
          <button onClick={() => setReload(n => n + 1)}
            className="px-6 py-2 rounded-full bg-electric-blue font-semibold text-sm text-charcoal hover:bg-white">
            {isZh ? '刷新排名' : 'Refresh'}
          </button>
        </div>
      );
    }

    const own = entries.find(e => e.is_current_user);
    const ownPoints = own && dailyScoreBreakdown(own, isZh, legacy);
    return (
      <>
        <div className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-1 custom-scrollbar">
          {entries.map(entry => {
            const score = dailyScoreBreakdown(entry, isZh, legacy);
            const accuracy = Math.round(entry.accuracy_rate * 100);
            const detail = [
              entry.new_words_added > 0 && (isZh
                ? (legacy ? `${entry.new_words_added} 个新词` : `手动添加 ${entry.new_words_added} 词`)
                : `${entry.new_words_added} ${legacy ? 'new' : 'added'}`),
              entry.tests_completed > 0 && (isZh
                ? `${entry.tests_completed} 题 · 正确率 ${accuracy}%`
                : `${entry.tests_completed} tested · ${accuracy}% correct`),
            ].filter(Boolean).join(' · ');
            const breakdown = score?.map(part => `${part.label} +${part.points}`).join(' · ');
            return (
              <div key={entry.user_id} className={`flex items-center gap-2 px-3 py-2.5 rounded-2xl border ${entry.is_current_user
                ? 'bg-electric-blue/15 border-electric-blue' : 'bg-mid-charcoal/50 hover:bg-mid-charcoal border-transparent'}`}>
                <span className={`w-9 shrink-0 text-center font-mono font-bold ${getRankColor(entry.rank_position)}`}>
                  {getRankIcon(entry.rank_position)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className={`flex gap-1 font-bold text-sm ${entry.is_current_user ? 'text-electric-blue' : 'text-white'}`}>
                    <bdi className="truncate" title={[entry.display_name, entry.email_masked].filter(Boolean).join(' · ')}>{entry.display_name || entry.email_masked}</bdi>
                    {entry.is_current_user && <span className="shrink-0 text-xs">{isZh ? '（你）' : '(You)'}</span>}
                  </div>
                  <div className="text-xs text-text-dark truncate" title={detail}>{detail}</div>
                </div>
                <div className="text-right shrink-0 font-mono" title={breakdown}>
                  <div className="font-bold text-white">{formatPoints(entry.total_score)}</div>
                  <div className="text-xs text-text-dark">{isZh ? '分' : 'points'}</div>
                  {breakdown && <span className="sr-only">{breakdown}</span>}
                </div>
              </div>
            );
          })}
        </div>
        {own ? (
          <div className="mt-2 pt-2 border-t border-mid-charcoal text-xs text-text-dark">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div>{isZh ? '你的排名' : 'Your rank'}</div>
                <div className="font-mono text-xl text-electric-blue">#{own.rank_position}</div>
              </div>
              {entries.length < display.topRankCount && <div className="text-center">
                <div>{isZh ? '百分位' : 'Percentile'}</div>
                <div className="font-mono text-xl text-white">
                  {Math.round((entries.length - own.rank_position + 1) / entries.length * 100)}%
                </div>
              </div>}
              <div className="text-right">
                <div>{isZh ? '总积分' : 'Total points'}</div>
                <div className="font-mono text-xl text-electric-green">{formatPoints(own.total_score)}</div>
              </div>
            </div>
            {ownPoints && <dl className="mt-2 flex justify-between gap-2">
              {ownPoints.map(part => (
                <div key={part.label} className="text-center first:text-left last:text-right">
                  <dt>{part.label}</dt>
                  <dd className="font-mono text-text-light">+{part.points}</dd>
                </div>
              ))}
            </dl>}
          </div>
        ) : day === today && (
          <p className="mt-3 pt-3 border-t border-mid-charcoal text-xs text-text-light leading-5" title={rules}>
            {dictationRankRule(isZh)} {isZh ? '手动添词单独计分，词库导入不计分。' : 'Manual additions count separately. Imports do not count.'}
          </p>
        )}
      </>
    );
  };

  return (
    <div ref={card} {...handlers} data-tour="ranking" data-face={showPuzzle ? 'puzzle' : 'ranking'}
      className="rounded-3xl border border-mid-charcoal bg-light-charcoal shadow-2xl" style={{ perspective: '2000px' }}>
      <GlobalChampionBanner key={revision} onOpen={onOpenGlobal} />
      <div
        className={`relative min-h-[420px] ${previewing ? '' : 'motion-safe:[transition:transform_600ms_cubic-bezier(.42,0,.18,1)]'}`}
        style={{
          transformStyle: 'preserve-3d',
          transform: showPuzzle ? 'rotateY(180deg)' : 'rotateY(0deg)',
        }}
      >
        <div
          inert={showPuzzle} aria-hidden={showPuzzle}
          className="absolute inset-0 bg-light-charcoal px-6 py-5 rounded-b-3xl flex flex-col"
          style={{ backfaceVisibility: 'hidden', WebkitBackfaceVisibility: 'hidden' }}
        >
          {renderHeader()}
          {renderClassicBody()}
        </div>

        <div
          inert={!showPuzzle} aria-hidden={!showPuzzle}
          className="absolute inset-0 bg-light-charcoal px-6 py-5 rounded-b-3xl flex flex-col"
          style={{
            backfaceVisibility: 'hidden',
            WebkitBackfaceVisibility: 'hidden',
            transform: 'rotateY(180deg)',
          }}
        >
          <div className="mb-4 flex items-start justify-between gap-4">
            <div className="flex flex-col">
              {renderFlipTitle('Game Winner', '游戏赢家', true)}
              <span className="mt-1 font-mono text-xs text-text-dark tracking-tighter">
                <HoverTranslationText text="Puzzle Game Rankings" translation="字谜游戏排行榜" />
              </span>
            </div>
            {puzzleScope === 'daily' ? (
              <div className="flex items-center gap-2">
                <button
                  onClick={() => changePuzzleDate(-1)}
                  className="p-2 hover:bg-mid-charcoal rounded-full text-text-light transition-colors border border-transparent hover:border-mid-charcoal"
                >
                  <span className="material-symbols-outlined">chevron_left</span>
                </button>
                <button
                  onClick={togglePuzzleScope}
                  className="px-3 py-1 font-mono text-xs bg-mid-charcoal hover:bg-electric-blue hover:text-white rounded-full text-text-light transition-colors"
                >
                  {formatDate(puzzleViewDate) === formatDate(new Date()) ? (
                    <HoverTranslationText text="Today" translation="今天" />
                  ) : (
                    formatDate(puzzleViewDate)
                  )}
                </button>
                <button
                  onClick={() => changePuzzleDate(1)}
                  disabled={formatDate(puzzleViewDate) >= formatDate(new Date())}
                  className="p-2 hover:bg-mid-charcoal rounded-full text-text-light transition-colors border border-transparent hover:border-mid-charcoal disabled:opacity-30 disabled:cursor-not-allowed"
                >
                  <span className="material-symbols-outlined">chevron_right</span>
                </button>
              </div>
            ) : (
              <button
                onClick={togglePuzzleScope}
                className="rounded-full border border-electric-green/25 bg-electric-green/10 px-3 py-1 font-mono text-[10px] uppercase tracking-[0.24em] text-electric-green transition-colors hover:border-electric-blue hover:bg-electric-blue/15 hover:text-electric-blue"
                type="button"
              >
                <HoverTranslationText text="All Time" translation="历史总榜" />
              </button>
            )}
          </div>
          <PuzzleLeaderboardPanel
            showTitle={false}
            scope={puzzleScope}
            onScopeChange={setPuzzleScope}
            viewDate={puzzleViewDate}
            onViewDateChange={setPuzzleViewDate}
            showDateControls={false}
          />
        </div>
      </div>
    </div>
  );
};
