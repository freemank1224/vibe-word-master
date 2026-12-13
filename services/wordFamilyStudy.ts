import type { WordEntry, WordMeaningOption } from '../types.ts';
import type { FamilyKind, FormRole, WordFamily, WordFamilyRef } from './wordFamilyTypes.ts';

export type StudyWord = Pick<WordEntry, 'text' | 'language' | 'meaning_options' | 'selected_meaning_key' | 'definition_cn' | 'audio_url' | 'id' | 'deleted'>;
export interface FamilyPlan {
  family: WordFamily;
  forms: string[];
}

export const formKey = (input: string) => input.trim().toLowerCase().replace(/\s+/g, ' ');

export const familyPart: Record<FamilyKind, string> = { verb: 'v.', adjective: 'adj.', noun: 'n.' };

const titles: Record<FamilyKind, [string, string]> = {
  verb: ['动词变化', 'Verb forms'], adjective: ['形容词比较等级', 'Adjective degrees'], noun: ['名词单复数', 'Noun forms'],
};
export const familyTitle = (family: WordFamilyRef, zh: boolean) => titles[family.kind][zh ? 0 : 1];

const labels: Record<FormRole, [string, string]> = {
  base: ['原形', 'Base'], present: ['一般现在时', 'Present'], third: ['第三人称单数', 'Third person singular'],
  past: ['过去式', 'Past'], participle: ['过去分词', 'Past participle'], ing: ['现在分词', 'Present participle'],
  modal: ['情态动词原形', 'Modal'], modalPast: ['情态动词过去形式', 'Past form of modal'],
  positive: ['原级', 'Positive'], comparative: ['比较级', 'Comparative'], superlative: ['最高级', 'Superlative'],
  singular: ['单数', 'Singular'], plural: ['复数', 'Plural'],
};
export const roleLabel = (role: FormRole, zh: boolean) => labels[role][zh ? 0 : 1];

export function rolesOf(family: WordFamily, text: string, zh: boolean) {
  return [...new Set(family.forms.filter(entry => formKey(entry.text) === formKey(text))
    .map(entry => roleLabel(entry.role, zh)))].join(' · ');
}

export function savedFamily(word: {meaning_options?: WordMeaningOption[] | null; selected_meaning_key?: string | null}) {
  const options = word.meaning_options || [];
  const primary = options.find(option => option.key === word.selected_meaning_key) ?? options[0];
  const ref = primary?.wordFamily ?? options.find(option => option.wordFamily)?.wordFamily;
  return ref && Object.hasOwn(familyPart, ref.kind) && typeof ref.headword === 'string' && ref.headword.trim()
    ? ref : undefined;
}

export function preferFamily(families: WordFamily[], ref?: WordFamilyRef) {
  if (!ref) return families;
  const preferred = families.find(f => f.kind === ref.kind && f.headword === ref.headword);
  return preferred ? [preferred, ...families.filter(f => f !== preferred)] : families;
}

/** Retain every grammar role, but practise, charge for and store a spelling only once. */
export function familyRows(family: WordFamily) {
  const rows = new Map<string, { text: string; roles: FormRole[] }>();
  for (const { role, text } of family.forms) {
    const key = formKey(text);
    if (!key) continue;
    const row = rows.get(key) ?? { text, roles: [] };
    if (!row.roles.includes(role)) row.roles.push(role);
    rows.set(key, row);
  }
  return [...rows.values()];
}

export function familyInventory(words: readonly StudyWord[]) {
  const result = new Map<string, StudyWord>();
  for (const word of words) {
    if (word.deleted || (word.language && !/^en(?:-|$)/i.test(word.language))) continue;
    result.set(formKey(word.text), word);
  }
  return result;
}

export function planForms(family: WordFamily, selected: ReadonlySet<string>, known: ReadonlySet<string>, entered?: string): string[] {
  const ordered = familyRows(family).map(row => row.text)
    .filter(text => selected.has(formKey(text)) && !known.has(formKey(text)));
  const first = entered ? ordered.findIndex(text => formKey(text) === formKey(entered)) : -1;
  if (first > 0) ordered.unshift(...ordered.splice(first, 1));
  return ordered;
}

/** Use the selected family for this test only. The learner's primary
 * meaning, review schedule and the saved word ID remain unchanged. */
export function forFamilyTest<T extends StudyWord>(word: T, family: WordFamilyRef): T {
  const sense = word.meaning_options?.find(option =>
    option.wordFamily?.kind === family.kind && option.wordFamily.headword === family.headword);
  if (!sense || sense.key === word.selected_meaning_key) return word;
  return { ...word, definition_cn: sense.meaningZh, selected_meaning_key: sense.key };
}

export function familyMatches(word: Pick<StudyWord, 'meaning_options'>, family: WordFamilyRef) {
  const options = word.meaning_options ?? [];
  if (!options.length) return true;
  return options.some(option => {
    if (option.wordFamily) return option.wordFamily.kind === family.kind && option.wordFamily.headword === family.headword;
    const part = option.partOfSpeech?.trim().toLowerCase().replace(/\.$/, '');
    if (!part) return true;
    const kind = ({ v: 'verb', verb: 'verb', aux: 'verb', adj: 'adjective', adjective: 'adjective',
      n: 'noun', noun: 'noun', adv: 'adverb', adverb: 'adverb' } as Record<string, string>)[part];
    return !kind || kind === family.kind;
  });
}

export async function lookupFamilies(input: string, preferred?: WordFamilyRef, entry = false): Promise<WordFamily[]> {
  const { studyFamilies } = await import('./wordFamilyLookup.ts');
  return studyFamilies(input, preferred, entry);
}

export interface FamilyIndex {
  inferred: Map<string, WordFamilyRef>;
  paradigms: Map<string, WordFamily>;
}

export const familyId = (family: WordFamilyRef) => family.kind + '/' + formKey(family.headword);

export function groupSavedFamilies<T extends StudyWord>(words: readonly T[], index?: FamilyIndex) {
  const groups = new Map<string, { family: WordFamilyRef; members: T[] }>();
  for (const word of words) {
    if (word.deleted || (word.language && !/^en(?:-|$)/i.test(word.language))) continue;
    const seen = new Set<string>();
    const refs = (word.meaning_options ?? []).map(option => option.wordFamily).filter(Boolean);
    const suggestion = index?.inferred.get(word.id);
    if (!refs.length && suggestion) refs.push(suggestion);
    for (const family of refs) {
      if (!family || !Object.hasOwn(familyPart, family.kind) || typeof family.headword !== 'string') continue;
      const key = familyId(family);
      if (seen.has(key)) continue;
      seen.add(key);
      const group = groups.get(key) ?? { family, members: [] };
      group.members.push(word);
      groups.set(key, group);
    }
  }
  return [...groups].map(([key, group]) => {
    const paradigm = index?.paradigms.get(key);
    if (paradigm) {
      const order = new Map(familyRows(paradigm).map((row, position) => [formKey(row.text), position]));
      group.members.sort((a, b) => (order.get(formKey(a.text)) ?? Infinity) - (order.get(formKey(b.text)) ?? Infinity));
    }
    return { ...group, paradigm };
  }).sort((a, b) => a.family.headword.localeCompare(b.family.headword));
}
