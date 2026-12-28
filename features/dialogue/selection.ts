import { adaptiveWordSelector, type ReviewSelectionCategory } from '../../services/adaptiveWordSelector.ts';
import { lookupMeaningFamilies, normalizeManualPartOfSpeech } from '../../services/manualWordMeanings.ts';
import { familyPart, formKey } from '../../services/wordFamilyStudy.ts';
import type { FormRole, WordFamily } from '../../services/wordFamilyTypes.ts';
import type { WordEntry } from '../../types.ts';
import { normalizeChineseMeaning } from '../../utils/chineseMeaning.ts';
import { chineseWordMeaning } from '../../utils/wordMeaningLocale.ts';
import { targetHistory } from './memory.ts';
import type { DialogueMode, DialogueTarget } from './types.ts';

const singleWord = /^[a-z]+$/;
const roles: FormRole[] = ['past', 'participle', 'ing', 'third', 'plural', 'comparative', 'superlative'];
// A noun label alone does not license e.g. "furnitures". Avoid common mass nouns and
// plural-only clothing unless the learner has explicitly linked a countable family.
const avoidInferredPlurals = new Set([
  'baggage', 'bread', 'cash', 'clothing', 'furniture', 'housework', 'knowledge', 'luggage',
  'machinery', 'math', 'milk', 'money', 'progress', 'training', 'water', 'weather',
  'clothes', 'jeans', 'pants', 'shorts', 'trousers',
]);

async function choicesFor(word: WordEntry, alsoNoun: (base: string) => boolean): Promise<DialogueTarget[]> {
  const text = formKey(word.text);
  const options = word.meaning_options ?? [];
  const meaning = chineseWordMeaning(word);
  // Legacy entries may have a primary definition but no selected key.
  const primary = options.find(option => option.key === word.selected_meaning_key) ??
    (meaning ? options.find(option => normalizeChineseMeaning(option.meaningZh) === meaning) : options[0]);
  const ref = primary?.wordFamily;
  const part = normalizeManualPartOfSpeech(primary?.partOfSpeech);
  const pos = /^(?:vi|vt|aux)\.?$/i.test(part) ? 'v.' : part || (ref && familyPart[ref.kind]);
  if (pos && !['n.', 'v.', 'adj.'].includes(pos)) return [];
  let families = await lookupMeaningFamilies(text, pos, ref);
  if (!pos && !ref && alsoNoun(text)) {
    // Unlabelled words like "book" are both verbs and nouns. Don't choose a sense for the learner.
    if (families.some(f => f.kind === 'verb')) return [];
    if (!families.length) families = await lookupMeaningFamilies(text, 'n.');
  }
  const matches = families.filter(f =>
    (!pos || familyPart[f.kind] === pos) &&
    (!ref || (f.kind === ref.kind && f.headword === ref.headword)) &&
    // A trailing s alone does not establish a plural.
    (pos || f.kind !== 'noun' || alsoNoun(f.headword)));
  if (matches.length !== 1) return [];
  const family = matches[0];
  if (!singleWord.test(family.headword)) return [];
  if (family.kind === 'noun' && !ref && avoidInferredPlurals.has(text)) return [];
  const sense = meaning || primary?.definitionEn || word.definition_en || '';
  return formsFor(family, word.id, text, sense.trim().replace(/\s+/g, ' ').slice(0, 96));
}

function formsFor(family: WordFamily, wordId: string, text: string, sense: string) {
  const lemma = family.headword;
  const forms = [...new Set(family.forms.map(f => f.text).filter(value => singleWord.test(value)))];
  const unique = (role: FormRole) => {
    const candidates = family.forms.filter(f => f.role === role && singleWord.test(f.text));
    return candidates.length === 1 ? candidates[0].text : undefined;
  };
  const past = unique('past');
  const participle = unique('participle');
  const choices: DialogueTarget[] = [];
  for (const role of roles) {
    // Never give away the answer in the printed lemma. A stored inflection tests that spelling.
    const answer = unique(role);
    if (!answer || answer === lemma || (text !== lemma && text !== answer)) continue;
    if (choices.some(choice => choice.answer === answer)) continue;
    choices.push({ wordId, lemma, sense, role, answer, forms, past, participle });
  }
  return choices;
}

type Candidate = { category: ReviewSelectionCategory; preferred: DialogueTarget[]; practisedToday: boolean };

/** Read-only. Preserve the app's due bands and new-word budget after filtering for usable forms. */
export async function selectTargets(
  words: WordEntry[], count: number, userId: string, signal: AbortSignal, mode: DialogueMode = 'cloze',
): Promise<DialogueTarget[]> {
  signal.throwIfAborted();
  const limit = Number.isFinite(count) ? Math.floor(count) : 0;
  if (limit < 1) return [];
  const now = Date.now();
  const eligible = words.filter(w => !w.deleted && (!w.language || /^en(?:-|$)/i.test(w.language))
    && typeof w.text === 'string' && singleWord.test(formKey(w.text)));
  const ranked = adaptiveWordSelector.rankCandidates(eligible, now);
  if (!ranked.length) return [];
  const { alsoNoun } = await import('../../services/verbFamilies.ts');
  const history = targetHistory(userId, mode);
  const seen = new Set<string>();
  const candidates = new Map<WordEntry, Candidate>();
  let processed = 0;
  for (const category of new Set(ranked.map(row => row.category))) {
    let fresh = 0;
    const repeats: WordEntry[] = [];
    for (const { word } of ranked.filter(row => row.category === category)) {
      if (++processed % 100 === 0) await new Promise(resolve => setTimeout(resolve, 0));
      signal.throwIfAborted();
      const choices = await choicesFor(word, alsoNoun);
      if (!choices.length || seen.has(choices[0].lemma)) continue;
      seen.add(choices[0].lemma);
      const { preferred, practisedToday } = history(choices);
      candidates.set(word, { category, preferred, practisedToday });
      if (practisedToday) repeats.push(word);
      else fresh++;
      // New words retain insertion order. Reviewed words can still outrank earlier
      // candidates on mistakes, difficulty, or predicted forgetting.
      if (category === 'new' && fresh >= limit) break;
    }
    for (const word of repeats.slice(Math.max(0, limit - fresh))) candidates.delete(word);
  }
  signal.throwIfAborted();
  // Use the same plan as TestModeV2, including its due floor, mistake and hard-word mix.
  const plan = adaptiveWordSelector.planSmartTestQueue([...candidates.keys()], limit, now);
  const selected = plan.words.map(word => candidates.get(word)!);
  // Move today's repeats to the end of their own category, keeping all other slots intact.
  const bands = new Map<ReviewSelectionCategory, Candidate[]>();
  for (const category of new Set(selected.map(row => row.category))) {
    bands.set(category, selected.filter(row => row.category === category)
      .sort((a, b) => Number(a.practisedToday) - Number(b.practisedToday)));
  }
  // Break equal-priority form ties with variety, not a whole round of past tense.
  const roleCounts = new Map<string, number>();
  const used = (choice: DialogueTarget) => roleCounts.get(choice.role) ?? 0;
  return selected.map(({ category }) => {
    const { preferred } = bands.get(category)!.shift()!;
    const target = preferred.reduce((best, choice) => used(choice) < used(best) ? choice : best);
    roleCounts.set(target.role, used(target) + 1);
    return target;
  });
}
