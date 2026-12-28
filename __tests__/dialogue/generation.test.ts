import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dialogueErrorMessage, generateDialogue, testConnection, validateConnection,
} from '../../features/dialogue/generation.ts';
import type { DialogueTarget } from '../../features/dialogue/types.ts';

const config = { endpoint: 'https://llm.example/v1/', model: 'provider/my-model', apiKey: 'local-key-only' };
const target: DialogueTarget = {
  wordId: 'private-word-id', lemma: 'take', answer: 'taken', role: 'participle',
  forms: ['take', 'takes', 'taking', 'taken', 'took'], sense: '乘坐',
};
const exercise = {
  index: 0, question: 'Do you know where to get off?', reply: 'Sorry, I’ve never {{gap}} this bus before.',
  cue: 'I’ve', groups: [1, 3, 3], hint: '注意助动词。', translation: '抱歉，我没坐过这趟车。',
  explanation: '这里用过去分词 taken。',
};
const envelope = (content: string) => Response.json({ choices: [{ message: { content } }] });
const response = (...items: unknown[]) => envelope(JSON.stringify({ items }));
const scene = '公交站问路';
const signal = new AbortController().signal;

test('allow HTTPS and local endpoints only and require a model and key', () => {
  for (const endpoint of ['https://provider.example/v1', 'http://localhost:1234', 'http://127.0.0.1', 'http://[::1]/api/v1']) {
    assert.ok(validateConnection({ ...config, endpoint }), endpoint);
  }
  for (const endpoint of ['', 'chat.example', 'file:///llm', 'http://llm.example', 'http://localhost.example',
    'https://user:pass@llm.example', 'https://llm.example?key=foo', 'https://llm.example/#secret']) {
    assert.equal(validateConnection({ ...config, endpoint }), false, endpoint);
  }
  assert.equal(validateConnection({ ...config, apiKey: '  ' }), false);
  assert.equal(validateConnection({ ...config, apiKey: 'a\nb' }), false);
  assert.equal(validateConnection({ ...config, model: '' }), false);
});

test('test connection verifies an actual structured sample with no saved words or fallback endpoint', async t => {
  const called = t.mock.method(globalThis, 'fetch', async () => response(exercise));
  await testConnection({ ...config, endpoint: config.endpoint + 'chat/completions/' }, signal);
  assert.equal(called.mock.callCount(), 1);
  const [url, init] = called.mock.calls[0].arguments as [string, RequestInit];
  assert.equal(url, 'https://llm.example/v1/chat/completions');
  assert.equal(init.redirect, 'error');
  assert.equal(init.credentials, 'omit');
  assert.equal(init.referrerPolicy, 'no-referrer');
  assert.equal(init.method, 'POST');
  assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer ' + config.apiKey);
  const request = JSON.parse(String(init.body));
  assert.equal(request.model, config.model);
  assert.equal(request.response_format.type, 'json_object');
  assert.deepEqual(JSON.parse(request.messages[1].content).items.map(r => r.answer), ['taken']);
  assert.ok(!String(init.body).includes(config.apiKey));
});

