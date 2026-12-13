import suffixStems from '../scripts/adjectiveForms.ts';
import { formKey } from './wordFamilyStudy.ts';
import type { WordFamily } from './wordFamilyTypes.ts';

const words = (text: string) => new Set(text.trim().split(/\s+/));

// Spelling flags alone cannot distinguish gradability, adjective senses or
// normal usage. Readers usually encounter "number" as a noun.
const omit = words(`
  ancient arch august chief choice complete correct croupy cut darned dead divine exact extreme
  fain false fell flash fly game golden human left minute mute numb perfect pussy right sere
  square squint unique very wooden wrong
`);

// Hunspell sometimes lists the degrees separately or puts a flag on only one
// of them. These common stems have regular spelling, including un- derivatives.
const extra = words(`
  able apt brief cross cute fine grey light long loose ripe still trite uneasy unfriendly
  unhealthy unkind unlucky unsightly unworthy white worldly
`);

// Doubling depends on stress and spelling, so do not use a general CVC rule.
const doubled = words(`
  big dim drab dun fat fit flat glad glib glum grim hip hot mad prim red sad slim smug snug
  squat tan thin trim wan wet
`);

// The two patterns coexist for these adjectives.
const both = words(`
  clever common costly cruel friendly gentle handsome healthy humble likely lovely mellow narrow
  pleasant polite quiet shallow simple sincere stupid subtle unhappy unlikely
`);

// Prefer familiar, gradable senses. WordNet's adjective tag also covers
// nationalities, ordinals and classifiers, so it cannot license "more" alone.
const analytical = words(`
  abrupt absurd abundant accurate acrid active acute adventurous adverse affordable afraid
  aggressive agreeable alert amazing ambitious amused amusing anxious appropriate artificial
  artistic ashamed astute attracted attractive austere authentic aware awkward balanced
  beautiful beneficial boring brilliant capable careful careless casual cautious challenging
  charming cheerful colorful colourful comfortable compact competitive complex complicated
  comprehensive concise confident confused confusing considerable considerate convenient
  convincing corrupt courageous creative critical crowded curious dangerous delicate delicious
  demanding dependable depressed depressing desperate destructive determined developed devout
  difficult direct disappointed disappointing discreet distant diverse dramatic eager economical
  effective efficient elegant embarrassed embarrassing emotional encouraging energetic enjoyable
  entertaining enthusiastic even excited exciting exhausted exhausting expensive experienced
  expressive familiar famous fascinating fashionable flexible foolish fragile frequent
  frightened frightening frustrated frustrating fun generous grateful harmful helpful honest
  hopeful hostile humorous imaginative impatient important impressive impure independent
  influential innovative inspired inspiring intelligent intense interested interesting jagged
  jealous joyful knowledgeable lavish logical loyal mature meaningful memorable modern modest
  mysterious naive natural necessary nervous noticeable nutritious obscene obscure obtuse
  obvious opaque open optimistic organized outgoing outstanding painful patient peaceful popular
  positive powerful practical precise private productive professional profound promising proper
  protective punctual rapid realistic reasonable recent relaxed relaxing reliable remarkable
  remote respectful responsible robust romantic rugged satisfied satisfying secure sedate
  sensitive serene serious severe shocked shocking significant silent similar skilful skillful
  slippery sociable solemn solid spacious special stable stubborn successful succinct suitable
  surprised surprising talented talkative thorough thoughtful timid tired traditional tranquil
  trustworthy uncomfortable understanding unusual useful valuable violent vivid vulgar willing
  wonderful worried
`);

const regular = new Set([...suffixStems, ...extra, ...doubled, ...both]);

function degrees(headword: string, comparative: string[], superlative: string[]): WordFamily {
  const forms: WordFamily['forms'] = [{ role: 'positive', text: headword }];
  for (const text of comparative) forms.push({ role: 'comparative', text });
  for (const text of superlative) forms.push({ role: 'superlative', text });
  return { kind: 'adjective', headword, forms };
}

// Only index the exceptions. Keep ambiguous roots in a stable order.
const irregular = [
  degrees('good', ['better'], ['best']),
  degrees('well', ['better'], ['best']),
  degrees('bad', ['worse'], ['worst']),
  degrees('ill', ['worse'], ['worst']),
  degrees('many', ['more'], ['most']),
  degrees('much', ['more'], ['most']),
  degrees('little', ['less'], ['least']),
  degrees('far', ['farther', 'further'], ['farthest', 'furthest']),
  degrees('old', ['older', 'elder'], ['oldest', 'eldest']),
  degrees('shy', ['shyer', 'shier'], ['shyest', 'shiest']),
  degrees('sly', ['slier', 'slyer'], ['sliest', 'slyest']),
  degrees('wry', ['wrier', 'wryer'], ['wriest', 'wryest']),
];
const exceptions = new Map<string, WordFamily[]>();
for (const family of irregular) {
  regular.delete(family.headword);
  for (const { text } of family.forms) {
    const candidates = exceptions.get(text);
    if (candidates) candidates.push(family);
    else exceptions.set(text, [family]);
  }
}

function regularDegrees(word: string) {
  if (analytical.has(word)) return degrees(word, [`more ${word}`], [`most ${word}`]);
  if (!regular.has(word) || omit.has(word)) return null;
  const stem = doubled.has(word) ? word + word.at(-1) : word.replace(/e$/, '').replace(/([^aeiou])y$/, '$1i');
  const comparative = [`${stem}er`];
  const superlative = [`${stem}est`];
  if (both.has(word)) {
    comparative.push(`more ${word}`);
    superlative.push(`most ${word}`);
  }
  return degrees(word, comparative, superlative);
}

export async function adjectiveFamilies(input: string): Promise<WordFamily[]> {
  const key = formKey(input);
  const matches = (exceptions.get(key) ?? []).map(family => ({
    ...family, forms: family.forms.map(form => ({ ...form })),
  }));
  // Derive only the possible stems for this spelling, then require a listed
  // adjective and an exact forward match. E.g. "happier" works, "happyer" does not.
  const roots = new Set([key.replace(/^(?:more|most) /, '')]);
  const stem = key.replace(/(?:er|est)$/, '');
  if (stem !== key) {
    roots.add(stem);
    roots.add(stem + 'e');
    if (stem.endsWith('i')) roots.add(stem.slice(0, -1) + 'y');
    if (doubled.has(stem.slice(0, -1))) roots.add(stem.slice(0, -1));
  }
  for (const root of roots) {
    const family = regularDegrees(root);
    if (family?.forms.some(form => form.text === key)) matches.push(family);
  }
  return matches;
}
