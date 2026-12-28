import { DAY_MS } from '../../services/reviewScheduler.ts';
import { canonical } from './grading.ts';
import { fingerprint, mergeEvents, readEvents, writeEvents } from './memorySyncData.ts';
import type { DialogueMode, DialogueOutcome, DialogueTarget } from './types.ts';

// Append only. The numeric indexes are persisted, never raw prompts, answers or model output.
const issues = ['', 'verb_form', 'different_lemma', 'check_spelling_or_instruction',
  'missing_word', 'extra_word', 'transcription_mismatch', 'past_for_participle',
  'participle_for_past', 'word_form'];
const scenes = ['auto', 'transit', 'school', 'food', 'shopping', 'home', 'travel', 'work', 'leisure'];
const today = () => Math.floor(Date.now() / DAY_MS);
const modeIndex = (mode: DialogueMode) => mode === 'cloze' ? 0 : 1;

// Outcome codes: 0 independent, 1/2 hint level, 3 corrected, 4 revealed.
type WindowEntry = [day: number, outcome: number];
type Evidence = [day: number, outcome: number, issue: number, scene: number];

function skillKey(target: DialogueTarget, mode: DialogueMode) {
  return fingerprint(JSON.stringify([target.lemma, target.sense, target.role, mode]));
}

function load(userId: string) {
  const windows: WindowEntry[][] = [[], []];
  const records = new Map<number, Evidence[]>();
  for (const [at, , skill, code] of readEvents(userId)) {
    const day = Math.floor(at / DAY_MS);
    const kind = Math.floor(code / 1000);
    const outcome = Math.floor(code / 100) % 10;
    if (kind < 4) windows[kind % 2].push([day, outcome]);
    if (kind < 2 || kind === 4) {
      const history = records.get(skill) ?? [];
      history.push([day, outcome, Math.floor(code / 10) % 10, code % 10]);
      records.delete(skill);
      records.set(skill, history.slice(-4));
    }
  }
  return { windows: windows.map(w => w.slice(-20)), records: new Map([...records].slice(-32)) };
}

export function rememberOutcome(userId: string, event: DialogueOutcome): 'repeat' | void {
  if (!userId?.trim()) return;
  const { question, mode } = event;
  const reply = canonical(question.reply);
  if (!reply) return;
  const events = readEvents(userId);
  const sentence = fingerprint(reply);
  if (events.some(row => row[1] === sentence)) return 'repeat';

  const corrected = event.attempts > 1 || Boolean(event.firstIssue);
  const outcome = event.revealed ? 4 : event.hintLevel || (corrected ? 3 : 0);
  const issue = Math.max(0, issues.indexOf(event.firstIssue));
  const scene = Math.max(0, scenes.indexOf(question.scene));
  const code = modeIndex(mode) * 1000 + outcome * 100 + issue * 10 + scene;
  const time = Math.max(Date.now(), (events.at(-1)?.[0] ?? 0) + 1);
  const at = Math.min(time, (today() + 1) * DAY_MS - 1);
  writeEvents(userId, mergeEvents(events, [[at, sentence, skillKey(question, mode), code]]), true);
}

// Once two consecutive independent replies span different days, older mistakes
// stay resolved even if the learner practises again later on that second day.
function unresolved(history: Evidence[]) {
  for (let i = history.length - 1; i > 0; i--) {
    const previous = history[i - 1];
    const current = history[i];
    if (previous[1] === 0 && current[1] === 0 && previous[0] < current[0]) return history.slice(i + 1);
  }
  return history;
}

/** Read once for a whole selection pass, even for large libraries. */
export function targetHistory(userId: string, mode: DialogueMode) {
  const day = today();
  const records = load(userId).records;
  return (choices: DialogueTarget[]) => {
    let practisedToday = false;
    const preferred: DialogueTarget[] = [];
    let best = Infinity;
    for (const choice of choices) {
      const cloze = records.get(skillKey(choice, 'cloze')) ?? [];
      const dictation = records.get(skillKey(choice, 'dictation')) ?? [];
      const latest = Math.max(cloze.at(-1)?.[0] ?? 0, dictation.at(-1)?.[0] ?? 0);
      if (latest === day) practisedToday = true;
      // Recheck an unresolved form on a new sentence. Otherwise vary forms by recency.
      const history = mode === 'cloze' ? cloze : dictation;
      const priority = unresolved(history).some(row => row[1] !== 0) ? -1 : history.at(-1)?.[0] ?? 0;
      if (priority < best) {
        best = priority;
        preferred.length = 0;
      }
      if (priority === best) preferred.push(choice);
    }
    return { preferred, practisedToday };
  };
}

export function getBrief(userId: string, target: DialogueTarget, mode: DialogueMode): Record<string, unknown> {
  const state = load(userId);
  const window = state.windows[modeIndex(mode)];
  const clean = window.filter(row => row[1] === 0).length;
  const history = state.records.get(skillKey(target, mode)) ?? [];
  const errors = unresolved(history).filter(row => row[2] !== 0);
  const last = errors.at(-1)?.[2] ?? 0;
  const occurrences = errors.filter(row => row[2] === last).length;
  const recentScenes = history.map(row => row[3]).filter(Boolean).reverse();
  return {
    maxWordsPerSentence: window.length < 20 ? 9 : clean >= 17 ? 11 : clean < 12 ? 7 : 9,
    maxWordsPerGroup: mode === 'dictation' && last === 4 && occurrences >= 2 ? 2 : 3,
    maxNewBackgroundWords: 0,
    recent: {
      sample: history.length,
      independent: history.filter(row => row[1] === 0).length,
      withHints: history.filter(row => row[1] === 1 || row[1] === 2).length,
      ...(last ? { lastIssue: issues[last], occurrences } : {}),
    },
    avoidScenes: [...new Set(recentScenes)].slice(0, 2).map(index => scenes[index]),
    ...(mode === 'cloze' ? { questionCue: [1, 7, 8].includes(last) ? 'explicit time or auxiliary' : 'natural' } : {}),
  };
}
