import pluralize from 'pluralize';
import { adjectiveFamilies } from './adjectiveFamilies.ts';
import { alsoNoun, isIrregularVerb, verbFamilies } from './verbFamilies.ts';
import { familyId, familyInventory, familyMatches, formKey, preferFamily, savedFamily, type StudyWord } from './wordFamilyStudy.ts';
import type { WordFamily, WordFamilyRef } from './wordFamilyTypes.ts';

// pluralize also transforms pronouns, determiners and adverbs. Those
// transformations are not noun paradigms (e.g. his -> hi, us -> me).
const notPluralNouns = new Set([
  'as', 'its', 'us', 'yours', 'his', 'hers', 'ours', 'theirs', 'these', 'those', 'them', 'we',
  'themselves', 'ourselves', 'yourselves', 'always', 'sometimes', 'besides', 'perhaps', 'afterwards',
  'towards', 'backwards', 'forwards', 'downwards', 'upwards', 'otherwise', 'thus', 'yes', 'plus',
  'physics', 'maths', 'mathematics', 'economics', 'politics', 'athletics', 'linguistics', 'gymnastics',
]);

/** Loaded on entry or explicit lookup, never required for dashboard startup. */
export async function studyFamilies(input: string, preferred?: WordFamilyRef, entry = false): Promise<WordFamily[]> {
  const word = formKey(input);
  if (!/^(?:(?:more|most) )?[a-z]+(?:-[a-z]+)*$/.test(word)) return [];
  const [verbs, adjectives] = await Promise.all([
    word.includes(' ') ? [] : verbFamilies(word),
    adjectiveFamilies(word),
  ]);
  // Avoid interrupting plain nouns like "book" with their less likely verb
  // sense. Explicit library lookups can still explore the complete paradigm.
  const families = [...adjectives, ...verbs].filter(f => !entry || !!preferred || f.kind !== 'verb'
    || f.headword !== word || isIrregularVerb(word) || !alsoNoun(word));
  if (word.includes(' ') || notPluralNouns.has(word)) return preferFamily(families, preferred);

  const singular = pluralize.singular(word);
  const noun = preferred?.kind === 'noun' && word === preferred.headword;
  const plural = noun ? pluralize.plural(word) : word;
  const base = noun ? word : singular;
  const possiblePlural = (!verbs.length && !adjectives.length)
    || (alsoNoun(base) && verbs.some(f => f.forms.some(v => v.role === 'third' && v.text === word)));
  if (base && plural && base !== plural && (noun || (possiblePlural && pluralize.isPlural(word)))) {
    families.push({ kind: 'noun', headword: base, forms: [
      { role: 'singular', text: base }, { role: 'plural', text: plural },
    ] });
  }
  return preferFamily(families, preferred);
}

/** Read-only suggestions for existing libraries. Never silently assign a sense
 * to e.g. "better", or infer a family solely from a plural suffix. */
export async function inferLibraryFamilies(words: readonly StudyWord[], cancelled = () => false) {
  const inventory = familyInventory(words);
  const inferred = new Map<string, WordFamilyRef>();
  const paradigms = new Map<string, WordFamily>();
  let processed = 0;
  for (const [key, word] of inventory) {
    if (++processed % 100 === 0) await new Promise(done => setTimeout(done, 0));
    if (cancelled()) break;
    const primary = savedFamily(word);
    const candidates = (await studyFamilies(key, primary)).filter(f => familyMatches(word, f));
    if (primary) {
      for (const candidate of candidates) paradigms.set(familyId(candidate), candidate);
      continue;
    }
    if (candidates.length !== 1) continue;
    const family = candidates[0];
    const hasPeer = family.forms.some(form => {
      const peer = inventory.get(form.text);
      return peer && peer !== word && familyMatches(peer, family);
    });
    if (!hasPeer && (family.headword === key || family.kind === 'noun')) continue;
    paradigms.set(familyId(family), family);
    inferred.set(word.id, { kind: family.kind, headword: family.headword });
    if (family.kind === 'noun') {
      const base = inventory.get(family.headword);
      if (base && !savedFamily(base) && familyMatches(base, family)) {
        inferred.set(base.id, { kind: 'noun', headword: family.headword });
      }
    }
  }
  return { inferred, paradigms };
}
