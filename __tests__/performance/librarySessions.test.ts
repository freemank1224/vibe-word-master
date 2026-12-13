import { test } from 'node:test';
import assert from 'node:assert/strict';
import { libraryTagBatches, summarizeLibrarySessions } from '../../services/librarySessions.ts';

test('session counts respect custom ownership, overlapping dictionaries, timestamps and deduplication', () => {
  const first = '2026-04-09T00:00:00Z';
  const last = '2026-05-01T00:00:00Z';
  const sessions = ['Custom', 'Primary', 'Junior', 'Other'].map(tag => ({
    id: tag, library_tag: tag, target_count: 10, created_at: first,
  }));
  const rows = [
    { session_id: 'Custom', created_at: first, tags: ['Primary', 'Junior', 'Primary'] },
    { session_id: 'Junior', created_at: last, tags: ['Junior'] },
  ];
  const summary = summarizeLibrarySessions(sessions, rows);
  assert.deepEqual(summary.map(s => [s.id, s.wordCount, s.timestamp]), [
    ['Custom', 1, Date.parse(first)], ['Primary', 1, Date.parse(first)], ['Junior', 2, Date.parse(last)],
  ]);
});

test('tag writes are bounded and keep other tags for every imported word', () => {
  const edits = Array.from({ length: 1001 }, (_, i) => ({ id: String(i), tags: ['Primary', 'Junior'] }));
  edits[10].tags = ['Mistake', 'Junior'];
  const groups = libraryTagBatches(edits);
  assert.equal(groups.length, 11);
  assert.ok(groups.every(group => group.ids.length <= 100));
  const restored = new Map(groups.flatMap(({ ids, tags }) => ids.map(id => [id, tags] as const)));
  assert.equal(restored.size, edits.length);
  for (const { id, tags } of edits) assert.deepEqual(restored.get(id), tags);
});
