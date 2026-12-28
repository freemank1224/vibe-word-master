// Startup can discard stale keys before loading any authenticated features.
export const dialogueStorageKey = 'vibe.dialogue.settings.v1';

export function clearDialogueSettings(): boolean {
  try {
    localStorage.removeItem(dialogueStorageKey);
    return true;
  } catch {
    return false;
  }
}
