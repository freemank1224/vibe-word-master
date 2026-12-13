import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import wink from 'wink-lemmatizer';
import lemmas from '../../scripts/edVerbs.ts';

test('the compact -ed index matches wink on every applicable Hunspell dictionary entry', () => {
  const forms = readFileSync('public/dictionaries/en.dic', 'utf8').split('\n').map(line => line.split('/')[0].trim().toLowerCase());
  for (const word of forms.concat(['jogged', 'cried', 'panicked', 'typed', 'agreed', 'nonexistented'])) {
    if (word.endsWith('ed')) assert.equal(lemmas[word] ?? word, wink.verb(word), word);
  }
  assert.ok(gzipSync(JSON.stringify(lemmas)).byteLength < 80_000);
});
