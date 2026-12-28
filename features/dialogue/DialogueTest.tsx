import React, { useEffect, useRef, useState } from 'react';
import { useLanguage } from '../../contexts/LanguageContext';
import type { WordEntry } from '../../types';
import { DialogueVoice, validSpeech } from './audio';
import { dialogueErrorMessage, estimatedTextRequests, generateDialogue, validateConnection } from './generation';
import { getBrief, rememberOutcome } from './memory';
import { waitForDialogueMemory } from './memorySync';
import { selectTargets } from './selection';
import { dialogueMultiplier } from './score';
import type { DialogueMode, DialogueQuestion, DialogueRoundScore, DialogueSettings, DialogueTarget } from './types';
import Scene, { SceneIcon, scenes } from './Scene';
import Player from './Player';
import './DialogueTest.css';

type Stage = 'count' | 'scene' | 'play';
type Task = 'select' | 'generate' | 'speech';
type Props = {
  settings: DialogueSettings | null;
  words: WordEntry[];
  userId: string;
  onScore: (result: DialogueRoundScore) => Promise<void>;
  onConfigure: () => void;
  onCancel: () => void;
};

function familiarWords(words: WordEntry[], targets: DialogueTarget[]) {
  const exclude = new Set(targets.flatMap(t => [t.lemma, ...t.forms]));
  const known = new Set<string>();
  for (const word of words) {
    if (!word.tested || !word.correct || word.deleted || word.language && !/^en(-|$)/i.test(word.language)) continue;
    const value = word.text.trim().toLowerCase();
    if (/^[a-z]{2,20}$/.test(value) && !exclude.has(value)) known.add(value);
    if (known.size === 12) break;
  }
  return [...known];
}

