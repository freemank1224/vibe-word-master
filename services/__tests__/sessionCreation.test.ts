import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSessionIdentity, saveNewSession } from '../sessionCreation.ts';
import type { InputSession, WordEntry } from '../../types.ts';

const input = [
  { tempId: 'draft-1', text: 'went', imageBase64: 'ignored', meaning_options: [
    { key: 'v', meaningZh: '去了', wordFamily: { kind: 'verb' as const, headword: 'go' } },
  ] },
  { tempId: 'draft-2', text: 'better' },
];

function fixture() {
  const identity = createSessionIdentity('alice');
  const draft = identity.prepare(input);
  const sessions = new Set<string>();
  const saved = new Map<string, WordEntry>();
  const calls: string[] = [];
  const io = {
    async existingTexts(texts: string[]) {
      calls.push('texts');
      return [...saved.values()].filter(w => texts.includes(w.text) && !w.deleted).map(w => w.text);
    },
    async insertSession(s: InputSession) {
      calls.push('session');
      assert.ok(!sessions.has(s.id));
      sessions.add(s.id);
      return 'created' as const;
    },
    async existingIds(ids: string[]) {
      calls.push('ids');
      return ids.filter(id => saved.has(id));
    },
    async insertWords(words: WordEntry[]) {
      calls.push('words');
      for (const word of words) {
        assert.ok(sessions.has(word.sessionId));
        assert.ok(!saved.has(word.id));
        saved.set(word.id, structuredClone(word));
      }
      return words;
    },
  };
  return { identity, draft, sessions, saved, calls, io };
}

test('session and word IDs survive a retry and a reordered draft without saving image tasks', () => {
  const { identity, draft } = fixture();
  const retry = identity.prepare([...input].reverse());
  assert.equal(retry.session.id, draft.session.id);
  assert.equal(retry.words[1].id, draft.words[0].id);
  assert.notEqual(createSessionIdentity('alice').prepare(input).session.id, draft.session.id);
  assert.equal('imageBase64' in draft.words[0], false);
  assert.deepEqual(draft.words[0].meaning_options, input[0].meaning_options);
  assert.ok(draft.words.every(word => word.addWordsEntry === true && word.planetManual === true));
  assert.ok(retry.words.every(word => word.addWordsEntry === true));
});

test('planned drills remain manual but never become Add Words credits on queued retry', async () => {
  const { io, saved } = fixture();
  const identity = createSessionIdentity('alice', false);
  const queued = JSON.parse(JSON.stringify(identity.prepare(input)));
  await saveNewSession(queued, false, io);
  assert.equal(saved.size, input.length);
  for (const word of saved.values()) {
    assert.equal(word.planetManual, true);
    assert.equal(word.addWordsEntry, false);
  }
  assert.ok(identity.prepare(input).words.every(word => word.addWordsEntry === false));
});

test('response lost after session insert reuses the pending IDs and completes just once', async () => {
  const { draft, io, saved, sessions, calls } = fixture();
  await assert.rejects(saveNewSession(draft, false, {
    ...io,
    async insertSession(s) { await io.insertSession(s); throw new Error('lost response'); },
  }), /lost response/);
  const queued = structuredClone(draft);
  await saveNewSession(queued, sessions.has(queued.session.id), io);
  await saveNewSession(queued, true, io);
  assert.deepEqual([...sessions], [draft.session.id]);
  assert.deepEqual([...saved.keys()], draft.words.map(w => w.id));
  assert.ok([...saved.values()].every(word => word.addWordsEntry === true));
  assert.equal(calls.filter(c => c === 'words').length, 1);
});

test('response lost after writing words never replays updates over edits, progress or deletions', async () => {
  const { draft, io, calls, sessions, saved } = fixture();
  await assert.rejects(saveNewSession(draft, false, {
    ...io,
    async insertWords(words) { await io.insertWords(words); throw new Error('lost response'); },
  }), /lost response/);
  Object.assign(saved.get(draft.words[0].id)!, { definition_cn: '更新', score: 5, image_asset_id: 'new' });
  saved.get(draft.words[1].id)!.deleted = true;
  const before = structuredClone(saved);
  calls.length = 0;
  const replay = await saveNewSession(structuredClone(draft), sessions.has(draft.session.id), io);
  assert.deepEqual(replay, []);
  assert.deepEqual(calls, ['ids']);
  assert.deepEqual(saved, before);
});

test('partially uploaded words resume without re-inserting already accepted IDs', async () => {
  const { draft, io, sessions, saved } = fixture();
  sessions.add(draft.session.id);
  saved.set(draft.words[0].id, { ...draft.words[0], phonetic: '/went/' });
  const replay = await saveNewSession(draft, true, io);
  assert.deepEqual(replay.map(w => w.id), [draft.words[1].id]);
  assert.equal(saved.size, 2);
  assert.equal(saved.get(draft.words[0].id)?.phonetic, '/went/');
});

test('existing words are excluded from both the cloud payload and subsequent local fallback', async () => {
  const { draft, io, saved, sessions } = fixture();
  saved.set('older-id', { ...draft.words[0], id: 'older-id', sessionId: 'older' });
  await assert.rejects(saveNewSession(draft, false, {
    ...io, async insertWords() { throw new Error('offline'); },
  }), /offline/);
  assert.deepEqual(draft.words.map(w => w.text), ['better']);
  assert.equal(draft.session.wordCount, 1);
  await saveNewSession(structuredClone(draft), sessions.has(draft.session.id), io);
  assert.equal(saved.size, 2);
});

test('a repeated online save with all words present creates no empty session', async () => {
  const { draft, identity, io, sessions, saved } = fixture();
  await saveNewSession(draft, false, io);
  await saveNewSession(identity.prepare(input), false, io);
  assert.equal(sessions.size, 1);
  assert.equal(saved.size, 2);
});

test('dedup failure, mixed batches and legacy sessions cause no creation writes', async () => {
  const { draft, io, calls } = fixture();
  await assert.rejects(saveNewSession(draft, false, {
    ...io, async existingTexts() { throw new Error('offline'); },
  }), /offline/);
  assert.equal(draft.words.length, 2);
  const mixed = structuredClone(draft);
  mixed.words[0].sessionId = 'other';
  await assert.rejects(saveNewSession(mixed, false, io), /不匹配/);
  delete draft.session.pendingCreate;
  await assert.rejects(saveNewSession(draft, false, io), /不匹配/);
  assert.deepEqual(calls, []);
});

test('concurrent creation of the same batch rechecks its IDs before writing', async () => {
  const { draft, io, sessions, saved } = fixture();
  const result = await saveNewSession(draft, false, {
    ...io,
    async insertSession(batch) {
      sessions.add(batch.id);
      saved.set(draft.words[0].id, { ...draft.words[0], score: 9 });
      return 'existing';
    },
  });
  assert.deepEqual(result.map(w => w.id), [draft.words[1].id]);
  assert.equal(saved.get(draft.words[0].id)?.score, 9);
});

test('a word insert collision is acknowledged only when every reserved ID exists in the batch', async () => {
  for (const complete of [false, true]) {
    const { draft, io } = fixture();
    const result = saveNewSession(draft, false, {
      ...io,
      async insertWords(words) {
        await io.insertWords(complete ? words : words.slice(0, 1));
        throw Object.assign(new Error('collision'), { code: '23505' });
      },
    });
    if (complete) assert.deepEqual(await result, []);
    else await assert.rejects(result, /collision/);
  }
});
