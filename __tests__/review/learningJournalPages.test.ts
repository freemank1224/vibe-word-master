import test from 'node:test';
import assert from 'node:assert/strict';
import {
  acknowledgeLearningReplay, markLearningWordSynced, pendingLearningEvents, persistLearningAttempt,
  readLearningJournal, recordLearningRound, type LearningStorage,
} from '../../services/learningRecordStore.ts';
import { emptyLearningPatch, projectLearningEvents } from '../../services/learningReplay.ts';
import type { WordEntry } from '../../types.ts';

const now = Date.UTC(2026, 11, 13, 12);
const word = (id = 'a'): WordEntry => ({
  id, text: id, timestamp: now, sessionId: 's', ...emptyLearningPatch(),
  phonetic: null, audio_url: null, definition_cn: null, definition_en: null,
});
const wrong = (wordId: string) => ({ wordId, status: 'incorrect' as const, hintUsed: false, hadMistake: false });
const answer = (storage: LearningStorage, id: string, at = now, w = word()) =>
  persistLearningAttempt('u', w, wrong(w.id), id, at, storage);
function fixture() {
  const data = new Map<string, string>();
  const writes: number[] = [];
  let full = false;
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem(key: string, value: string) {
      if (full) throw new Error('Quota exceeded');
      data.set(key, value);
      writes.push(value.length);
    },
  };
  return { data, writes, storage, reload: () => ({ ...storage }), setFull: (value: boolean) => { full = value; } };
}

test('a long V2 history remains byte-for-byte intact through append, acknowledgement and reload', () => {
  const f = fixture();
  const source = fixture();
  answer(source.storage, 'old');
  const legacy = readLearningJournal('u', source.storage);
  for (let i = 1; i <= 1000; i++) {
    const id = 'past-' + i;
    legacy.events[id] = { pending: false, event: { ...legacy.events.old.event, event_id: id, occurred_at: now - i } };
  }
  legacy.words.a.patch = projectLearningEvents(legacy.bases.a, Object.values(legacy.events).map(e => e.event));
  const raw = JSON.stringify(legacy);
  const key = 'vibe_learning_v1:u';
  f.data.set(key, raw);
  assert.equal(answer(f.storage, 'recent', now + 1).error_count, 1002);
  markLearningWordSynced('u', 'a', 'old', f.storage);
  assert.deepEqual(pendingLearningEvents('u', f.reload()).map(e => e.event_id), ['recent']);
  assert.equal(f.data.get(key), raw);
  assert.equal(f.writes.length, 2);
  assert.ok(f.writes.every(n => n < 2000), 'small edits must not rewrite the large legacy journal');
  assert.deepEqual(readLearningJournal('u', f.storage), readLearningJournal('u', f.reload()));
});

test('multiple sealed pages retain out-of-order answers and retries with bounded writes', () => {
  const f = fixture();
  for (let i = 0; i < 360; i++) answer(f.storage, 'event-' + i, now + (i % 7 === 0 ? i - 5 : i));
  assert.ok(f.data.size >= 3);
  assert.equal(f.writes.length, 360);
  assert.ok(Math.max(...f.writes) < 26 * 1024);
  const snapshot = readLearningJournal('u', f.storage);
  assert.equal(snapshot.words.a.patch.error_count, 360);
  assert.deepEqual(readLearningJournal('u', f.reload()), snapshot);
  answer(f.storage, 'event-1', now + 1);
  assert.equal(f.writes.length, 360, 'a duplicate needs no durable write');
  const ack = Object.values(snapshot.events).map(item => item.event).slice(0, 350);
  acknowledgeLearningReplay('u', { word_id: 'a', events: ack, base: snapshot.bases.a, revision: 350 }, f.storage);
  assert.equal(pendingLearningEvents('u', f.reload()).length, 10);
  assert.equal(readLearningJournal('u', f.reload()).words.a.revision, 350);
  assert.deepEqual(readLearningJournal('u', f.reload()), readLearningJournal('u', f.storage));
});

