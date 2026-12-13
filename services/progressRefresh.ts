/**
 * A login already takes a complete snapshot. Between full reconciliations,
 * query overlapping last_tested windows. This timestamp is an answer time,
 * not an update sequence: late offline uploads, clears, and clock skew still
 * require periodic full reads. Never advance the window on failure.
 */
export function createProgressRefresh(started = Date.now()) {
  let lastFull = started;
  let lastSuccess = started;
  let downloaded = false;
  return {
    plan(now: number, reason: 'timer' | 'focus' | 'online' | 'projection') {
      const full = reason === 'online' || now < lastSuccess || now - lastFull >= 10 * 60_000;
      if (!full && downloaded && reason === 'focus' && now - lastSuccess < 10_000) return null;
      return {
        since: full ? undefined : Math.max(0, lastSuccess - 120_000),
        complete() {
          if (full) lastFull = now;
          lastSuccess = now;
          downloaded = true;
        },
      };
    },
  };
}
