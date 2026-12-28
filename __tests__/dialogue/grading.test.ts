import assert from 'node:assert/strict';
import test from 'node:test';
import type { DialogueTarget } from '../../features/dialogue/types.ts';
import { canonical, clozeIssue, dictationMismatch, distributeWords, isExpansion } from '../../features/dialogue/grading.ts';

const bus: DialogueTarget = {
  lemma: 'take', answer: 'taken', role: 'participle', sense: '乘坐', wordId: 'take',
  forms: ['take', 'takes', 'taking', 'took', 'taken'], past: 'took', participle: 'taken',
};
const words = ['Sorry,', 'I’ve', 'never', 'taken', 'this', 'bus', 'before.'];

test('cloze requires only the requested form, despite a plausible synonym', () => {
  assert.equal(clozeIssue(bus, '  ＴＡＫＥＮ！ '), '');
  for (const value of ['ridden', 't aken', 'taken already', 'taken这个', '未taken']) {
    assert.equal(clozeIssue(bus, value), 'check_spelling_or_instruction');
  }
});

test('confusing past and participle is distinguished from other form errors', () => {
  assert.equal(clozeIssue(bus, 'TOOK'), 'past_for_participle');
  assert.equal(clozeIssue({ ...bus, role: 'past', answer: 'took' }, 'taken'), 'participle_for_past');
  for (const value of ['take', 'takes', 'taking']) assert.equal(clozeIssue(bus, value), 'verb_form');
  assert.equal(clozeIssue({ ...bus, lemma: 'bus', forms: ['bus', 'buses'], answer: 'buses', role: 'plural' }, 'bus'), 'word_form');
});

test('dictation ignores case and punctuation while preserving negatives and ambiguous contractions', () => {
  assert.equal(canonical("I can’t go, I WON'T."), 'i can not go i will not');
  assert.notEqual(canonical('I can go.'), canonical('I cannot go.'));
  assert.notEqual(canonical("He’s taken it."), canonical('He is taken it.'));
  assert.notEqual(canonical("We’re here."), canonical('Were here.'));
  assert.equal(dictationMismatch(['sorry', "I've", 'NEVER', 'taken', 'this', 'bus', 'before'], words), null);
});

test('all slots are checked, detecting omissions, extra words, swaps, and spelling', () => {
  const changed = (replacement: string) => dictationMismatch(words.map((word, i) => i === 4 ? replacement : word), words);
  assert.deepEqual(changed(''), { index: 4, issue: 'missing_word' });
  assert.deepEqual(changed('this blue'), { index: 4, issue: 'extra_word' });
  assert.deepEqual(changed('these'), { index: 4, issue: 'transcription_mismatch' });
  assert.deepEqual(dictationMismatch(['I', 'see', 'it'], ['I', 'it', 'see']), { index: 1, issue: 'transcription_mismatch' });
});

test('pasting or typing a full form can occupy one contracted slot and vice versa', () => {
  assert.ok(isExpansion('I have', 'I’ve'));
  assert.ok(!isExpansion('I had', 'I’ve'));
  const pasted = distributeWords('Sorry I have never taken this bus before', words);
  assert.deepEqual(pasted, ['Sorry', 'I have', 'never', 'taken', 'this', 'bus', 'before']);
  assert.equal(dictationMismatch(pasted!, words), null);
  assert.deepEqual(distributeWords('We’re in town.', ['We', 'are', 'in', 'town.']), ['we', 'are', 'in', 'town.']);
  assert.equal(distributeWords('I’ve never taken this bus before today', words.slice(1)), null);
  assert.deepEqual(distributeWords('I had', ['I', 'have']), ['I', 'had']);
});
