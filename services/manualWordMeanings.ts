import type { WordEntry, WordMeaningOption } from '../types.ts';
import { familyPart, formKey, lookupFamilies, preferFamily } from './wordFamilyStudy.ts';
import type { WordFamily, WordFamilyRef } from './wordFamilyTypes.ts';
import { normalizeChineseMeaning } from '../utils/chineseMeaning.ts';

export const MANUAL_PARTS_OF_SPEECH: readonly {
  value: string;
  labelEn: string;
  labelZh: string;
  abbr?: string;
}[] = [
  { value: 'n.', labelEn: 'Noun', labelZh: '名词', abbr: 'n.' },
  { value: 'v.', labelEn: 'Verb', labelZh: '动词', abbr: 'v.' },
  { value: 'adj.', labelEn: 'Adjective', labelZh: '形容词', abbr: 'adj.' },
  { value: 'adv.', labelEn: 'Adverb', labelZh: '副词', abbr: 'adv.' },
  { value: 'pron.', labelEn: 'Pronoun', labelZh: '代词', abbr: 'pron.' },
  { value: 'prep.', labelEn: 'Preposition', labelZh: '介词', abbr: 'prep.' },
  { value: 'conj.', labelEn: 'Conjunction', labelZh: '连词', abbr: 'conj.' },
  { value: 'int.', labelEn: 'Interjection', labelZh: '感叹词', abbr: 'int.' },
  { value: 'art.', labelEn: 'Article', labelZh: '冠词', abbr: 'art.' },
  { value: 'det.', labelEn: 'Determiner', labelZh: '限定词', abbr: 'det.' },
  { value: 'aux.', labelEn: 'Auxiliary verb', labelZh: '助动词', abbr: 'aux.' },
  { value: 'phr.', labelEn: 'Phrase', labelZh: '短语', abbr: 'phr.' },
  { value: 'other', labelEn: 'Other', labelZh: '其他' },
];

type SavedWordMeanings = {
  [Field in 'definition_cn' | 'meaning_options' | 'selected_meaning_key']?: WordEntry[Field];
};

export interface ManualMeaningDraft {
  partOfSpeech: string;
  meaningZh: string;
  originalKey?: string;
  /** null explicitly unlinks this sense. Missing values retain a saved link. */
  wordFamily?: WordFamilyRef | null;
}

type ManualMeaningIssue =
  | { index: number; field: 'partOfSpeech'; kind: 'partOfSpeech' }
  | { index: number; field: 'meaningZh'; kind: 'meaningZh' | 'duplicate' };

export function normalizeManualPartOfSpeech(value?: string | null): string {
  if (typeof value !== 'string') return '';
  const original = value.trim();
  const label = original.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').toLowerCase();
  if (label === 'auxiliary') return 'aux.';
  return MANUAL_PARTS_OF_SPEECH.find(part =>
    label === part.labelEn.toLowerCase() ||
    label === part.labelZh ||
    label.replace(/\.$/, '') === part.value.replace(/\.$/, ''),
  )?.value ?? original;
}

const meaningIdentity = (partOfSpeech: string, meaningZh: string): string =>
  `${partOfSpeech.toLowerCase() || 'na'}::${meaningZh.toLowerCase()}`;

/** A confirmed root belongs to one sense. Store only its reference, never generated forms. */
function familyForPart(family: WordFamilyRef | null | undefined, part: string): WordFamilyRef | undefined {
  if (!family || typeof family.headword !== 'string' || !family.headword.trim()) return;
  if (familyPart[family.kind] === (part === 'aux.' ? 'v.' : part)) {
    return { kind: family.kind, headword: family.headword.trim() };
  }
}

export async function lookupMeaningFamilies(word: string, part: string, preferred?: WordFamilyRef | null) {
  const families = await lookupFamilies(word, preferred ?? undefined);
  // Normal entry avoids prompting for every singular noun. Here the learner
  // has explicitly picked a noun sense, so also offer its regular plural.
  if (part === 'n.' && !families.some(f => f.kind === 'noun')) {
    return lookupFamilies(word, { kind: 'noun', headword: formKey(word) });
  }
  return families;
}

/** The lookup only supplies choices. It can never clear or assign a saved sense. */
export function manualFamilyChoices(draft: ManualMeaningDraft, families: WordFamily[]) {
  const part = normalizeManualPartOfSpeech(draft.partOfSpeech);
  const selected = familyForPart(draft.wordFamily, part);
  const choices = families.filter(family => familyForPart(family, part));
  if (selected && !choices.some(family => family.headword === selected.headword)) {
    choices.unshift({ ...selected, forms: [] });
  }
  return { selected, choices: preferFamily(choices, selected) };
}

/** Old schemas can preserve only a single plain definition when the options column is missing. */
export function requiresMeaningOptions(options?: readonly WordMeaningOption[] | null): boolean {
  return (options?.length ?? 0) > 1 || !!options?.[0]?.wordFamily;
}

