import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DialogueAudio, DialogueMode, DialogueOutcome, DialogueQuestion, DialogueRoundScore } from './types';
import { clozeIssue, dictationMismatch, distributeWords, isExpansion, normalizeWord } from './grading';
import {
  completeDialogueRound, dialogueMultiplier, maxUnaidedAttempts, scoreDialogueQuestion,
  type DialogueAttempt, type DialogueResult,
} from './score';
import Scene from './Scene';
import './Player.css';

interface PlayerProps {
  questions: DialogueQuestion[];
  mode: DialogueMode;
  scene: string;
  isZh: boolean;
  audio: DialogueAudio;
  onResult: (event: DialogueOutcome) => 'repeat' | void;
  onScore: (result: DialogueRoundScore) => Promise<void>;
  onExit: () => void;
  onRetry: () => void;
}

type Part = Parameters<DialogueAudio['play']>[1];
type Hint = DialogueOutcome['hintLevel'];

const paths = {
  sound: 'M3 9h4l5-4v14l-5-4H3zM16 8q4 4 0 8M19 5q7 7 0 14',
  enter: 'M20 5v8H4m5-5-5 5 5 5',
  bulb: 'M9 17c0-4-4-4-4-9a7 7 0 1 1 14 0c0 5-4 5-4 9zM10 21h4',
  close: 'M6 6l12 12M18 6 6 18',
};
function Icon({ name }: { name: keyof typeof paths }) {
  return <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}

