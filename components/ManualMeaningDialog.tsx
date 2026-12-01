import React, { useEffect, useRef, useState } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import { normalizeChineseMeaning } from '../utils/chineseMeaning';
import {
  getManualMeaningIssue,
  MANUAL_PARTS_OF_SPEECH,
  type ManualMeaningDraft,
} from '../services/manualWordMeanings';
import { MeaningEditorMascot } from './MeaningEditorMascot';

interface ManualMeaningDialogProps {
  word: string;
  initialDrafts: ManualMeaningDraft[];
  onConfirm: (drafts: ManualMeaningDraft[]) => void;
  onCancel?: () => void;
}

const fieldClass = 'mt-1.5 w-full rounded-xl border border-white/20 bg-[#24253d] px-4 py-2.5 font-body text-base text-white shadow-sm focus:border-cyan-300 focus:outline-none focus:ring-2 focus:ring-cyan-300/25';
const secondaryButton = 'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300 disabled:cursor-not-allowed disabled:opacity-40';

export function ManualMeaningDialog({ word, initialDrafts, onConfirm, onCancel }: ManualMeaningDialogProps) {
  const { isZh } = useLanguage();
  const tr = (en: string, zh: string) => isZh ? zh : en;
  const [drafts, setDrafts] = useState(initialDrafts);
  const [page, setPage] = useState(0);
  const [showIssue, setShowIssue] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const posRef = useRef<HTMLSelectElement>(null);
  const meaningRef = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const imeEnter = useRef(false);
  const draft = drafts[page];

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    (posRef.current?.value ? meaningRef.current : posRef.current)?.focus();
    return () => dialog.close();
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

  const navigate = (index: number, field?: 'partOfSpeech' | 'meaningZh') => {
    setPage(index);
    setShowIssue(false);
    (field === 'partOfSpeech' || (!field && !drafts[index]?.partOfSpeech) ? posRef.current : meaningRef.current)?.focus();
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
    navigate(0, draft.partOfSpeech ? 'meaningZh' : 'partOfSpeech');
  };

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (composing.current || imeEnter.current) return;
    if (issue) {
      navigate(issue.index, issue.field);
      setShowIssue(true);
      return;
    }
    onConfirm(drafts);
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
      onCancel={event => { event.preventDefault(); if (!composing.current) onCancel?.(); }}
      onKeyDown={event => event.stopPropagation()}
      className="fixed inset-0 !m-auto max-h-[calc(100dvh-2rem)] w-[min(42rem,calc(100%-2rem))] overflow-y-auto rounded-[28px] border border-[#68618c] bg-[#191a30] p-0 text-text-light shadow-[0_22px_100px_#070714aa] [color-scheme:dark] backdrop:bg-[#080a16]/80 backdrop:backdrop-blur-sm"
    >
      <form onSubmit={submit} noValidate>
        <header className="grid min-h-32 grid-cols-[minmax(0,1fr)_7rem] items-center gap-3 border-b border-white/10 bg-[#22223d] px-6 py-3 sm:px-8">
          <div>
            <h2 id="manual-meaning-title" className="font-body text-sm font-semibold text-amber-200">
              {onCancel ? tr('Edit Chinese meanings', '编辑中文释义') : tr('Add Chinese meanings', '填写中文释义')}
            </h2>
            <p id="manual-meaning-word" lang="en" className="mt-0.5 break-words font-serif text-3xl font-bold text-white sm:text-4xl">{word}</p>
          </div>
          <div className="grid size-28 place-items-center"><MeaningEditorMascot /></div>
        </header>

        <div className="px-6 pb-5 pt-4 sm:px-8">
          <nav aria-label={tr('Meaning pages', '释义分页')} className="mb-4 flex items-center gap-2">
            <button type="button" disabled={page === 0} onClick={() => navigate(page - 1)}
              className={`${secondaryButton} border border-white/15 hover:bg-white/10`}
              aria-label={tr('Previous meaning', '上一条释义')}>
              <span className="material-symbols-outlined text-xl leading-none" aria-hidden="true">chevron_left</span>
            </button>
            <p aria-live="polite" aria-atomic="true" className="whitespace-nowrap text-sm font-semibold tabular-nums text-white">{pageStatus}</p>
            <button type="button" disabled={page === drafts.length - 1} onClick={() => navigate(page + 1)}
              className={`${secondaryButton} border border-white/15 hover:bg-white/10`}
              aria-label={tr('Next meaning', '下一条释义')}>
              <span className="material-symbols-outlined text-xl leading-none" aria-hidden="true">chevron_right</span>
            </button>
            <button type="button" onClick={addDraft} className={`${secondaryButton} ml-auto bg-cyan-300/10 text-cyan-200 hover:bg-cyan-300/20`}>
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
          </div>

          {drafts.length > 1 && (
            <div className="mt-3 flex items-center justify-between gap-2">
              {page === 0 ? (
                <p className="flex min-h-10 items-center gap-1.5 text-sm text-amber-200">
                  <span className="material-symbols-outlined text-xl leading-none" aria-hidden="true">bookmark</span>
                  {tr('Primary meaning · Shown on the card', '主释义 · 显示在词卡上')}
                </p>
              ) : (
                <button type="button" onClick={makePrimary} className={`${secondaryButton} -ml-3 text-amber-200 hover:bg-amber-200/10`}>
                  <span className="material-symbols-outlined text-xl leading-none" aria-hidden="true">bookmark</span>
                  {tr('Set as primary meaning', '设为主释义')}
                </button>
              )}
              <button type="button" onClick={removeDraft} className={`${secondaryButton} -mr-3 text-rose-200 hover:bg-rose-200/10`}>
                <span className="material-symbols-outlined text-xl leading-none" aria-hidden="true">delete</span>
                {tr('Remove this meaning', '删除这条释义')}
              </button>
            </div>
          )}
        </div>

        <footer className="flex items-center justify-end gap-3 border-t border-white/10 bg-[#22223d] px-6 py-4 sm:px-8">
          {onCancel && (
            <button type="button" onClick={onCancel} className={`${secondaryButton} border border-white/15 hover:bg-white/10`}>
              {tr('Cancel', '取消')}
            </button>
          )}
          <button type="submit" className={`${secondaryButton} bg-amber-300 px-5 font-bold text-[#171528] hover:bg-amber-200`}>
            {drafts.length === 1 ? tr('Save meaning', '保存释义') : tr(`Save ${drafts.length} meanings`, `保存 ${drafts.length} 条释义`)}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
