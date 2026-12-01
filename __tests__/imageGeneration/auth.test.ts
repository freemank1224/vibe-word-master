import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getImageRequestUserId } from '../../supabase/functions/image-generate/auth.ts';

test('image requests require a verified non-anonymous user', async () => {
  let calls = 0;
  const verify = async (token: string) => {
    calls++;
    return token === 'user-token' ? { id: 'user-1' } : null;
  };
  assert.equal(await getImageRequestUserId(null, verify), null);
  assert.equal(await getImageRequestUserId('Basic user-token', verify), null);
  assert.equal(calls, 0);
  assert.equal(await getImageRequestUserId('Bearer anon-key', verify), null);
  assert.equal(await getImageRequestUserId('Bearer user-token', verify), 'user-1');
  assert.equal(await getImageRequestUserId('Bearer user-token', async () => ({ id: 'guest', is_anonymous: true })), null);
  assert.equal(await getImageRequestUserId('Bearer user-token', async () => { throw new Error('offline'); }), null);
});
