import assert from 'node:assert/strict';
import test from 'node:test';
import { typingBeat, streakCheer, typingNotesEnabled, setTypingNotesEnabled } from '../../utils/typingMusic.ts';

const letter = { inputType: 'insertText', data: 'p', isComposing: false };

test('only direct single letter edits play notes, including a selection replacement', () => {
  assert.deepEqual(typingBeat(letter, 3, 0), { index: 2, note: 2 });
  assert.deepEqual(typingBeat({ ...letter, data: 'F' }, 1, 0), { index: 0, note: 0 });
  for (const inputType of ['deleteContentBackward', 'insertFromPaste', 'insertFromDrop', 'insertReplacementText',
    'insertCompositionText', 'historyUndo', 'historyRedo']) {
    assert.equal(typingBeat({ ...letter, inputType }, 2, 0), undefined, inputType);
  }
  for (const data of [null, '', 'apple', ' ', '中', '3', '-', '✨']) {
    assert.equal(typingBeat({ ...letter, data }, 1, 0), undefined);
  }
  assert.equal(typingBeat({ ...letter, isComposing: true }, 1, 0), undefined);
  assert.equal(typingBeat(letter, null, 0), undefined);
  assert.equal(typingBeat(letter, 0, 0), undefined);
});

test('a beat depends on caret and turn, never the answer, speed, or which letter was chosen', () => {
  const melody = (turn: number) => Array.from({ length: 32 }, (_, i) => {
    const beat = typingBeat(letter, i + 1, turn)!;
    assert.deepEqual(typingBeat({ ...letter, data: 'x' }, i + 1, turn), beat);
    assert.equal(beat.index, i);
    return beat.note;
  });
  assert.deepEqual(new Set(melody(0)), new Set([0, 1, 2, 3, 4]));
  assert.notDeepEqual(melody(0), melody(1));
});

test('only selected correct streaks get a cheer, never a zero after showing the answer', () => {
  for (const n of [0, 1, 2, 4, 6, 9]) assert.equal(streakCheer(n, true), undefined);
  for (const n of [3, 5, 10, 15, 100]) {
    assert.match(streakCheer(n, true)!, new RegExp('连对 ' + n + ' 个'));
    assert.match(streakCheer(n, false)!, new RegExp(n + ' in a row'));
  }
});

test('notes remember mute between words, including when storage can be read but not written', t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const values = new Map([['vibe_companion_sound', 'on']]);
  let full = true;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem(key: string, value: string) {
      if (full) throw new Error('Quota exceeded');
      values.set(key, value);
    },
  } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  assert.equal(typingNotesEnabled(), true);
  setTypingNotesEnabled(false);
  assert.equal(typingNotesEnabled(), false);
  full = false;
  setTypingNotesEnabled(true);
  assert.equal(typingNotesEnabled(), true);
  setTypingNotesEnabled(false);
  assert.equal(values.get('vibe_typing_notes'), 'off');
  assert.equal(values.get('vibe_companion_sound'), 'on');
});
