import assert from 'node:assert/strict';
import test from 'node:test';
import { homeMonster, needsWelcome } from '../utils/homeWelcome.ts';

test('monster stays consistent per account and day and uses all seven characters', () => {
  const days = Array.from({length: 28}, (_, index) => `2026-12-${index + 1}`);
  assert.deepEqual(days.map(day => homeMonster('member', day)), days.map(day => homeMonster('member', day)));
  assert.equal(new Set(days.map(day => homeMonster('member', day))).size, 7);
  assert.notDeepEqual(days.map(day => homeMonster('member', day)), days.map(day => homeMonster('other', day)));
});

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
