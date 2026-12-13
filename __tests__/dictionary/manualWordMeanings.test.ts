import assert from 'node:assert/strict';
import test from 'node:test';
import type { WordEntry } from '../../types.ts';
import {
  getManualMeaningIssue,
  lookupMeaningFamilies,
  manualFamilyChoices,
  manualMeaningDrafts,
  requiresMeaningOptions,
  resolveManualMeanings,
} from '../../services/manualWordMeanings.ts';
import { mapCloudWord, newWordRow } from '../../services/sessionSyncModel.ts';

test('a single personal word retains its primary and additional meanings after a cloud round trip', () => {
  const meanings = resolveManualMeanings([
    { partOfSpeech: 'n.', meaningZh: ' 银行 ' },
    { partOfSpeech: 'noun', meaningZh: '河岸' },
    { partOfSpeech: 'v.', meaningZh: '存钱' },
  ]);
  assert.ok(meanings);
  const word: WordEntry = {
    id: 'word', text: 'bank', timestamp: 1, sessionId: 'session', correct: false, tested: false,
    error_count: 0, best_time_ms: null, last_tested: null, phonetic: null, audio_url: null,
    definition_en: null, ...meanings,
  };
  const saved = mapCloudWord(newWordRow('owner', word.sessionId, word));
  assert.equal(saved.definition_cn, '银行');
  assert.equal(saved.selected_meaning_key, 'n.::银行');
  assert.deepEqual(saved.meaning_options?.map(({ partOfSpeech, meaningZh }) => [partOfSpeech, meaningZh]), [
    ['n.', '银行'], ['n.', '河岸'], ['v.', '存钱'],
  ]);
});

test('editing opens with the selected meaning and retains unchanged parts of speech and metadata', () => {
  const bank = { key: 'older-key', meaningZh: '银行', partOfSpeech: 'noun', definitionEn: 'financial institution', sourceProvider: 'dictionary' };
  const riverbank = { key: 'n.::河岸', meaningZh: '河岸', partOfSpeech: 'n.', sourceProvider: 'user' };
  const word = { definition_cn: '河岸', selected_meaning_key: riverbank.key, meaning_options: [bank, riverbank] };
  const drafts = manualMeaningDrafts(word);
  assert.deepEqual(drafts, [
    { partOfSpeech: 'n.', meaningZh: '河岸', originalKey: riverbank.key },
    { partOfSpeech: 'n.', meaningZh: '银行', originalKey: bank.key },
  ]);
  const updated = resolveManualMeanings([drafts[1], drafts[0], { partOfSpeech: 'v.', meaningZh: '存钱' }], word);
  assert.equal(updated?.definition_cn, '银行');
  assert.equal(updated?.selected_meaning_key, bank.key);
  assert.deepEqual(updated?.meaning_options.slice(0, 2), [bank, riverbank]);
});

test('legacy Chinese without a part of speech remains valid until its content changes', () => {
  const legacy = { definition_cn: '剑齿虎', meaning_options: [{ key: 'bad', meaningZh: 'sabertooth' }] };
  const drafts = manualMeaningDrafts(legacy);
  assert.deepEqual(drafts, [{ partOfSpeech: '', meaningZh: '剑齿虎' }]);
  assert.equal(resolveManualMeanings([...drafts, { partOfSpeech: 'n.', meaningZh: '剑齿动物' }], legacy)?.definition_cn, '剑齿虎');
  assert.deepEqual(getManualMeaningIssue([{ ...drafts[0], meaningZh: '剑齿猫' }], drafts),
    { index: 0, field: 'partOfSpeech', kind: 'partOfSpeech' });
});

test('invalid and duplicate pages identify the field the learner must correct', () => {
  const noun = { partOfSpeech: 'n.', meaningZh: '银行' };
  assert.deepEqual(getManualMeaningIssue([noun, { partOfSpeech: 'v.', meaningZh: 'bank' }]),
    { index: 1, field: 'meaningZh', kind: 'meaningZh' });
  assert.deepEqual(getManualMeaningIssue([noun, { partOfSpeech: 'Noun', meaningZh: ' 银行 ' }]),
    { index: 1, field: 'meaningZh', kind: 'duplicate' });
  assert.equal(resolveManualMeanings([noun, noun]), null);
  assert.equal(getManualMeaningIssue([noun, { partOfSpeech: 'v.', meaningZh: '银行' }]), null);
});

