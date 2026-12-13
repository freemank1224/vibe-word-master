export type WordImageTextAssessment = 'clean' | 'rejected' | 'unavailable';

const lettersAndDigits = (text: string) => text.normalize('NFKC')
  .toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

export function assessRecognizedImageText(tsv: string, target: string): WordImageTextAssessment {
  const rows = tsv.split(/\r?\n/);
  const firstRow = rows[0].startsWith('level\tpage_num\t') ? rows[1] : rows[0];
  // TessBaseAPI starts directly at the page record; CLI TSV adds a column header.
  if (!firstRow?.startsWith('1\t') || firstRow.split('\t').length < 11) return 'unavailable';

  const answer = lettersAndDigits(target);
  const answerConfidence = [...answer].length < 4 ? 70 : 45;
  const lines = new Map<string, string[]>();

  for (const row of rows) {
    const fields = row.split('\t');
    if (fields[0] !== '5') continue;
    const confidence = Number(fields[10]);
    const word = lettersAndDigits(fields.slice(11).join(' '));
    if (!Number.isFinite(confidence) || !word) continue;

    // Short strings are more easily hallucinated from illustration shapes.
    if (word === answer && confidence >= answerConfidence) return 'rejected';
    if (confidence >= 78 && /\p{L}/u.test(word) && [...word].length >= 3) return 'rejected';

    // OCR can split painted letters or hyphenated phrases into separate boxes.
    const lineKey = fields.slice(1, 5).join(':');
    const words = lines.get(lineKey) ?? [];
    words.push(confidence >= answerConfidence ? word : ' ');
    lines.set(lineKey, words);
  }

  if (answer && [...lines.values()].some(words => {
    for (let start = 0; start < words.length; start++) {
      let combined = '';
      for (let index = start; index < words.length; index++) {
        combined += words[index];
        if (!answer.startsWith(combined)) break;
        if (combined === answer) return true;
      }
    }
    return false;
  })) return 'rejected';

  return 'clean';
}
