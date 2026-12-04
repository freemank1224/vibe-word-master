import assert from 'node:assert/strict';
import test from 'node:test';
import { needsWelcome } from '../utils/homeWelcome.ts';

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
