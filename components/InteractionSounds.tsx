import { useEffect } from 'react';
import { playInteractionSound, unlockInteractionAudio } from '../utils/companionSound';
import { installInteractionSounds } from '../utils/interactionSounds';

export function InteractionSounds() {
  useEffect(() => installInteractionSounds(document, playInteractionSound, unlockInteractionAudio), []);
  return null;
}
