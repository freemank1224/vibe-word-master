import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CompletedTestSummary, WordEntry } from '../types';
import { WORD_LEARNING_CONFIG } from '../config/wordLearningConfig';
import { dictationProgress } from '../utils/dailyPoints';
import { useLanguage } from '../contexts/LanguageContext';
import { classicCategory, classicSpeedLabel, checkClassicPractice, summarizeClassic, type ClassicResultItem } from '../utils/classicResults';
import { meaningWithoutAnswer, spellingFeedback } from '../utils/classicSpelling';
import { chineseWordMeaning } from '../utils/wordMeaningLocale';
import { Confetti } from './Confetti';
import { DailyCompanion } from './DailyCompanion';
import { useTypingMusic } from '../hooks/useTypingMusic';
import { LetterSpark, TypingCompanion } from './TypingCompanion';
import { LargeWordInput } from './LargeWordInput';
import { MeaningFlipCard } from './MeaningFlipCard';
import './ClassicTestResults.css';

export type { ClassicResultItem } from '../utils/classicResults';

interface Props {
  items: ClassicResultItem[];
  todayCount: number;
  summary: CompletedTestSummary;
  saveState: 'saving' | 'saved' | 'error';
  practiceCopyField: React.Ref<HTMLInputElement | null>;
  onRetry: () => void;
  onExit: () => void;
  onReplay: (word: WordEntry) => Promise<boolean>;
  onStopAudio: () => void;
}

const categories = [
  ['first', '一次拼对', 'First try', 'check'],
  ['corrected', '改后拼对', 'Self-corrected', 'edit'],
  ['guided', '看提示拼对', 'With help', 'lightbulb'],
  ['shown', '看过答案', 'Answer shown', 'eye'],
] as const;

function duration(ms: number) {
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? (ms / 1000).toFixed(1) + 's' : Math.floor(seconds / 60) + 'm ' + seconds % 60 + 's';
}

