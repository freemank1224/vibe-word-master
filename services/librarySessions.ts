import type { InputSession } from '../types.ts';

type Activity = { count: number; latest: number };
type SessionRow = { id: string; library_tag?: string; created_at: string; target_count: number; deleted?: boolean };
type WordRow = { session_id: string; tags?: string[]; created_at: string };

/** Custom batches count by session. Imported dictionaries count every word carrying their tag. */
export function summarizeLibrarySessions(sessions: SessionRow[], words: WordRow[]): InputSession[] {
  const bySession = new Map<string, Activity>();
  const byLibrary = new Map<string, Activity>();
  function record(map: Map<string, Activity>, key: string, timestamp: number) {
    const previous = map.get(key);
    if (!previous) map.set(key, { count: 1, latest: timestamp });
    else {
      previous.count++;
      previous.latest = Math.max(previous.latest, timestamp);
    }
  }
  for (const word of words) {
    const timestamp = Date.parse(word.created_at);
    record(bySession, word.session_id, timestamp);
    if (word.tags?.length) {
      for (const tag of new Set(word.tags)) record(byLibrary, tag, timestamp);
    }
  }

  const result: InputSession[] = [];
  for (const session of sessions) {
    const libraryTag = session.library_tag || 'Custom';
    const activity = libraryTag === 'Custom' ? bySession.get(session.id) : byLibrary.get(libraryTag);
    if (!activity) continue;
    result.push({
      id: session.id,
      timestamp: Math.max(Date.parse(session.created_at), activity.latest),
      wordCount: activity.count,
      targetCount: session.target_count,
      deleted: session.deleted || false,
      libraryTag,
      syncStatus: 'synced',
    });
  }
  return result;
}

/** Group only identical tag arrays. Keep PostgREST's ID filter short for large overlapping lists. */
export function libraryTagBatches(updates: { id: string; tags: string[] }[]) {
  const groups = new Map<string, { ids: string[]; tags: string[] }>();
  const batches: { ids: string[]; tags: string[] }[] = [];
  for (const { id, tags } of updates) {
    const key = JSON.stringify(tags);
    let batch = groups.get(key);
    if (!batch || batch.ids.length === 100) {
      batch = { ids: [], tags };
      groups.set(key, batch);
      batches.push(batch);
    }
    batch.ids.push(id);
  }
  return batches;
}
