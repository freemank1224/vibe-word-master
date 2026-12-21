import test from 'node:test';
import assert from 'node:assert/strict';
import { randomTestQueue, testAudioSignature } from '../../services/testPreparation.ts';
import type { WordEntry } from '../../types.ts';

const bank: WordEntry = {
  id: 'a', text: 'bank', timestamp: 1, sessionId: 'session', correct: false, tested: false,
  error_count: 0, best_time_ms: null, last_tested: null, phonetic: null, audio_url: null,
  definition_cn: null, definition_en: null,
};
const river = { ...bank, id: 'b', text: 'river' };
const other = { ...bank, id: 'c', text: 'cloud' };

test('a random subset keeps its order and uses the latest recording for the same word ID', () => {
  const current = [river, bank];
  const repaired = { ...bank, audio_url: 'https://example.org/bank.mp3' };
  const refreshed = randomTestQueue(current, [repaired, other, river], 2);
  assert.deepEqual(refreshed, [river, repaired]);
  assert.notEqual(testAudioSignature(refreshed), testAudioSignature(current));
  assert.equal(current[1].audio_url, null);
});

test('replacing a recording, spelling or language invalidates a prepared selection', () => {
  const saved = { ...bank, audio_url: 'https://example.org/first.mp3' };
  const original = testAudioSignature([saved, river]);
  for (const change of [{ audio_url: 'https://example.org/new.mp3' }, { text: 'banks' }, { language: 'de' }]) {
    assert.notEqual(testAudioSignature([{ ...saved, ...change }, river]), original);
  }
});

test('smart reordering, image and definition updates preserve audio preparation', () => {
  const latest = { ...bank, image_url: 'https://example.org/bank.jpg', definition_cn: '银行', language: 'en' };
  assert.equal(testAudioSignature([bank, river]), testAudioSignature([river, latest]));
});

test('changing the selection size or removing a selected word requires a new valid draw', () => {
  const current = [river, bank];
  assert.equal(randomTestQueue(current, [bank, other, river], 1).length, 1);
  const next = randomTestQueue(current, [other, bank], 2);
  assert.deepEqual(next.map(word => word.id).sort(), [bank.id, other.id]);
  assert.notEqual(testAudioSignature(next), testAudioSignature(current));
});