function Highlight({ text, cue }: { text: string; cue: string }) {
  const source = text.toLowerCase();
  const phrase = cue.toLowerCase();
  let i = phrase ? source.indexOf(phrase) : -1;
  while (i >= 0 && /[a-z'-]/.test(source.charAt(i - 1) + source.charAt(i + phrase.length))) {
    i = source.indexOf(phrase, i + 1);
  }
  return i < 0 ? <>{text}</> : <>{text.slice(0, i)}<mark>{text.slice(i, i + cue.length)}</mark>{text.slice(i + cue.length)}</>;
}

function Answer({ q }: { q: DialogueQuestion }) {
  return <strong>{q.reply.slice(q.before.length, q.before.length + q.answer.length)}</strong>;
}

function labelFor(event: DialogueResult, zh: boolean) {
  if (event.repeat) return zh ? '同句复练' : 'Repeat';
  if (event.revealed) return zh ? '看过答案' : 'Revealed';
  if (event.hintLevel === 2) return zh ? '二级提示后答对' : 'With two hints';
  if (event.hintLevel === 1) return zh ? '一级提示后答对' : 'With one hint';
  if (event.attempts > 1) return zh ? '修正后答对' : 'Corrected';
  return zh ? '独立答对' : 'First try';
}

function usePlayback(audio: DialogueAudio, question: DialogueQuestion | undefined, mode: DialogueMode) {
  const [playing, setPlaying] = useState<Part | null>(null);
  const [failed, setFailed] = useState(false);
  const [rate, setRate] = useState(1);
  const serial = useRef(0);
  const rateRef = useRef(1);
  const primary: Part = mode === 'dictation' ? 'reply' : 'question';
  const stop = useCallback(() => {
    serial.current++;
    audio.stop();
    setPlaying(null);
  }, [audio]);
  const play = useCallback(async (q: DialogueQuestion, part: Part) => {
    const request = ++serial.current;
    audio.stop();
    setFailed(false);
    setPlaying(part);
    const ok = await audio.play(q, part, rateRef.current).catch(() => false);
    if (serial.current === request) {
      setPlaying(null);
      setFailed(!ok);
    }
  }, [audio]);
  useEffect(() => {
    // React strict-mode remounts and rapid exits must not start a second recording.
    const before = ++serial.current;
    setFailed(false);
    setPlaying(null);
    if (question) queueMicrotask(() => {
      if (serial.current === before) void play(question, primary);
    });
    const onVisibility = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', stop);
    return () => {
      serial.current++;
      audio.stop();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', stop);
    };
  }, [audio, primary, play, question, stop]);

  function switchRate() {
    rateRef.current = rateRef.current === 1 ? 0.8 : 1;
    setRate(rateRef.current);
    if (playing && question) void play(question, playing);
  }
  return { primary, playing, failed, rate, switchRate, play, stop };
}

const playerInput = {
  autoComplete: 'off', autoCorrect: 'off', spellCheck: false, autoCapitalize: 'none',
  type: 'text', maxLength: 40, lang: 'en',
} as const;

function Exercise({ q, mode, isZh, playback, autoRead, setAutoRead, onFinish, result, onNext, last }: {
  q: DialogueQuestion;
  mode: DialogueMode;
  isZh: boolean;
  playback: ReturnType<typeof usePlayback>;
  autoRead: boolean;
  setAutoRead: (value: boolean) => void;
  onFinish: (event: DialogueAttempt) => void;
  result?: DialogueResult;
  onNext: () => void;
  last: boolean;
}) {
  const t = (zh: string, en: string) => isZh ? zh : en;
  const dictation = mode === 'dictation';
  const expected = dictation ? q.reply.trim().split(/\s+/) : [q.answer];
  const [words, setWords] = useState<string[]>(() => expected.map(() => ''));
  const [hint, setHint] = useState<Hint>(0);
  const [message, setMessage] = useState('');
  const [wrong, setWrong] = useState<number | null>(null);
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const active = useRef(0);
  const submit = useRef<HTMLButtonElement>(null);
  const started = useRef(performance.now());
  const attempts = useRef(0);
  const [unhintedMisses, setUnhintedMisses] = useState(0);
  const firstIssue = useRef('');
  const settled = useRef(false);
  const { play, primary, playing, failed, rate } = playback;

  const focus = useCallback((index = active.current, select = false) => {
    const el = result ? submit.current : inputs.current[index];
    el?.focus({ preventScroll: true });
    if (select && el instanceof HTMLInputElement) el.select();
  }, [result]);

  useLayoutEffect(() => {
    focus();
    const restore = () => { if (document.activeElement === document.body) focus(); };
    const onClick = () => { if (!window.getSelection()?.toString()) restore(); };
    window.addEventListener('focus', restore);
    document.addEventListener('click', onClick);
    return () => {
      window.removeEventListener('focus', restore);
      document.removeEventListener('click', onClick);
    };
  }, [focus]);

  function finish(revealed: boolean) {
    if (settled.current) return;
    settled.current = true;
    const outcome = {
      question: q, mode, revealed, hintLevel: hint, firstIssue: firstIssue.current,
      attempts: attempts.current, unhintedMisses,
      durationMs: Math.round(performance.now() - started.current),
    };
    playback.stop();
    onFinish(outcome);
    if (autoRead) void play(q, 'reply');
  }

  function check() {
    if (result) return onNext();
    if (settled.current) return;
    if (!words.some(word => normalizeWord(word))) {
      setMessage(dictation ? t('请先输入听到的内容。', 'Type what you hear first.') : t('请先填一个词。', 'Enter a word first.'));
      focus(0);
      return;
    }
    const mismatch = dictation ? dictationMismatch(words, expected) : null;
    const issue = dictation ? mismatch?.issue ?? '' : clozeIssue(q, words[0]);
    attempts.current++;
    if (attempts.current === 1) firstIssue.current = issue;
    if (!issue) return finish(false);
    if (!hint) setUnhintedMisses(count => count + 1);

    const at = mismatch?.index ?? 0;
    setWrong(at);
    if (dictation) {
      setMessage(t(`请再听一遍，检查第 ${at + 1} 个词。`, `Listen again and check word ${at + 1}.`));
    } else if (issue === 'check_spelling_or_instruction' || issue === 'different_lemma') {
      setMessage(t(`请用 ${q.lemma} 的一种形式，检查拼写后再试。`, `Check the spelling and use a form of ${q.lemma}.`));
    } else {
      setMessage(t(`再想想 ${q.lemma} 在这里要用哪种形式。`, `Try another form of ${q.lemma}.`));
    }
    focus(at, true);
  }

  function showHint() {
    if (hint === 2) return finish(true);
    setHint(hint === 0 ? 1 : 2);
    setMessage('');
    focus(active.current, !dictation);
  }

  function update(next: string[]) {
    setWrong(null);
    setMessage('');
    setWords(next);
  }

  function onWordKey(e: React.KeyboardEvent<HTMLInputElement>, index: number) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!e.repeat) check();
      return;
    }
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === ' ' && failed && !words.some(Boolean)) {
      e.preventDefault();
      if (!e.repeat) void play(q, primary);
      return;
    }
    if (!dictation) return;
    const input = e.currentTarget;
    if (e.key === ' ') {
      e.preventDefault();
      if (e.repeat) return;
      const next = [...words];
      if (index && isExpansion(words[index - 1] + ' ' + words[index], expected[index - 1])) {
        next[index - 1] = words[index - 1] + ' ' + words[index];
        next[index] = '';
        update(next);
        return;
      }
      let step = 1;
      if (index + 1 < words.length && !next[index + 1]) {
        const split = distributeWords(words[index], expected.slice(index, index + 2));
        if (split?.length === 2) {
          next.splice(index, 2, ...split);
          update(next);
          step = 2;
        }
      }
      if (index + step < words.length) focus(index + step, true);
    } else if ((e.key === 'Backspace' && !words[index] || e.key === 'ArrowLeft' && input.selectionStart === 0) && index > 0) {
      e.preventDefault();
      focus(index - 1);
      const previous = inputs.current[index - 1];
      previous?.setSelectionRange(previous.value.length, previous.value.length);
    } else if (e.key === 'ArrowRight' && input.selectionEnd === input.value.length && index + 1 < words.length) {
      e.preventDefault();
      focus(index + 1, true);
    }
  }

  function cell(index: number) {
    const value = words[index];
    return <input key={index} {...playerInput} ref={el => { inputs.current[index] = el; }}
      className={dictation ? 'dp-slot' : 'dp-gap'}
      style={dictation && value.length > 5 ? { fontSize: Math.max(13, Math.round(101 / value.length)) } : undefined}
      aria-label={dictation ? t(`第 ${index + 1} 词，共 ${words.length} 词`, `Word ${index + 1} of ${words.length}`) : t(`填写 ${q.lemma} 的正确形式`, `Enter the correct form of ${q.lemma}`)}
      aria-invalid={wrong === index}
      onFocus={() => { active.current = index; }}
      value={value} onChange={e => update(words.map((word, i) => i === index ? e.target.value : word))}
      onKeyDown={e => onWordKey(e, index)}
      onPaste={e => {
        if (!dictation) return;
        const text = e.clipboardData.getData('text/plain').trim();
        if (!text || !/\s/.test(text)) return;
        e.preventDefault();
        const spread = distributeWords(text, expected.slice(index));
        if (!spread) {
          setMessage(t('剩余词格不足，请从第一格粘贴整句。', 'Paste the full reply from the first slot.'));
          return;
        }
        const next = [...words];
        next.splice(index, spread.length, ...spread);
        update(next);
        focus(index + spread.length - 1);
      }} />;
  }

  const cue = result || hint === 2 && !dictation ? q.cue : '';
  const hidden = !result && hint === 0;
  let offset = 0;
  const groupSizes = q.groups.reduce((sum, size) => sum + size, 0) === words.length ? q.groups : words.map(() => 1);
  return <>
    <div className="dp-audio">
      {!result && <span>{dictation ? t('答句', 'Reply') : t('对方', 'Speaker')}</span>}
      <button type="button" className="dp-listen" onClick={() => { void play(q, primary); focus(); }}>
        <Icon name="sound" />{dictation ? t('重听答句', 'Replay answer') : t('重听问句', 'Replay question')}
      </button>
      {result && !dictation && <button type="button" className="dp-listen" onClick={() => { void play(q, 'reply'); focus(); }}>
        <Icon name="sound" />{t('重听答句', 'Replay answer')}
      </button>}
      <button type="button" className="dp-rate" aria-label={t(`切换语速，当前 ${rate} 倍`, `Change speed, now ${rate}×`)} onClick={() => { playback.switchRate(); focus(); }}>
        {rate.toFixed(1)}×
      </button>
      <button type="button" role="switch" aria-checked={autoRead} className="dp-switch"
        onClick={() => { setAutoRead(!autoRead); if (autoRead && result) playback.stop(); focus(); }}>
        <span aria-hidden="true" />{t('答后朗读', 'Read back')}
      </button>
    </div>
    {failed && <div className="dp-error" role="alert">{t('语音未播放，请点击重听。', 'Audio did not play. Try replaying it.')}</div>}
    <div className="dp-question">
      {hidden ? <div className="dp-masked">
        <div className={'dp-signal' + (playing ? ' active' : '')} aria-hidden="true">
          {[8,14,24,19,32,13,26,11,18,31,37,26,14,19,8,14,26,17,36,24,16,11,17,30,19,13,23,14,7].map((height, i) =>
            <i key={i} style={{ height, animationDelay: `${-i * 0.18}s` }} />)}
        </div>
        {dictation ? t('请听完整答句', 'Listen to the reply') : t('问句已隐藏', 'Question hidden')}
      </div> : <>
        {dictation && !result && <small>{t('问句', 'Question')}</small>}
        <span lang="en"><Highlight text={q.question} cue={cue}/></span>
      </>}
    </div>
    <div className="dp-turn">
      <span>{result ? t('示例', 'Reply') : dictation ? t('听写', 'Dictation') : t('你', 'You')}</span>
      {result ? q.translation : dictation ? <>
        {t(`${words.length} 个词 · ${groupSizes.length} 个意群`, `${words.length} words · ${groupSizes.length} groups`)}
        {hint === 2 && <b lang="en">{q.lemma}</b>}
      </> : <>{t('用', 'Use')} <b lang="en">{q.lemma}</b> {t('的正确形式填空', 'in the correct form')}</>}
    </div>
    {!result && dictation ? <>
      <div className="dp-slots" role="group" aria-label={t('按词输入整句', 'Type the complete reply')}>
        {groupSizes.map((size, group) => {
          const start = offset;
          offset += size;
          return <div className="dp-group" key={group} role="group" aria-label={t(`第 ${group + 1} 个意群`, `Group ${group + 1}`)}>
            {Array.from({ length: size }, (_, i) => cell(start + i))}
          </div>;
        })}
      </div>
      <div className="dp-help">{t('空格换词，方向键移位，Enter 提交整句', 'Space for the next word, arrows to move, Enter to submit.')}</div>
    </> : <div className="dp-answer" lang="en">
      <Highlight text={q.before} cue={cue} />{result ? <Answer q={q}/> : cell(0)}<Highlight text={q.after} cue={cue}/>
    </div>}
    <div className="dp-feedback" role="status" aria-live="polite">
      {result ? <><strong>
        {labelFor(result, isZh)}
        <small>{result.repeat ? t('不计分', 'Unscored') : t(`+${result.points.toFixed(2)} 分`, `+${result.points.toFixed(2)} pts`)}</small>
      </strong>
        {result.correct && !result.repeat && result.points === 0 && <span>
          {t(`无提示时已答错 ${maxUnaidedAttempts} 次，本题不计分。`, `No points after ${maxUnaidedAttempts} misses without a hint.`)}
        </span>}
        {dictation && result.revealed && words.some(Boolean) && <span>
          {t('你的听写', 'Your reply')} “{words.map(word => word || '___').join(' ').slice(0, 180)}”
        </span>}
        <span>{q.explanation}</span></>
        : <>{message && <span className="dp-error">{message}</span>}
          {unhintedMisses >= maxUnaidedAttempts && <span>
            {t('本题可继续练习，不再计分。', 'Keep practising this question for no extra points.')}
          </span>}
          {hint === 2 && !dictation && <span>{q.hint}</span>}</>}
    </div>
    <div className="dp-actions">
      {result ? <button type="button" onClick={() => { void play(q, 'both'); focus(); }}><Icon name="sound"/>{t('听完整对话', 'Play dialogue')}</button>
        : <button type="button" onClick={showHint}><Icon name="bulb" />
          {hint === 0 ? t('一级提示 · 看问句', 'Hint 1 · Question') : hint === 2 ? t('看参考答案', 'Show answer') :
            dictation ? t('二级提示 · 看原形', 'Hint 2 · Base word') : t('二级提示 · 看语法', 'Hint 2 · Grammar')}
        </button>}
      <button ref={submit} className="dp-primary" type="button" onClick={check}>
        {result ? last ? t('查看回顾', 'Review') : t('下一题', 'Next') : wrong === null ? t('提交', 'Submit') : t('再试一次', 'Try again')}
        <Icon name="enter" />
      </button>
    </div>
  </>;
}

