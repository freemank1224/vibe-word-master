import assert from 'node:assert/strict';
import test from 'node:test';
import { entryDrillCorrection, isHomophonePair, meaningWithoutAnswer, needsMeaningContext, normalizeSpelling, spellingFeedback } from '../../utils/classicSpelling.ts';

test('entry drills keep a precise edit and praise the same repair, even in a phrase', () => {
  const doubled = entryDrillCorrection('hello', 'helo', true);
  assert.deepEqual([doubled.position, doubled.length], [3, 0]);
  assert.equal(doubled.clue, '连着写两个 l。');
  assert.equal(doubled.success, '两个 l 都写对了！');
  const swap = entryDrillCorrection('ice cream', '  ice   craem  ', false);
  assert.deepEqual([swap.position, swap.length], [10, 2]);
  assert.match(swap.clue, /e before a/);
  assert.match(swap.success, /order/);
});

test('entry does not congratulate a rejected full-width spelling or invent an error location', () => {
  for (const isZh of [false, true]) {
    const width = entryDrillCorrection('puff', 'ＰＵＦＦ', isZh);
    assert.match(width.clue, isZh ? /半角/ : /English/);
    assert.equal(width.position, undefined);
    for (const text of ['cat', '太阳', 'pffz']) {
      const change = entryDrillCorrection('puff', text, isZh);
      assert.equal(change.position, undefined);
      assert.match(change.clue, isZh ? /对照/ : /above/);
    }
  }
});

test('a manually saved meaning must not reveal the spelling during a question or extra practice', () => {
  assert.equal(meaningWithoutAnswer('阳光（ＳＵＮ）', 'Sun'), '阳光(…)');
  assert.equal(meaningWithoutAnswer('SUN', 'sun'), '');
  assert.equal(meaningWithoutAnswer('朋友', 'friend'), '朋友');
});

test('normalization accepts full-width typing, case and repeated spaces while preserving word boundaries', () => {
  assert.equal(normalizeSpelling('　Ｉｃｅ \t  ＣＲＥＡＭ　'), 'ice cream');
  assert.equal(normalizeSpelling("  I'M   Here! "), "i'm here!");
  assert.notEqual(normalizeSpelling('ice cream'), normalizeSpelling('icecream'));
  assert.equal(spellingFeedback('ice cream', '   Ice  CREAM ', true).kind, 'correct');
  assert.equal(spellingFeedback('cat', '　 ', true).kind, 'empty');
});

test('one edit gives a local hint, a repair range and praise for that repair in either language', () => {
  const cases = [
    ['friend', 'frend', 'missing', 2, 0, 'i'],
    ['apple', 'aple', 'missing', 2, 0, 'p'],
    ['school', 'shool', 'missing', 1, 0, 'c'],
    ['boat', 'baot', 'swap', 1, 2, 'oa'],
    ['book', 'bookk', 'extra', 4, 1, ''],
    ['cat', 'cut', 'replace', 1, 1, 'a'],
    ['cat', '  at', 'missing', 2, 0, 'c'],
    ['cat', 'ca  ', 'missing', 2, 0, 't'],
    ['ice cream', 'icecream', 'missing', 3, 0, ' '],
    ['school', 'sch   ool', 'extra', 3, 3, ''],
    ['ice cream', '　Ｉｃｅ   ＣＲＡＥＭ　', 'swap', 9, 2, 'ea'],
    ['ice cream', '  ice   ream ', 'missing', 8, 0, 'c'],
    ['fine', 'ﬁme', 'replace', 1, 1, 'n'],
    ['cat', 'c𝐮t', 'replace', 1, 2, 'a'],
  ] as const;
  for (const [target, input, kind, position, length, fix] of cases) {
    for (const isZh of [true, false]) {
      const feedback = spellingFeedback(target, input, isZh);
      assert.deepEqual([feedback.kind, feedback.position, feedback.length], [kind, position, length], input);
      assert.equal(normalizeSpelling(input.slice(0, position) + fix + input.slice(position + length)), target);
      for (const text of [feedback.message, feedback.clue, feedback.success]) {
        assert.ok(text.length > 0);
        assert.equal(/\p{Script=Han}/u.test(text), isZh);
      }
      assert.ok(!feedback.clue.toLowerCase().includes(target));
    }
  }
  const doubled = spellingFeedback('apple', 'aple', true);
  assert.match(doubled.clue, /两个 p/);
  assert.match(doubled.success, /两个 p/);
  assert.match(spellingFeedback('friend', 'frend', true).message, /r 和 e/);
  assert.match(spellingFeedback('boat', 'baot', true).clue, /o.*a/);
});

test('multiple differences and unfamiliar symbols do not get a guessed letter correction', () => {
  for (const [target, input] of [['friend', 'fand'], ['book', 'boookk'], ['an apple', 'a aply'], ['cat', 'c猫t']]) {
    const feedback = spellingFeedback(target, input, true);
    assert.equal(feedback.kind, 'multiple');
    assert.equal(feedback.position, undefined);
    assert.equal(feedback.length, undefined);
    assert.ok(!feedback.clue.includes(target));
  }
  assert.match(spellingFeedback('friend', 'fand', true).clue, /6 个字母/);
  assert.match(spellingFeedback('an apple', 'a aply', true).clue, /2 个词/);
});

test('known homophones get a meaning cue before a spelling hint, without fuzzy matching', () => {
  for (const [word, other] of [['ＳＵＮ', ' son '], ['sea', 'SEE'], ['two', 'too'], ['to', 'two'], ['right', 'write']]) {
    assert.ok(needsMeaningContext(word));
    assert.ok(isHomophonePair(word, other));
    assert.ok(isHomophonePair(other, word));
    const feedback = spellingFeedback(word, other, true);
    assert.equal(feedback.kind, 'homophone');
    assert.match(feedback.clue, /意思/);
    assert.equal(feedback.position, undefined);
  }
  assert.ok(!needsMeaningContext('sunny'));
  assert.ok(!needsMeaningContext('the sun'));
  assert.ok(!isHomophonePair('sun', 'SUN'));
  assert.ok(!isHomophonePair('sun', 'see'));
  assert.ok(!isHomophonePair('read', 'red'));
  assert.ok(!isHomophonePair('ship', 'sheep'));
});
