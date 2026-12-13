import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inferLibraryFamilies } from '../../services/wordFamilyLookup.ts';
import {
  familyInventory, familyMatches, familyPart, familyRows, forFamilyTest, groupSavedFamilies,
  lookupFamilies, planForms, rolesOf, savedFamily, type StudyWord,
} from '../../services/wordFamilyStudy.ts';
import type { WordFamilyRef } from '../../services/wordFamilyTypes.ts';
import { resolveManualMeanings } from '../../services/manualWordMeanings.ts';

const go: WordFamilyRef = { kind: 'verb', headword: 'go' };
const good: WordFamilyRef = { kind: 'adjective', headword: 'good' };
const well: WordFamilyRef = { kind: 'adjective', headword: 'well' };
function word(text: string, extra: Partial<StudyWord> = {}): StudyWord {
  return { text, id: text, audio_url: null, definition_cn: null, ...extra };
}

test('one missing form is still teachable, including on a lookup from a saved form', async () => {
  const [family] = await lookupFamilies(' WENT ');
  const all = new Set(familyRows(family).map(row => row.text));
  assert.deepEqual([...all], ['go', 'goes', 'went', 'gone', 'going']);
  const known = new Set(['go', 'goes', 'gone', 'going']);
  assert.deepEqual(planForms(family, all, known, 'went'), ['went']);
  assert.deepEqual(planForms(family, all, known, 'go'), ['went']);
  assert.deepEqual(planForms(family, all, all, 'went'), []);
  assert.deepEqual(planForms(family, new Set(['go', 'gone', 'went']), new Set(), 'GONE'), ['gone', 'go', 'went']);
});

test('same-spelling roles survive display and are practised only once', async () => {
  for (const input of ['cut', 'read']) {
    const [family] = await lookupFamilies(input);
    const forms = familyRows(family);
    assert.deepEqual(forms[0].roles, ['base', 'past', 'participle']);
    assert.equal(rolesOf(family, input, true), '原形 · 过去式 · 过去分词');
    assert.equal(forms.length, 3);
  }
  const [run] = await lookupFamilies('running');
  assert.equal(rolesOf(run, 'run', false), 'Base · Past participle');
  const [be] = await lookupFamilies('were');
  assert.deepEqual(familyRows(be).map(f => f.text), ['be', 'am', 'is', 'are', 'was', 'were', 'been', 'being']);
});

test('entry offers distinct readings and never treats arbitrary phrases as comparisons', async () => {
  assert.deepEqual((await lookupFamilies('saw')).map(f => f.headword), ['see', 'saw']);
  assert.deepEqual((await lookupFamilies('better', well)).map(f => f.headword), ['well', 'good']);
  assert.deepEqual((await lookupFamilies('leaves')).map(f => f.headword), ['leave', 'leaf']);
  assert.deepEqual((await lookupFamilies('books')).map(f => f.kind), ['verb', 'noun']);
  assert.deepEqual((await lookupFamilies('goes')).map(f => f.kind), ['verb']);
  assert.deepEqual(await lookupFamilies('book', undefined, true), []);
  const [beautiful] = await lookupFamilies(' MORE     beautiful ');
  assert.deepEqual(familyRows(beautiful).map(row => row.text), ['beautiful', 'more beautiful', 'most beautiful']);
  for (const input of ['more better', 'more bikes', 'take off', 'most beautiful day', 'cyclling', 'happyer', '中文', '']) {
    assert.deepEqual(await lookupFamilies(input), [], input);
  }
});

test('inventory excludes deleted and non-English words and retains the selected sense on reload', async () => {
  const saved = resolveManualMeanings([
    { partOfSpeech: familyPart.adjective, meaningZh: '更健康的', wordFamily: well },
    { partOfSpeech: familyPart.adjective, meaningZh: '更好的', wordFamily: good },
    { partOfSpeech: familyPart.adjective, meaningZh: '更合适的', wordFamily: good },
  ])!;
  const better = word('Better', JSON.parse(JSON.stringify(saved)));
  const words = [better, word('WENT', { language: 'en-US' }), word('go', { deleted: true }), word('read', { language: 'fr' })];
  assert.deepEqual([...familyInventory(words).keys()], ['better', 'went']);
  assert.deepEqual(savedFamily(better), well);
  const testWord = forFamilyTest(better, good);
  assert.deepEqual(savedFamily(testWord), good);
  assert.equal(testWord.definition_cn, '更好的');
  assert.equal(testWord.id, better.id);
  assert.equal(better.definition_cn, '更健康的');
  assert.equal(forFamilyTest(better, well), better);
  assert.equal(familyMatches(better, go), false);
  assert.equal(familyMatches(better, good), true);
  assert.deepEqual(groupSavedFamilies(words).map(g => [g.family.headword, g.members.length]), [['good', 1], ['well', 1]]);
  const [noun] = await lookupFamilies('child', { kind: 'noun', headword: 'child' });
  assert.deepEqual(familyRows(noun).map(row => row.text), ['child', 'children']);
});

test('legacy inference is read-only, ordered by grammar and honours explicit roots and parts of speech', async () => {
  const words = [word('went', resolveManualMeanings([{ partOfSpeech: 'v.', meaningZh: '去了', wordFamily: go }])!),
    word('going'), word('go'), word('goes'), word('gone'), word('better'), word('saw'), word('tallest'), word('taller'),
    word('rose', { meaning_options: [{ key: 'n', partOfSpeech: 'n.', meaningZh: '玫瑰' }] }), word('cat'), word('cats')];
  const original = JSON.stringify(words);
  const index = await inferLibraryFamilies(words);
  assert.equal(JSON.stringify(words), original);
  for (const key of ['went', 'better', 'saw', 'rose']) assert.equal(index.inferred.has(key), false);
  const groups = groupSavedFamilies(words, index);
  assert.deepEqual(groups.map(g => g.members.map(w => w.text)), [
    ['cat', 'cats'], ['go', 'goes', 'went', 'gone', 'going'], ['taller', 'tallest'],
  ]);
  assert.deepEqual(groupSavedFamilies(words.filter(w => w.text === 'went'), index)[0].members, [words[0]]);
  assert.equal((await inferLibraryFamilies(words, () => true)).inferred.size, 0);
});

test('modal pairs have no fabricated third-person or participle forms and function words are not nouns', async () => {
  for (const [base, related] of [['can', 'could'], ['will', 'would'], ['shall', 'should'], ['may', 'might']]) {
    for (const input of [base, related]) {
      const [family] = await lookupFamilies(input, undefined, true);
      assert.equal(family.headword, base);
      assert.deepEqual(family.forms, [{ role: 'modal', text: base }, { role: 'modalPast', text: related }]);
    }
  }
  for (const input of ['as', 'his', 'its', 'us', 'these', 'hers', 'always', 'sometimes', 'perhaps', 'physics']) {
    assert.deepEqual(await lookupFamilies(input), [], input);
  }
});
