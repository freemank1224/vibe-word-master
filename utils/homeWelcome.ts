type WelcomeUser = {
  id: string;
  created_at?: string;
  last_sign_in_at?: string;
  user_metadata?: Record<string, unknown>;
  app_metadata?: Record<string, unknown>;
};

export function needsWelcome(user: WelcomeUser) {
  if (user.user_metadata?.welcome_tour === 'done') return false;
  try { if (localStorage.getItem(`welcome-tour:${user.id}`) === 'done') return false; } catch {}
  if (user.user_metadata?.welcome_tour === 'pending') return true;
  const ageAtLogin = Date.parse(user.last_sign_in_at ?? '') - Date.parse(user.created_at ?? '');
  return user.app_metadata?.provider === 'google' && ageAtLogin >= 0 && ageAtLogin < 60000
    && Date.now() - Date.parse(user.last_sign_in_at ?? '') < 86400000;
}

export type TourSave = { sessionId: string; outcome: 'local' | 'cloud' };
export type TourState = 'home' | 'adding' | TourSave | null;

export function initialTour(user: WelcomeUser | null, directAdd: boolean): TourState {
  if (!user || !needsWelcome(user)) return null;
  return directAdd ? 'adding' : 'home';
}

// The guided test always belongs to the batch the learner just saved.
// Dashboard ordering and any previous multi-selection are unrelated.
export function savedTourBatch(save: TourSave, words: readonly { sessionId: string; text: string; deleted?: boolean }[]) {
  const batch = words.filter(word => word.sessionId === save.sessionId && !word.deleted && word.text.trim());
  return { ...save, count: batch.length, example: batch[0]?.text };
}
