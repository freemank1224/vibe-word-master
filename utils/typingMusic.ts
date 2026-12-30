const soundKey = 'vibe_typing_notes';
let unsavedPreference: boolean | undefined;

export function typingNotesEnabled() {
  if (unsavedPreference !== undefined) return unsavedPreference;
  try { return localStorage.getItem(soundKey) !== 'off'; } catch { return true; }
}

export function setTypingNotesEnabled(enabled: boolean) {
  try {
    localStorage.setItem(soundKey, enabled ? 'on' : 'off');
    unsavedPreference = undefined;
  } catch {
    // A new practice card can mount for each word, even when storage is full.
    unsavedPreference = enabled;
  }
}

// Alternate tunes without looking at the target spelling or its length.
const tunes = [
  [0, 1, 2, 3, 4, 3, 2, 1],
  [2, 3, 4, 2, 3, 1, 2, 0],
  [3, 2, 1, 0, 1, 2, 0, 2],
];

export function typingBeat(
  edit: Pick<InputEvent, 'inputType' | 'data' | 'isComposing'>,
  caret: number | null,
  turn: number,
) {
  if (edit.inputType !== 'insertText' || edit.isComposing || !/^[a-z]$/i.test(edit.data ?? '') || !caret) return;
  const index = caret - 1;
  const tune = tunes[turn % tunes.length];
  return { index, note: tune[index % tune.length] };
}

export function streakCheer(streak: number, isZh: boolean) {
  if (streak === 3 || (streak > 0 && streak % 5 === 0)) {
    return isZh ? `连对 ${streak} 个！` : `${streak} in a row!`;
  }
}
