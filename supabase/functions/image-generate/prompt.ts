type PartOfSpeech = 'noun' | 'verb' | 'adjective' | 'adverb' | 'function' | 'phrase';

const depiction: Record<PartOfSpeech, string> = {
  noun: 'Center a recognizable instance of the referent, with the features that distinguish it from similar things.',
  verb: 'Freeze the action in progress. Show who is acting, what they act on, and any visible result.',
  adjective: 'Make the property obvious with a visual contrast between otherwise similar subjects.',
  adverb: 'Communicate the manner of the action through posture, motion and visible effects.',
  function: 'Make the relationship between the subjects clear through their positions, poses or actions.',
  phrase: 'Illustrate the overall meaning of the expression as one coherent scene.',
};

const partOfSpeechAliases = new Map<string, PartOfSpeech>([
  ['n', 'noun'], ['noun', 'noun'],
  ['v', 'verb'], ['vt', 'verb'], ['vi', 'verb'], ['verb', 'verb'],
  ['adj', 'adjective'], ['adjective', 'adjective'],
  ['adv', 'adverb'], ['adverb', 'adverb'],
  ['phr', 'phrase'], ['phrase', 'phrase'],
  ['prep', 'function'], ['preposition', 'function'], ['conj', 'function'], ['conjunction', 'function'],
  ['pron', 'function'], ['pronoun', 'function'], ['det', 'function'], ['determiner', 'function'],
  ['art', 'function'], ['article', 'function'], ['particle', 'function'], ['aux', 'function'],
  ['auxiliary', 'function'], ['int', 'function'], ['interjection', 'function'],
]);

export const buildPrompt = (word: string, partOfSpeech?: string): string => {
  const concept = word.trim().replace(/\s+/g, ' ');
  const part = (partOfSpeech || '').trim().toLowerCase().replace(/\./g, '');
  const strategy = partOfSpeechAliases.get(part) ?? (concept.includes(' ') ? 'phrase' : undefined);

  return [
    'Create one colorful cartoon scene whose objects, actions or spatial relationships convey the concept on their own.',
    strategy ? depiction[strategy] : 'Choose the most recognizable visual interpretation and give it a clear focal point.',
    'Use a simple background and plain, completely blank surfaces. Omit signs, blackboards, posters and screens unless essential to the scene. If included, leave them blank, along with packaging, clothes, books and other surfaces.',
    'Keep the entire image free of writing in any script: no words, letters, numbers, symbols resembling writing, captions, labels, logos, watermarks or pretend lettering. This applies to every part of the scene, including snow, sand, pavement, shadows and other materials where shapes can be drawn or arranged.',
    `Concept reference for interpretation only (never draw or spell it, its variants or its translation): ${JSON.stringify(concept)}`,
  ].join('\n');
};
