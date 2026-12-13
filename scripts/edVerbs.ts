import { createRequire } from 'node:module';

// Build-time only. For a token ending in "-ed", wink-lemmatizer can return a
// listed exception, the stem, or the stem + "e". Ask the installed package for
// the answer to every such input, including ambiguous and doubled consonants.
const requireWink = createRequire(import.meta.url);
const wink = requireWink('wink-lemmatizer') as { verb: (word: string) => string };
const lexicon = createRequire(requireWink.resolve('wink-lemmatizer'));
const words = lexicon('wink-lexicon/src/wn-words.js');
const exceptions = lexicon('wink-lexicon/src/wn-verb-exceptions.js');
const lemmas: Record<string, string> = Object.create(null);
function add(form: string) {
  const lemma = wink.verb(form);
  if (lemma && lemma !== form) lemmas[form] = lemma;
}
for (const stem of Object.keys(words)) {
  add(stem + 'ed');
  if (stem.endsWith('e')) add(stem + 'd');
}
for (const form of Object.keys(exceptions)) {
  if (form.endsWith('ed')) add(form);
}

export default lemmas;
