import { validateConnection } from './generationTransport.ts';
import { clearDialogueSettings, dialogueStorageKey as storageKey } from './clearSettings.ts';
import type { DialogueConnection, DialogueSettings } from './types.ts';
export { clearDialogueSettings };

type Fields = Record<string, unknown>;
const object = (value: unknown): value is Fields => !!value && typeof value === 'object' && !Array.isArray(value);

function connection(value: unknown): DialogueConnection | null {
  if (!object(value)) return null;
  const { endpoint, model, apiKey } = value;
  if (typeof endpoint !== 'string' || typeof model !== 'string' || typeof apiKey !== 'string') return null;
  const config = { endpoint: endpoint.trim(), model: model.trim(), apiKey: apiKey.trim() };
  return validateConnection(config) ? config : null;
}

// Serialize only fields the form owns. Never persist session tokens, drafts,
// extra metadata, or unrelated settings from the user's profile.
function checked(value: unknown): DialogueSettings | null {
  if (!object(value)) return null;
  const text = connection(value.text);
  if (!text) return null;
  if (value.speech === undefined) return { text };
  const speech = connection(value.speech);
  if (!speech || !object(value.speech)) return null;
  const { questionVoice, replyVoice } = value.speech;
  if (typeof questionVoice !== 'string' || !questionVoice.trim() ||
    typeof replyVoice !== 'string' || !replyVoice.trim()) return null;
  return { text, speech: { ...speech, questionVoice: questionVoice.trim(), replyVoice: replyVoice.trim() } };
}

function read(userId: string, purgeInvalid: boolean) {
  let raw: string | null;
  try {
    raw = localStorage.getItem(storageKey);
  } catch {
    return null;
  }
  if (raw === null) return null;
  try {
    const stored = JSON.parse(raw);
    const settings = stored?.owner === userId && checked(stored.settings);
    if (settings) return settings;
  } catch { /* Ignore malformed or old data, including provider text. */ }
  if (purgeInvalid) clearDialogueSettings();
  return null;
}

// One browser profile has one active Supabase identity. Remove the old record
// on account changes instead of accumulating credentials for past users.
export function restoreDialogueSettings(userId: string | null, previousId: string | null = null): DialogueSettings | null {
  if (!userId?.trim() || (previousId && previousId !== userId)) {
    clearDialogueSettings();
    return null;
  }
  return read(userId, true);
}

export function saveDialogueSettings(
  userId: string, settings: DialogueSettings | null, remember = false, previouslyRemembered = false,
): boolean {
  if (!userId?.trim()) return false;
  if (!settings || !remember) {
    if (clearDialogueSettings()) return true;
    // Don't claim to have erased a saved key if permissions were revoked.
    // Temporary use still works when storage was unavailable from the start.
    if (previouslyRemembered) return false;
    try {
      return localStorage.getItem(storageKey) === null;
    } catch {
      return true;
    }
  }
  const clean = checked(settings);
  if (!clean) return false;
  try {
    localStorage.setItem(storageKey, JSON.stringify({ owner: userId, settings: clean }));
    return true;
  } catch {
    return false;
  }
}

export function watchDialogueSettings(userId: string, apply: (settings: DialogueSettings | null) => void) {
  const sync = (event: StorageEvent) => {
    // Read the current record rather than replaying stale event payloads.
    // A tab handling a previous identity must never remove a newer user's key.
    if (event.key === storageKey || event.key === null) apply(read(userId, false));
  };
  window.addEventListener('storage', sync);
  return () => window.removeEventListener('storage', sync);
}