/** Open the current primary meaning first and retain the other saved meanings. */
export function manualMeaningDrafts(word?: SavedWordMeanings): ManualMeaningDraft[] {
  const selectedKey = word?.selected_meaning_key;
  const savedOptions = Array.isArray(word?.meaning_options) ? word.meaning_options : [];
  const selected = selectedKey && savedOptions.find(option => option?.key === selectedKey);
  const ordered = selected ? [selected, ...savedOptions.filter(option => option !== selected)] : savedOptions;
  const drafts: ManualMeaningDraft[] = [];
  const seen = new Set<string>();

  for (const option of ordered) {
    const meaningZh = normalizeChineseMeaning(option?.meaningZh);
    if (!meaningZh) continue;
    const partOfSpeech = normalizeManualPartOfSpeech(option.partOfSpeech);
    const identity = meaningIdentity(partOfSpeech, meaningZh);
    if (seen.has(identity)) continue;
    const wordFamily = familyForPart(option.wordFamily, partOfSpeech);
    drafts.push({ partOfSpeech, meaningZh, originalKey: option.key, ...(wordFamily && { wordFamily }) });
    seen.add(identity);
  }

  const legacyMeaning = normalizeChineseMeaning(word?.definition_cn);
  if (legacyMeaning && !normalizeChineseMeaning(selected ? selected.meaningZh : undefined)) {
    const index = drafts.findIndex(draft => draft.meaningZh === legacyMeaning);
    const [primary] = index >= 0 ? drafts.splice(index, 1) : [];
    drafts.unshift(primary ?? { partOfSpeech: '', meaningZh: legacyMeaning });
  } else if (legacyMeaning && !drafts.some(draft => draft.meaningZh === legacyMeaning)) {
    drafts.push({ partOfSpeech: '', meaningZh: legacyMeaning });
  }

  return drafts.length ? drafts : [{ partOfSpeech: '', meaningZh: '' }];
}

export function getManualMeaningIssue(
  drafts: readonly ManualMeaningDraft[],
  initialDrafts: readonly ManualMeaningDraft[] = [],
): ManualMeaningIssue | null {
  if (!drafts.length) return { index: 0, field: 'partOfSpeech', kind: 'partOfSpeech' };
  const seen = new Set<string>();
  for (const [index, draft] of drafts.entries()) {
    const partOfSpeech = normalizeManualPartOfSpeech(draft.partOfSpeech);
    const meaningZh = normalizeChineseMeaning(draft.meaningZh);
    const knownPart = MANUAL_PARTS_OF_SPEECH.some(part => part.value === partOfSpeech);
    const unchangedLegacyPart = !!meaningZh && initialDrafts.some(original =>
      original.originalKey === draft.originalKey &&
      original.partOfSpeech === partOfSpeech &&
      normalizeChineseMeaning(original.meaningZh) === meaningZh,
    );
    if (!knownPart && !unchangedLegacyPart) {
      return { index, field: 'partOfSpeech', kind: 'partOfSpeech' };
    }
    if (!meaningZh) return { index, field: 'meaningZh', kind: 'meaningZh' };
    const identity = meaningIdentity(partOfSpeech, meaningZh);
    if (seen.has(identity)) return { index, field: 'meaningZh', kind: 'duplicate' };
    seen.add(identity);
  }
  return null;
}

/** Store the pages on the personal word row and mirror page one as its primary meaning. */
export function resolveManualMeanings(drafts: readonly ManualMeaningDraft[], word?: SavedWordMeanings): {
  definition_cn: string;
  meaning_options: WordMeaningOption[];
  selected_meaning_key: string;
} | null {
  if (getManualMeaningIssue(drafts, manualMeaningDrafts(word))) return null;
  const originals = Array.isArray(word?.meaning_options) ? word.meaning_options : [];
  const draftOptions = drafts.map(draft => {
    const partOfSpeech = normalizeManualPartOfSpeech(draft.partOfSpeech);
    const meaningZh = normalizeChineseMeaning(draft.meaningZh)!;
    const original = draft.originalKey ? originals.find(option => option?.key === draft.originalKey) : undefined;
    const wordFamily = familyForPart(draft.wordFamily === undefined ? original?.wordFamily : draft.wordFamily, partOfSpeech);
    const option: WordMeaningOption = original && normalizeChineseMeaning(original.meaningZh) === meaningZh &&
      normalizeManualPartOfSpeech(original.partOfSpeech) === partOfSpeech
      ? original
      : { key: meaningIdentity(partOfSpeech, meaningZh), partOfSpeech: partOfSpeech || null, meaningZh, sourceProvider: 'user' };
    return { option, wordFamily };
  });

  // A legacy key may coincide with a new generated key. Preserve the original
  // and assign a free key to the other option so the selected key stays unique.
  const reservedKeys = new Set(originals.map(option => option?.key).filter(Boolean));
  const usedKeys = new Set<string>();
  const meaningOptions = draftOptions.map(({ option, wordFamily }) => {
    const canKeepKey = originals.includes(option) || !reservedKeys.has(option.key);
    let key = option.key;
    let suffix = 2;
    if (!canKeepKey || !key || usedKeys.has(key)) {
      const base = meaningIdentity(normalizeManualPartOfSpeech(option.partOfSpeech), option.meaningZh);
      key = base;
      while (reservedKeys.has(key) || usedKeys.has(key)) key = `${base}::${suffix++}`;
    }
    usedKeys.add(key);
    if (wordFamily) return { ...option, key, wordFamily };
    if ('wordFamily' in option) {
      const { wordFamily: _removed, ...otherFields } = option;
      return { ...otherFields, key };
    }
    return key === option.key ? option : { ...option, key };
  });
  const primary = meaningOptions[0];
  return { definition_cn: primary.meaningZh, meaning_options: meaningOptions, selected_meaning_key: primary.key };
}
