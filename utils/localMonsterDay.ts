/** M0 is Sunday's character, followed by M1 Monday through M6 Saturday. */
export const getLocalMonsterDay = (date = new Date()): number => date.getDay();

export function millisecondsUntilLocalMidnight(date = new Date()): number {
  const next = new Date(date);
  next.setHours(24, 0, 0, 0);
  return next.getTime() - date.getTime();
}
