import assert from 'node:assert/strict';
import test from 'node:test';
import { initialTour, needsWelcome, savedTourBatch } from '../utils/homeWelcome.ts';

test('only pending registrations and first Google logins are invited', () => {
  const now = new Date().toISOString();
  const user = {id:'member', created_at:now, last_sign_in_at:now};
  assert.equal(needsWelcome(user), false);
  assert.equal(needsWelcome({...user, user_metadata:{welcome_tour:'pending'}}), true);
  const google = {...user, app_metadata:{provider:'google'}};
  assert.equal(needsWelcome(google), true);
  assert.equal(needsWelcome({...google, created_at:'2020-01-01'}), false);
  assert.equal(needsWelcome({...google, user_metadata:{welcome_tour:'done'}}), false);
});

test('a first visit through the add link starts with real word entry', () => {
  const registration = { id: 'new', user_metadata: { welcome_tour: 'pending' } };
  assert.equal(initialTour(registration, false), 'home');
  assert.equal(initialTour(registration, true), 'adding');
  assert.equal(initialTour({ id: 'returning' }, true), null);
  assert.equal(initialTour(null, false), null);
});

test('guided tests only offer the saved batch, regardless of sync status or library order', () => {
  const words = [
    { sessionId: 'old', text: 'apple' },
    { sessionId: 'new', text: 'gone', deleted: true },
    { sessionId: 'new', text: 'hello' },
    { sessionId: 'new', text: 'world' },
    { sessionId: 'other', text: 'ball' },
  ];
  for (const outcome of ['local', 'cloud'] as const) {
    const save = { sessionId: 'new', outcome };
    assert.deepEqual(savedTourBatch(save, words), { ...save, count: 2, example: 'hello' });
    assert.equal(savedTourBatch(save, words.slice(0, 2)).count, 0);
  }
});
