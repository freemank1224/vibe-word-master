import type { RealtimeChannel, RealtimeClient } from '@supabase/supabase-js';

export function subscribePlanetActivity(realtime: RealtimeClient, userId: string, refresh: () => void) {
  let active = true;
  let channel: RealtimeChannel | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const notify = () => { if (active) refresh(); };

  function join() {
    // Removing the last channel closes the shared socket asynchronously. A join
    // during this window would be queued on a socket that will never connect.
    if (realtime.isDisconnecting()) {
      retry = setTimeout(join, 50);
      return;
    }
    // The SDK reuses and removes channels by topic. Keep overlapping mounts independent.
    channel = realtime.channel('planet-activity:' + userId + ':' + crypto.randomUUID())
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'monster_planet_activity_signal' }, notify)
      .subscribe(status => { if (status === 'SUBSCRIBED') notify(); });
  }

  join();
  return () => {
    active = false;
    clearTimeout(retry);
    if (channel) void realtime.removeChannel(channel);
  };
}
