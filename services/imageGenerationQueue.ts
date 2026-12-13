import { requestImageGenerationViaEdge, withImageDeadline, type ImageGenerationEdgeRequest, type ImageGenerationEdgeResult } from './imageGenerationEdge.ts';

type QueueOptions = Omit<ImageGenerationEdgeRequest, 'word' | 'preferServerPersist'> & { priority?: 'interactive' | 'background' };
type QueueTask = {
  request: ImageGenerationEdgeRequest;
  key: string;
  interactive: boolean;
  result: Promise<ImageGenerationEdgeResult>;
  resolve: (value: ImageGenerationEdgeResult) => void;
  reject: (reason: unknown) => void;
};

export class ImageGenerationQueue {
  private queue: QueueTask[] = [];
  private active?: QueueTask;
  private generate: typeof requestImageGenerationViaEdge;
  private timeoutMs?: number;

  constructor(generate = requestImageGenerationViaEdge, timeoutMs?: number) {
    this.generate = generate;
    this.timeoutMs = timeoutMs;
  }

  private async pump() {
    if (this.active) return;
    const task = this.queue.shift();
    if (!task) return;
    this.active = task;
    try {
      // Only an active task gets a clock. Never replay an ambiguous timeout.
      task.resolve(await withImageDeadline(signal => this.generate(task.request, signal), this.timeoutMs));
    } catch (error) {
      task.reject(error);
    } finally {
      this.active = undefined;
      void this.pump();
    }
  }

  private schedule(task: QueueTask) {
    const firstBackground = task.interactive ? this.queue.findIndex(item => !item.interactive) : -1;
    if (firstBackground < 0) this.queue.push(task);
    else this.queue.splice(firstBackground, 0, task);
  }

  enqueue(word: string, options: QueueOptions = {}): Promise<ImageGenerationEdgeResult> {
    const text = (word || '').trim();
    if (!text) return Promise.reject(new Error('Word is empty'));

    const { priority, ...params } = options;
    const interactive = priority === 'interactive';
    const requestId = params.requestId || crypto.randomUUID();
    const key = JSON.stringify([params.expectedUserId, (params.language || 'en').trim(),
      text.toLowerCase().replace(/\s+/g, ' ')]);
    // An automatic draft and an immediate save share an idempotency key.
    // Additional ordinary clicks can join that same account's pending image,
    // while explicit redraws retain their own quota reservation and order.
    const matches = (task: QueueTask) => task.key === key && (
      task.request.requestId === requestId ||
      (params.expectedUserId && !params.force && !task.request.force &&
        params.promptOverride === task.request.promptOverride &&
        params.partOfSpeech === task.request.partOfSpeech)
    );
    if (this.active && matches(this.active)) return this.active.result;
    const existing = this.queue.find(matches);
    if (existing) {
      if (interactive && !existing.interactive) {
        this.queue.splice(this.queue.indexOf(existing), 1);
        existing.interactive = true;
        this.schedule(existing);
      }
      return existing.result;
    }

    let resolve!: QueueTask['resolve'];
    let reject!: QueueTask['reject'];
    const result = new Promise<ImageGenerationEdgeResult>((ok, fail) => { resolve = ok; reject = fail; });
    this.schedule({ request: { ...params, word: text, requestId, preferServerPersist: true }, key, interactive, result, resolve, reject });
    void this.pump();
    return result;
  }

  getSnapshot() {
    return {
      pendingCount: this.queue.length,
      busyProviders: this.active ? ['edge'] : [],
      mode: 'edge-function',
      primaryUnavailableUntil: null,
      providers: [{ id: 'edge', baseUrl: 'supabase/functions/v1/image-generate', model: 'server-managed', hasApiKey: true }],
    };
  }
}

const imageGenerationQueue = new ImageGenerationQueue();

export const requestQueuedWordImage = (word: string, options?: QueueOptions) => {
  return imageGenerationQueue.enqueue(word, options);
};

export const getImageGenerationQueueSnapshot = () => imageGenerationQueue.getSnapshot();