export default function DialogueTest({ userId, words, settings, onConfigure, onCancel, onScore }: Props) {
  const { isZh } = useLanguage();
  const t = (zh: string, en: string) => isZh ? zh : en;
  const ready = settings && validateConnection(settings.text) && (!settings.speech || validSpeech(settings.speech));
  const [mode, setMode] = useState<DialogueMode>('cloze');
  const [stage, setStage] = useState<Stage>('count');
  const [count, setCount] = useState('5');
  const [targets, setTargets] = useState<DialogueTarget[]>([]);
  const [scene, setScene] = useState('');
  const [questions, setQuestions] = useState<DialogueQuestion[]>([]);
  const [task, setTask] = useState<Task | null>(null);
  const [done, setDone] = useState(0);
  const [error, setError] = useState('');
  const [audio] = useState(() => new DialogueVoice());
  const request = useRef<AbortController | null>(null);
  const place = scenes.find(item => item.id === scene);
  const validCount = Number.isInteger(+count) && +count >= 1 && +count <= 20;
  const total = targets.length;
  const audioOnly = total > 0 && questions.length === total;

  useEffect(() => () => {
    request.current?.abort();
    audio.dispose();
  }, [audio]);

  function cancelTask() {
    request.current?.abort();
    request.current = null;
    setTask(null);
  }

  function reset(nextScene = '') {
    cancelTask();
    audio.dispose();
    setQuestions([]);
    setError('');
    setScene(nextScene);
    if (!nextScene) setStage('count');
  }

  async function start() {
    if (request.current || !settings || !ready || !validCount) return;
    const { signal } = request.current = new AbortController();
    setError('');
    setDone(0);
    let step: Task = stage === 'count' ? 'select' : 'generate';
    setTask(step);
    try {
      if (step === 'select') {
        await waitForDialogueMemory(userId, signal);
        signal.throwIfAborted();
        const picked = await selectTargets(words, +count, userId, signal, mode);
        signal.throwIfAborted();
        if (!picked.length) {
          setError(t('没有可出题的词。请先添加有明确词形变化的英语动词、名词或形容词，并确认词性。',
            'Add English verbs, nouns or adjectives with clear inflections and check their parts of speech.'));
          return;
        }
        setTargets(picked);
        setStage('scene');
        return;
      }
      if (!place) return;
      let batch = questions;
      if (!audioOnly) {
        const preferredWords = familiarWords(words, targets);
        const briefs = targets.map(target => ({ ...getBrief(userId, target, mode), preferredWords }));
        batch = await generateDialogue(settings.text, targets, place.prompt, mode, briefs, signal, setQuestions, questions);
        signal.throwIfAborted();
      }
      // Keep checked text and completed clips if speech fails or is interrupted.
      step = 'speech';
      setTask(step);
      setDone(0);
      await audio.prepare(batch, signal, settings.speech, setDone);
      signal.throwIfAborted();
      setStage('play');
    } catch (e) {
      if (signal.aborted) return;
      setError(step === 'select' ? t('词库读取失败，请重试。', 'Could not read the vocabulary. Try again.')
        : step === 'speech' ? t('语音生成失败。请检查网络或语音配置，重试语音会沿用本轮对话。',
          'Check the network or speech settings. Retrying audio keeps your generated dialogue.')
        : dialogueErrorMessage(e, isZh));
    } finally {
      if (!signal.aborted) {
        request.current = null;
        setTask(null);
      }
    }
  }

  const modeName = mode === 'cloze' ? t('普通 · 词形填空', 'Normal · Word forms') : t('困难 · 整句听写', 'Hard · Dictation');
  const requests = estimatedTextRequests(total - questions.length);
  const progress = task === 'select' ? t('正在按遗忘进度选词…', 'Choosing words for review…')
    : task === 'generate' ? t('正在生成并复核对话', 'Writing and checking dialogues') + ' · ' + questions.length + ' / ' + total
    : t('正在合成双人语音', 'Synthesizing two voices') + ' · ' + done + ' / ' + total * 2;

  if (ready && stage === 'play') return <div className="dialogue-stage">
    <Player questions={questions} mode={mode} audio={audio} scene={scene} isZh={isZh} onScore={onScore}
      onResult={event => rememberOutcome(userId, { ...event, question: { ...event.question, scene } })}
      onExit={onCancel} onRetry={() => reset()} />
  </div>;

  return <div className="dialogue-stage">
    <div className="dialogue-setup">
      <Scene scene={scene} index={0} total={0} pose={task ? 'wait' : 'welcome'} />
      <section className="ds-panel">
        <div className="ds-header">
          <span>{!ready ? t('测试模式', 'Test mode') : stage === 'count' ? t('01 / 02　测试参数', '01 / 02　Test settings') : t('02 / 02　对话场景', '02 / 02　Scene')}</span>
          {ready && <button type="button" disabled={!!task} onClick={onConfigure} title={settings.text.model}>
            {settings.text.model} · {settings.speech ? t('云端语音', 'Cloud audio') : t('本地语音', 'Local audio')}
          </button>}
          <button type="button" className="ds-close" onClick={onCancel} aria-label={t('退出情景对话', 'Exit dialogue')}>✕</button>
        </div>
        {!ready ? <div className="ds-gate">
          <h2>{t('先连接你的 LLM API', 'Connect your LLM API first')}</h2>
          <p>{t('情景对话会根据你的词库和近期表现生成英语问答。点击右上角的用户名，在个人信息面板中配置 LLM API，保存后即可选词。', 'Click your username at the top right and set up your LLM API in the profile panel. Save to choose your practice size.')}</p>
          <p>{t('双人英语语音默认在本机生成，无需另配语音 API。', 'Both speakers use local AI voices by default.')}</p>
          <button type="button" autoFocus className="ds-primary" onClick={onConfigure}>{t('返回首页配置 LLM API', 'Set up LLM API on the dashboard')} →</button>
        </div> : <form onSubmit={e => { e.preventDefault(); void start(); }}>
          <fieldset disabled={!!task} key={stage}>
            {stage === 'count' ? <>
              <h2>{t('这次练多少个词？', 'How many words?')}</h2>
              <p>{t('从全部词库中优先选择到期重学和复习的词，每个词练一组对话。', 'One dialogue per word, prioritizing relearning and due reviews across your library.')}</p>
              <div className="ds-count">
                {[3, 5, 10, 20].map(n => <button key={n} type="button" autoFocus={+count === n} aria-pressed={+count === n}
                  onClick={() => { setCount(String(n)); setError(''); }}>{n}</button>)}
                <label>{t('自选', 'Custom')}<input type="number" min="1" max="20" step="1" placeholder="1–20" required
                  value={count} onChange={e => { setCount(e.target.value); setError(''); }} /></label>
              </div>
              <h3>{t('答题方式', 'Practice type')}</h3>
              <div className="ds-modes">
                <button type="button" aria-pressed={mode === 'cloze'} onClick={() => setMode('cloze')}>
                  <strong>{t('普通 · 词形填空', 'Normal · Word forms')} <small>{t('积分', 'pts')} ×{dialogueMultiplier.cloze}</small></strong>
                  <span>{t('听问句，用给出的原形填空。', 'Listen and inflect the given word.')}</span>
                  <div lang="en">I <i /> the bus. <b>take</b></div>
                </button>
                <button type="button" aria-pressed={mode === 'dictation'} onClick={() => setMode('dictation')}>
                  <strong>{t('困难 · 整句听写', 'Hard · Dictation')} <small>{t('积分', 'pts')} ×{dialogueMultiplier.dictation}</small></strong>
                  <span>{t('听完整答句，按意群逐词默写。', 'Listen and type the whole reply.')}</span>
                  <div aria-hidden="true"><i /><i />　<i /><i /></div>
                </button>
              </div>
            </> : <>
              <h2>{t('在哪个场景练习？', 'Choose a scene')}</h2>
              <p>{modeName}　·　{total < +count
                ? t(`计划 ${count} 个，符合条件的有 ${total} 个，本轮练 ${total} 题。`, `Found ${total} eligible words out of ${count} requested.`)
                : t(`已选好 ${total} 个词`, `${total} words selected`)}</p>
              <div className="ds-scenes">
                {scenes.map((item, i) => <button key={item.id} type="button" autoFocus={i === 0}
                  aria-pressed={scene === item.id} onClick={() => { if (scene !== item.id) reset(item.id); }}>
                  <SceneIcon place={item}/>{isZh ? item.zh : item.en}
                </button>)}
              </div>
              <p className="ds-cost">{!!questions.length && !audioOnly && t(`已保留 ${questions.length} 题。`, `${questions.length} verified exercises kept. `)}
                {audioOnly ? t('对话已就绪，重试仅补齐缺少的语音。', 'Text is ready. Retry only missing audio.')
                : t(`预计发起 ${requests} 次模型请求，用于出题和复核。`, `${requests} model requests to generate and verify exercises. `)
                  + (settings.speech ? t(`另有最多 ${total * 2} 次语音请求。`, `Up to ${total * 2} speech requests. `) : '')
                  + t('费用由服务商收取。', 'Provider charges apply.')}</p>
            </>}
          </fieldset>
          {error && <p className="ds-error" role="alert">{error}</p>}
          <div className="ds-actions">
            {task ? <>
              <span role="status">{progress}</span>
              {/* Keep a separate DOM node so cancelling cannot turn into a submit during the same click. */}
              <button type="button" key="cancel" onClick={cancelTask}>{t('取消', 'Cancel')}</button>
            </> : <>
              <button type="button" onClick={stage === 'count' ? onCancel : () => reset()}>
                {stage === 'count' ? t('返回首页', 'Dashboard') : t('上一步', 'Back')}
              </button>
              <button type="submit" className="ds-primary" disabled={!validCount || stage === 'scene' && !place}>
                {stage === 'count' ? t('智能选词', 'Choose words') : audioOnly ? t('重试语音', 'Retry audio')
                  : t('生成对话并开始', 'Generate and start')} →
              </button>
            </>}
          </div>
        </form>}
      </section>
    </div>
  </div>;
}
