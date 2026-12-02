export function homeMonster(userId: string, date: string) {
  let hash = 2166136261;
  for (const character of `${userId}:${date}`) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return (hash >>> 0) % 7;
}

export function needsWelcome(user: { id: string; created_at?: string; last_sign_in_at?: string; user_metadata?: Record<string, unknown>; app_metadata?: Record<string, unknown> }) {
  if (user.user_metadata?.welcome_tour === 'done') return false;
  try { if (localStorage.getItem(`welcome-tour:${user.id}`) === 'done') return false; } catch {}
  if (user.user_metadata?.welcome_tour === 'pending') return true;
  const ageAtLogin = Date.parse(user.last_sign_in_at ?? '') - Date.parse(user.created_at ?? '');
  return user.app_metadata?.provider === 'google' && ageAtLogin >= 0 && ageAtLogin < 60000
    && Date.now() - Date.parse(user.last_sign_in_at ?? '') < 86400000;
}
