import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyPlanetGrowth, newGame, resetGame } from '../../features/monster-planet/planetGame.ts';
import { createPlanetEffort, creditPlanetReview, creditSavedWords, isPlanetEffort, type PlanetEffort, type PlanetReviewAttempt } from '../../features/monster-planet/planetEffort.ts';

const day1 = Date.parse('2026-12-02T12:00:00+08:00');
const words = (...names: string[]) => names.map(text => ({ text }));
function review(state: PlanetEffort, text: string, overrides: Partial<PlanetReviewAttempt> = {},
  result: Partial<PlanetReviewAttempt['result']> = {}) {
  const word = { id: 'word-' + text, text };
  return creditPlanetReview(state, word, {
    eventId: 'attempt-' + text, occurredAt: day1, ...overrides,
    result: { wordId: word.id, status: 'correct', hintUsed: false, hadMistake: false, ...result },
  });
}

test('credits acknowledged manual additions by language and spelling, ignoring pre-existing words, edits and resaves', () => {
  const batch = [...words(' coast ', 'harbor', 'HARBOR', 'ｈａｒｂｏｒ', ''), { id: 'edited', text: 'island' }, { text: '星', language: 'ja' }];
  const state = creditSavedWords(createPlanetEffort(), batch, words('Coast'), '2026-12-02');
  assert.deepEqual(state.learnedWords, ['en:harbor', 'ja:星']);
  assert.equal(state.total, 4);
  assert.equal(creditSavedWords(state, words('harbor'), [], '2026-12-03'), state);
  const six = creditSavedWords(state, words('a', 'b', 'c', 'd'), [], '2026-12-02');
  assert.equal(six.total, 12);
  assert.ok(isPlanetEffort(JSON.parse(JSON.stringify(six))));
});

test('credits the first twelve new words of a day and remembers every addition beyond the cap', () => {
  const batch = words(...Array.from({length: 21}, (_, i) => 'term' + i));
  const state = creditSavedWords(createPlanetEffort(), batch, [], '2026-12-02');
  assert.equal(state.learnedWords.length, 21);
  assert.equal(state.total, 24);
  const restored: PlanetEffort = JSON.parse(JSON.stringify(state));
  assert.ok(isPlanetEffort(restored));
  assert.equal(creditSavedWords(restored, batch, [], '2026-12-03'), restored);
});

test('counts independent, assisted, incorrect and repeat reviews using the first real answer for a word per Shanghai day', () => {
  let state = review(createPlanetEffort(), 'coast');
  state = review(state, 'island', {}, { hintUsed: true });
  state = review(state, 'harbor', {}, { hadMistake: true });
  state = review(state, 'lighthouse', {}, { status: 'incorrect' });
  assert.equal(state.total, 6);
  assert.equal(review(state, 'coast'), state);
  assert.equal(review(state, 'HARBOR', {eventId:'another'}), state);
  assert.equal(review(state, 'gloss', {usedDefinition:true}).total, state.total + 1);
  assert.equal(review(state, 'first', {submitted:false}), state);
  assert.equal(review(state, 'second', {}, {status:'skipped'}), state);
  assert.equal(review(state, 'third', {}, {status:'unattempted'}), state);
  assert.equal(review(state, 'fourth', {}, {wordId:'mismatch'}), state);
  assert.equal(review(state, 'coast', {occurredAt: Date.parse('2026-12-02T16:00:00Z')}), state);
  state = review(state, 'coast', {eventId:'new-day',occurredAt: Date.parse('2026-12-02T16:00:00Z')});
  assert.equal(state.total, 9);
  assert.equal(state.days['2026-12-03'].reviews.length, 1);
  assert.ok(isPlanetEffort(state));
});

test('twenty distinct reviews qualify per day; four independent correct words earn twelve learning points', () => {
  let state = createPlanetEffort();
  for (let i = 0; i < 25; i++) {
    state = review(state, 'word' + i);
    if (i === 3) assert.equal(state.total, 12);
  }
  assert.equal(state.total, 60);
  assert.equal(state.days['2026-12-02'].reviews.length, 20);
  assert.ok(isPlanetEffort(state));
});

test('awards one milestone per three qualifying study days from additions or tests, including out-of-order days', () => {
  let state = creditSavedWords(createPlanetEffort(), words('one', 'two', 'three'), [], '2026-12-05');
  state = creditSavedWords(state, words('four', 'five', 'six'), [], '2026-12-01');
  for (let i = 0; i < 4; i++) state = review(state, 'test'+i);
  assert.equal(state.total, 24);
  state = review(state, 'test4', {}, {status:'incorrect'});
  assert.equal(state.total, 29);
  state = creditSavedWords(state, words('seven','eight','nine'), [], '2026-12-02');
  assert.equal(state.total, 35);
  assert.equal(isPlanetEffort({...state,total:state.total+4}), false);
  assert.ok(isPlanetEffort(state));
});

test('confirmed words increment the lifetime score without duplicate growth or credit after a reset', () => {
  const initial = newGame();
  const batch = words('cape', 'cliff', 'cove', 'coral', 'fjord', 'isle');
  const first = applyPlanetGrowth({ ...initial, effort: creditSavedWords(initial.effort, batch.slice(0, 1), [], '2026-12-02') });
  assert.equal(first.scores.mine, 11252);
  assert.equal(first.owners, initial.owners);
  const earned = applyPlanetGrowth({ ...first, effort: creditSavedWords(first.effort, batch, [], '2026-12-02') });
  assert.equal(earned.scores.mine, 11262);
  assert.equal(earned.owners.size, initial.owners.size + 1);
  assert.equal(earned.owners.get(earned.lastLit!.id), 'mine');
  const resumed = resetGame(earned);
  assert.equal(resumed.owners, earned.owners);
  assert.equal(resumed.lastLit, earned.lastLit);
  assert.equal(creditSavedWords(resumed.effort, batch, [], '2026-12-04'), earned.effort);
  assert.equal(applyPlanetGrowth(resumed), resumed);
});
