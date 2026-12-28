import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import {
  clearDialogueSettings, restoreDialogueSettings, saveDialogueSettings, watchDialogueSettings,
} from '../../features/dialogue/localSettings.ts';
import type { DialogueSettings } from '../../features/dialogue/types.ts';

const text = { endpoint: 'https://example.invalid/v1', model: 'writer', apiKey: 'mock-key' };
const speech = {
  endpoint: 'http://localhost:8888/v1', model: 'speaker', apiKey: 'mock-speech',
  questionVoice: 'person1', replyVoice: 'person2',
};
const settings = { text, speech };

function stub(t: TestContext, name: 'localStorage' | 'window', value: unknown) {
  const original = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, name, original);
    else Reflect.deleteProperty(globalThis, name);
  });
}

function storage(t: TestContext) {
  const values = new Map<string, string>();
  const methods = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
  stub(t, 'localStorage', methods);
  return { methods, values };
}

test('memory only by default, explicit opt-in restores both providers for the same account', t => {
  const { values } = storage(t);
  assert.equal(saveDialogueSettings('alice', settings), true);
  assert.equal(values.size, 0);
  assert.equal(restoreDialogueSettings('alice'), null);
  const extra = { text: { ...text, draft: 'private' }, speech, session: 'private' };
  assert.equal(saveDialogueSettings('alice', extra, true), true);
  assert.equal(values.size, 1);
  const [[key, value]] = values;
  assert.ok(!key.includes('alice') && !key.includes(text.apiKey) && !key.includes(speech.apiKey));
  assert.ok(!value.includes('private'));
  assert.deepEqual(restoreDialogueSettings('alice'), settings);
  assert.deepEqual(restoreDialogueSettings('alice', 'alice'), settings);
  assert.equal(saveDialogueSettings('alice', { text }, true), true);
  assert.deepEqual(restoreDialogueSettings('alice'), { text });
  assert.ok(!values.get(key)?.includes(speech.apiKey));
});

test('opt-out, logout, explicit removal and switching users always discard saved keys', t => {
  const { values } = storage(t);
  values.set('unrelated', 'still here');
  for (const action of [
    () => assert.equal(saveDialogueSettings('alice', settings, false, true), true),
    () => assert.equal(saveDialogueSettings('alice', null, true), true),
    () => assert.equal(restoreDialogueSettings(null, 'alice'), null),
    () => assert.equal(restoreDialogueSettings(null), null),
    () => assert.equal(restoreDialogueSettings('bob', 'alice'), null),
    () => assert.equal(restoreDialogueSettings('bob'), null),
    () => assert.equal(clearDialogueSettings(), true),
  ]) {
    saveDialogueSettings('alice', settings, true);
    action();
    assert.deepEqual([...values], [['unrelated', 'still here']]);
    assert.equal(restoreDialogueSettings('alice'), null);
  }
  assert.equal(saveDialogueSettings('', settings, true), false);
});

test('invalid owners, malformed JSON, and malformed provider settings are discarded and never used', t => {
  const { values } = storage(t);
  saveDialogueSettings('alice', settings, true);
  const [key] = values.keys();
  const invalid = [
    {}, null, [], { text: null }, { text: { ...text, model: 1 } },
    { text: { ...text, endpoint: 'http://insecure.invalid' } },
    { text: { ...text, apiKey: '' } }, { text, speech: {} },
    { text, speech: { ...speech, replyVoice: 42 } }, { text, speech: { ...speech, questionVoice: '' } },
  ];
  for (const raw of ['{', 'null', JSON.stringify({ settings }),
    ...invalid.map(settings => JSON.stringify({ owner: 'alice', settings }))]) {
    values.set(key, raw);
    assert.equal(restoreDialogueSettings('alice'), null);
    assert.equal(values.size, 0);
  }
});

test('a quota failure never reports persistence and blocked storage still allows temporary use', t => {
  const { methods } = storage(t);
  const denied = () => { throw new Error('untrusted storage details'); };
  methods.setItem = denied;
  assert.equal(saveDialogueSettings('alice', settings, true), false);
  methods.getItem = denied;
  methods.removeItem = denied;
  assert.equal(restoreDialogueSettings('alice'), null);
  assert.equal(clearDialogueSettings(), false);
  assert.equal(saveDialogueSettings('alice', settings, false), true);
  assert.equal(saveDialogueSettings('alice', settings, false, true), false);
  assert.equal(saveDialogueSettings('alice', null, false, true), false);
});

test('storage events follow live values, clear stale tabs and never leak or delete another owner’s keys', t => {
  const { values } = storage(t);
  const browser = new EventTarget();
  stub(t, 'window', browser);
  const dispatch = (key: string | null) => browser.dispatchEvent(Object.assign(new Event('storage'), { key }));
  const received: Array<DialogueSettings | null> = [];
  const unsubscribe = watchDialogueSettings('alice', saved => received.push(saved));
  dispatch('unrelated');
  saveDialogueSettings('alice', settings, true);
  const [key] = values.keys();
  dispatch(key);
  clearDialogueSettings();
  dispatch(key);
  saveDialogueSettings('bob', { text }, true);
  dispatch(key);
  assert.deepEqual(restoreDialogueSettings('bob'), { text });
  values.clear();
  dispatch(null);
  unsubscribe();
  dispatch(key);
  assert.deepEqual(received, [settings, null, null, null]);
});
