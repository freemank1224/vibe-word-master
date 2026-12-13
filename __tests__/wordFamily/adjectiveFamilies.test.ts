import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import suffixStems from '../../scripts/adjectiveForms.ts';
import { adjectiveFamilies } from '../../services/adjectiveFamilies.ts';

async function checkDegrees(positive: string, comparative: string, superlative: string) {
  const forms = [
    { role: 'positive', text: positive },
    { role: 'comparative', text: comparative },
    { role: 'superlative', text: superlative },
  ];
  for (const { text } of forms) {
    const family = (await adjectiveFamilies(text)).find(item => item.headword === positive);
    assert.deepEqual(family, { kind: 'adjective', headword: positive, forms }, text);
  }
}

test('all degrees identify irregular adjectives, including ambiguous roots in stable order', async () => {
  await checkDegrees('good', 'better', 'best');
  await checkDegrees('well', 'better', 'best');
  await checkDegrees('bad', 'worse', 'worst');
  await checkDegrees('ill', 'worse', 'worst');
  await checkDegrees('many', 'more', 'most');
  await checkDegrees('much', 'more', 'most');
  await checkDegrees('little', 'less', 'least');
  for (const [first, second, comparative, superlative] of [
    ['good', 'well', 'better', 'best'],
    ['bad', 'ill', 'worse', 'worst'],
    ['many', 'much', 'more', 'most'],
  ]) {
    for (const input of [comparative, superlative]) {
      assert.deepEqual((await adjectiveFamilies(input)).map(form => form.headword), [first, second]);
    }
  }
});

test('alternate degrees retain their roles and can also be used as the entry point', async () => {
  for (const [headword, c1, c2, s1, s2] of [
    ['old', 'older', 'elder', 'oldest', 'eldest'],
    ['far', 'farther', 'further', 'farthest', 'furthest'],
    ['polite', 'politer', 'more polite', 'politest', 'most polite'],
  ]) {
    for (const input of [headword, c1, c2, s1, s2]) {
      assert.deepEqual(await adjectiveFamilies(input), [{ kind: 'adjective', headword, forms: [
        { role: 'positive', text: headword },
        { role: 'comparative', text: c1 }, { role: 'comparative', text: c2 },
        { role: 'superlative', text: s1 }, { role: 'superlative', text: s2 },
      ] }]);
    }
  }
});

test('standard, silent-e, consonant doubling and y spelling patterns work in either direction', async () => {
  for (const [root, comparative, superlative] of [
    ['small', 'smaller', 'smallest'], ['tall', 'taller', 'tallest'], ['young', 'younger', 'youngest'],
    ['light', 'lighter', 'lightest'], ['long', 'longer', 'longest'], ['few', 'fewer', 'fewest'],
    ['large', 'larger', 'largest'], ['nice', 'nicer', 'nicest'], ['free', 'freer', 'freest'],
    ['thin', 'thinner', 'thinnest'], ['big', 'bigger', 'biggest'], ['hot', 'hotter', 'hottest'],
    ['red', 'redder', 'reddest'], ['wet', 'wetter', 'wettest'], ['sad', 'sadder', 'saddest'],
    ['happy', 'happier', 'happiest'], ['easy', 'easier', 'easiest'], ['busy', 'busier', 'busiest'],
    ['early', 'earlier', 'earliest'], ['grey', 'greyer', 'greyest'], ['dry', 'drier', 'driest'],
  ]) await checkDegrees(root, comparative, superlative);
});

test('periphrastic comparison is recognized as one family across case and whitespace changes', async () => {
  for (const word of ['beautiful', 'interesting', 'expensive', 'difficult', 'important', 'careful', 'popular', 'useful']) {
    await checkDegrees(word, `more ${word}`, `most ${word}`);
  }
  assert.deepEqual(await adjectiveFamilies('  MoSt  \tBeautiful '), await adjectiveFamilies('beautiful'));
  assert.deepEqual(await adjectiveFamilies(' HAPPIER  '), await adjectiveFamilies('happy'));
});

test('nouns, adverbs, non-gradable adjectives, malformed comparisons and unsupported phrases do not trigger', async () => {
  for (const word of [
    '', ' ', 'teacher', 'worker', 'doctor', 'computer', 'player', 'number', 'winter', 'forest', 'interest',
    'dog', 'apple', 'book', 'quickly', 'often', 'never', 'walk', 'run', 'read', 'fly', 'cut', 'game', 'wood',
    'dead', 'alive', 'unique', 'perfect', 'impossible', 'absolute', 'final', 'married', 'wooden', 'pregnant',
    'more better', 'more dead', 'more books', 'most cars', 'most biggest', 'more big', 'the more useful book',
    'gooder', 'badder', 'happyer', 'bigest', 'biger', 'beautifuller', 'difficulter', 'largerest', 'unknownest',
    'olderer', 'goodest', 'littleer', 'perfecter', 'more unique', 'deader', 'most fastest',
  ]) assert.deepEqual(await adjectiveFamilies(word), [], word);
});

test('the local suffix vocabulary stays compact and every reported degree round-trips', async () => {
  assert.ok(suffixStems.length > 700);
  assert.ok(gzipSync(JSON.stringify(suffixStems)).byteLength < 8000);
  let checked = 0;
  for (const headword of suffixStems) {
    for (const family of await adjectiveFamilies(headword)) {
      if (family.headword !== headword) continue;
      assert.equal(new Set(family.forms.map(form => form.text)).size, family.forms.length, headword);
      for (const form of family.forms) {
        const found = await adjectiveFamilies(form.text);
        assert.ok(found.some(candidate => candidate.headword === headword), form.text);
      }
      checked++;
    }
  }
  assert.ok(checked > 700);
});