test('uses only small profile fields, reconstructs words locally and asks again without disclosing answers', async t => {
  const replies = [
    response({ ...exercise, wordId: 'wrong-id', answer: 'wrong', scene: 'unrequested scene', forms: [] }),
    response({ index: 0, answer: 'taken' }),
  ];
  const called = t.mock.method(globalThis, 'fetch', async () => replies.shift());
  const brief = { recent: { sample: 2, lastIssue: 'verb_form', rawInput: 'private' }, email: 'private',
    avoidScenes: ['school'], preferredWords: ['bus'], questionCue: 'explicit time or auxiliary' };
  const result = await generateDialogue(config, [target], scene, 'dictation', [brief], signal);
  const [url, init] = called.mock.calls[0].arguments as [string, RequestInit];
  assert.equal(url, 'https://llm.example/v1/chat/completions');
  const request = JSON.parse(String(init.body));
  assert.ok(!String(init.body).includes('private'));
  const input = JSON.parse(request.messages[1].content);
  assert.equal(input.mode, 'dictation');
  assert.equal(input.scene, scene);
  assert.equal(input.items[0].sense, target.sense);
  assert.equal(input.items[0].brief.recent.lastIssue, 'verb_form');
  assert.deepEqual(input.items[0].brief.preferredWords, ['bus']);
  assert.equal(input.items[0].brief.questionCue, brief.questionCue);
  const verify = JSON.parse(String(called.mock.calls[1].arguments[1].body));
  assert.equal(verify.messages.length, 2);
  assert.ok(!JSON.stringify(verify).includes('taken'));
  assert.deepEqual(JSON.parse(verify.messages[1].content), {
    items: [{ index: 0, lemma: 'take', question: exercise.question, reply: "Sorry, I've never {{gap}} this bus before." }],
  });
  assert.deepEqual(result[0], {
    ...exerciseWithoutIndex(), ...target, scene, before: "Sorry, I've never ", after: ' this bus before.',
    cue: "I've", reply: "Sorry, I've never taken this bus before.", id: "sorry i've never taken this bus before",
  });
});

function exerciseWithoutIndex() {
  const { index, ...fields } = exercise;
  return fields;
}

test('sequential batches use global indices, reorder rows and report validated progress only', async t => {
  const list = ['Anne', 'Sue', 'Sam', 'Mary', 'Lily', 'Ben'];
  const targets = list.map(name => ({ ...target, wordId: name }));
  const calls = t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const { mode, items } = JSON.parse(JSON.parse(String(init.body)).messages[1].content);
    if (!mode) return response(...items.reverse().map(({ index }) => ({ index, answer: 'taken' })));
    return response(...items.reverse().map(({ index }) => ({
      ...exercise, index, reply: list[index] + ' has {{gap}} a bus.', cue: 'has', groups: [3, 2],
    })));
  });
  const progress: number[] = [];
  const result = await generateDialogue(config, targets, scene, 'cloze', [], signal, batch => progress.push(batch.length));
  assert.equal(calls.mock.callCount(), 4);
  assert.deepEqual(progress, [5, 6]);
  assert.deepEqual(result.map(q => q.reply), list.map(name => name + ' has taken a bus.'));
  const resumed = await generateDialogue(config, targets, scene, 'cloze', [], signal, undefined, result.slice(0, 5));
  assert.deepEqual(resumed, result);
  assert.equal(calls.mock.callCount(), 6, 'only the last batch should be billed on retry');
  await assert.rejects(generateDialogue(config, targets, 'other', 'cloze', [], signal, undefined, result));
  assert.equal(calls.mock.callCount(), 6);
});

test('rejects incomplete, leaking or unplayable exercises, including missing fields and invalid boundaries', async t => {
  let row: unknown;
  t.mock.method(globalThis, 'fetch', async () => response(row));
  for (const diff of [
    { index: 1 }, { question: 'Have you TAKEN this bus?' }, { question: 'Do you take this bus?' },
    { reply: 'I never took this bus.' }, { reply: 'I have {{gap}} {{gap}}.' },
    { reply: 'I have {{gap}}s this bus.' }, { reply: 'I took {{gap}} first.' },
    { cue: 'tomorrow' }, { cue: 'fore' }, { hint: '直接输入 taken 即可。' }, { translation: 'Translation' },
    { hint: '' }, { explanation: undefined }, { question: '<script>test</script>' },
    { question: 'Do you know? Where to get off?' },
  ]) {
    row = { ...exercise, ...diff };
    await assert.rejects(testConnection(config, signal), /合格的对话/, JSON.stringify(diff));
  }
  row = null;
  await assert.rejects(testConnection(config, signal), /合格的对话/);
  row = exercise;
  for (const brief of [{ avoidWords: ['bus'] }, { maxWordsPerSentence: 6 }]) {
    await assert.rejects(generateDialogue(config, [target], scene, 'cloze', [brief], signal), /合格的对话/);
  }
});

