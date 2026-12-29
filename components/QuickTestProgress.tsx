import { useRef } from 'react';
import type { dictationForDay } from '../services/dailyDictation';
import { useLanguage } from '../contexts/LanguageContext';
import { DailyCompanion } from './DailyCompanion';

const labels = {
  first: ['一次拼对', 'First try', 'text-electric-green'],
  corrected: ['改后拼对', 'Self-corrected', 'text-electric-blue'],
  guided: ['看提示拼对', 'With help', 'text-amber-200'],
  shown: ['看过答案', 'Answer shown', 'text-violet-300'],
};

export function QuickTestProgress({ total, entries, hasCompletedRound }: ReturnType<typeof dictationForDay>) {
  const { isZh } = useLanguage();
  const t = (zh: string, en: string) => isZh ? zh : en;
  const recap = useRef<HTMLDialogElement>(null);
  if (!hasCompletedRound && !entries.length) return null;

  return (
    <div className="mb-4 flex items-center justify-between text-sm font-semibold">
      {hasCompletedRound && <span className="text-text-light">
        {isZh && '今日有效听写 '}<span className="font-mono text-electric-green">{total}</span> {t('个词', total === 1 ? 'word counted today' : 'words counted today')}
      </span>}
      {entries.length > 0 && <>
        <button type="button" className="text-electric-blue hover:text-white" aria-haspopup="dialog"
          onClick={() => recap.current?.showModal()}>{t('看看今天的收获', 'See today’s words')}</button>
        <dialog className="m-auto w-[470px] max-h-[88vh] rounded-3xl border border-mid-charcoal bg-light-charcoal px-9 pt-5 pb-7 text-center text-white backdrop:bg-black/75 backdrop:backdrop-blur-sm" ref={recap} aria-labelledby="daily-recap-title">
          <DailyCompanion pose="celebrate" size={100} />
          <h2 className="font-display-cn text-3xl" id="daily-recap-title">{t('今天的收获', 'Today’s words')}</h2>
          <p className="mt-2 text-gray-300">{t('这里显示今天在本机首次试拼的结果。看过答案的词不计入有效听写。', 'Your first try at each word on this device today. Words you copied after seeing the answer don’t count toward the leaderboard.')}</p>
          <ul className="my-5 max-h-[264px] overflow-y-auto overscroll-contain divide-y divide-white/10 text-left focus-visible:outline-electric-blue" tabIndex={entries.length > 5 ? 0 : undefined}>
            {entries.map(({ key, text, category }) => (
              <li key={key} className="flex items-center justify-between gap-4 py-2.5">
                <bdi className="break-words min-w-0 font-serif text-2xl">{text}</bdi>
                <span className={`shrink-0 font-semibold ${labels[category][2]}`}>{labels[category][isZh ? 0 : 1]}</span>
              </li>
            ))}
          </ul>
          <button type="button" className="rounded-2xl bg-white px-10 py-3 font-bold text-black hover:bg-electric-blue"
            onClick={() => recap.current?.close()}>{t('返回', 'Back')}</button>
        </dialog>
      </>}
    </div>
  );
}
