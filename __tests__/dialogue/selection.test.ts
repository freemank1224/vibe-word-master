import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { WordEntry } from '../../types.ts';
import { DAY_MS, type ReviewState } from '../../services/reviewScheduler.ts';
import { adaptiveWordSelector } from '../../services/adaptiveWordSelector.ts';
import { selectTargets } from '../../features/dialogue/selection.ts';
import { rememberOutcome } from '../../features/dialogue/memory.ts';
import type { DialogueTarget } from '../../features/dialogue/types.ts';

const now = Date.now();
const review = (patch: Partial<ReviewState> = {}): ReviewState => ({
  version: 1, phase: 'review', dueAt: now, stabilityDays: 1, difficulty: 5, lastReviewedAt: now - DAY_MS,
  lastIndependentReviewAt: now - DAY_MS, lapses: 0, repetitions: 2, learningStep: 1, lastOutcome: 'independent', ...patch,
});
const word = (text: string, changes: Partial<WordEntry> = {}): WordEntry => ({
  text, id: text, language: 'en', timestamp: now, sessionId: 's', correct: true,
  tested: false, error_count: 0, best_time_ms: null, last_tested: null,
  phonetic: null, audio_url: null, definition_cn: null, definition_en: null, ...changes,
});
const select = (words: WordEntry[], count = 10, userId = 'first') =>
  selectTargets(words, count, userId, new AbortController().signal);
const answers = (targets: DialogueTarget[]) => targets.map(t => t.answer);

test('mixes due reviews with new words using the smart test plan, with no progress changes', async () => {
  const words = [
    word('apple'), word('cat'), word('child'), word('happy'),
    word('go', { review_state: review({ dueAt: now + DAY_MS }) }),
    word('write', { review_state: review({ dueAt: now - DAY_MS }) }),
    word('taken', { review_state: review({ phase: 'relearning', lastOutcome: 'incorrect' }) }),
    word('take'), word('took'),
  ];
  const original = structuredClone(words);
  const picked = await select(words, 4);
  assert.deepEqual(answers(picked), ['taken', 'apples', 'wrote', 'going']);
  assert.deepEqual([picked[0].wordId, picked[0].lemma, picked[0].role], ['taken', 'take', 'participle']);
  assert.equal(picked[0].past, 'took');
  assert.equal(picked[0].participle, 'taken');
  const all = await select(words);
  assert.equal(all.length, 7);
  assert.equal(all.filter(t => t.lemma === 'take').length, 1);
  assert.deepEqual(words, original);
});

test('reserves the same slots for difficult and previously missed words as the classic smart test', async () => {
  const words = [
    ...['take', 'eat', 'go', 'write', 'apple', 'city'].map(text => word(text, {
      review_state: review({ dueAt: now - DAY_MS }),
    })),
    word('child', { error_count: 3, review_state: review({ dueAt: now + DAY_MS, lastOutcome: 'incorrect' }) }),
    word('happy', { review_state: review({ dueAt: now + DAY_MS, difficulty: 9 }) }),
    word('big'),
  ];
  const plan = adaptiveWordSelector.planSmartTestQueue(words, 6, now);
  assert.ok(plan.summary.mistakeCount && plan.summary.hardCount && plan.summary.newCount);
  assert.deepEqual((await select(words, 6)).map(t => t.wordId), plan.words.map(w => w.id));
});

test('the selected meaning controls the family, including ambiguous and inflected entries', async () => {
  const book = word('book', {
    meaning_options: [
      { key: 'v', partOfSpeech: 'v.', meaningZh: '预订', wordFamily: { kind: 'verb', headword: 'book' } },
      { key: 'n', partOfSpeech: 'noun', meaningZh: '书籍' },
    ],
    selected_meaning_key: 'n', definition_cn: '预订',
  });
  const [noun] = await select([book]);
  assert.deepEqual([noun.lemma, noun.answer, noun.sense], ['book', 'books', '书籍']);
  const [verb] = await select([{ ...book, selected_meaning_key: 'v' }]);
  assert.deepEqual([verb.lemma, verb.answer, verb.sense], ['book', 'booked', '预订']);
  const [legacy] = await select([{ ...book, selected_meaning_key: null, definition_cn: '书籍' }]);
  assert.deepEqual([legacy.answer, legacy.sense], ['books', '书籍']);
  const [past] = await select([word('saw', {
    meaning_options: [{ key: 'see', meaningZh: '看见', wordFamily: { kind: 'verb', headword: 'see' } }],
  })]);
  assert.deepEqual([past.lemma, past.answer, past.role], ['see', 'saw', 'past']);
});

