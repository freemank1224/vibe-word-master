import assert from 'node:assert/strict';
import test from 'node:test';
import type { WordEntry } from '../../types.ts';
import {
  getManualMeaningIssue,
  manualMeaningDrafts,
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
