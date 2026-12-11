import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { RealtimeClient } from '@supabase/supabase-js';
import { subscribePlanetActivity } from '../../features/monster-planet/planetActivitySubscription.ts';

// Exercise the installed Realtime client's real topic removal and disconnect
// timers. Only the wire transport is replaced, so this needs no database.
class PendingSocket extends EventTarget {
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;
  readonly protocol = '';
  readonly url = 'ws://test.invalid';
  readyState = this.CONNECTING;
  onopen: WebSocket['onopen'] = null;
  onclose: WebSocket['onclose'] = null;
  onmessage: WebSocket['onmessage'] = null;
  onerror: WebSocket['onerror'] = null;
  send() {}
  close() { this.readyState = this.CLOSED; }
}

test('rapid planet remounts retain their own channel and join after the last socket closes', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const realtime = new RealtimeClient('ws://test.invalid', { transport: PendingSocket, params: { apikey: 'local-test' } });
  const mount = () => subscribePlanetActivity(realtime, 'same-viewer', () => {});
  const first = mount();
  const firstTopic = realtime.getChannels()[0].topic;
  const second = mount();
  assert.equal(realtime.getChannels().length, 2);
  first();
  await setImmediate();
  assert.equal(realtime.getChannels().length, 1);
  assert.notEqual(realtime.getChannels()[0].topic, firstTopic);
  assert.equal(realtime.isConnecting(), true);

  const firstSocket = realtime.conn;
  second();
  await setImmediate();
  assert.equal(realtime.isDisconnecting(), true);
  const transient = mount();
  transient();
  const last = mount();
  for (let i = 0; i < 3; i++) t.mock.timers.tick(50);
  assert.equal(realtime.getChannels().length, 1);
  assert.equal(realtime.isConnecting(), true);
  assert.notEqual(realtime.conn, firstSocket);
  last();
  await setImmediate();
  t.mock.timers.tick(250);
  assert.equal(realtime.getChannels().length, 0);
  assert.equal(realtime.conn, null);
});
