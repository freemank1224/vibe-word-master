export function normalizeSpelling(raw: string): string {
  return raw.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ');
}

/** Some manually entered Chinese definitions include the spelling in parentheses. */
export function meaningWithoutAnswer(meaning: string, target: string): string {
  const answer = normalizeSpelling(target);
  const cue = normalizeSpelling(meaning);
  if (!answer || !cue.includes(answer)) return meaning;
  const hidden = cue.replaceAll(answer, '…');
  return /[\p{L}\p{N}]/u.test(hidden) ? hidden : '';
}

// Whole words only. Avoid guessing from similar spellings or ambiguous readings such as "read".
const homophones = [
  ['sun', 'son'], ['see', 'sea'], ['hear', 'here'], ['right', 'write'],
  ['to', 'too', 'two'], ['for', 'four'], ['one', 'won'], ['eight', 'ate'],
  ['by', 'buy', 'bye'], ['there', 'their', "they're"], ['know', 'no'],
  ['blue', 'blew'], ['new', 'knew'], ['be', 'bee'], ['eye', 'i'],
  ['meet', 'meat'], ['pair', 'pear'], ['flower', 'flour'], ['week', 'weak'],
  ['night', 'knight'], ['tail', 'tale'], ['plane', 'plain'], ['hole', 'whole'],
];

export function isHomophonePair(target: string, input: string): boolean {
  const word = normalizeSpelling(target);
  const answer = normalizeSpelling(input);
  return word !== answer && homophones.some(group => group.includes(word) && group.includes(answer));
}

export function needsMeaningContext(target: string): boolean {
  const word = normalizeSpelling(target);
  return homophones.some(group => group.includes(word));
}

interface SpellingFeedback {
  kind: string;
  message: string;
  clue: string;
  success: string;
  position?: number;
  length?: number;
}

/** Word entry already shows the target. Keep its stricter spelling check separate
 * from dictation, which also accepts compatibility characters such as Ａ. */
export function entryDrillCorrection(target: string, input: string, isZh: boolean) {
  const change = spellingFeedback(target, input, isZh);
  if (change.kind === 'correct') {
    return { ...change, clue: isZh ? '切到半角英文，再拼一遍。' : 'Use standard English letters and try again.',
      success: isZh ? '这次拼对啦！' : 'You got it!' };
  }
  if (change.position === undefined) {
    return { ...change, clue: isZh ? '对照上面的单词，从头慢慢拼。' : 'Check the word above and try again.' };
  }
  return change;
}

// setSelectionRange uses UTF-16 offsets in the original field, including any extra spaces.
function selection(input: string, start: number, length: number) {
  let offset = input.length - input.trimStart().length;
  let normalized = 0;
  const boundaries = [offset];
  for (const [part] of input.trim().matchAll(/\s+|.\p{M}*/gu)) {
    if (normalized >= start + length) break;
    offset += part.length;
    normalized += /^\s/.test(part) ? 1 : normalizeSpelling(part).length;
    boundaries[normalized] = offset;
  }
  const from = boundaries[start];
  const to = boundaries[start + length];
  // An expanded ligature may have no corresponding cursor position.
  return from == null || to == null ? {} : { position: from, length: to - from };
}