test('single-word forms are distinct from the printed lemma, including unchanged past verbs', async () => {
  const words = ['read', 'BIG', 'happiest', 'children', 'city', 'went', 'swim', 'taking'].map(text => word(text));
  const picked = await select(words);
  assert.deepEqual(answers(picked), ['bigger', 'children', 'cities', 'happiest', 'reading', 'swam', 'taking', 'went']);
  for (const target of picked) {
    assert.notEqual(target.answer, target.lemma);
    assert.ok(target.forms.includes(target.lemma) && target.forms.includes(target.answer));
    assert.ok(target.forms.every(form => /^[a-z]+$/.test(form)));
  }
});

test('fresh verb tasks vary forms without reordering words or overriding a stored inflection', async () => {
  const pool = ['eat', 'go', 'take', 'write', 'swam'].map((text, timestamp) => word(text, { timestamp }));
  const targets = await select(pool);
  assert.deepEqual(targets.map(t => t.wordId), pool.map(w => w.id));
  assert.deepEqual(answers(targets), ['ate', 'gone', 'taking', 'writes', 'swam']);
});

test('skip unsupported parts, languages, ambiguous senses, unreliably inferred plurals and multi-word forms', async () => {
  const pool = [
    word('go', { deleted: true }), word('take', { language: 'de' }),
    word('fast', { meaning_options: [{ key: 'a', meaningZh: '迅速地', partOfSpeech: 'adv.' }] }),
    word('furniture', { meaning_options: [{ key: 'n', meaningZh: '家具', partOfSpeech: 'n.' }] }),
    word('luggage', { meaning_options: [{ key: 'n', meaningZh: '行李', partOfSpeech: 'n.' }] }),
    ...['saw', 'better', 'book', 'beautiful', 'go on', 'cat!', 'hello-', 'should', 'xxyyzs', '汉字'].map(text => word(text)),
    word('goes', { language: 'en-GB' }),
  ];
  assert.deepEqual(answers(await select(pool)), ['goes']);
  assert.deepEqual(await select(pool, 0), []);
});

test('same-day rotation stays in the same due band and never changes another learner\'s selection', async t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value),
  } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  const words = [word('apple'), word('go', { review_state: review() }),
    word('take', { review_state: review({ dueAt: now - DAY_MS }) })];
  const [target] = await select(words, 1);
  assert.equal(target.lemma, 'take');
  rememberOutcome('first', {
    question: {
      ...target, id: 'id', reply: 'We took a train.', scene: 'transit', question: 'What happened yesterday?',
      before: 'We ', after: ' a train.', groups: [2, 2], cue: 'yesterday', hint: '', explanation: '', translation: '',
    },
    mode: 'cloze', firstIssue: '', attempts: 1, revealed: false, hintLevel: 0, durationMs: 100,
  });
  assert.deepEqual(answers(await select(words, 2)), ['went', 'taken']);
  assert.deepEqual(answers(await select(words, 2, 'second')), ['took', 'gone']);
  const dictate = () => selectTargets([words[2]], 1, 'first', new AbortController().signal, 'dictation');
  assert.deepEqual(answers(await dictate()), ['took']);
  const [unpractised] = await select([words[2]]);
  rememberOutcome('first', {
    question: {
      ...unpractised, id: 'next', reply: 'We have taken the train.', scene: 'transit', question: 'How did you travel?',
      before: 'We have ', after: ' the train.', groups: [3, 2], cue: 'have', hint: '', explanation: '', translation: '',
    },
    mode: 'dictation', firstIssue: 'missing_word', attempts: 2, revealed: false, hintLevel: 0, durationMs: 100,
  });
  assert.deepEqual(answers(await dictate()), ['taken']);
});

test('a large pool with few eligible targets yields so the user can cancel', async () => {
  const pool = Array.from({ length: 1200 }, (_, i) =>
    word('zz' + i.toString(26).replace(/[0-9]/g, n => String.fromCharCode(113 + Number(n)))));
  const abort = new AbortController();
  setTimeout(() => abort.abort(), 0);
  await assert.rejects(selectTargets(pool, 10, 'user', abort.signal), { name: 'AbortError' });
});