test('a confirmed word family round-trips as a small reference on its own meaning', () => {
  const family = { kind: 'verb' as const, headword: 'go' };
  const richFamily = { ...family, forms: [{ role: 'past', text: 'went' }] };
  const result = resolveManualMeanings([
    { partOfSpeech: 'v.', meaningZh: '去', wordFamily: richFamily },
    { partOfSpeech: 'n.', meaningZh: '机会' },
  ]);
  assert.ok(result);
  assert.deepEqual(result.meaning_options[0].wordFamily, family);
  assert.ok(!('wordFamily' in result.meaning_options[1]));
  const word: WordEntry = {
    id: 'word', text: 'go', timestamp: 1, sessionId: 'session', correct: false, tested: false,
    error_count: 0, best_time_ms: null, last_tested: null, phonetic: null, audio_url: null,
    definition_en: null, ...result,
  };
  const saved = mapCloudWord(JSON.parse(JSON.stringify(newWordRow('owner', word.sessionId, word))));
  assert.deepEqual(manualMeaningDrafts(saved), [
    { partOfSpeech: 'v.', meaningZh: '去', originalKey: 'v.::去', wordFamily: family },
    { partOfSpeech: 'n.', meaningZh: '机会', originalKey: 'n.::机会' },
  ]);
});

test('editing and reordering keep distinct roots per sense, and deletion removes only its link', () => {
  const see = { kind: 'verb' as const, headword: 'see' };
  const saw = { kind: 'noun' as const, headword: 'saw' };
  const original = resolveManualMeanings([
    { partOfSpeech: 'v.', meaningZh: '看见', wordFamily: see },
    { partOfSpeech: 'n.', meaningZh: '锯子', wordFamily: saw },
    { partOfSpeech: 'v.', meaningZh: '锯开' },
  ])!;
  const [verb, noun, plain] = manualMeaningDrafts(original);
  const edited = resolveManualMeanings([noun, { ...verb, meaningZh: '看到' }, plain], original)!;
  assert.equal(edited.selected_meaning_key, noun.originalKey);
  assert.deepEqual(edited.meaning_options.map(page => page.wordFamily), [saw, see, undefined]);
  const removed = resolveManualMeanings(manualMeaningDrafts(edited).slice(1), edited)!;
  assert.deepEqual(removed.meaning_options.map(page => page.wordFamily), [see, undefined]);
  assert.equal(removed.definition_cn, '看到');
});

test('family links survive compatible POS edits only, including auxiliary verbs', () => {
  for (const [kind, initial, compatible, incompatible] of [
    ['verb', 'v.', 'auxiliary', 'n.'],
    ['adjective', 'adj.', 'Adjective', 'adv.'],
    ['noun', 'n.', '名词', 'v.'],
  ] as const) {
    const family = { kind, headword: 'test' };
    const original = resolveManualMeanings([{ partOfSpeech: initial, meaningZh: '测试', wordFamily: family }])!;
    const [draft] = manualMeaningDrafts(original);
    const saved = resolveManualMeanings([{ ...draft, partOfSpeech: compatible }], original)!;
    assert.deepEqual(saved.meaning_options[0].wordFamily, family);
    const detached = resolveManualMeanings([{ ...draft, partOfSpeech: incompatible }], original)!;
    assert.ok(!('wordFamily' in detached.meaning_options[0]));
    assert.deepEqual(original.meaning_options[0].wordFamily, family);
  }
});

