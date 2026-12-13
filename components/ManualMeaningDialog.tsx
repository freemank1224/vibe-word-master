import { useLocalMonsterDay } from '../hooks/useLocalMonsterDay';
import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import { normalizeChineseMeaning } from '../utils/chineseMeaning';
import { companionSoundEnabled, playCompanionSound, playInteractionSound, setCompanionSoundEnabled, subscribeCompanionSound } from '../utils/companionSound';
import {
  getManualMeaningIssue,
  lookupMeaningFamilies,
  MANUAL_PARTS_OF_SPEECH,
  manualFamilyChoices,
  type ManualMeaningDraft,
} from '../services/manualWordMeanings';
import { familyPart, rolesOf } from '../services/wordFamilyStudy';
import type { WordFamily } from '../services/wordFamilyTypes';
import { MeaningEditorMascot } from './MeaningEditorMascot';

interface ManualMeaningDialogProps {
  word: string;
  initialDrafts: ManualMeaningDraft[];
  onConfirm: (drafts: ManualMeaningDraft[]) => void;
  onCancel?: () => void;
  continuesWithPronunciation?: boolean;
  familyRole?: string;
}

const fieldClass = 'mt-1.5 w-full rounded-xl border border-white/20 bg-[#24253d] px-4 py-2.5 font-body text-base text-white shadow-sm focus:border-cyan-300 focus:outline-none focus:ring-2 focus:ring-cyan-300/25';
const secondaryButton = 'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300 disabled:cursor-not-allowed disabled:opacity-40';

