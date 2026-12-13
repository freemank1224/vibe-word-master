// Build-time only. Hunspell R also forms agent nouns ("teach" → "teacher"),
// so require its superlative flag T as well as a WordNet adjective sense.
// The client receives a compact stem list, never either full dictionary.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const lexicon = createRequire(createRequire(import.meta.url).resolve('wink-lemmatizer'));
const words = lexicon('wink-lexicon/src/wn-words.js') as Record<string, number>;
const senses = lexicon('wink-lexicon/src/wn-word-senses.js') as number[][];
const dictionary = readFileSync(new URL('../public/dictionaries/en.dic', import.meta.url), 'utf8');
const stems = new Set<string>();
for (const line of dictionary.split(/\r?\n/)) {
  const [word, flags] = line.split('/');
  if (!flags?.includes('R') || !flags.includes('T') || flags.includes('!') || !/^[a-z]{2,}$/.test(word)) continue;
  if (senses[words[word]]?.some(id => id < 2)) stems.add(word);
}

export default [...stems].sort();
