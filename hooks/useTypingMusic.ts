import { useEffect, useRef, useState, useSyncExternalStore, type InputEvent } from 'react';
import { companionSoundEnabled, playTypingNote, stopTypingNote, subscribeCompanionSound } from '../utils/companionSound';
import { setTypingNotesEnabled, typingBeat, typingNotesEnabled } from '../utils/typingMusic';

type Beat = NonNullable<ReturnType<typeof typingBeat>> & { id: number; showSpark: boolean };

export function useTypingMusic(turn: number) {
  const [beat, setBeat] = useState<Beat>();
  const sequence = useRef(0);
  const canPlay = useSyncExternalStore(subscribeCompanionSound, companionSoundEnabled, companionSoundEnabled);
  const [notesOn, setNotesOn] = useState(typingNotesEnabled);
  const enabled = canPlay && notesOn;

  useEffect(() => {
    const silence = () => { if (document.hidden) stopTypingNote(); };
    document.addEventListener('visibilitychange', silence);
    return () => {
      document.removeEventListener('visibilitychange', silence);
      stopTypingNote();
    };
  }, []);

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
    setBeat(edit && { ...edit, id: ++sequence.current, showSpark: field.scrollWidth <= field.clientWidth });
    if (edit && enabled && !reading) playTypingNote(edit.note);
    return !!edit;
  }

  function clear() {
    setBeat(undefined);
    stopTypingNote();
  }

  return { beat, play, clear, enabled, canPlay, toggle };
}
