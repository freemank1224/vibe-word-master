import type { DialogueTarget } from './types.ts';

/** Keep internal apostrophes and hyphens meaningful. Strip surrounding speech punctuation. */
export const normalizeWord = (value: string): string => value.normalize('NFKC')
  .toLowerCase().replace(/[’‘]/g, "'").replace(/[‐‑]/g, '-').trim()
  .replace(/^[\p{P}\s]+|[\p{P}\s]+$/gu, '');

const expansions = new Map([
  ["i'm", 'i am'], ["i've", 'i have'], ['ive', 'i have'], ["we've", 'we have'], ["they've", 'they have'], ["you've", 'you have'],
  ["you're", 'you are'], ["we're", 'we are'], ["they're", 'they are'],
  ["can't", 'can not'], ['cannot', 'can not'], ["won't", 'will not'], ["shan't", 'shall not'],
]);
for (const pronoun of ['i', 'you', 'he', 'she', 'we', 'it', 'they']) expansions.set(pronoun + "'ll", pronoun + ' will');
for (const verb of ['do', 'does', 'did', 'has', 'have', 'had', 'is', 'are', 'was', 'were', 'should', 'could', 'would', 'must']) {
  expansions.set(verb + "n't", verb + ' not');
}

// Only unambiguous expansions. 's and 'd have several possible readings.
export function canonical(phrase: string) {
  return phrase.split(/\s+/).map(word => {
    const key = normalizeWord(word);
    return expansions.get(key) ?? key;
  }).filter(Boolean).join(' ');
}

export function clozeIssue(target: DialogueTarget, input: string): string {
  const word = normalizeWord(input);
  if (word === normalizeWord(target.answer)) return '';
  if (target.role === 'participle' && word === target.past) return 'past_for_participle';
  if (target.role === 'past' && word === target.participle) return 'participle_for_past';
  if (word === target.lemma || target.forms.some(form => normalizeWord(form) === word)) {
    return ['plural', 'comparative', 'superlative'].includes(target.role) ? 'word_form' : 'verb_form';
  }
  return 'check_spelling_or_instruction';
}

/** Map pasted text onto the same slots as the recording without supplying unheard letters.
 * "I have" fits the single "I've" slot. A pasted contraction can fill two full-form slots.
 * Return null on overflow rather than silently dropping extra words. */
export function distributeWords(text: string, expected: string[]): string[] | null {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const slots: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const idx = slots.length;
    if (idx === expected.length) return null;
    const pair = words.slice(i, i + 2).join(' ');
    if (i + 1 < words.length && isExpansion(pair, expected[idx])) {
      slots.push(pair);
      i++;
    } else if (idx + 1 < expected.length && isExpansion(expected.slice(idx, idx + 2).join(' '), word)) {
      slots.push(...canonical(word).split(' '));
    } else {
      slots.push(word);
    }
  }
  return slots;
}

export function isExpansion(pair: string, contraction: string): boolean {
  const expanded = expansions.get(normalizeWord(contraction));
  return !!expanded && canonical(pair) === expanded && pair.split(/\s+/).length === 2;
}

export interface DictationMismatch {
  index: number;
  issue: 'missing_word' | 'extra_word' | 'transcription_mismatch';
}

/** Compare the whole utterance, then locate the first slot needing correction. */
export function dictationMismatch(slots: string[], expected: string[]): DictationMismatch | null {
  const actual = canonical(slots.join(' '));
  const reference = canonical(expected.join(' '));
  if (actual === reference) return null;
  const first = expected.findIndex((word, i) => canonical(word) !== canonical(slots[i] || ''));
  const index = first === -1 ? expected.length - 1 : first;
  const difference = actual.split(' ').length - reference.split(' ').length;
  return { index, issue: difference < 0 ? 'missing_word' : difference > 0 ? 'extra_word' : 'transcription_mismatch' };
}
