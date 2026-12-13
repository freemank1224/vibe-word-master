import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import nspell from 'nspell';
import edVerbs from './edVerbs.ts';
import irregularVerbs from '../services/data/irregularVerbs.ts';

// Build-time only. The runtime receives attested stems grouped by spelling
// pattern, without a full Hunspell instance or WordNet's unrelated senses.
const lexicon = createRequire(createRequire(import.meta.url).resolve('wink-lemmatizer'));
const words = lexicon('wink-lexicon/src/wn-words.js') as Record<string, number>;
const senses = lexicon('wink-lexicon/src/wn-word-senses.js') as number[][];
const tags = lexicon('wink-lexicon/src/lexicon.js') as Record<string, string[]>;
const spell = nspell(
  readFileSync(new URL('../public/dictionaries/en.aff', import.meta.url), 'utf8'),
  readFileSync(new URL('../public/dictionaries/en.dic', import.meta.url), 'utf8'),
);

// WordNet includes some very uncommon verbal senses for familiar nouns,
// modals and comparatives. Don't suggest "catted" when a learner adds cats.
const omit = new Set([
  'cat', 'dog', 'shoe', 'knife', 'leaf', 'people', 'can', 'will', 'well',
  'better', 'best', 'worst', 'further', 'talc', 'fee', 'wee', 'sky', 'stag', 'ting',
]);
const standard: string[] = ['text'];
const doubled: string[] = [];
const variants: string[] = [];

for (const base of Object.keys(words)) {
  if (!/^[a-z]{2,}$/.test(base) || !senses[words[base]].some(id => id > 28 && id < 44)) continue;
  if (Object.hasOwn(irregularVerbs, base) || omit.has(base)) continue;
  // Hunspell is American. Also accept British verb spellings that have
  // a WordNet verb sense and a verified American equivalent.
  if (!spell.correct(base)) {
    const american = base.replace(/^practise$/, 'practice').replace(/([iy])se$/, '$1ze').replace(/our$/, 'or');
    if (american !== base && spell.correct(american) && senses[words[american]]?.some(id => id > 28 && id < 44)) {
      standard.push(base);
    }
    continue;
  }
  const plain = /[^aeiou]y$/.test(base) ? base.slice(0, -1) + 'ied' : base + (base.endsWith('e') ? 'd' : 'ed');
  const longer = base + (base.endsWith('c') ? 'k' : base.at(-1)) + 'ed';
  // A doubled final consonant is lexical (prefer vs visit). Some plain
  // spellings belong to another verb, e.g. hoped is from hope, not hop.
  const doubledAttested = spell.correct(longer) && spell.correct(longer.slice(0, -2) + 'ing');
  if (base !== 'arc' && (edVerbs[longer] === base || base === 'focus' || doubledAttested)) {
    if (spell.correct(plain) && !spell.correct(base + 'e')) variants.push(base);
    else doubled.push(base);
  } else if (spell.correct(plain)) {
    standard.push(base);
  }
}

// Common alternatives for ambiguous plurals (books, watches, leaves). A
// possible noun sense by itself is too permissive for cases such as "takes".
const primary = new Set(readFileSync(new URL('../public/dictionaries/wordlists/primary.txt', import.meta.url), 'utf8')
  .trim().split(/\s+/));
const nounCandidates = new Set([
  ...standard, ...doubled, ...variants, ...Object.keys(irregularVerbs), ...primary,
  'person', 'leaf', 'knife', 'tooth', 'goose', 'goat', 'woman', 'mouse', 'shoe',
]);
const nouns = [...nounCandidates].filter(word => {
  if (!senses[words[word]]?.some(id => id > 2 && id < 29)) return false;
  return tags[word]?.[0] === 'NN' || (primary.has(word) && !tags[word]?.[0].startsWith('V'))
    || ['watch', 'fly', 'goose'].includes(word);
}).sort();

export default { standard, doubled, variants, nouns };
