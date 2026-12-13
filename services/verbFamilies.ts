import patterns from '../scripts/verbForms.ts';
import irregularVerbs from './data/irregularVerbs.ts';
import type { WordFamily } from './wordFamilyTypes.ts';

// Preserve alternatives from the vendored principal parts. A few verbs have
// different conjugations by sense (lie down / tell a lie, hang a picture /
// be hanged). The learner can choose the forms relevant to the given sense.
const irregular: typeof irregularVerbs = {
  ...irregularVerbs,
  awake: [['awoke', 'awoken'], ['awaked', 'awaked']],
  reawake: [['reawoke', 'reawoken']],
  rewake: [['rewoke', 'rewoken'], ['rewaked', 'rewaked']],
  lie: [['lay', 'lain'], ['lied', 'lied']],
  hang: [['hung', 'hung'], ['hanged', 'hanged']],
  befall: [['befell', 'befallen']],
  behold: [['beheld', 'beheld']],
  beget: [['begot', 'begotten'], ['begat', 'begotten']],
  forgo: [['forwent', 'forgone']],
  babysit: [['babysat', 'babysat']],
  underpay: [['underpaid', 'underpaid']],
  ghostwrite: [['ghostwrote', 'ghostwritten']],
  misgive: [['misgave', 'misgiven']],
};

const standard = new Set(patterns.standard);
const doubled = new Set(patterns.doubled);
const variants = new Set(patterns.variants);
const nouns = new Set(patterns.nouns);

export function alsoNoun(base: string): boolean {
  return nouns.has(base.trim().toLowerCase());
}

// Modals have no third-person -s or participles. Their past forms can
// also express possibility, politeness and hypothetical situations.
const modalPairs = new Map<string, [string, string]>();
for (const [base, past] of [['can', 'could'], ['will', 'would'], ['shall', 'should'], ['may', 'might']]) {
  modalPairs.set(base, [base, past]);
  modalPairs.set(past, [base, past]);
}

export function isIrregularVerb(base: string): boolean {
  return Object.hasOwn(irregular, base) || modalPairs.has(base);
}

function thirdPerson(base: string) {
  if (base === 'have') return 'has';
  if (base === 'be') return 'is';
  if (/[^aeiou]y$/.test(base)) return base.slice(0, -1) + 'ies';
  if (/(?:quiz|whiz)$/.test(base)) return base + 'zes';
  if (base === 'stomach') return base + 's';
  const addE = /(?:s|x|z|sh|ch|echo|veto|embargo|buffalo|torpedo|stucco)$/.test(base)
    || (Object.hasOwn(irregular, base) && /(?:go|do)$/.test(base));
  return base + (addE ? 'es' : 's');
}

function presentParticiple(base: string) {
  if (/(?:die|tie|lie|vie)$/.test(base)) return base.slice(0, -2) + 'ying';
  if (base === 'be' || /(?:ee|oe|ye|ie|singe|binge)$/.test(base)) return base + 'ing';
  return base.replace(/e$/, '') + 'ing';
}

function regularPast(base: string) {
  if (/[^aeiou]y$/.test(base)) return base.slice(0, -1) + 'ied';
  return base + (base.endsWith('e') ? 'd' : 'ed');
}

function conjugate(base: string): WordFamily {
  const pairs = irregular[base];
  const past = new Set<string>();
  const participle = new Set<string>();
  const ing: string[] = [];
  if (pairs) {
    for (const [second, third] of pairs) {
      past.add(second);
      participle.add(third);
    }
    // Includes prefixed forms, e.g. forget, upset, rerun and outswim.
    const double = /(?:begin|bet|bid|cut|dig|fit|get|hit|knit|let|put|quit|rid|run|set|shed|shit|shut|sit|slit|spin|spit|split|swim|wed|wet|win)$/.test(base);
    ing.push(double ? base + base.at(-1) + 'ing' : presentParticiple(base));
  } else {
    if (standard.has(base) || variants.has(base)) {
      past.add(regularPast(base));
      ing.push(presentParticiple(base));
    }
    if (doubled.has(base) || variants.has(base)) {
      const stem = base + (base.endsWith('c') ? 'k' : base.at(-1));
      past.add(stem + 'ed');
      ing.push(stem + 'ing');
    }
    for (const form of past) participle.add(form);
  }

  const forms: WordFamily['forms'] = [{ role: 'base', text: base }];
  if (base === 'be') forms.push({ role: 'present', text: 'am' });
  forms.push({ role: 'third', text: thirdPerson(base) });
  if (base === 'be') forms.push({ role: 'present', text: 'are' });
  for (const text of past) forms.push({ role: 'past', text });
  for (const text of participle) forms.push({ role: 'participle', text });
  for (const text of ing) forms.push({ role: 'ing', text });
  return { kind: 'verb', headword: base, forms };
}

// Index only the unpredictable forms. A homograph can point to more than
// one infinitive, e.g. "saw" is also the past tense of "see".
const irregularRoots = new Map<string, Set<string>>();
for (const base of Object.keys(irregular)) {
  for (const { text } of conjugate(base).forms) {
    if (!irregularRoots.has(text)) irregularRoots.set(text, new Set());
    irregularRoots.get(text)!.add(base);
  }
}

export async function verbFamilies(input: string): Promise<WordFamily[]> {
  const word = input.trim().toLowerCase();
  if (!/^[a-z]+(?:-[a-z]+)*$/.test(word)) return [];

  const modal = modalPairs.get(word);
  if (modal) return [{ kind: 'verb', headword: modal[0], forms: [
    { role: 'modal', text: modal[0] }, { role: 'modalPast', text: modal[1] },
  ] }];

  // Reverse spelling rules generate a handful of possible stems. Only show
  // a dictionary-backed family that actually generates the exact input.
  const roots = new Set(irregularRoots.get(word));
  const candidates = new Set([word]);
  if (word.endsWith('s') || word.endsWith('ed')) {
    candidates.add(word.slice(0, -1));
    candidates.add(word.slice(0, -2));
    candidates.add(word.slice(0, -3));
    if (/ie[sd]$/.test(word)) candidates.add(word.slice(0, -3) + 'y');
  } else if (word.endsWith('ing')) {
    candidates.add(word.slice(0, -3));
    candidates.add(word.slice(0, -3) + 'e');
    candidates.add(word.slice(0, -4));
    if (word.endsWith('ying')) candidates.add(word.slice(0, -4) + 'ie');
  }
  for (const base of candidates) {
    if (standard.has(base) || doubled.has(base) || variants.has(base)) roots.add(base);
  }

  // Prefer an inflection over the homographic base of a different verb.
  return [...roots].sort((a, b) => Number(a === word) - Number(b === word))
    .map(conjugate)
    .filter(family => family.forms.some(form => form.text === word));
}
