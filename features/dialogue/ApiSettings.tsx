import React, { useEffect, useRef, useState } from 'react';
import { ToggleSwitch } from '../../components/ToggleSwitch';
import { useLanguage } from '../../contexts/LanguageContext';
import { DialogueVoice, validSpeech } from './audio';
import { dialogueErrorMessage, testConnection, validateConnection } from './generation';
import type { DialogueConnection, DialogueSettings, SpeechConnection } from './types';
import './ApiSettings.css';

const empty = { endpoint: '', model: '', apiKey: '' };
const sample = { question: 'How did you get here?', reply: 'I took the bus.' };

export default function ApiSettings({ initial, initialRemember = false, resume, onClose, onSave }: {
  initial: DialogueSettings | null;
  initialRemember?: boolean;
  resume: boolean;
  onClose: () => void;
  onSave: (settings: DialogueSettings | null, remember: boolean) => boolean;
}) {
  const { isZh } = useLanguage();
  const t = (zh: string, en: string) => isZh ? zh : en;
  const dialog = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState<DialogueConnection>(initial?.text ?? empty);
  const [speech, setSpeech] = useState<SpeechConnection>(initial?.speech ?? { ...empty, questionVoice: '', replyVoice: '' });
  const [cloud, setCloud] = useState(!!initial?.speech);
  const [remember, setRemember] = useState(!!initial && initialRemember);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [passed, setPassed] = useState(false);
  const request = useRef<AbortController | null>(null);
  const valid = validateConnection(text) && (!cloud || validSpeech(speech));

  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => { request.current?.abort(); el.close(); };
  }, []);

  function save(settings: DialogueSettings | null) {
    if (onSave(settings, !!settings && remember)) return;
    setPassed(false);
    setNotice(settings && remember
      ? t('浏览器无法保存配置。请检查存储权限，或关闭本机记忆后重试。', 'Could not save to this browser. Check storage permissions or turn off local saving.')
      : t('浏览器无法清除已有配置。请检查存储权限或清除本站数据。', 'Could not remove the saved settings. Check storage permissions or clear this site’s data.'));
  }

  async function check(voice: boolean) {
    if (request.current) return;
    const controller = request.current = new AbortController();
    const { signal } = controller;
    const audio = new DialogueVoice();
    signal.addEventListener('abort', () => audio.dispose(), { once: true });
    setBusy(true);
    setNotice(voice ? t('正在准备试听…', 'Preparing audio…') : t('正在生成示例题…', 'Generating a sample…'));
    setPassed(false);
    try {
      if (voice) {
        await audio.prepare([sample], signal, cloud ? speech : undefined);
        if (!await audio.play(sample, 'both', 1)) throw new Error();
      } else {
        await testConnection(text, signal);
      }
      if (!signal.aborted) {
        setPassed(true);
        setNotice(voice ? t('试听完成。', 'Playback complete.') : t('示例题通过格式检查。', 'The sample passed validation.'));
      }
    } catch (error) {
      if (!signal.aborted) setNotice(voice
        ? t('试听失败，请检查语音设置、网络和浏览器播放权限。', 'Check your voice settings, network and audio permissions.')
        : dialogueErrorMessage(error, isZh));
    } finally {
      audio.dispose();
      request.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }

  const fields = (voice: boolean) => {
    const config = voice ? speech : text;
    const field = (key: keyof DialogueConnection, label: string, placeholder: string) => <label className="font-mono">
      {label}
      <input name={(voice ? 'speech-' : 'llm-') + key} value={config[key]} placeholder={placeholder}
        type={key === 'apiKey' ? 'password' : 'text'} required spellCheck={false} autoComplete="off"
        onChange={event => {
          const value = event.target.value;
          // Editing the service address must never forward an existing secret to a new destination.
          const patch = { [key]: value, ...(key === 'endpoint' ? { apiKey: '' } : {}) };
          if (voice) setSpeech({ ...speech, ...patch });
          else setText({ ...text, ...patch });
          setNotice('');
        }} />
    </label>;
    return <div className="da-fields">
      {field('endpoint', t('接口地址', 'Base URL'), 'https://api.example.com/v1')}
      {field('model', t('模型名', 'Model'), t('填写服务商提供的名称', 'Provider model ID'))}
      {field('apiKey', 'API Key', t('个人密钥', 'Your private key'))}
    </div>;
  };

  const rememberLabel = t('在本机记住 API 配置', 'Remember API settings on this device');
  return <dialog ref={dialog} aria-labelledby="da-title" className="dialogue-api font-body" onCancel={onClose}>
    <form onSubmit={e => {
      e.preventDefault();
      if (valid && !busy) save({ text, ...(cloud ? { speech } : {}) });
    }} autoComplete="off">
      <header className="da-row">
        <h2 id="da-title" className="font-headline text-2xl tracking-widest">{t('个人 LLM API', 'Personal LLM API')}</h2>
        <button type="button" className="da-close" onClick={onClose} aria-label={t('关闭', 'Close')}>
          <span className="material-symbols-outlined" aria-hidden="true">close</span>
        </button>
      </header>
      <fieldset disabled={busy}>
        <section>
          <div className="da-row">
            <h3 className="font-headline">{t('对话出题', 'Dialogue generation')}</h3>
            <small className="font-mono">Chat Completions · JSON</small>
            <button type="button" className="da-test" disabled={!validateConnection(text)} onClick={() => check(false)}>
              {t('测试连接', 'Test API')}
            </button>
          </div>
          <p>{t('请使用允许浏览器跨域访问的 OpenAI 兼容服务。测试连接会生成一道示例题。',
            'Use an OpenAI-compatible service that allows browser requests. Testing generates one sample.')}</p>
          {fields(false)}
        </section>
        <section>
          <div className="da-row">
            <h3 className="font-headline">{t('双人语音', 'Two voices')}</h3>
            <select value={cloud ? 'cloud' : 'local'} aria-label={t('语音来源', 'Voice source')}
              onChange={e => { setCloud(e.target.value === 'cloud'); setNotice(''); }}>
              <option value="local">{t('本地 AI 语音 · 免费', 'Local AI · Free')}</option>
              <option value="cloud">{t('个人语音 API', 'Personal speech API')}</option>
            </select>
            <button type="button" className="da-test" disabled={cloud && !validSpeech(speech)} onClick={() => check(true)}>
              <span className="material-symbols-outlined text-base" aria-hidden="true">play_arrow</span>
              {t('试听', 'Preview')}
            </button>
          </div>
          {cloud && <>
            {fields(true)}
            <div className="da-voices">
              {(['questionVoice', 'replyVoice'] as const).map((part, i) => <label className="font-mono" key={part}>
                {i ? t('答句音色', 'Answer voice') : t('问句音色', 'Question voice')}
                <input required value={speech[part]} placeholder={t('音色 ID', 'Voice ID')}
                  onChange={e => { setSpeech({ ...speech, [part]: e.target.value }); setNotice(''); }} />
              </label>)}
            </div>
          </>}
        </section>
        <section>
          <div className="da-row">
            <span className="font-mono">{rememberLabel}</span>
            <ToggleSwitch ariaLabel={rememberLabel} checked={remember} disabled={busy}
              onChange={() => { setRemember(!remember); setNotice(''); }} />
          </div>
          <p>{remember
            ? t('配置和密钥将以明文保存在此浏览器，仅当前账号可用，不同步到云端。退出或切换账号时清除。请仅在私人设备开启。',
              'Settings and keys stay in this browser in plain text for this account only. No cloud sync. Signing out or switching accounts clears them. Use a private device.')
            : t('保存后仅本页使用，刷新即清除。开启后可在本机记住当前账号的配置，退出或切换账号时清除，不同步到云端。',
              'Off by default. Settings clear on reload. Turn on to keep them locally for this account until you sign out or switch accounts. No cloud sync.')}</p>
        </section>
        <p>{t('出题和复核会向模型服务发送考点、场景、学习摘要和对话。',
          'Your model receives targets, scene, a learning summary and dialogues.')}
          {cloud && t('个人语音服务会收到试听或练习的英文句子。', ' Your speech service receives English lines for previews and practice.')}
          {t('个人 API 由服务商计费。', ' Provider charges may apply.')}</p>
      </fieldset>
      <footer>
        {notice && <div role="status" className={passed ? 'da-pass' : 'da-notice'}>{notice}</div>}
        <div className="da-row">
          {initial && <button type="button" className="da-clear" disabled={busy} onClick={() => save(null)}>{t('清除配置', 'Clear')}</button>}
          <button type="button" className="da-cancel" onClick={onClose}>{t('取消', 'Cancel')}</button>
          <button type="submit" disabled={!valid || busy}>
            <span className="material-symbols-outlined text-base" aria-hidden="true">save</span>
            {resume ? t('保存并返回情景对话', 'Save and return to dialogue') : t('保存配置', 'Save')}
          </button>
        </div>
      </footer>
    </form>
  </dialog>;
}