export default function Player({ questions, scene, mode, audio, isZh, onExit, onRetry, onResult, onScore }: PlayerProps) {
  const t = (zh: string, en: string) => isZh ? zh : en;
  const [index, setIndex] = useState(0);
  const [outcomes, setOutcomes] = useState<DialogueResult[]>([]);
  const [round, setRound] = useState<ReturnType<typeof completeDialogueRound>>(null);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  const [autoRead, setAutoRead] = useState(true);
  const question = questions[index];
  const result = outcomes[index];
  const playback = usePlayback(audio, question, mode);
  const total = questions.length;
  const fresh = outcomes.filter(r => !r.repeat);
  const clean = fresh.filter(r => !r.revealed && !r.hintLevel && r.attempts === 1).length;
  const title = mode === 'dictation' ? t('困难 · 整句听写', 'Hard · Dictation') : t('普通 · 词形填空', 'Normal · Word forms');

  async function save(completed: NonNullable<typeof round>) {
    setSaveStatus('saving');
    try {
      await completed.save();
      setSaveStatus('saved');
    } catch {
      setSaveStatus('failed');
    }
  }

  function finishQuestion(event: DialogueAttempt) {
    const repeat = onResult(event) === 'repeat';
    const next = [...outcomes, scoreDialogueQuestion(event, repeat)];
    setOutcomes(next);
    if (next.length === total) {
      const completed = completeDialogueRound(next, onScore);
      setRound(completed);
      if (completed) void save(completed);
    }
  }

  return <div className="dialogue-player" data-ui-sound-muted="true"
    onKeyDownCapture={event => { if (event.key === 'Enter' && event.repeat) event.preventDefault(); }}>
    <Scene scene={scene} index={index} total={total} pose={!question ? 'reward' : !result ? 'wait' : result.revealed ? 'welcome' : 'celebrate'} />
    <section className="dp-content">
      <div className="dp-route">
        <strong>{title} <small>×{dialogueMultiplier[mode]}</small></strong>
        <div className="dp-rail" aria-hidden="true"><i style={{ width: `${100 * Math.min(index + 1, total) / (total || 1)}%` }} /></div>
        <span>{Math.min(index + 1, total)} / {total}</span>
        <button type="button" aria-label={t('退出情景对话', 'Exit dialogue')} title={t('退出情景对话', 'Exit dialogue')}
          onClick={() => { playback.stop(); onExit(); }}><Icon name="close"/></button>
      </div>
      {round && saveStatus === 'failed' && <div className="dp-score-error" role="alert">
        {t('本轮积分尚未保存。', 'This score has not been saved.')}
        <button type="button" onClick={() => void save(round)}>{t('重新保存', 'Retry saving')}</button>
      </div>}
      {question ? <Exercise key={index} q={question} mode={mode} isZh={isZh} result={result}
        autoRead={autoRead} setAutoRead={setAutoRead} playback={playback}
        onFinish={finishQuestion}
        onNext={() => setIndex(index + 1)} last={index + 1 === total}/>
        : <>
          <h2>{t('本轮得分', 'Round score')} <b>{(round?.score.points ?? 0).toFixed(2)}</b></h2>
          <p className="dp-score-info">
            {round && t(`${round.score.testCount} 道新题中答对 ${round.score.correctCount} 题，其中 ${clean} 题首次独立答对。`,
              `${round.score.correctCount} of ${round.score.testCount} new questions correct, ${clean} unaided on the first try. `)}
            {fresh.length < total && t(`${total - fresh.length} 道同句复练不计分。`, `${total - fresh.length} repeats excluded.`)}
            {saveStatus === 'saving' && <span role="status">{t('正在保存…', 'Saving…')}</span>}
          </p>
          {playback.failed && <div className="dp-error" role="alert">{t('语音未播放，请点击重听。', 'Audio did not play. Try replaying it.')}</div>}
          <ol className="dp-summary">
            {outcomes.map((event, i) => <li key={i}>
              <button type="button" aria-label={t(`听第 ${i + 1} 组对话`, `Play dialogue ${i + 1}`)}
                onClick={() => void playback.play(event.question, 'both')}><Icon name="sound" /></button>
              <span lang="en">{event.question.before}<Answer q={event.question}/>{event.question.after}</span>
              <small>{labelFor(event, isZh)}</small>
              <b>{event.repeat ? '—' : '+' + event.points.toFixed(2)}</b>
            </li>)}
          </ol>
          <div className="dp-actions">
            <button type="button" onClick={() => { playback.stop(); onExit(); }}>{t('返回首页', 'Home')}</button>
            <button className="dp-primary" type="button" autoFocus onClick={() => { playback.stop(); onRetry(); }}>{t('重新选词', 'New selection')}</button>
          </div>
        </>}
    </section>
  </div>;
}
