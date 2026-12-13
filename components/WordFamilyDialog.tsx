import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import { playWordAudio } from '../services/dictionaryService';
import { stopCurrentAudio } from '../services/pronunciationService';
import { familyInventory, familyMatches, familyRows, familyTitle, formKey, planForms, roleLabel,
  type FamilyPlan, type StudyWord } from '../services/wordFamilyStudy';
import type { FormRole, WordFamily, WordFamilyRef } from '../services/wordFamilyTypes';
import './WordFamilyDialog.css';

interface Props {
  input: string;
  families: WordFamily[];
  words: StudyWord[];
  sessionWords?: string[];
  onStart: (plan: FamilyPlan) => void;
  onClose: () => void;
  onTest?: (ids: string[], family: WordFamilyRef) => void;
}

const examples: Record<string, [string, string]> = {
  good: ['好，表示质量或表现', 'Quality or performance'],
  well: ['健康的，身体状况好', 'In good health'],
  bad: ['差的，糟糕的', 'Poor quality'],
  ill: ['生病的，不舒服的', 'In poor health'],
  many: ['修饰可数名词复数', 'With plural countable nouns'],
  much: ['修饰不可数名词', 'With uncountable nouns'],
  see: ['看见', 'Notice with your eyes'],
  saw: ['用锯切割', 'Cut with a saw'],
  lie: ['躺下，或说谎', 'Recline or tell a lie'],
  lay: ['放置', 'Put something down'],
};

function detail(family: WordFamily, text: string, role: FormRole, zh: boolean) {
  const tr = (en: string, cn: string) => zh ? cn : en;
  if (family.headword === 'be') {
    const subject = ({ am: 'I', are: 'you / we / they', is: 'he / she / it', was: 'I / he / she / it', were: 'you / we / they' } as Record<string, string>)[text];
    if (subject) return subject + ' ' + text;
  }
  if (family.headword === 'lie') {
    if (text === 'lay' || text === 'lain') return tr('Recline', '表示躺下、平卧');
    if (text === 'lied') return tr('Tell a lie', '表示说谎');
  }
  if (family.headword === 'read' && text === 'read') return tr('Base /riːd/ · past /red/', '原形 /riːd/，过去式和过去分词 /red/');
  if (family.headword === 'far' && text !== 'far') return text.startsWith('far')
    ? tr('Physical distance', '侧重实际距离') : tr('Distance or degree', '可表示距离或程度');
  if (text === 'elder' || text === 'eldest') return tr('Typically for family members', '常用于家庭成员的长幼');
  const usage: Record<FormRole, string> = {
    base: tr('After a modal, e.g. can', '情态动词后用原形'),
    present: tr('Present tense', '表示现在的状态'),
    third: tr('He, she or it in the present', '主语为 he、she 或 it 等'),
    past: tr('A past event', '表示过去发生的事'),
    participle: tr('With have, has or had', '与 have、has 或 had 搭配'),
    ing: tr('With be for continuous tenses', '与 be 搭配表示进行'),
    modal: tr('Follow with the base verb', '后接动词原形'),
    modalPast: ({
      could: tr('Past ability or a polite request', '过去的能力，也可表示委婉请求'),
      would: tr('Hypothesis or a polite request', '也可表示假设或委婉请求'),
      should: tr('Advice or expectation', '常用于提出建议或表达预期'),
      might: tr('An uncertain possibility', '也可表示不确定的推测'),
    } as Record<string, string>)[text],
    positive: tr('Describe a quality', '直接描述特征'),
    comparative: tr('Compare two, often with than', '比较两者，常与 than 搭配'),
    superlative: tr('Highest degree in a group', '在一组中程度最高'),
    singular: tr('One', '表示一个'), plural: tr('More than one', '表示多个'),
  };
  return usage[role];
}