/** Give a specific correction only when one edit accounts for the entire difference. */
export function spellingFeedback(target: string, input: string, isZh: boolean): SpellingFeedback {
  const word = normalizeSpelling(target);
  const answer = normalizeSpelling(input);
  const t = (zh: string, en: string) => isZh ? zh : en;
  const success = t('这次拼对了！', 'You got it this time!');
  if (!answer || !word) return {
    kind: 'empty', message: t('先试着拼一拼。', 'Try typing the word.'),
    clue: t('没听清？再听一遍。', 'Listen again if you need to.'), success,
  };
  if (word === answer) return { kind: 'correct', message: t('拼对了！', 'Correct!'), clue: '', success };
  if (isHomophonePair(word, answer)) return {
    kind: 'homophone', message: t('你听对了音！还有一个词也这样读。', 'You heard it right! Another word sounds the same.'),
    clue: t('看看意思，再试试另一个词。', 'Check the meaning and try another spelling.'),
    success: t('这次选对同音词了！', 'You picked the right word!'),
  };

  let start = 0;
  while (start < word.length && word[start] === answer[start]) start++;
  let end = word.length;
  let stop = answer.length;
  while (end > start && stop > start && word[end - 1] === answer[stop - 1]) { end--; stop--; }
  const wanted = word.slice(start, end);
  const typed = answer.slice(start, stop);
  const range = () => selection(input, start, typed.length);
  const letter = (s: string) => /^[a-z]$/.test(s);

  if (!typed && wanted === ' ') return {
    kind: 'missing', ...range(), message: t('两个词之间少了空格。', 'A space is missing between two words.'),
    clue: t(`在 ${word[start - 1]} 和 ${word[end]} 之间按一下空格。`, `Add a space between ${word[start - 1]} and ${word[end]}.`),
    success: t('空格加对了！', 'You put the space in the right place!'),
  };
  if (!wanted && typed === ' ') return {
    kind: 'extra', ...range(), message: t('这里多了一个空格。', 'There is an extra space.'),
    clue: t('把空格两边的字母连起来。', 'Join the letters on either side.'), success: t('你把字母连对了！', 'You joined them correctly!'),
  };
  if (!typed && letter(wanted)) {
    if (word[start - 1] === wanted && word[start - 2] !== wanted && word[end] !== wanted) return {
      kind: 'missing', ...range(), message: t('有个字母要连写两次。', 'One letter needs to be doubled.'),
      clue: t(`连着写两个 ${wanted}。`, `Write ${wanted} twice in a row.`),
      success: t(`两个 ${wanted} 都写对了！`, `You doubled the ${wanted}!`),
    };
    const message = start === 0 || word[start - 1] === ' ' ? t('这个词开头少了一个字母。', 'A letter is missing at the start of this word.')
      : end === word.length || word[end] === ' ' ? t('这个词末尾少了一个字母。', 'A letter is missing at the end of this word.')
      : t(`${word[start - 1]} 和 ${word[end]} 之间少了一个字母。`, `A letter is missing between ${word[start - 1]} and ${word[end]}.`);
    return {
      kind: 'missing', ...range(), message, clue: t(`这里补上 ${wanted}。`, `Add ${wanted} here.`),
      success: t(`你把 ${wanted} 补回来了！`, `You found the missing ${wanted}!`),
    };
  }
  if (!wanted && letter(typed)) return {
    kind: 'extra', ...range(), message: t('多写了一个字母。', 'There is one extra letter.'),
    clue: t(`去掉这里的 ${typed}。`, `Remove this ${typed}.`), success: t(`你找到了多写的 ${typed}！`, `You spotted the extra ${typed}!`),
  };
  if (/^[a-z]{2}$/.test(wanted) && typed === wanted[1] + wanted[0]) return {
    kind: 'swap', ...range(), message: t('两个字母的位置反了。', 'Two letters are in reverse order.'),
    clue: t(`先写 ${wanted[0]}，再写 ${wanted[1]}。`, `Write ${wanted[0]} before ${wanted[1]}.`),
    success: t('这两个字母的顺序对了！', 'You got the order right!'),
  };
  if (word.length > 1 && letter(wanted) && letter(typed)) return {
    kind: 'replace', ...range(), message: t(`看看这里的 ${typed}，要换个字母。`, `Try a different letter here instead of ${typed}.`),
    clue: t(`把 ${typed} 换成 ${wanted}。`, `Change ${typed} to ${wanted}.`),
    success: t(`这里的 ${wanted} 改对了！`, `You fixed it with ${wanted}!`),
  };

  const count = word.split(' ').length;
  const clue = count > 1 ? t(`这里有 ${count} 个词，试着一个一个拼。`, `Try spelling these ${count} words one at a time.`)
    : /^[a-z]+$/.test(word) && word.length > 1 ? t(`这个词有 ${word.length} 个字母。`, `This word has ${word.length} letters.`)
    : t('再听一遍，想想怎么拼。', 'Listen again and think about the spelling.');
  return { kind: 'multiple', message: t('再听一遍，从开头慢慢拼。', 'Listen again and start with the first sound.'), clue, success };
}