export function ManualMeaningDialog({ word, initialDrafts, onConfirm, onCancel, continuesWithPronunciation, familyRole }: ManualMeaningDialogProps) {
  const { isZh } = useLanguage();
  const tr = (en: string, zh: string) => isZh ? zh : en;
  const soundEnabled = useSyncExternalStore(subscribeCompanionSound, companionSoundEnabled, companionSoundEnabled);
  const day = useLocalMonsterDay();
  const [drafts, setDrafts] = useState(initialDrafts);
  const [page, setPage] = useState(0);
  const [showIssue, setShowIssue] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const posRef = useRef<HTMLSelectElement>(null);
  const meaningRef = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const imeEnter = useRef(false);
  const draft = drafts[page];
  const [families, setFamilies] = useState<WordFamily[]>([]);
  const { selected, choices } = manualFamilyChoices(draft, families);
  const inGroup = familyRole !== undefined;
  const initialFamily = initialDrafts[0]?.wordFamily;
  const currentRole = selected && (rolesOf(choices[0], word, isZh)
    || (selected.kind === initialFamily?.kind && selected.headword === initialFamily.headword ? familyRole : undefined));

  useEffect(() => {
    if (draft.partOfSpeech !== 'aux.' && !Object.values(familyPart).includes(draft.partOfSpeech)) return;
    let active = true;
    void lookupMeaningFamilies(word, draft.partOfSpeech, draft.wordFamily).then(results => {
      if (active) setFamilies(results);
    }).catch(() => { /* The saved choice remains editable offline. */ });
    return () => { active = false; };
  }, [word, draft.partOfSpeech, draft.wordFamily]);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const opener = document.activeElement;
    dialog.showModal();
    (posRef.current?.value ? meaningRef.current : posRef.current)?.focus();
    let open = true;
    queueMicrotask(() => { if (open && dialog.open) playCompanionSound('peek'); });
    return () => {
      open = false;
      dialog.close();
      if (document.activeElement === document.body && opener instanceof HTMLElement && opener.isConnected) {
        opener.focus({ preventScroll: true });
      }
    };
  }, []);

  const issue = getManualMeaningIssue(drafts, initialDrafts);
  const pageIssue = showIssue && issue?.index === page ? issue : null;
  const pageStatus = isZh ? `释义 ${page + 1} / ${drafts.length}` : `Meaning ${page + 1} of ${drafts.length}`;
  const preserveUnknownPart = draft.partOfSpeech && !MANUAL_PARTS_OF_SPEECH.some(part => part.value === draft.partOfSpeech);
  const currentMeaning = normalizeChineseMeaning(draft.meaningZh);
  const existingWithoutPart = !draft.partOfSpeech && !!currentMeaning && initialDrafts.some(initial =>
    initial.originalKey === draft.originalKey && !initial.partOfSpeech &&
    normalizeChineseMeaning(initial.meaningZh) === currentMeaning
  );

  const navigate = (index: number, field?: 'partOfSpeech' | 'meaningZh', sound: 'page' | 'sparkle' | null = 'page') => {
    setPage(index);
    setShowIssue(false);
    (field === 'partOfSpeech' || (!field && !drafts[index]?.partOfSpeech) ? posRef.current : meaningRef.current)?.focus();
    if (sound) playCompanionSound(sound, day);
  };

  const updateDraft = (patch: Partial<ManualMeaningDraft>) => {
    setDrafts(previous => previous.map((entry, index) => index === page ? { ...entry, ...patch } : entry));
  };

  const addDraft = () => {
    setDrafts(previous => [...previous, { partOfSpeech: '', meaningZh: '' }]);
    navigate(drafts.length, 'partOfSpeech');
  };

  const removeDraft = () => {
    const remaining = drafts.filter((_, index) => index !== page);
    const next = Math.min(page, remaining.length - 1);
    setDrafts(remaining);
    navigate(next, remaining[next].partOfSpeech ? 'meaningZh' : 'partOfSpeech');
  };

  const makePrimary = () => {
    setDrafts(previous => [previous[page], ...previous.filter((_, index) => index !== page)]);
    navigate(0, draft.partOfSpeech ? 'meaningZh' : 'partOfSpeech', 'sparkle');
  };

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (composing.current || imeEnter.current) return;
    if (issue) {
      navigate(issue.index, issue.field, null);
      setShowIssue(true);
      return;
    }
    onConfirm(drafts);
    if (!continuesWithPronunciation) playCompanionSound('happy', day);
  };

  const hearMonster = () => {
    if (!soundEnabled) setCompanionSoundEnabled(true);
    playCompanionSound('peek', day);
  };

  const errorText = pageIssue?.kind === 'duplicate'
    ? tr('This part of speech and meaning already appear on another page.', '这一组词性和释义已在另一页填写。')
    : pageIssue?.kind === 'partOfSpeech'
      ? tr('Choose the part of speech for this meaning.', '请选择这条释义的词性。')
      : tr('Enter a meaning that includes Chinese characters.', '请输入包含中文的释义。');

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="manual-meaning-title manual-meaning-word"
      onCancel={event => { event.preventDefault(); if (!composing.current && onCancel) { playInteractionSound('press'); onCancel(); } }}
      onKeyDown={event => event.stopPropagation()}
      className="fixed inset-0 !m-auto max-h-[calc(100dvh-2rem)] w-[min(42rem,calc(100%-2rem))] overflow-visible border-0 bg-transparent p-0 pt-[var(--mascot-peek)] text-text-light [--mascot-peek:4.5rem] [color-scheme:dark] backdrop:bg-[#080a16]/80 backdrop:backdrop-blur-sm"
    >
      <MeaningEditorMascot page={page} day={day} />
      <form onSubmit={submit} noValidate className="max-h-[calc(100dvh-2rem-var(--mascot-peek))] overflow-y-auto rounded-[28px] border border-[#68618c] bg-[#191a30] shadow-[0_22px_100px_#070714aa]">
        <header className="flex min-h-24 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-white/10 bg-[#22223d] py-4 pl-6 pr-40 sm:pl-8">
          <div className="min-w-0">
            <h2 id="manual-meaning-title" className="font-body text-sm font-semibold text-amber-200">
              {onCancel && !inGroup ? tr('Edit Chinese meanings', '编辑中文释义') : tr('Add Chinese meanings', '填写中文释义')}
            </h2>
            <p id="manual-meaning-word" lang="en" className="mt-0.5 break-words font-serif text-3xl font-bold text-white sm:text-4xl">{word}</p>
            {currentRole && <p className="mt-1 text-xs text-electric-blue">{currentRole}</p>}
          </div>
          <div className="flex items-center gap-2 text-xs">
            <button data-ui-sound="off" type="button" onClick={hearMonster}
              className="inline-flex min-h-9 items-center gap-1 rounded-full border border-amber-200/35 px-2.5 font-semibold text-amber-200 hover:bg-amber-200/10 focus-visible:outline focus-visible:outline-cyan-300">
              <span aria-hidden="true" className="material-symbols-outlined text-base">play_arrow</span>
              {soundEnabled ? tr('Hear the monster', '听听叫声') : tr('Unmute & listen', '开启并试听')}
            </button>
            <button data-ui-sound="off" type="button" role="switch" aria-checked={soundEnabled} aria-label={tr('Interface and monster sounds', '界面和怪兽音效')} title={tr('Interface and monster sounds', '界面和怪兽音效')}
              onClick={() => { if (soundEnabled) setCompanionSoundEnabled(false); else hearMonster(); }}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full px-2 text-slate-200 hover:bg-white/10 focus-visible:outline focus-visible:outline-cyan-300">
              <span aria-hidden="true" className={`flex h-3.5 w-6 items-center rounded-full p-0.5 ${soundEnabled ? 'justify-end bg-teal-300' : 'justify-start bg-slate-500'}`}><span className="size-2.5 rounded-full bg-[#24253d]" /></span>
              {soundEnabled ? tr('Sound on', '音效开') : tr('Sound off', '音效关')}
            </button>
          </div>
        </header>

        <div className="px-6 pb-5 pt-4 sm:px-8">
          <nav aria-label={tr('Meaning pages', '释义分页')} className="mb-4 flex items-center gap-2">
            <button data-ui-sound="off" type="button" disabled={page === 0} onClick={() => navigate(page - 1)}
              className={`${secondaryButton} border border-white/15 hover:bg-white/10`}
              aria-label={tr('Previous meaning', '上一条释义')}>
              <span className="material-symbols-outlined text-xl leading-none" aria-hidden="true">chevron_left</span>
            </button>
            <p aria-live="polite" aria-atomic="true" className="whitespace-nowrap text-sm font-semibold tabular-nums text-white">{pageStatus}</p>
            <button data-ui-sound="off" type="button" disabled={page === drafts.length - 1} onClick={() => navigate(page + 1)}
              className={`${secondaryButton} border border-white/15 hover:bg-white/10`}
              aria-label={tr('Next meaning', '下一条释义')}>
              <span className="material-symbols-outlined text-xl leading-none" aria-hidden="true">chevron_right</span>
            </button>
            <button data-ui-sound="off" type="button" onClick={addDraft} className={`${secondaryButton} ml-auto bg-cyan-300/10 text-cyan-200 hover:bg-cyan-300/20`}>
              <span className="material-symbols-outlined text-xl leading-none" aria-hidden="true">add_circle</span>
              {tr('Add another', '添加一条')}
            </button>
          </nav>

          <div className="space-y-3">
            <label className="block text-sm font-semibold">
              {isZh ? '词性 · Part of speech' : 'Part of speech · 词性'}
              <select
                ref={posRef}
                value={draft.partOfSpeech}
                onChange={event => updateDraft({ partOfSpeech: event.target.value })}
                aria-invalid={pageIssue?.field === 'partOfSpeech' || undefined}
                aria-describedby={pageIssue?.field === 'partOfSpeech' ? 'manual-meaning-error' : undefined}
                className={fieldClass}
              >
                <option value="">
                  {existingWithoutPart
                    ? tr('Unspecified · 词性未标注', '词性未标注 · Unspecified')
                    : tr('Choose a part of speech · 请选择词性', '请选择词性 · Choose a part of speech')}
                </option>
                {MANUAL_PARTS_OF_SPEECH.map(({ value, labelEn, labelZh, abbr }) => {
                  const english = abbr ? `${labelEn} (${abbr})` : labelEn;
                  return <option key={value} value={value}>{tr(`${english} · ${labelZh}`, `${labelZh} · ${english}`)}</option>;
                })}
                {preserveUnknownPart && <option value={draft.partOfSpeech}>{draft.partOfSpeech} · {tr('Existing category / 现有词性', '现有词性 / Existing category')}</option>}
              </select>
            </label>
            <label className="block text-sm font-semibold">
              {tr('Chinese meaning', '中文释义')}
              <input
                ref={meaningRef}
                value={draft.meaningZh}
                onChange={event => updateDraft({ meaningZh: event.target.value })}
                onCompositionStart={() => { composing.current = true; }}
                onCompositionEnd={() => { composing.current = false; }}
                onKeyDown={event => {
                  if (event.key !== 'Enter' || !(composing.current || event.nativeEvent.isComposing || event.keyCode === 229)) return;
                  // Let the IME accept its candidate while ignoring any implicit form submission for this key.
                  imeEnter.current = true;
                  window.setTimeout(() => { imeEnter.current = false; }, 0);
                }}
                aria-invalid={pageIssue?.field === 'meaningZh' || undefined}
                aria-describedby={pageIssue?.field === 'meaningZh' ? 'manual-meaning-error' : undefined}
                placeholder={tr('Type the Chinese meaning', '输入中文释义')}
                className={`${fieldClass} placeholder:text-[#b1b0c8]`}
              />
            </label>
            {pageIssue && <p id="manual-meaning-error" role="alert" className="text-sm text-amber-200">{errorText}</p>}
            {choices.length > 0 && (
              <label className="flex items-center gap-3 text-sm font-semibold text-slate-200">
                {tr('Word family (optional)', '关联词族（可选）')}
                <select
                  data-testid="meaning-word-family"
                  className="min-w-0 flex-1 rounded-xl border border-white/20 bg-[#24253d] py-1.5 pl-3 text-sm text-white focus:border-cyan-300 focus:outline-none focus:ring-2 focus:ring-cyan-300/25"
                  value={selected?.headword ?? ''}
                  onChange={event => {
                    const family = choices.find(choice => choice.headword === event.target.value);
                    updateDraft({ wordFamily: family ? { kind: family.kind, headword: family.headword } : null });
                  }}
                >
                  <option value="">{tr('No link', '不关联')}</option>
                  {choices.map(family => (
                    <option key={family.headword} value={family.headword}>{family.headword}</option>
                  ))}
                </select>
              </label>
            )}
          </div>

          {drafts.length > 1 && (
            <div className="mt-3 flex items-center justify-between gap-2">
              {page === 0 ? (
                <p className="flex min-h-10 items-center gap-1.5 text-sm text-amber-200">
                  <span className="material-symbols-outlined text-xl leading-none" aria-hidden="true">bookmark</span>
                  {tr('Primary meaning · Shown on the card', '主释义 · 显示在词卡上')}
                </p>
              ) : (
                <button data-ui-sound="off" type="button" onClick={makePrimary} className={`${secondaryButton} -ml-3 text-amber-200 hover:bg-amber-200/10`}>
                  <span className="material-symbols-outlined text-xl leading-none" aria-hidden="true">bookmark</span>
                  {tr('Set as primary meaning', '设为主释义')}
                </button>
              )}
              <button data-ui-sound="off" type="button" onClick={removeDraft} className={`${secondaryButton} -mr-3 text-rose-200 hover:bg-rose-200/10`}>
                <span className="material-symbols-outlined text-xl leading-none" aria-hidden="true">delete</span>
                {tr('Remove this meaning', '删除这条释义')}
              </button>
            </div>
          )}
        </div>

        <footer className="flex items-center justify-end gap-3 border-t border-white/10 bg-[#22223d] px-6 py-4 sm:px-8">
          {onCancel && (
            <button type="button" onClick={onCancel} className={`${secondaryButton} border border-white/15 hover:bg-white/10`}>
              {inGroup ? tr('End group · Keep completed words', '结束本组，保留已完成的词') : tr('Cancel', '取消')}
            </button>
          )}
          <button data-ui-sound={issue ? undefined : 'off'} type="submit" className={`${secondaryButton} bg-amber-300 px-5 font-bold text-[#171528] hover:bg-amber-200`}>
            {drafts.length === 1 ? tr('Save meaning', '保存释义') : tr(`Save ${drafts.length} meanings`, `保存 ${drafts.length} 条释义`)}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
