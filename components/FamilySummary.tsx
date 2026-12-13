import React, { useEffect, useState } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import { normalizeManualPartOfSpeech } from '../services/manualWordMeanings';
import { familyPart, familyRows, familyTitle, formKey, lookupFamilies, roleLabel } from '../services/wordFamilyStudy';
import type { WordFamily } from '../services/wordFamilyTypes';
import type { WordMeaningOption } from '../types';

interface FamilySummaryProps {
  text: string;
  meaning?: WordMeaningOption;
  compact?: boolean;
}

/** Read-only recap. A saved meaning must never inherit another sense's root. */
export function FamilySummary({ text, meaning, compact = false }: FamilySummaryProps) {
  const { isZh } = useLanguage();
  const key = formKey(text);
  const kind = meaning?.wordFamily?.kind;
  const headword = meaning?.wordFamily?.headword;
  const root = typeof headword === 'string' ? formKey(headword) : '';
  const part = normalizeManualPartOfSpeech(meaning?.partOfSpeech);
  const request = JSON.stringify([key, kind, root, part]);
  const [result, setResult] = useState<{ request: string; family: WordFamily } | null>(null);

  useEffect(() => {
    if (!key || (kind && !root) || (compact && !kind)) return;
    const preferred = kind && root ? { kind, headword: root } : undefined;
    // Legacy review words have no stored root. Only infer an unambiguous
    // verb/adjective consistent with the displayed part of speech.
    if (!preferred && part && !['v.', 'aux.', 'adj.'].includes(part)) return;
    let active = true;
    void lookupFamilies(key, preferred).then(families => {
      if (!active) return;
      const candidates = families.filter(family => {
        if (preferred) return family.kind === preferred.kind && family.headword === preferred.headword;
        return family.kind !== 'noun' && (!part || familyPart[family.kind] === (part === 'aux.' ? 'v.' : part));
      });
      setResult(candidates.length === 1 ? { request, family: candidates[0] } : null);
    }).catch(() => { if (active) setResult(null); });
    return () => { active = false; };
  }, [key, kind, root, part, request, compact]);

  // Hide the old answer on the very render that changes the word or sense.
  if (!result || result.request !== request) return null;
  const { family } = result;
  return (
    <dl
      aria-label={familyTitle(family, isZh)}
      className={`flex min-w-0 max-w-full flex-wrap gap-1.5 ${compact
        ? 'mt-2 border-t border-white/10 pt-2'
        : 'justify-center'}`}
    >
      {familyRows(family).map(row => {
        const current = formKey(row.text) === key;
        return (
          <div
            key={row.text}
            aria-current={current ? 'true' : undefined}
            className={`min-w-0 max-w-full rounded-lg border px-2 py-1 text-center ${current
              ? 'border-electric-blue/50 bg-electric-blue/10 text-electric-blue'
              : 'border-white/10 bg-white/[0.03] text-slate-100'}`}
          >
            <dt className={`text-[11px] leading-4 ${current ? 'text-cyan-100' : 'text-slate-400'}`}>
              {row.roles.map(role => roleLabel(role, isZh)).join(' · ')}
            </dt>
            <dd lang="en" className={`font-semibold leading-5 [overflow-wrap:anywhere] ${compact ? 'text-sm' : 'text-base'}`}>
              {row.text}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
