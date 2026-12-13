export type FamilyKind = 'verb' | 'adjective' | 'noun';

export type FormRole = 'base' | 'present' | 'third' | 'past' | 'participle' | 'ing'
  | 'modal' | 'modalPast' | 'positive' | 'comparative' | 'superlative' | 'singular' | 'plural';

export interface WordForm {
  role: FormRole;
  text: string;
}

/** Stored per meaning. Different senses of the same spelling can have different roots. */
export interface WordFamilyRef {
  kind: FamilyKind;
  headword: string;
}

export interface WordFamily extends WordFamilyRef {
  forms: WordForm[];
}
