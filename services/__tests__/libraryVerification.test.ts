import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  DICTIONARY_CONFIG, fetchLocalWordList, libraryError, reconcileLibrarySelection, summarizeLibrary,
  verifyLoadedLibraries,
} from '../libraryVerification.ts';

test('an empty or custom-only library does not fetch any local or cloud resources', async context => {
  const fetch = context.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected fetch'); });
  const results = await verifyLoadedLibraries([
    { text: 'one', tags: ['Custom'] },
    { text: 'two', tags: ['Primary'], deleted: true },
    { text: 'three' },
  ]);
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(Object.keys(results).length, DICTIONARY_CONFIG.length);
  assert.ok(Object.values(results).every(result => result.status === 'empty'));
  assert.equal(results.Primary.sourceWordCount, 439);
});

test('the menu and importer share only tagged source downloads, never account results', async context => {
  const requested: string[] = [];
  context.mock.method(globalThis, 'fetch', async (path: string) => {
    requested.push(path);
    return new Response('hello\nworld\n');
  });
  const primary = DICTIONARY_CONFIG[0].localPath;
  const junior = DICTIONARY_CONFIG[1].localPath;
  const [first, second, imported] = await Promise.all([
    verifyLoadedLibraries([
      { text: ' HELLO ', tags: ['Primary', 'Junior'] },
      { text: 'world', tags: ['Primary', 'Primary'] },
      { text: 'world', tags: ['Junior'], deleted: true },
    ]),
    verifyLoadedLibraries([{ text: 'Other', tags: ['Primary'] }]),
    fetchLocalWordList(primary),
  ]);
  assert.deepEqual(requested.sort(), [junior, primary]);
  assert.equal(first.Primary.userWordCount, 2);
  assert.equal(first.Primary.status, 'complete');
  assert.equal(first.Junior.completionRate, 50);
  assert.deepEqual(first.Junior.missingWords, ['world']);
  assert.equal(second.Primary.completionRate, 0);
  imported.pop();
  assert.deepEqual(await fetchLocalWordList(primary), ['hello', 'world']);
  assert.equal(requested.length, 2);
});

test('a failed or empty word list is retryable and does not erase selected libraries', async context => {
  context.mock.method(console, 'warn', () => {});
  let attempts = 0;
  context.mock.method(globalThis, 'fetch', async () => {
    attempts++;
    if (attempts === 1) return new Response('', { status: 500 });
    return new Response(attempts === 2 ? '  \n' : 'word');
  });
  const words = [{ text: 'word', tags: ['Senior'] }];
  const selection = new Set(['Senior']);
  for (let i = 0; i < 2; i++) {
    const results = await verifyLoadedLibraries(words);
    assert.equal(results.Senior.status, 'error');
    assert.equal(reconcileLibrarySelection(selection, results, 90), selection);
  }
  assert.equal((await verifyLoadedLibraries(words)).Senior.status, 'complete');
  assert.equal(attempts, 3);
});

test('fresh data controls post-import selection, including partial and failed imports', () => {
  const source = Array.from({ length: 100 }, (_, index) => String(index));
  const atMinimum = summarizeLibrary(DICTIONARY_CONFIG[0], source.slice(0, 90), source);
  const partial = summarizeLibrary(DICTIONARY_CONFIG[1], source.slice(0, 25), source);
  const results = { Primary: atMinimum, Junior: partial, Senior: libraryError('Senior') };
  assert.equal(partial.missingWords.length, 10);
  assert.equal(atMinimum.completionRate, 90);
  assert.equal(atMinimum.isComplete, false);
  const all = new Set(['All']);
  assert.equal(reconcileLibrarySelection(all, results, 90, 'Junior'), all);
  assert.equal(reconcileLibrarySelection(all, results, 90, 'Senior'), all);
  assert.deepEqual(reconcileLibrarySelection(all, results, 90, 'Primary'), new Set(['Primary']));
  assert.deepEqual(reconcileLibrarySelection(new Set(['Junior']), results, 90), new Set(['Custom']));
  const selected = new Set(['Custom', 'Primary']);
  assert.equal(reconcileLibrarySelection(selected, results, 90, 'Primary'), selected);
});

test('the built-in word counts match all five bundled files', async () => {
  for (const config of DICTIONARY_CONFIG) {
    const source = await readFile(new URL('../../public' + config.localPath, import.meta.url), 'utf8');
    const words = source.split('\n').map(word => word.trim()).filter(Boolean);
    assert.equal(words.length, config.wordCount);
    assert.equal(summarizeLibrary(config, words, words).completionRate, 100);
  }
});