test('repairs bad word counts locally, respecting comma boundaries and individual group limits', async t => {
  let groups: unknown;
  const calls = t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const { mode } = JSON.parse(JSON.parse(String(init.body)).messages[1].content);
    return mode ? response({ ...exercise, groups }) : response({ index: 0, answer: 'taken' });
  });
  for (const invalid of [[1, 3, 2], [0, 3, 3, 1], [1.5, 2.5, 3], [4, 3], null]) {
    groups = invalid;
    const [question] = await generateDialogue(config, [target], scene, 'dictation', [], signal);
    assert.deepEqual(question.groups, [1, 3, 3]);
  }
  groups = [1, 3, 3];
  const [question] = await generateDialogue(config, [target], scene, 'dictation', [{ maxWordsPerGroup: 2 }], signal);
  assert.deepEqual(question.groups, [1, 2, 2, 2]);
  assert.equal(calls.mock.callCount(), 12);
});

test('ambiguous, conflicting and misindexed second opinions reject the round without extra billing', async t => {
  let check: unknown;
  const calls = t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const { mode } = JSON.parse(JSON.parse(String(init.body)).messages[1].content);
    return mode ? response(exercise) : response(check);
  });
  const progress = t.mock.fn();
  for (const row of [{ index: 0, answer: null }, { index: 0, answer: 'took' }, { index: 1, answer: 'taken' }]) {
    check = row;
    await assert.rejects(generateDialogue(config, [target], scene, 'cloze', [], signal, progress),
      row.index === 0 ? /唯一正确/ : /合格的对话/);
  }
  assert.equal(calls.mock.callCount(), 6);
  assert.equal(progress.mock.callCount(), 0);
});

test('a wrong count, duplicate index, duplicate sentence or malformed JSON never starts a partial round', async t => {
  const replies = [response(exercise), response(exercise, exercise), response(exercise, { ...exercise, index: 1 }),
    envelope('{'), Response.json({ choices: [] }), new Response('Bad gateway')];
  t.mock.method(globalThis, 'fetch', async () => replies.shift());
  const progress = t.mock.fn();
  while (replies.length) {
    await assert.rejects(generateDialogue(config, [target, target], scene, 'cloze', [], signal, progress), /合格的对话/);
  }
  assert.equal(progress.mock.callCount(), 0);
});

test('status and network failures are localizable and never expose the key or upstream response', async t => {
  const calls = t.mock.method(globalThis, 'fetch', async () => {
    const status = failures.shift();
    if (!status) throw new Error(config.apiKey);
    return new Response(config.apiKey, { status });
  });
  const failures = [401, 403, 429, 400, 500, 0];
  for (const pattern of [/denied/, /denied/, /quota/, /model/, /unavailable/, /network/]) {
    await assert.rejects(testConnection(config, signal), (err: unknown) => {
      assert.match(dialogueErrorMessage(err, false), pattern);
      assert.ok(!dialogueErrorMessage(err, true).includes(config.apiKey));
      return true;
    });
  }
  await assert.rejects(testConnection({ ...config, apiKey: '' }, signal), /HTTPS/);
  assert.equal(calls.mock.callCount(), 6);
});

test('cancellation stops work before sending and after an outstanding request', async t => {
  const ctrl = new AbortController();
  const calls = t.mock.method(globalThis, 'fetch', async () => {
    ctrl.abort();
    return response(exercise);
  });
  await assert.rejects(testConnection(config, ctrl.signal), { name: 'AbortError' });
  await assert.rejects(testConnection(config, ctrl.signal), { name: 'AbortError' });
  assert.equal(calls.mock.callCount(), 1);
});