test('a large round is atomic, quota failures do not leave phantom answers or acknowledgements', () => {
  const f = fixture();
  const words = Array.from({ length: 150 }, (_, i) => word('id-' + i));
  const round = () => recordLearningRound('u', 'r', now, words.map(w => wrong(w.id)), words, f.storage);
  round();
  assert.equal(f.writes.length, 1);
  const prior = readLearningJournal('u', f.reload());
  f.setFull(true);
  assert.throws(() => answer(f.storage, 'failed'), /Quota/);
  assert.throws(() => markLearningWordSynced('u', 'id-1', 'r:id-1', f.storage), /Quota/);
  assert.deepEqual(readLearningJournal('u', f.storage), prior);
  f.setFull(false);
  assert.equal(answer(f.storage, 'failed').error_count, 1);
  assert.equal(f.data.size, 2);
  round();
  assert.equal(f.writes.length, 2);
  assert.equal(pendingLearningEvents('u', f.reload()).length, 151);
  assert.deepEqual(readLearningJournal('u', f.reload()), readLearningJournal('u', f.storage));
});

test('cache refreshes across readers, account changes, corruption, and storage clears', () => {
  const f = fixture();
  const second = f.reload();
  const updated = answer(f.storage, 'first');
  updated.review_state!.lapses = 987;
  const copy = readLearningJournal('u', f.storage);
  copy.events.first.pending = false;
  pendingLearningEvents('u', f.storage)[0].event_id = 'bad';
  assert.equal(pendingLearningEvents('u', f.storage)[0].event_id, 'first');
  assert.notEqual(readLearningJournal('u', f.storage).words.a.patch.review_state!.lapses, 987);
  assert.equal(answer(second, 'second', now + 1).error_count, 2);
  assert.equal(answer(f.storage, 'third', now + 2).error_count, 3);
  assert.equal(pendingLearningEvents('other', f.storage).length, 0);
  assert.equal(pendingLearningEvents('u', f.storage).length, 3);
  assert.equal(f.data.has('vibe_learning_v1:u'), false);
  f.data.set('vibe_learning_v3:0:u', '{');
  assert.throws(() => answer(f.storage, 'fourth'));
  assert.equal(f.data.get('vibe_learning_v3:0:u'), '{');
  f.data.clear();
  assert.equal(answer(f.storage, 'fresh').error_count, 1);
});

test('a corrupt continuation cannot hide an error or be overwritten by a new answer', () => {
  const f = fixture();
  f.data.set('vibe_learning_v1:u', JSON.stringify({ version: 1, words: {}, rounds: {} }));
  answer(f.storage, 'initial');
  const tail = [...f.data.keys()][1];
  const page = JSON.parse(f.data.get(tail)!);
  page.delta.events.missing = null;
  f.data.set(tail, JSON.stringify(page));
  assert.throws(() => answer(f.storage, 'next'), /缺少已确认事件/);
  assert.equal(f.writes.length, 1);
  assert.throws(() => readLearningJournal('u', f.reload()));
});

test('an older tab echoing the same cloud events cannot create duplicates or hide conflicts', () => {
  const f = fixture();
  answer(f.storage, 'shared');
  const legacy = readLearningJournal('u', f.storage);
  legacy.words.a.pending = legacy.events.shared.pending = false;
  legacy.words.a.revision = 1;
  const key = 'vibe_learning_v1:u';
  f.data.set(key, JSON.stringify(legacy));
  const cold = f.reload();
  assert.equal(pendingLearningEvents('u', cold).length, 0);
  assert.equal(answer(cold, 'new', now + 1).error_count, 2);
  assert.equal(f.data.get(key), JSON.stringify(legacy));
  legacy.events.shared.event.outcome = 'independent';
  f.data.set(key, JSON.stringify(legacy));
  assert.throws(() => readLearningJournal('u', f.reload()), /不同内容/);
});
