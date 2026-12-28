import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSessionIdentity } from '../sessionCreation.ts';
import { mapCloudWord, newWordRow, sessionWordContentKey, wordMetadata } from '../sessionSyncModel.ts';
import { insertionOrigin, insertWithOriginFallback } from '../wordOrigin.ts';

test('manual Add Words provenance survives sync and is never part of a metadata update or conflict', () => {
  const created = createSessionIdentity('a').prepare([{ tempId: '1', text: 'take' }]).words[0];
  const inserted = newWordRow('a', created.sessionId, created);
  assert.equal(inserted.add_words_entry, true);
  assert.equal(inserted.planet_manual, true);
  const fromCloud = mapCloudWord({ ...inserted, tags: ['Custom', 'CET4'] });
  assert.equal(fromCloud.addWordsEntry, true);
  assert.equal(fromCloud.planetManual, true);
  assert.equal(newWordRow('a', created.sessionId, fromCloud).add_words_entry, true);
  const metadata = wordMetadata(fromCloud);
  assert.equal('planet_manual' in metadata, false);
  assert.equal('add_words_entry' in metadata, false);
  assert.equal(sessionWordContentKey(fromCloud), sessionWordContentKey({ ...fromCloud, addWordsEntry: false }));
});

test('legacy manual, edits, planned forms and library words remain ineligible even after retagging', () => {
  const base = createSessionIdentity('a', false).prepare([{ tempId: '1', text: 'take' }]).words[0];
  for (const source of [
    { planet_manual: true }, { planet_manual: true, add_words_entry: false },
    { planet_manual: false }, {}, { planet_manual: false, add_words_entry: true },
    { planet_manual: true, add_words_entry: 'true' },
  ]) {
    const word = mapCloudWord({
      ...source, id: base.id, text: base.text, session_id: base.sessionId,
      created_at: new Date(base.timestamp).toISOString(), tags: ['Custom'],
    });
    assert.equal(newWordRow('a', word.sessionId, word).add_words_entry, false);
  }
  assert.deepEqual(insertionOrigin({ planetManual: true }), { planet_manual: true, add_words_entry: false });
  assert.equal(insertionOrigin({ addWordsEntry: true }).add_words_entry, false);
});

test('schema compatibility strips only unavailable flags in either order without changing the offline payload', async () => {
  const rows = [{ id: 'a', planet_manual: true, add_words_entry: true, meaning_options: [{ key: 'k' }] }];
  const original = structuredClone(rows);
  for (const missing of [
    [], ['add_words_entry'], ['planet_manual'], ['planet_manual', 'add_words_entry'], ['add_words_entry', 'planet_manual'],
  ]) {
    const writes: Record<string, unknown>[][] = [];
    const result = await insertWithOriginFallback(rows, async payload => {
      writes.push(payload);
      const column = missing.find(key => Object.hasOwn(payload[0], key));
      return { error: column ? { code: column === 'planet_manual' ? '42703' : 'PGRST204',
        message: "Could not find the '" + column + "' column of 'words' in the schema cache" } : null };
    });
    assert.equal(result.error, null);
    assert.equal(writes.length, missing.length + 1);
    assert.deepEqual(writes.at(-1)?.[0], Object.fromEntries(Object.entries(original[0]).filter(([key]) => !missing.includes(key))));
    assert.deepEqual(rows, original);
  }
});

test('unknown columns, permissions and duplicate-key errors never trigger a provenance downgrade', async () => {
  for (const error of [
    { code: '42703', message: 'missing meaning_options' },
    { code: '42501', message: 'permission denied: add_words_entry' },
    { code: '23505', message: 'duplicate planet_manual' },
  ]) {
    let calls = 0;
    const result = await insertWithOriginFallback([{ planet_manual: true, add_words_entry: true }], async () => {
      calls++;
      return { error };
    });
    assert.equal(result.error, error);
    assert.equal(calls, 1);
  }
});
