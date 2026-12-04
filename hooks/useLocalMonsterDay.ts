import { useSyncExternalStore } from 'react';
import { getLocalMonsterDay, millisecondsUntilLocalMidnight } from '../utils/localMonsterDay.ts';

const listeners = new Set<() => void>();
let timer: number | undefined;

function refresh() {
  window.clearTimeout(timer);
  timer = window.setTimeout(refresh, millisecondsUntilLocalMidnight());
  for (const notify of listeners) notify();
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  if (listeners.size === 1) {
    refresh();
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    window.addEventListener('pageshow', refresh);
  }
  return () => {
    listeners.delete(notify);
    if (listeners.size) return;
    window.clearTimeout(timer);
    document.removeEventListener('visibilitychange', refresh);
    window.removeEventListener('focus', refresh);
    window.removeEventListener('pageshow', refresh);
  };
}

export const useLocalMonsterDay = () => useSyncExternalStore(subscribe, getLocalMonsterDay, getLocalMonsterDay);
