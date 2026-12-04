import type { SurfState } from './types.ts';
import { getLocalMonsterDay } from '../../utils/localMonsterDay.ts';
export { getLocalMonsterDay as getDailySurfMonster, millisecondsUntilLocalMidnight as millisecondsUntilNextSurfDay } from '../../utils/localMonsterDay.ts';

/** A new calendar day changes the introduction; a run keeps its original rider. */
export function refreshDailySurfMonster(state: SurfState, date = new Date()): SurfState {
  if (state.phase !== 'ready') return state;
  const monster = getLocalMonsterDay(date);
  return monster === state.monster ? state : { ...state, monster };
}
