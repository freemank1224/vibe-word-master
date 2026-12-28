export type DialogueConnection = { endpoint: string; model: string; apiKey: string };
export type SpeechConnection = DialogueConnection & { questionVoice: string; replyVoice: string };
export type DialogueSettings = { text: DialogueConnection; speech?: SpeechConnection };
export type DialogueMode = 'cloze' | 'dictation';
export type DialogueTarget = {
  wordId: string;
  lemma: string;
  sense: string;
  answer: string;
  role: string;
  forms: string[];
  past?: string;
  participle?: string;
};
export type DialogueQuestion = DialogueTarget & {
  id: string;
  scene: string;
  question: string;
  before: string;
  after: string;
  reply: string;
  groups: number[];
  cue: string;
  hint: string;
  explanation: string;
  translation: string;
};
export type DialogueOutcome = {
  question: DialogueQuestion;
  mode: DialogueMode;
  hintLevel: 0 | 1 | 2;
  attempts: number;
  revealed: boolean;
  firstIssue: string;
  durationMs: number;
};
// One stats event per completed test, never the dialogue or the learner's text.
export type DialogueRoundScore = {
  id: string;
  occurredAt: number;
  mode: DialogueMode;
  testCount: number;
  correctCount: number;
  points: number;
};
export interface DialogueAudio {
  play(question: DialogueQuestion, part: 'question' | 'reply' | 'both', rate: number): Promise<boolean>;
  stop(): void;
}