test('the legacy schema fallback never discards even a single confirmed relationship', () => {
  const single = { key: 'v.::走', partOfSpeech: 'v.', meaningZh: '走' };
  assert.equal(requiresMeaningOptions(null), false);
  assert.equal(requiresMeaningOptions([single]), false);
  assert.equal(requiresMeaningOptions([{ ...single, wordFamily: { kind: 'verb', headword: 'go' } }]), true);
  assert.equal(requiresMeaningOptions([single, { ...single, key: 'v.::去', meaningZh: '去' }]), true);
});

test('each adjective sense can select a different root and neither is assigned by lookup', async () => {
  const original = resolveManualMeanings([
    { partOfSpeech: 'adj.', meaningZh: '更好的' },
    { partOfSpeech: 'adj.', meaningZh: '身体好转的' },
  ])!;
  const [quality, health] = manualMeaningDrafts(original);
  const families = await lookupMeaningFamilies('better', quality.partOfSpeech);
  const { selected, choices } = manualFamilyChoices(quality, families);
  assert.equal(selected, undefined);
  assert.deepEqual(choices.map(f => f.headword), ['good', 'well']);
  assert.deepEqual(manualFamilyChoices({ ...health, partOfSpeech: 'adv.' }, families).choices, []);
  const edited = resolveManualMeanings([
    { ...health, wordFamily: choices[1] },
    { ...quality, wordFamily: choices[0] },
  ], original)!;
  assert.equal(edited.selected_meaning_key, health.originalKey);
  assert.deepEqual(edited.meaning_options.map(page => page.wordFamily), [
    { kind: 'adjective', headword: 'well' }, { kind: 'adjective', headword: 'good' },
  ]);
  const [first, second] = manualMeaningDrafts(edited);
  assert.equal(manualFamilyChoices(first, families).choices[0].headword, 'well');
  assert.equal(manualFamilyChoices(second, families).choices[0].headword, 'good');
  const changed = resolveManualMeanings([{ ...first, wordFamily: choices[0] }, second], edited)!;
  assert.equal(changed.meaning_options[0].wordFamily?.headword, 'good');
  assert.equal(changed.selected_meaning_key, health.originalKey);
});

test('an unavailable lookup keeps saved links, and explicit unlink only clears the chosen sense', () => {
  const family = { kind: 'verb' as const, headword: 'see' };
  const original = { selected_meaning_key: 'previous', meaning_options: [
    { key: 'previous', partOfSpeech: 'verb', meaningZh: '看见', definitionEn: 'perceive', wordFamily: family },
    { key: 'other', partOfSpeech: 'v.', meaningZh: '看望', wordFamily: family },
  ] };
  const [first, other] = manualMeaningDrafts(original);
  assert.deepEqual(manualFamilyChoices(first, []), { selected: family, choices: [{ ...family, forms: [] }] });
  assert.deepEqual(resolveManualMeanings([{ ...first, meaningZh: '看到' }, other], original)?.meaning_options[0].wordFamily, family);
  const detached = resolveManualMeanings([{ ...first, wordFamily: null }, other], original)!;
  assert.deepEqual(detached.meaning_options[0], {
    key: 'previous', partOfSpeech: 'verb', meaningZh: '看见', definitionEn: 'perceive',
  });
  assert.equal(detached.selected_meaning_key, 'previous');
  assert.deepEqual(detached.meaning_options[1], original.meaning_options[1]);
  assert.equal(manualMeaningDrafts(detached)[0].wordFamily, undefined);
  assert.deepEqual(original.meaning_options[0].wordFamily, family);
});

test('manual lookup offers only compatible roots including auxiliary verbs and singular nouns', async () => {
  for (const [word, partOfSpeech, roots] of [
    ['is', 'aux.', ['be']], ['book', 'n.', ['book']], ['books', 'n.', ['book']], ['saw', 'v.', ['see', 'saw']],
  ] as const) {
    const draft = { partOfSpeech, meaningZh: '释义' };
    const families = await lookupMeaningFamilies(word, partOfSpeech);
    const { selected, choices } = manualFamilyChoices(draft, families);
    assert.equal(selected, undefined);
    assert.deepEqual(choices.map(choice => choice.headword), roots);
    assert.ok(choices.every(choice => choice.forms.some(form => form.text === word)));
  }
});
