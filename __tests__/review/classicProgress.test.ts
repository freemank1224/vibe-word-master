import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import type { WordEntry } from '../../types.ts';
import { previousClassicProgress, rememberClassicProgress } from '../../utils/classicProgress.ts';

const midnight = Date.parse('2026-01-01T00:00:00+08:00');
const at = midnight - 1;
const day = 86_400_000;
const bank: WordEntry = {
  id: 'word-id', text: 'bank', sessionId: 'batch-a', timestamp: at - 1000, tested: true, correct: false,
  last_tested: at, best_time_ms: null, error_count: 1, phonetic: null, audio_url: null,
  definition_cn: '银行', definition_en: null, selected_meaning_key: 'finance',
  meaning_options: [{ key: 'finance', meaningZh: '银行' }, { key: 'river', meaningZh: '河岸' }],
};

function mockStorage(t: TestContext) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  return { storage, values };
}

test('progress uses Shanghai calendar days, including midnight and the new year', t => {
  mockStorage(t);
  rememberClassicProgress('A', bank, at, 'revealed');
  assert.match(previousClassicProgress('A', bank, midnight, true)!, /昨天.*bank.*答案.*今天.*一次/);
  assert.match(previousClassicProgress('A', bank, midnight + day, false)!, /Last time.*answer.*bank.*first try/);
  rememberClassicProgress('A', bank, midnight, 'hint');
  const later = { ...bank, last_tested: midnight };
  assert.equal(previousClassicProgress('A', later, midnight + day - 1, true), undefined);
  assert.match(previousClassicProgress('A', later, midnight + day, true)!, /昨天.*bank.*提示/);
  assert.match(previousClassicProgress('A', later, midnight + day, false)!, /Yesterday.*hint.*bank/);
});

test('account, row, spelling, language, selected sense and exact last attempt all have to match', t => {
  mockStorage(t);
  rememberClassicProgress('A', bank, at, 'corrected');
  assert.equal(previousClassicProgress('B', bank, midnight, true), undefined);
  const changes: Partial<WordEntry>[] = [
    { id: 'other' }, { text: 'bark' }, { language: 'de' }, { deleted: true },
    { selected_meaning_key: 'river' }, { meaning_options: [{ key: 'finance', meaningZh: '岸边' }] },
    { last_tested: null }, { last_tested: at - 1 }, { last_tested: at + 1 },
  ];
  for (const change of changes) {
    assert.equal(previousClassicProgress('A', { ...bank, ...change }, midnight + day, true), undefined);
  }
  assert.equal(previousClassicProgress('A', bank, at - day, true), undefined);
  assert.match(previousClassicProgress('A', { ...bank, text: ' ＢＡＮＫ ' }, midnight, true)!, /改过.*ＢＡＮＫ/);
  assert.match(previousClassicProgress('A', bank, midnight, false)!, /corrected.*bank/);
  const legacy = { ...bank, meaning_options: null, selected_meaning_key: null };
  rememberClassicProgress('B', legacy, at, 'hint');
  assert.equal(previousClassicProgress('B', { ...legacy, definition_cn: '河岸' }, midnight, true), undefined);
});

test('independent answers supersede all prior help, including a delayed write for the same word', t => {
  const { values } = mockStorage(t);
  const word = { ...bank, last_tested: null, lastWrongInput: 'bannkk', tags: ['unrelated-tag'] };
  rememberClassicProgress('A', word, at, 'hint');
  assert.match(previousClassicProgress('A', bank, midnight, true)!, /提示/);
  rememberClassicProgress('A', word, midnight, 'independent');
  rememberClassicProgress('A', word, at, 'revealed');
  assert.equal(previousClassicProgress('A', { ...bank, last_tested: midnight }, midnight + day, true), undefined);
  assert.equal(previousClassicProgress('A', bank, midnight + day, true), undefined);
  assert.doesNotMatch([...values.values()].join(''), /bannkk|unrelated-tag|batch-a/);
});

test('newest 200 words are retained per account, ignoring empty accounts and invalid dates', t => {
  const { values } = mockStorage(t);
  rememberClassicProgress(' ', bank, at, 'hint');
  rememberClassicProgress('A', bank, NaN, 'revealed');
  assert.equal(values.size, 0);
  for (let i = 200; i >= 0; i--) {
    rememberClassicProgress('A', { ...bank, id: String(i), last_tested: null }, at + i, 'corrected');
  }
  const recent = (i: number) => previousClassicProgress('A', { ...bank, id: String(i), last_tested: at + i }, midnight + day, true);
  assert.equal(recent(0), undefined);
  assert.ok(recent(1));
  assert.ok(recent(200));
});

test('malformed data, denied storage and quota errors do not interrupt the test', t => {
  const { storage, values } = mockStorage(t);
  rememberClassicProgress('A', bank, at, 'revealed');
  const [key] = values.keys();
  for (const raw of ['{', 'null', '[null,{}]', values.get(key)!.replace('revealed', 'unknown')]) {
    values.set(key, raw);
    assert.equal(previousClassicProgress('A', bank, midnight, true), undefined);
  }
  storage.setItem = () => { throw new Error('quota'); };
  rememberClassicProgress('A', bank, at, 'hint');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('denied'); } });
  rememberClassicProgress('A', bank, at, 'revealed');
  assert.equal(previousClassicProgress('A', bank, midnight, true), undefined);
});
