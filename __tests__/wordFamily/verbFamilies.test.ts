import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { alsoNoun, verbFamilies } from '../../services/verbFamilies.ts';
import irregularVerbs from '../../services/data/irregularVerbs.ts';
import patterns from '../../scripts/verbForms.ts';

test('each common verb form resolves the same complete, role-labelled paradigm', async () => {
  for (const row of [
    'go goes went gone going',
    'do does did done doing',
    'have has had had having',
    'write writes wrote written writing',
    'swim swims swam swum swimming',
    'run runs ran run running',
    'cut cuts cut cut cutting',
    'read reads read read reading',
    'begin begins began begun beginning',
    'take takes took taken taking',
    'see sees saw seen seeing',
    'fly flies flew flown flying',
    'leave leaves left left leaving',
    'eat eats ate eaten eating',
    'stop stops stopped stopped stopping',
    'study studies studied studied studying',
    'try tries tried tried trying',
    'play plays played played playing',
    'visit visits visited visited visiting',
    'prefer prefers preferred preferred preferring',
    'open opens opened opened opening',
    'quiz quizzes quizzed quizzed quizzing',
    'panic panics panicked panicked panicking',
    'die dies died died dying',
    'dye dyes dyed dyed dyeing',
    'agree agrees agreed agreed agreeing',
    'tie ties tied tied tying',
    'plan plans planned planned planning',
    'watch watches watched watched watching',
    'hope hopes hoped hoped hoping',
    'hop hops hopped hopped hopping',
    'practise practises practised practised practising',
  ]) {
    const words = row.split(' ');
    const headword = words[0];
    const roles = ['base', 'third', 'past', 'participle', 'ing'];
    for (const input of new Set(words)) {
      const result = (await verbFamilies(input)).find(f => f.headword === headword);
      assert.deepEqual(result, {
        kind: 'verb', headword, forms: words.map((text, index) => ({ text, role: roles[index] })),
      }, input);
    }
  }
});

test('be distinguishes present, third-person singular and both past forms', async () => {
  const forms = [
    { role: 'base', text: 'be' },
    { role: 'present', text: 'am' },
    { role: 'third', text: 'is' },
    { role: 'present', text: 'are' },
    { role: 'past', text: 'was' },
    { role: 'past', text: 'were' },
    { role: 'participle', text: 'been' },
    { role: 'ing', text: 'being' },
  ];
  for (const { text } of forms) {
    assert.deepEqual((await verbFamilies('  ' + text.toUpperCase() + ' '))[0], { kind: 'verb', headword: 'be', forms });
  }
});

test('spelling variants are preserved per role, without repeating a spelling in the same role', async () => {
  for (const [base, alternatives] of [
    ['learn', ['learned', 'learnt']],
    ['dream', ['dreamed', 'dreamt']],
    ['travel', ['traveled', 'travelled']],
    ['cancel', ['canceled', 'cancelled']],
  ] as const) {
    for (const word of alternatives) {
      const family = (await verbFamilies(word)).find(f => f.headword === base)!;
      assert.ok(family, word);
      for (const role of ['past', 'participle']) {
        assert.deepEqual(family.forms.filter(form => form.role === role).map(f => f.text), alternatives);
      }
    }
  }
  const travel = (await verbFamilies('travelling'))[0];
  assert.deepEqual(travel.forms.filter(form => form.role === 'ing').map(f => f.text), ['traveling', 'travelling']);
  const get = (await verbFamilies('gotten'))[0];
  assert.deepEqual(get.forms.filter(form => form.role === 'past').map(f => f.text), ['got']);
  assert.deepEqual(get.forms.filter(form => form.role === 'participle').map(f => f.text), ['gotten', 'got']);
});

test('ambiguous forms include the inflected verb before a homographic infinitive', async () => {
  assert.deepEqual((await verbFamilies('saw')).map(f => f.headword), ['see', 'saw']);
  assert.deepEqual((await verbFamilies('lay')).map(f => f.headword), ['lie', 'lay']);
  assert.deepEqual((await verbFamilies('found')).map(f => f.headword), ['find', 'found']);
  assert.equal((await verbFamilies('sawn'))[0].headword, 'saw');
  assert.equal((await verbFamilies('singing'))[0].headword, 'sing');
  assert.equal((await verbFamilies('singeing'))[0].headword, 'singe');
  assert.equal((await verbFamilies('lying'))[0].headword, 'lie');
  assert.equal((await verbFamilies('lied'))[0].headword, 'lie');
});

test('noun readings can be offered without inventing verbs for ordinary plurals or misspellings', async () => {
  for (const noun of ['book', 'home', 'leaf', 'person', 'watch', 'box', 'fly']) assert.ok(alsoNoun(noun), noun);
  for (const verb of ['go', 'do', 'take', 'write']) assert.equal(alsoNoun(verb), false, verb);
  for (const invalid of [
    '', ' ', 'people', 'cat', 'cats', 'dogs', 'shoes', 'children', 'apple', 'beautiful', 'happy',
    'red', 'better', 'best', 'worse', 'worst', 'take off', '2', 'constructor', 'studys', 'studyed',
    'stoping', 'stoped', 'runed', 'runned', 'writed', 'goed', 'doed', 'swimmed', 'playying', 'maked',
  ]) assert.deepEqual(await verbFamilies(invalid), [], invalid);
});

test('the compact offline index round-trips every emitted form to its own headword', async () => {
  assert.ok(gzipSync(JSON.stringify(patterns)).byteLength < 30_000);
  const verbs = new Set([...patterns.standard, ...patterns.doubled, ...patterns.variants, ...Object.keys(irregularVerbs)]);
  assert.ok(verbs.size > 6000);
  for (const base of verbs) {
    const family = (await verbFamilies(base)).find(f => f.headword === base);
    assert.ok(family, base);
    const forms = family.forms.map(f => f.role + '/' + f.text);
    assert.equal(new Set(forms).size, forms.length, base);
    for (const text of new Set(family.forms.map(f => f.text))) {
      const results = await verbFamilies(text);
      assert.ok(results.some(f => f.headword === base), base + ' -> ' + text);
    }
  }
});
