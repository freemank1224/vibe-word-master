import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assessRecognizedImageText } from '../../supabase/functions/_shared/wordImageTextPolicy.ts';

const header = 'level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext';
const page = '1\t1\t0\t0\t0\t0\t0\t0\t1024\t1024\t-1\t';
const observation = (text: string, confidence: number, line = 1) => `5\t1\t1\t1\t${line}\t1\t20\t20\t120\t60\t${confidence}\t${text}`;
const tsv = (...words: string[]) => [header, page, ...words].join('\n');

test('rejects a clearly printed answer and ignores case and typographic variants', () => {
  assert.equal(assessRecognizedImageText(tsv(observation('ＡＰＰＬＥ!', 60)), 'apple'), 'rejected');
  assert.equal(assessRecognizedImageText(tsv(observation('co-operate', 50)), 'cooperate'), 'rejected');
});

test('rejects answers split across OCR boxes on the same line', () => {
  assert.equal(assessRecognizedImageText(tsv(observation('AP', 56), observation('PLE', 58)), 'apple'), 'rejected');
  assert.equal(assessRecognizedImageText(tsv(observation('give', 58), observation('up', 61)), 'give up'), 'rejected');
  assert.equal(assessRecognizedImageText(tsv(observation('AP', 56), observation('PLE', 58, 2)), 'apple'), 'clean');
});

test('blocks other clearly readable words while permitting ambiguous shapes', () => {
  assert.equal(assessRecognizedImageText(tsv(observation('LABEL', 92)), 'apple'), 'rejected');
  assert.equal(assessRecognizedImageText(tsv(observation('on', 59), observation('©', 90)), 'on'), 'clean');
  assert.equal(assessRecognizedImageText(tsv(observation('ON', 98)), 'on'), 'rejected');
});

test('requires a valid OCR result before marking an image clean', () => {
  assert.equal(assessRecognizedImageText(tsv(), 'apple'), 'clean');
  assert.equal(assessRecognizedImageText(page, 'apple'), 'clean');
  assert.equal(assessRecognizedImageText([page, observation('APPLE', 96)].join('\n'), 'apple'), 'rejected');
  assert.equal(assessRecognizedImageText(header, 'apple'), 'unavailable');
  assert.equal(assessRecognizedImageText('unreadable engine response', 'apple'), 'unavailable');
});
