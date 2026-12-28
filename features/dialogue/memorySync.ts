import type { SupabaseClient } from '@supabase/supabase-js';
import { memoryKey, mergeEvents, observeEvents, readEvents, validEvents, writeEvents } from './memorySyncData.ts';

export type DialogueMemorySyncStatus = 'syncing' | 'synced' | 'offline';
type Sync = { userId: string; stop: () => void; refresh: () => Promise<void> };
let active: Sync | undefined;

/** One lifecycle per signed-in identity. The RPC binds p_user_id to auth.uid()
 * independently of the UI and atomically merges any offline work on the server. */
export function startDialogueMemorySync(
  userId: string,
  client: SupabaseClient,
  onStatus?: (status: DialogueMemorySyncStatus) => void,
): () => void {
  active?.stop();
  if (!userId?.trim()) return () => {};
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const browser = typeof window === 'undefined' ? undefined : window;
  let running: Promise<void> | undefined;
  let changed = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let delay = 10_000;

  async function exchange() {
    const session = await client.auth.getSession();
    if (signal.aborted || session.error || session.data.session?.user.id !== userId) throw new Error();
    const outgoing = readEvents(userId);
    const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
    const { data, error } = await client.rpc('sync_dialogue_memory_v2', {
      p_user_id: userId, p_events: outgoing,
    }).abortSignal(requestSignal);
    if (requestSignal.aborted || error || data?.user_id !== userId || !validEvents(data.events)) throw new Error();

    // Never overwrite a new answer that arrived while this request was in flight.
    const current = readEvents(userId);
    const combined = mergeEvents(current, data.events);
    if (combined.length || current.length || data.events.length) writeEvents(userId, combined);
  }

  function refresh(): Promise<void> {
    if (running) return running;
    if (signal.aborted) return Promise.resolve();
    clearTimeout(retry);
    running = Promise.resolve().then(async () => {
      try {
        do {
          changed = false;
          if (signal.aborted) return;
          onStatus?.('syncing');
          await exchange();
        } while (changed && !signal.aborted);
        if (signal.aborted) return;
        delay = 10_000;
        onStatus?.('synced');
      } catch {
        if (signal.aborted) return;
        onStatus?.('offline');
        // Keep the local snapshot intact. Retry a transient failure without a busy loop.
        if (browser && browser.navigator?.onLine !== false) {
          retry = setTimeout(wake, delay);
          delay = Math.min(300_000, delay * 2);
        }
      } finally {
        running = undefined;
      }
    });
    return running;
  }

  function wake() { void refresh(); }
  function onChange() {
    changed = true;
    wake();
  }
  function onStorage(event: StorageEvent) {
    if (event.key === memoryKey(userId) && event.newValue) onChange();
  }
  const unsubscribe = observeEvents(userId, onChange);
  function stop() {
    if (signal.aborted) return;
    lifetime.abort();
    clearTimeout(retry);
    unsubscribe();
    browser?.removeEventListener('online', wake);
    browser?.removeEventListener('focus', wake);
    browser?.removeEventListener('storage', onStorage);
    if (active?.stop === stop) active = undefined;
  }
  active = { userId, stop, refresh };
  browser?.addEventListener('online', wake);
  browser?.addEventListener('focus', wake);
  browser?.addEventListener('storage', onStorage);
  wake();
  return stop;
}

/** Refresh before selecting, but let offline practice proceed after a short wait. */
export async function waitForDialogueMemory(userId: string, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  if (!active || active.userId !== userId) return;
  const job = active.refresh();
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(finish, 1800);
    function finish() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', finish);
      if (signal?.aborted) reject(signal.reason);
      else resolve();
    }
    signal?.addEventListener('abort', finish, { once: true });
    void job.then(finish, finish);
  });
}
