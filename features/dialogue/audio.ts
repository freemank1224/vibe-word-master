import { synthesizeDialogueWav } from '../../services/localTtsService.ts';
import { validateConnection } from './generationTransport.ts';
import type { DialogueAudio, DialogueQuestion, SpeechConnection } from './types.ts';

type Lines = Pick<DialogueQuestion, 'question' | 'reply'>;
type Part = keyof Lines;
const parts: Part[] = ['question', 'reply'];

export function validSpeech(config: SpeechConnection) {
  return validateConnection(config) && !!config.questionVoice.trim() && !!config.replyVoice.trim();
}

async function synthesize(text: string, part: Part, signal: AbortSignal, config?: SpeechConnection) {
  if (!config) return synthesizeDialogueWav(text, part === 'question' ? 'F2' : 'M2');
  if (!validSpeech(config)) throw new Error('Invalid speech settings');
  const base = config.endpoint.trim().replace(/\/+$/, '');
  const response = await fetch(base.endsWith('/audio/speech') ? base : base + '/audio/speech', {
    method: 'POST', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store',
    signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + config.apiKey.trim() },
    body: JSON.stringify({
      model: config.model.trim(), input: text, response_format: 'mp3',
      voice: (part === 'question' ? config.questionVoice : config.replyVoice).trim(),
    }),
  });
  if (!response.ok || !/^(audio\/|application\/octet-stream)/i.test(response.headers.get('content-type') ?? '')) {
    throw new Error('Speech service unavailable');
  }
  const blob = await response.blob();
  if (!blob.size) throw new Error('Empty audio');
  return blob;
}

// URLs belong to one exercise set. Replays, speed changes and retries reuse completed clips.
export class DialogueVoice implements DialogueAudio {
  private readonly urls = new Map<string, string>();
  private serial = 0;
  private interrupt?: () => void;

  async prepare(questions: Lines[], signal: AbortSignal, config?: SpeechConnection, progress?: (done: number) => void) {
    let done = 0;
    for (const question of questions) {
      for (const part of parts) {
        signal.throwIfAborted();
        const key = part + ':' + question[part];
        if (!this.urls.has(key)) {
          const blob = await synthesize(question[part], part, signal, config);
          signal.throwIfAborted();
          this.urls.set(key, URL.createObjectURL(blob));
        }
        progress?.(++done);
      }
    }
  }

  async play(question: Lines, part: Part | 'both', rate: number) {
    this.stop();
    const request = this.serial;
    for (const line of part === 'both' ? parts : [part]) {
      const url = this.urls.get(line + ':' + question[line]);
      if (request !== this.serial || !url || !await this.clip(url, rate)) return false;
    }
    return true;
  }

  private clip(url: string, rate: number) {
    return new Promise<boolean>(resolve => {
      const audio = new Audio(url);
      audio.playbackRate = rate;
      const finish = (ok: boolean) => {
        if (this.interrupt !== cancel) return;
        clearTimeout(timeout);
        this.interrupt = undefined;
        audio.onended = audio.onerror = null;
        audio.pause();
        resolve(ok);
      };
      const cancel = () => finish(false);
      const timeout = setTimeout(cancel, 40_000);
      this.interrupt = cancel;
      audio.onended = () => finish(true);
      audio.onerror = cancel;
      audio.play().catch(cancel);
    });
  }

  stop() {
    this.serial++;
    this.interrupt?.();
  }

  dispose() {
    this.stop();
    this.urls.forEach(url => URL.revokeObjectURL(url));
    this.urls.clear();
  }
}