function ResultsDetails({ items, summary, repaired, correct }: Pick<Props, 'items' | 'summary'> & {
  repaired: WordEntry[]; correct: number;
}) {
  const { isZh } = useLanguage();
  const [open, setOpen] = useState(false);
  const speed = Math.round(WORD_LEARNING_CONFIG.scoring.timeBonusWeight * 100);
  const metrics = [
    [isZh ? '原测答对' : 'Original accuracy', `${correct}/${items.length} (${Math.round(100 * correct / Math.max(items.length, 1))}%)`],
    [isZh ? '本次得分' : 'Score', `${summary.totalScore.toFixed(1)} / ${items.length * WORD_LEARNING_CONFIG.scoring.fullScore}`],
    [isZh ? '基础得分' : 'Raw points', summary.rawPoints.toFixed(1)],
    [isZh ? '速度奖励' : 'Speed bonus', summary.timeBonusPoints.toFixed(1)],
    [isZh ? '总用时' : 'Total time', duration(summary.totalTimeMs)],
    [isZh ? '平均每词用时' : 'Time per word', duration(summary.averageWordTimeMs)],
  ];
  return (
    <details className="ctr-details" onToggle={event => {
      setOpen(event.currentTarget.open);
      const details = event.currentTarget;
      if (details.open) requestAnimationFrame(() => details.scrollIntoView({ block: 'start' }));
    }}>
      <summary>
        {isZh ? (open ? '收起详细成绩' : '看详细成绩') : (open ? 'Hide details' : 'View score details')}
        <span aria-hidden="true" className="material-symbols-outlined">{open ? 'expand_less' : 'expand_more'}</span>
      </summary>
      {open && <>
        <dl className="ctr-metrics">
          {metrics.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
        <p>{isZh ? `答题占 ${100 - speed}%，速度占 ${speed}%。只有原测答对的词才算速度奖励、上榜词数和难度分。加练不计分。`
          : `Answers count for ${100 - speed}% and speed for ${speed}%. Only correct test answers count toward speed, leaderboard words and difficulty points. Practice is unscored.`}</p>
        <h3>{isZh ? '单词用时统计' : 'Word timing'} <span>{isZh ? '点卡片看中文' : 'Flip a card for its meaning'}</span></h3>
        <div className="ctr-cards">
          {items.map(item => {
            const { word } = item;
            const category = classicCategory(item);
            const label = categories.find(entry => entry[0] === category)!;
            return <MeaningFlipCard key={word.id} wordText={word.text} meaning={word.definition_cn}
              definitionEn={word.definition_en} meaningOptions={word.meaning_options} selectedMeaningKey={word.selected_meaning_key}
              className={`ctr-card ctr-${category}`} frontClassName="ctr-face" backClassName="ctr-face"
              front={<>
                <span>{label[isZh ? 1 : 2]}{repaired.some(entry => entry.id === word.id) && (isZh ? ' · 刚刚改对' : ' · Got it in practice')}</span>
                <strong title={word.text}>{word.text}</strong>
                <small>{item.score.toFixed(1)} {isZh ? '分' : 'pts'} · {duration(item.timeSpentMs)} · {classicSpeedLabel(item, isZh)}</small>
              </>} />;
          })}
        </div>
      </>}
    </details>
  );
}

type PracticeProps = Pick<Props, 'onReplay' | 'onStopAudio' | 'practiceCopyField'> & {
  word: WordEntry;
  number: number;
  total: number;
  onCorrect: () => void;
  onNext: () => void;
  onFinish: () => void;
};

function PracticeCard({ word, number, total, onCorrect, onNext, onFinish, onReplay, onStopAudio, practiceCopyField }: PracticeProps) {
  const { isZh } = useLanguage();
  const input = useRef<HTMLInputElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const composing = useRef(false);
  const music = useTypingMusic(number - 1);
  const reading = useRef(true);
  const [value, setValue] = useState('');
  const [firstMiss, setFirstMiss] = useState('');
  const [copyMiss, setCopyMiss] = useState('');
  const [status, setStatus] = useState<ReturnType<typeof checkClassicPractice> | 'shortcut'>();
  const [revealed, setRevealed] = useState(false);
  const [failed, setFailed] = useState(false);
  const done = status === 'correct' || status === 'copied';
  const copying = revealed && !done;
  const feedback = status === 'retry' || status === 'unchanged' ? spellingFeedback(word.text, value, isZh) : undefined;
  React.useImperativeHandle(practiceCopyField, () => copying ? input.current : null, [copying]);
  const mark = (status === 'retry' || status === 'unchanged') && feedback?.position !== undefined
    ? { position: feedback.position, length: feedback.length ?? 1, tone: 'retry' as const } : undefined;
  const meaning = meaningWithoutAnswer(chineseWordMeaning(word), word.text);
  const request = useRef(0);
  const audio = useRef({ onReplay, onStopAudio });
  audio.current = { onReplay, onStopAudio };

  async function replay() {
    const id = ++request.current;
    reading.current = true;
    audio.current.onStopAudio();
    setFailed(false);
    let ok = false;
    try { ok = await audio.current.onReplay(word); } catch { /* Offer a manual retry. */ }
    if (request.current === id) {
      reading.current = false;
      setFailed(!ok);
    }
  }

  // Each word mounts once. A parent refresh must not interrupt the current recording.
  useEffect(() => {
    const frame = requestAnimationFrame(() => void replay());
    return () => {
      cancelAnimationFrame(frame);
      request.current++;
      audio.current.onStopAudio();
    };
  }, []);

  useLayoutEffect(() => {
    if (done) next.current?.focus();
    else input.current?.focus();
  }, [done, copying]);

  function preventCopyShortcut(event: React.SyntheticEvent) {
    event.preventDefault();
    input.current?.focus();
    setStatus('shortcut');
  }

  function check() {
    if (done || composing.current) return;
    music.clear();
    const result = checkClassicPractice(word, value, firstMiss, copying);
    if (!copying && failed && result !== 'correct') {
      input.current?.focus();
      return;
    }
    setStatus(result);
    if (result === 'correct' || result === 'copied') {
      request.current++;
      setFailed(false);
      audio.current.onStopAudio();
      if (result === 'correct') onCorrect();
    } else if (result === 'shown') {
      setRevealed(true);
      setValue('');
      void replay();
    } else {
      const field = input.current;
      field?.focus();
      if (result === 'retry' || result === 'unchanged') {
        if (result === 'retry') {
          if (copying) setCopyMiss(value);
          else setFirstMiss(value);
        }
        const { position, length } = spellingFeedback(word.text, value, isZh);
        if (position !== undefined) field?.setSelectionRange(position, position + (length ?? 1));
      }
    }
  }

  const message = {
    empty: copying
      ? (isZh ? '看着上面的单词，从第一个字母开始拼。' : 'Start with the first letter of the word above.')
      : (isZh ? '先拼一个字母，也可以点重听。' : 'Type a letter or listen again.'),
    ime: isZh ? '切到英文输入，再试一次。' : 'Switch to English input and try again.',
    unchanged: isZh ? '改一改再试，或者听一遍。' : 'Change your spelling or listen again.',
    retry: copying ? (feedback?.position == null
      ? (isZh ? '对照上面的单词，一个字母一个字母地看。' : 'Check each letter against the word above.')
      : feedback.clue) : feedback?.message,
    correct: status === 'correct' && firstMiss
      ? spellingFeedback(word.text, firstMiss, isZh).success
      : (isZh ? '遮住答案，你也拼出来了！' : 'You spelled it with the answer hidden!'),
    shown: isZh ? '看着上面的单词拼一遍，按 Enter 检查。' : 'Copy the word above, then press Enter to check.',
    copied: status === 'copied' && copyMiss ? spellingFeedback(word.text, copyMiss, isZh).success
      : (isZh ? '照着拼对啦！再读一遍吧。' : 'You copied it correctly! Say it once more.'),
    shortcut: isZh ? '自己敲一遍，更容易记住哦。' : 'Type the word yourself to help remember it.',
  };
  const hint = status ? message[status] : copying ? message.shown : firstMiss ? (isZh ? '改好后，按 Enter 检查。' : 'Press Enter to check your changes.')
    : (isZh ? '听一遍，把这个词拼出来。' : 'Listen and spell the word.');
  const copyLabel = isZh ? '照着拼一遍' : 'Copy the word';
  const inputLabel = copying ? copyLabel : (isZh ? '凭记忆输入单词' : 'Spell from memory');
  return (
    <section className="ctr-practice ctr-sheet" aria-labelledby="ctr-practice-title"
      onPasteCapture={copying ? preventCopyShortcut : undefined}
      onDropCapture={copying ? preventCopyShortcut : undefined}
      onMouseDown={event => {
        if (!(event.target as Element).closest('input, button') && document.activeElement === input.current) {
          event.preventDefault();
        }
      }}>
      <div className="ctr-strip">
        <span>{revealed ? copyLabel : isZh ? '遮住再拼' : 'Spell it again'}　{number} / {total}</span>
        <span>{isZh ? '加练不计分' : 'Unscored practice'}</span>
      </div>
      <div className="ctr-prompt">
        <TypingCompanion music={music} onRefocus={() => input.current?.focus()}
          pose={done ? 'celebrate' : copying ? 'read' : feedback ? 'wait' : 'think'} />
        {copying && <div id="ctr-copy-model" className="classic-copy-model font-serif" dir="auto"
              style={{ fontSize: `clamp(24px, min(8.5vh, ${1100 / Math.max(1, word.text.length)}px), 80px)` }}>
              {word.text}
            </div>}
        <h2 id="ctr-practice-title" className="font-display-cn">{meaning || (copying ? copyLabel : isZh ? '听发音，拼单词' : 'Listen and spell')}</h2>
      </div>
      <LargeWordInput key={revealed ? 'copy' : 'recall'} value={done ? word.text : value} inputRef={input} fitLongWords fillWidth maxWidth="100%" manageFocus={false}
        disabled={done} status={done ? 'correct' : 'idle'}
        fieldCorner={<LetterSpark beat={music.beat} value={value} />}
        onInput={event => { if (!composing.current) music.play(event, reading.current); }}
        onChange={text => { setValue(text); setStatus(undefined); }} onEnter={check}
        onCompositionStart={() => { composing.current = true; music.clear(); }}
        onCompositionEnd={() => { composing.current = false; }}
        ariaLabel={done ? (isZh ? '正确拼写' : 'Correct spelling') : inputLabel}
        ariaDescribedBy={copying ? 'ctr-copy-model ctr-practice-title ctr-feedback' : 'ctr-practice-title ctr-feedback'}
        ariaInvalid={status === 'retry' || status === 'unchanged'}
        spellingMark={mark} placeholder={copying ? '' : inputLabel} />
      <div id="ctr-feedback" role="status" className="ctr-feedback" data-correct={done}>
        <p>{hint} {!done && !copying && firstMiss && <span>{isZh ? '还能试 1 次' : '1 try left'}</span>}</p>
        {failed && <p>{isZh ? '没播出来，点重听再试。' : 'Audio unavailable. Try listening again.'}</p>}
      </div>
      <div className="ctr-actions">
        {done
          ? <button type="button" ref={next} className="ctr-primary" onClick={onNext}>
              {number === total ? (isZh ? '看收获' : 'View results') : (isZh ? '下一个' : 'Next word')}
            </button>
          : <button type="button" className="ctr-primary" data-ui-sound="off" onMouseDown={e => e.preventDefault()} onClick={check}>
              {copying ? (isZh ? '检查拼写' : 'Check spelling') : (isZh ? '检查答案' : 'Check answer')}
            </button>}
        <button type="button" data-ui-sound="off" onMouseDown={e => e.preventDefault()}
          onClick={() => { (done ? next.current : input.current)?.focus(); void replay(); }}>
          <span className="material-symbols-outlined" aria-hidden="true">volume_up</span>{isZh ? '重听' : 'Listen again'}
        </button>
        {!done && !copying && <button type="button" onClick={onNext}>{isZh ? '先放一放' : 'Skip for now'}</button>}
        {!copying && (!done || number < total) && <button type="button" className="ctr-link" onClick={onFinish}>{isZh ? '结束加练' : 'End practice'}</button>}
      </div>
    </section>
  );
}

function headline(stats: ReturnType<typeof summarizeClassic>, total: number, repaired: WordEntry[], isZh: boolean) {
  const { counts, attempted, correct, due } = stats;
  if (repaired.length === 1) return isZh ? `你把 ${repaired[0].text} 拼出来了！` : `You spelled ${repaired[0].text}!`;
  if (repaired.length) return isZh ? '加练的两个词都拼出来了！' : 'You got both practice words!';
  if (!attempted) return isZh ? '这组词，你都照着拼对啦！' : 'You copied every word correctly!';
  if (!correct) return attempted === total ? (isZh ? '这组你都试过了。' : 'You tried every word.')
    : (isZh ? `看答案前，你试拼了 ${attempted} 个词。` : `You tried ${attempted} of ${total} before seeing the answers.`);
  if (total === 1) return isZh ? (counts.guided ? '跟着线索，你拼对了！' : '这个词拼对了！') : 'You spelled it!';
  if (counts.guided === total) return isZh ? `跟着线索，${total} 个词都拼出来了！` : 'You got them all with a little help!';
  if (due === total && correct === total) return isZh ? `复习的 ${total} 个词都拼对了！` : 'You got every review word right!';
  if (counts.first === total) return isZh ? `${total} 个词，一次就全拼对了！` : 'You got every word on the first try!';
  return isZh ? '这一组练完啦！' : 'You finished this set!';
}

// Optional recall stays on this results screen. No score, reward or review writes.
export function ClassicTestResults({ items, todayCount, summary, saveState, practiceCopyField, onRetry, onExit, onReplay, onStopAudio }: Props) {
  const { isZh } = useLanguage();
  const stats = summarizeClassic(items);
  const { counts, practice, correct, attempted, due, reviewed } = stats;
  const [index, setIndex] = useState<number | null>(null);
  const [repaired, setRepaired] = useState<WordEntry[]>([]);
  const current = index === null ? undefined : practice[index];
  const action = useRef<HTMLButtonElement>(null);
  const screen = useRef<HTMLDivElement>(null);
  const copied = counts.shown;
  const failed = saveState === 'error';
  const canPractice = !!practice.length && index === null && saveState === 'saved';
  useLayoutEffect(() => {
    if (screen.current) screen.current.scrollTop = 0;
    if (!current && saveState !== 'saving') action.current?.focus({ preventScroll: true });
  }, [current, saveState]);

  let message = isZh ? `这组你动手拼了 ${attempted} 个词。` : `You tried ${attempted} of ${items.length} words.`;
  if (repaired.length) {
    message = isZh ? `刚刚改对 ${repaired.length} 个。原测答对 ${correct}/${items.length}。`
      : `You got ${repaired.length} in practice. Your original score was ${correct}/${items.length}.`;
  } else if (!attempted) {
    message = isZh ? '下次先听一听，自己试着拼。' : 'Next time, listen and try spelling on your own first.';
  } else if (copied) {
    message = isZh ? `你照着拼对了 ${copied} 个词。原测答对 ${correct}/${items.length}。`
      : `You copied ${copied} ${copied === 1 ? 'word' : 'words'} correctly. Original test: ${correct}/${items.length}.`;
  } else if (stats.progress) {
    message = stats.progress;
  } else if (canPractice && (!correct || counts.guided === items.length)) {
    message = isZh ? '想试一试吗？也可以先休息。' : 'Try another word, or take a break.';
  } else if (correct === items.length) {
    message = isZh ? '这一组完成啦，可以休息了。' : 'You finished this set. Time for a break!';
  } else if (!correct) {
    message = isZh ? '先歇一歇，下次再听听这些词。' : 'Take a break and listen again another time.';
  }

  return (
    <div className="ctr-screen font-body" ref={screen} onKeyDownCapture={event => {
      if (event.key === 'Enter' && event.repeat) { event.preventDefault(); event.stopPropagation(); }
    }} onClickCapture={event => {
      if (event.detail > 1 && (event.target as Element).closest('button')) { event.preventDefault(); event.stopPropagation(); }
    }}>
      {current ? (
        <PracticeCard key={current.id} word={current} number={index! + 1} total={practice.length} practiceCopyField={practiceCopyField}
          onReplay={onReplay} onStopAudio={onStopAudio}
          onCorrect={() => setRepaired(prev => prev.some(word => word.id === current.id) ? prev : [...prev, current])}
          onNext={() => setIndex(index! + 1)} onFinish={() => setIndex(practice.length)} />
      ) : (
        <section className="ctr-results" aria-labelledby="ctr-headline">
          <div className="ctr-strip">
            <span>{isZh ? '本轮收获' : 'Your results'}　{isZh ? `${items.length} 个词` : `${items.length} ${items.length === 1 ? 'word' : 'words'}`}
              {stats.bestStreak >= 3 && (isZh ? ` · 最高连对 ${stats.bestStreak} 个` : ` · Best streak: ${stats.bestStreak}`)}</span>
            {!failed && <span role="status">{saveState === 'saved'
              ? (isZh ? '原测已保存到本机' : 'Test saved on this device')
              : (isZh ? '正在保存原测…' : 'Saving your test…')}</span>}
          </div>
          {failed && <p role="alert" className="ctr-error">{isZh ? '这次还没存好。先别关页面，点一下重试。' : 'Your test has not been saved. Keep this page open and retry.'}</p>}
          {counts.first === items.length && saveState === 'saved' && <Confetti variant="purple" />}
          <div>
            <div className="ctr-hero">
              <DailyCompanion pose={correct || repaired.length ? 'celebrate' : 'read'} size={112} />
              <div>
                <h2 id="ctr-headline" className="font-display-cn">{headline(stats, items.length, repaired, isZh)}</h2>
                <p id="ctr-progress">{message}</p>
              </div>
            </div>
            <dl className="ctr-counts" aria-label={isZh ? '原测结果' : 'Original test'}>
              {categories.map(([key, zh, en, icon]) => (
                <div key={key} className={`ctr-${key}`}>
                  <dt>{icon === 'eye' ? <svg aria-hidden="true" width="24" height="24" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" /></svg> : (
                    <span className="material-symbols-outlined" aria-hidden="true">{icon}</span>
                  )}{isZh ? zh : en}</dt>
                  <dd>{counts[key]}</dd>
                </div>
              ))}
            </dl>
          </div>
          {(due > 0 || copied > 0) && <p className="ctr-due">
            {due > 0 && <>{isZh ? '到期复习' : 'Due reviews'} {reviewed}/{due}
              {reviewed !== due && (isZh ? '（先试拼才算复习）' : ' (attempts only)')}</>}
            {due > 0 && copied > 0 && ' · '}
            {copied > 0 && (isZh ? '看过答案的词不计分、不发金币，也不计入榜单。'
              : 'Revealed words earn no points or coins and do not count toward the leaderboard.')}
          </p>}
          {saveState === 'saved' &&
            <p className="mt-3 text-center text-base text-gray-300">
              {isZh ? `本轮得分 ${summary.totalScore} 分。` : `This round: ${summary.totalScore} points. `}{dictationProgress(todayCount, isZh)}
            </p>}
          <div className="ctr-actions">
            {failed && <button ref={action} type="button" className="ctr-primary" onClick={onRetry}>{isZh ? '重试保存' : 'Retry saving'}</button>}
            <button ref={failed ? undefined : action} type="button" className={failed ? 'ctr-link' : 'ctr-primary'}
              aria-describedby="ctr-headline ctr-progress" onClick={onExit} disabled={saveState === 'saving'}>
              {failed || attempted < items.length
                ? (isZh ? '回首页' : 'Back to home') : (isZh ? '今天就到这儿' : 'Finish for today')}
            </button>
            {canPractice && <button type="button" onClick={() => setIndex(0)}>
              {isZh ? `遮住再拼 ${practice.length} 个` : `Practice ${practice.length} ${practice.length === 1 ? 'word' : 'words'}`}
            </button>}
          </div>
          <ResultsDetails items={items} summary={summary} correct={correct} repaired={repaired} />
        </section>
      )}
    </div>
  );
}