export default function WordFamilyDialog({ input, families, words, sessionWords, onStart, onClose, onTest }: Props) {
  const { isZh } = useLanguage();
  const tr = (en: string, zh: string) => isZh ? zh : en;
  const ref = useRef<HTMLDialogElement>(null);
  const [choice, setChoice] = useState(0);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [speaking, setSpeaking] = useState('');
  const playback = useRef(0);
  const family = families[choice];
  const rows = familyRows(family);
  const library = useMemo(() => familyInventory(words), [words]);
  const batch = new Set(sessionWords?.map(formKey));
  const known = new Set(rows.map(row => formKey(row.text)).filter(key => library.has(key) || batch.has(key)));
  const available = rows.map(row => formKey(row.text)).filter(key => !known.has(key));
  const checked = new Set(available.filter(key => !excluded.has(key)));
  const selected = planForms(family, checked, known, input);
  const reviewIds = rows.flatMap(({ text }) => {
    const word = library.get(formKey(text));
    return word && familyMatches(word, family) ? [word.id] : [];
  });
  const key = formKey(input);
  const canAddCurrent = !known.has(key);
  const currentCount = rows.length - available.length;

  useLayoutEffect(() => {
    const node = ref.current!;
    const origin = document.activeElement;
    node.showModal();
    node.querySelector<HTMLButtonElement>('[data-first]:not(:disabled)')?.focus({ preventScroll: true });
    return () => {
      node.close();
      if (playback.current) void stopCurrentAudio();
      if (origin instanceof HTMLElement && origin.isConnected) origin.focus({ preventScroll: true });
    };
  }, []);

  const pronounce = async (text: string) => {
    const seq = ++playback.current;
    setSpeaking(text);
    try { await playWordAudio(text, 'en', library.get(formKey(text))?.audio_url); }
    finally { if (playback.current === seq) setSpeaking(''); }
  };

  return (
    <dialog ref={ref} aria-labelledby="family-heading" className="family-dialog" data-testid="word-family"
      onCancel={event => { event.preventDefault(); onClose(); }} onKeyDown={e => e.stopPropagation()}>
      <header className="family-head">
        <div>
          <p className="family-kicker">{familyTitle(family, isZh)}</p>
          <h2 id="family-heading"><span lang="en" className="font-serif">{family.headword}</span>
            <small>{tr(`${currentCount} of ${rows.length} collected`, `已收录 ${currentCount} / ${rows.length} 个词形`)}</small>
          </h2>
        </div>
        <button className="family-close" onClick={onClose} aria-label={tr('Close word forms', '关闭词形对照')}>×</button>
      </header>
      {families.length > 1 && (
        <label className="family-select">
          {tr('Choose a meaning', '选择词义')}
          <select aria-label={tr('Choose a word family', '选择词族')} value={choice}
            onChange={e => { setChoice(Number(e.target.value)); setExcluded(new Set()); }}>
            {families.map((candidate, index) => {
              const example = examples[candidate.headword]?.[isZh ? 0 : 1];
              return <option key={index} value={index}>{candidate.headword} · {familyTitle(candidate, isZh)}{example && candidate.kind !== 'noun' ? ' · ' + example : ''}</option>;
            })}
          </select>
          <span aria-hidden="true" className="material-symbols-outlined">expand_more</span>
        </label>
      )}
      <div className="family-list">
        {rows.map(({text, roles}) => {
          const id = formKey(text);
          const saved = library.get(id);
          const existing = known.has(id);
          const matches = saved && familyMatches(saved, family);
          const sense = saved?.meaning_options?.find(option => option.wordFamily?.headword === family.headword
            && option.wordFamily.kind === family.kind);
          const meaning = sense?.meaningZh || (matches && saved?.definition_cn);
          const tip = detail(family, text, roles[0], isZh);
          const showBoth = meaning && ((text === 'read' && family.headword === 'read') || roles[0] === 'modalPast');
          return (
            <div key={text} className="family-row" data-current={id === key} data-form={text}>
              <label>
                <input type="checkbox" aria-label={tr(`Practise ${text}`, `练习 ${text}`)}
                  disabled={existing} checked={checked.has(id)} onChange={() => setExcluded(prev => {
                    const next = new Set(prev);
                    if (next.has(id)) next.delete(id); else next.add(id);
                    return next;
                  })}/>
                <span className="family-spelling">
                  <strong lang="en" className="font-serif">{text}</strong>
                  {id === key && <small>{onTest ? tr('Current word', '当前词') : tr('Your entry', '本次输入')}</small>}
                </span>
                <span className="family-grammar">
                  <strong>{roles.map(role => roleLabel(role, isZh)).join(' · ')}</strong>
                  <span title={meaning || tip}>{meaning || tip}</span>
                  {showBoth && <span title={tip}>{tip}</span>}
                </span>
                <span className="family-status">{existing && (batch.has(id) ? tr('In batch', '已在本批') :
                  matches ? tr('Saved', '已收录') : tr('Other sense', '已存其他义'))}</span>
              </label>
              {!(text === 'read' && family.headword === 'read') && (
                <button className="family-play" data-active={speaking === text} data-ui-sound="off"
                  aria-label={tr(`Listen to ${text}`, `听 ${text} 的发音`)} onClick={() => void pronounce(text)}>
                  <span className="material-symbols-outlined" aria-hidden="true">volume_up</span>
                </button>
              )}
            </div>
          );
        })}
      </div>
      <footer className="family-actions">
        <p>{available.length ? tr('Tick the forms to practise. Each spelling is saved once.', '勾选要练习的词形。同一拼法只需录入一次。')
          : tr('All forms are already in your collection.', '这一组词形已全部收录。')}</p>
        <div>
          <button onClick={onClose}>{tr('Close', '关闭')}</button>
          {onTest && reviewIds.length > 0 &&
            <button className="family-test" data-first onClick={() => onTest(reviewIds, { kind: family.kind, headword: family.headword })}>{tr(`Test saved (${reviewIds.length})`, `测验已收录词形 (${reviewIds.length})`)}</button>}
          {!onTest && canAddCurrent && available.length > 1 &&
            <button data-first onClick={() => onStart({family, forms: [key]})}>{tr('Just this word', '只加当前')}</button>}
          {available.length > 0 &&
            <button className="family-start" data-first disabled={!selected.length} onClick={() => onStart({family, forms: selected})}>
              {tr(`Practise selected (${selected.length})`, `练习所选词形 (${selected.length})`)}
            </button>}
        </div>
      </footer>
    </dialog>
  );
}
