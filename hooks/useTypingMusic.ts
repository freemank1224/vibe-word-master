import { useEffect, useRef, useState, useSyncExternalStore, type InputEvent } from 'react';
import { companionSoundEnabled, playTypingNote, stopSpellingSounds, stopTypingNote, subscribeCompanionSound } from '../utils/companionSound';
import { setTypingNotesEnabled, typingBeat, typingNotesEnabled } from '../utils/typingMusic';

type Beat = NonNullable<ReturnType<typeof typingBeat>> & { id: number; showSpark: boolean; active: boolean };

export function useTypingMusic(turn: number) {
  const [strike, setStrike] = useState<Beat>();
  const sequence = useRef(0);
  const canPlay = useSyncExternalStore(subscribeCompanionSound, companionSoundEnabled, companionSoundEnabled);
  const [notesOn, setNotesOn] = useState(typingNotesEnabled);
  const enabled = canPlay && notesOn;

  useEffect(() => {
    const silence = () => {
      if (!document.hidden) return;
      setStrike(undefined);
      stopSpellingSounds();
    };
    document.addEventListener('visibilitychange', silence);
    return () => {
      document.removeEventListener('visibilitychange', silence);
      stopTypingNote();
    };
  }, []);

  // Release the key with its floating note. Keep the cue stable so the monster
  // doesn't nod a second time when the animation ends.
  useEffect(() => {
    if (!strike?.active) return;
    const timer = window.setTimeout(() => {
      setStrike(current => current === strike ? { ...strike, active: false } : current);
    }, 650);
    return () => window.clearTimeout(timer);
  }, [strike]);

  function toggle() {
    if (enabled) stopTypingNote();
    setNotesOn(!notesOn);
    setTypingNotesEnabled(!notesOn);
  }

  function play(event: InputEvent<HTMLInputElement>, reading: boolean) {
    const field = event.currentTarget;
    const edit = typingBeat(event.nativeEvent, field.selectionStart, turn);
    // A centred sparkle cannot track a horizontally scrolling input. Leave the
    // original font metrics and scrolling alone and keep the piano responding.
    setStrike(edit && { ...edit, active: true, id: ++sequence.current, showSpark: field.scrollWidth <= field.clientWidth });
    if (edit && enabled && !reading) playTypingNote(edit.note);
    return !!edit;
  }

  function clear() {
    setStrike(undefined);
    stopTypingNote();
  }

  return { beat: strike?.active ? strike : undefined, strikeId: strike?.id, play, clear, enabled, canPlay, toggle };
}
